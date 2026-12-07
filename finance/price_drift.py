"""Higround COGS Price-Drift Engine, Recipe Impact Tracer, and Weekly Purchasing Audit.

Zero external dependencies (Python stdlib only). Works directly on:
  - COGS snapshots exported from Google Sheet "Menu Recipe and Cost"
    (cogs-harga-bahan-baku.csv, cogs-menu-and-recipe.csv, cogs-summary-profit-menu.csv)
  - Purchasing Form exports (.xlsx / .csv / .json) supporting both Form Responses 2 (v2)
    and Form Responses 3 (simplified form).
"""
from __future__ import annotations

import csv
import datetime as dt
import json
import re
import xml.etree.ElementTree as ET
import zipfile
from collections import defaultdict
from pathlib import Path
from typing import Any


# ---------------------------------------------------------------- helpers
def parse_id_number(raw: Any) -> float | None:
    """Parse Indonesian formatted numbers/currency like 'Rp150.000,00', '1.000', '260,00', '24,95%'."""
    if raw is None:
        return None
    if isinstance(raw, (int, float)):
        return float(raw)
    s = str(raw).strip()
    if not s or s.startswith("#") or s in ("-", "—", "–"):
        return None
    s = re.sub(r"(?i)^rp\.?\s*", "", s).replace("%", "").strip()
    if not s:
        return None
    # Handle Indonesian thousands '.' and decimal ','
    if "," in s and "." in s:
        if s.rfind(",") > s.rfind("."):
            s = s.replace(".", "").replace(",", ".")
        else:
            s = s.replace(",", "")
    elif "," in s:
        # '260,00' or '1,71' -> decimal comma unless 3 digits after comma and multiple commas
        parts = s.split(",")
        if len(parts) == 2 and len(parts[1]) <= 2:
            s = s.replace(",", ".")
        else:
            s = s.replace(",", "")
    elif "." in s:
        # '1.000' or '20.500' -> thousands separator if trailing group has exactly 3 digits
        parts = s.split(".")
        if len(parts) >= 2 and all(len(p) == 3 for p in parts[1:]) and parts[0].isdigit():
            s = "".join(parts)
    try:
        return float(s)
    except ValueError:
        return None


def norm_key(name: str) -> str:
    """Normalize ingredient/menu names for reliable matching."""
    s = re.sub(r"\s+", " ", (name or "").strip().lower())
    s = re.sub(r"\s*\([^)]*\)\s*", lambda m: f" ({m.group(0).strip(' ()')}) ", s)
    return re.sub(r"\s+", " ", s).strip()


def excel_serial_to_dt(val: Any) -> dt.datetime | None:
    """Convert Excel/Sheets serial date (e.g. 46362.71) or date string to datetime."""
    if val is None or val == "":
        return None
    if isinstance(val, dt.datetime):
        return val
    s = str(val).strip()
    # Try numeric serial (Sheets epoch = 1899-12-30)
    try:
        num = float(s)
        if 35000 <= num <= 65000:
            return dt.datetime(1899, 12, 30) + dt.timedelta(days=num)
    except ValueError:
        pass
    for fmt in ("%m/%d/%Y %H:%M:%S", "%m/%d/%Y", "%Y-%m-%d %H:%M:%S", "%Y-%m-%d", "%d/%m/%Y %H:%M:%S", "%d/%m/%Y"):
        try:
            return dt.datetime.strptime(s, fmt)
        except ValueError:
            continue
    return None


# ---------------------------------------------------------------- COGS parsers
def parse_cogs_bahan(csv_path: Path) -> dict[str, dict[str, Any]]:
    """Parse cogs-harga-bahan-baku.csv -> dict[norm_name, ingredient record]."""
    out: dict[str, dict[str, Any]] = {}
    section = "minuman"
    with open(csv_path, encoding="utf-8-sig", newline="") as f:
        for row in csv.reader(f):
            if not row or not any(c.strip() for c in row):
                continue
            c0 = (row[0] or "").strip()
            if not c0:
                continue
            low0 = c0.lower()
            if low0.startswith("bahan baku minuman"):
                section = "minuman"
                continue
            if low0.startswith("bahan baku makanan") or low0.startswith("bahan makanan"):
                section = "makanan"
                continue
            new_name = (row[1] if len(row) > 1 else "").strip()
            if new_name.lower() == "delete":
                continue
            harga_pack = parse_id_number(row[3] if len(row) > 3 else None)
            berat = parse_id_number(row[4] if len(row) > 4 else None)
            harga_unit = parse_id_number(row[5] if len(row) > 5 else None)
            vendor = (row[6] if len(row) > 6 else "").strip()
            if harga_unit is None and harga_pack and berat and berat > 0:
                harga_unit = harga_pack / berat
            if harga_unit is None:
                continue
            rec = {
                "name": c0,
                "alias": new_name or c0,
                "section": section,
                "harga_pack": harga_pack,
                "berat_pack": berat,
                "unit_price": round(harga_unit, 4),
                "vendor": vendor,
            }
            out[norm_key(c0)] = rec
            if new_name and norm_key(new_name) not in out:
                out[norm_key(new_name)] = rec
    return out


def _parse_recipe_block(rows: list[list[str]], col_offset: int, section: str) -> list[dict[str, Any]]:
    """Parse one side (Minuman offset=1, Makanan offset=10) of cogs-menu-and-recipe.csv."""
    recipes: list[dict[str, Any]] = []
    cur: dict[str, Any] | None = None

    def cell(r: list[str], rel: int) -> str:
        idx = col_offset + rel
        return r[idx].strip() if idx < len(r) else ""

    for r in rows:
        c0 = cell(r, 0)
        c1 = cell(r, 1)
        c2 = cell(r, 2)
        c3 = cell(r, 3)
        c4 = cell(r, 4)
        c5 = cell(r, 5)

        if c0 == "No." and c1.lower() == "items":
            continue
        if c0.lower() == "grand total cogs":
            if cur is not None:
                cur["raw_total"] = c5
                cur["total_cogs"] = parse_id_number(c5)
                cur["has_formula_error"] = c5.startswith("#")
            continue
        if c0.lower() == "harga jual":
            if cur is not None:
                cur["harga_jual"] = parse_id_number(c5)
            continue
        if c0.lower() in ("profit", "profit (%)"):
            continue

        # Numbered ingredient row
        if c0.isdigit():
            if cur is not None and c1:
                qty = parse_id_number(c2) or 0.0
                unit_p = parse_id_number(c4)
                line_total = parse_id_number(c5)
                cur["ingredients"].append({
                    "item": c1,
                    "norm": norm_key(c1),
                    "qty": qty,
                    "unit": c3,
                    "unit_price": unit_p,
                    "total": line_total,
                    "error": c4.startswith("#") or c5.startswith("#"),
                })
            continue

        # New recipe header: text in c0, empty c1..c4
        if c0 and not c1 and not c2 and c0.lower() not in ("minuman", "makanan", "f"):
            if cur is not None and cur["ingredients"]:
                recipes.append(cur)
            cur = {
                "name": c0,
                "section": section,
                "ingredients": [],
                "total_cogs": None,
                "harga_jual": None,
                "has_formula_error": False,
                "raw_total": "",
            }

    if cur is not None and cur["ingredients"]:
        recipes.append(cur)
    return recipes


def parse_cogs_recipes(csv_path: Path) -> list[dict[str, Any]]:
    """Parse both Minuman and Makanan recipes from cogs-menu-and-recipe.csv."""
    with open(csv_path, encoding="utf-8-sig", newline="") as f:
        rows = list(csv.reader(f))
    return _parse_recipe_block(rows, 1, "minuman") + _parse_recipe_block(rows, 10, "makanan")


def parse_cogs_summary(csv_path: Path) -> list[dict[str, Any]]:
    """Parse menu summary & COGS% from cogs-summary-profit-menu.csv (Minuman + Makanan)."""
    menus: list[dict[str, Any]] = []
    with open(csv_path, encoding="utf-8-sig", newline="") as f:
        rows = list(csv.reader(f))
    for r in rows:
        # Left block: Minuman (No.=0, Nama=1, COGS=2, Harga Jual=3, ..., COGS%=8)
        if len(r) > 8 and (r[0] or "").strip().isdigit() and (r[1] or "").strip():
            menus.append({
                "section": "minuman",
                "name": r[1].strip(),
                "cogs": parse_id_number(r[2]),
                "harga_jual": parse_id_number(r[3]),
                "cogs_pct": parse_id_number(r[8]),
                "has_error": any(str(r[i]).strip().startswith("#") for i in (2, 6, 7, 8) if i < len(r)),
                "raw_cogs": r[2].strip(),
            })
        # Right block: Makanan (No.=12, Nama=13, COGS=14, Harga Jual=15, ..., COGS%=18)
        if len(r) > 18 and (r[12] or "").strip().isdigit() and (r[13] or "").strip():
            menus.append({
                "section": "makanan",
                "name": r[13].strip(),
                "cogs": parse_id_number(r[14]),
                "harga_jual": parse_id_number(r[15]),
                "cogs_pct": parse_id_number(r[18]),
                "has_error": any(str(r[i]).strip().startswith("#") for i in (14, 16, 17, 18) if i < len(r)),
                "raw_cogs": r[14].strip(),
            })
    return menus


# ---------------------------------------------------------------- COGS health & drift
def audit_cogs_health(
    recipes: list[dict[str, Any]],
    summary: list[dict[str, Any]],
    max_drink_cogs_pct: float = 38.0,
    max_food_cogs_pct: float = 45.0,
) -> dict[str, Any]:
    """Detect broken formulas (#N/A, #REF!), unit-price explosions, and over-target COGS%."""
    broken_menus: list[dict[str, Any]] = []
    high_cogs_menus: list[dict[str, Any]] = []
    unit_anomalies: list[dict[str, Any]] = []

    for m in summary:
        if m["has_error"]:
            if m["harga_jual"]:  # sellable menu (not pure sub-recipe)
                broken_menus.append({"name": m["name"], "section": m["section"], "raw_cogs": m["raw_cogs"], "harga_jual": m["harga_jual"]})
            continue
        limit = max_drink_cogs_pct if m["section"] == "minuman" else max_food_cogs_pct
        if m["harga_jual"] and m["cogs_pct"] is not None and m["cogs_pct"] > limit:
            high_cogs_menus.append({
                "name": m["name"],
                "section": m["section"],
                "cogs": m["cogs"],
                "harga_jual": m["harga_jual"],
                "cogs_pct": round(m["cogs_pct"], 2),
                "target_pct": limit,
            })

    for rec in recipes:
        for ing in rec["ingredients"]:
            # Flag obvious unit-price errors (e.g., 'Air' priced at Rp20.500/gram -> >Rp500k per recipe line)
            if ing["total"] and ing["total"] >= 500_000 and ing["unit"].lower() in ("gram", "gr", "g", "ml"):
                unit_anomalies.append({
                    "recipe": rec["name"],
                    "ingredient": ing["item"],
                    "qty": ing["qty"],
                    "unit": ing["unit"],
                    "unit_price": ing["unit_price"],
                    "line_total": ing["total"],
                    "hint": "Kemungkinan harga per pack/galon terpakai sebagai harga per gram/ml",
                })

    high_cogs_menus.sort(key=lambda x: -x["cogs_pct"])
    return {
        "broken_menus": broken_menus,
        "high_cogs_menus": high_cogs_menus,
        "unit_anomalies": unit_anomalies,
    }


def analyze_price_drift(
    baseline_bahan: dict[str, dict[str, Any]],
    current_prices: dict[str, float],
    recipes: list[dict[str, Any]],
    summary: list[dict[str, Any]] | None = None,
    threshold_pct: float = 8.0,
) -> dict[str, Any]:
    """Compare current ingredient unit prices against baseline and trace HPP/margin impact.

    `current_prices` maps ingredient name (raw or normalized) -> new unit price (Rp per gram/pcs).
    """
    summary_by_name = {norm_key(m["name"]): m for m in (summary or [])}
    drifts: list[dict[str, Any]] = []
    norm_current = {norm_key(k): float(v) for k, v in current_prices.items() if v is not None and float(v) > 0}

    # Deduplicate baseline entries that share the same canonical name
    seen_names: set[str] = set()
    for key, base in baseline_bahan.items():
        if key not in norm_current:
            continue
        canon = base["name"]
        if canon in seen_names:
            continue
        seen_names.add(canon)
        old_p = base["unit_price"]
        new_p = norm_current[key]
        if old_p <= 0:
            continue
        pct = ((new_p - old_p) / old_p) * 100.0
        if abs(pct) < threshold_pct:
            continue

        # Trace every recipe using this ingredient (match by canonical name or alias)
        match_keys = {norm_key(base["name"]), norm_key(base["alias"])}
        impacted: list[dict[str, Any]] = []
        for rec in recipes:
            delta_rp = 0.0
            for ing in rec["ingredients"]:
                if ing["norm"] in match_keys and ing["qty"] > 0:
                    delta_rp += (new_p - old_p) * ing["qty"]
            if delta_rp == 0.0:
                continue
            sum_m = summary_by_name.get(norm_key(rec["name"]))
            old_hpp = (sum_m["cogs"] if sum_m and sum_m["cogs"] else rec["total_cogs"]) or 0.0
            sell = (sum_m["harga_jual"] if sum_m and sum_m["harga_jual"] else rec["harga_jual"]) or 0.0
            new_hpp = old_hpp + delta_rp if old_hpp else None
            old_cogs_pct = round((old_hpp / sell) * 100.0, 2) if (old_hpp and sell) else None
            new_cogs_pct = round((new_hpp / sell) * 100.0, 2) if (new_hpp and sell) else None
            impacted.append({
                "menu": rec["name"],
                "section": rec["section"],
                "old_hpp": round(old_hpp, 0) if old_hpp else None,
                "new_hpp": round(new_hpp, 0) if new_hpp else None,
                "delta_hpp_rp": round(delta_rp, 0),
                "harga_jual": round(sell, 0) if sell else None,
                "old_cogs_pct": old_cogs_pct,
                "new_cogs_pct": new_cogs_pct,
                "margin_change_pp": round(old_cogs_pct - new_cogs_pct, 2) if (old_cogs_pct is not None and new_cogs_pct is not None) else None,
            })

        impacted.sort(key=lambda x: -abs(x["delta_hpp_rp"]))
        drifts.append({
            "ingredient": canon,
            "section": base["section"],
            "old_unit_price": old_p,
            "new_unit_price": round(new_p, 4),
            "drift_pct": round(pct, 2),
            "direction": "UP" if pct > 0 else "DOWN",
            "impacted_menus": impacted,
        })

    drifts.sort(key=lambda x: -x["drift_pct"])
    return {
        "threshold_pct": threshold_pct,
        "alerts_up": [d for d in drifts if d["direction"] == "UP"],
        "alerts_down": [d for d in drifts if d["direction"] == "DOWN"],
        "all_drifts": drifts,
    }


def extract_purchase_unit_prices(
    form_rows: list[dict[str, Any]],
    baseline_bahan: dict[str, dict[str, Any]],
) -> dict[str, float]:
    """Extract implied Rp/gram or Rp/pcs prices from Purchasing Form item descriptions.

    Matches patterns like 'Matcha Powder 2kg', 'Susu UHT 12L', 'Bun Slider 100 pcs' when a row
    clearly describes a single ingredient with quantity + unit.
    """
    qty_re = re.compile(r"(\d+(?:[.,]\d+)?)\s*(kg|gram|gr|g|liter|ltr|l|ml|pcs|buah|pack)\b", re.I)
    out: dict[str, float] = {}
    # Sort newest first so latest purchase wins
    ordered = sorted(form_rows, key=lambda r: r.get("ts") or dt.datetime.min, reverse=True)
    for row in ordered:
        desc = f"{row.get('item', '')} {row.get('catatan', '')}".strip()
        nom = float(row.get("nominal") or 0.0)
        if not desc or nom < 1000:
            continue
        m = qty_re.search(desc)
        if not m:
            continue
        qty = float(m.group(1).replace(",", "."))
        unit = m.group(2).lower()
        if qty <= 0:
            continue
        # Convert to base unit (gram / ml / pcs)
        if unit in ("kg", "liter", "ltr", "l"):
            base_qty = qty * 1000.0
        else:
            base_qty = qty
        unit_price = nom / base_qty

        low_desc = desc.lower()
        for key, rec in baseline_bahan.items():
            if len(key) < 4:
                continue
            if key in low_desc and key not in out:
                # Guard against wildly mismatched multi-item invoices (>5x or <0.2x baseline)
                ratio = unit_price / max(1e-9, rec["unit_price"])
                if 0.2 <= ratio <= 5.0:
                    out[rec["name"]] = round(unit_price, 4)
                    break
    return out


# ---------------------------------------------------------------- Purchasing Form reader & weekly audit
def read_xlsx_sheet_rows(xlsx_path: Path, preferred_sheets: tuple[str, ...] = ("Form Responses 3", "Form Responses 2")) -> tuple[str, list[list[str]]]:
    """Read rows from an .xlsx workbook using Python stdlib only (no openpyxl required)."""
    ns = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
    with zipfile.ZipFile(xlsx_path) as z:
        wb = ET.fromstring(z.read("xl/workbook.xml"))
        sheets = [
            (s.attrib["name"], s.attrib.get("{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id"))
            for s in wb.findall(".//m:sheet", ns)
        ]
        rels = ET.fromstring(z.read("xl/_rels/workbook.xml.rels"))
        rmap = {r.attrib["Id"]: r.attrib["Target"] for r in rels}

        ss: list[str] = []
        if "xl/sharedStrings.xml" in z.namelist():
            sst = ET.fromstring(z.read("xl/sharedStrings.xml"))
            for si in sst.findall("m:si", ns):
                ss.append("".join(t.text or "" for t in si.findall(".//m:t", ns)))

        def _load(target_rel: str) -> list[list[str]]:
            target = target_rel if target_rel.startswith("xl/") else "xl/" + target_rel.lstrip("/")
            ws = ET.fromstring(z.read(target))
            out_rows: list[list[str]] = []
            for row in ws.findall(".//m:row", ns):
                vals: list[str] = []
                for c in row.findall("m:c", ns):
                    ref = c.attrib.get("r", "")
                    col = re.sub(r"\d+", "", ref)
                    idx = 0
                    for ch in col:
                        idx = idx * 26 + (ord(ch) - 64)
                    while len(vals) < idx:
                        vals.append("")
                    t = c.attrib.get("t", "")
                    v = c.find("m:v", ns)
                    if v is not None and v.text is not None:
                        vals[idx - 1] = ss[int(v.text)] if t == "s" else v.text
                if any(vals):
                    out_rows.append(vals)
            return out_rows

        by_name = {n: rmap[rid] for n, rid in sheets if rid in rmap}
        # Pick the first preferred sheet that has at least 1 data row (len > 1)
        for pref in preferred_sheets:
            if pref in by_name:
                rows = _load(by_name[pref])
                non_empty_data = [r for r in rows[1:] if r and r[0].strip()]
                if non_empty_data:
                    return pref, [rows[0]] + non_empty_data
        # Fallback to first sheet
        first_name, first_rid = sheets[0]
        rows = _load(rmap[first_rid])
        return first_name, rows


def parse_purchasing_rows(values: list[list[str]]) -> list[dict[str, Any]]:
    """Parse Purchasing Form rows (auto-detects Form Responses 2 vs Form Responses 3 schema)."""
    if not values or len(values) < 2:
        return []
    header = [str(h or "").strip().lower() for h in values[0]]
    is_v2 = len(header) > 9 and header[9].startswith("nominal total")

    items: list[dict[str, Any]] = []
    for raw in values[1:]:
        r = [str(c) if c is not None else "" for c in raw]
        ts = excel_serial_to_dt(r[0] if r else "")
        if not ts:
            continue
        if is_v2:
            r = r + [""] * max(0, 35 - len(r))
            jenis = r[3].lower()
            if jenis.startswith("gaji"):
                nom_raw, vendor, item_desc, kat, bukti, catatan = r[19], r[13], f"Gaji {r[14]}", "Gaji & Tunjangan", r[33], ""
            elif jenis.startswith("aset"):
                nom_raw, vendor, item_desc, kat, bukti, catatan = r[26], r[24], f"{r[22]}: {r[25]}", r[22], r[34], r[31]
            else:
                vendor = r[7] if r[6].startswith("Lainnya") and r[7] else r[6]
                nom_raw, item_desc, kat, bukti, catatan = r[9], r[8], r[5], r[32], r[12]
            pengaju = r[1]
        else:
            # Form Responses 3: Timestamp, Nama pengaju, Kategori, Nominal (Rp), Rekening tujuan, Catatan, Upload File
            r = r + [""] * max(0, 8 - len(r))
            pengaju, kat, nom_raw, vendor, catatan, bukti = r[1], r[2], r[3], r[4], r[5], r[6]
            item_desc = catatan or vendor

        # Detect en_US decimal typo like '138.475' (meaning Rp 138.475)
        decimal_typo = False
        nom_val = 0.0
        s_nom = str(nom_raw or "").strip()
        if re.fullmatch(r"\d{1,3}\.\d{3}", s_nom):
            # In xlsx/Sheets en_US locale, typing '138.475' stores float 138.475!
            decimal_typo = True
            nom_val = float(s_nom.replace(".", ""))
        else:
            parsed = parse_id_number(s_nom)
            if parsed is not None:
                nom_val = parsed
                if 0 < nom_val < 1000 and "." in s_nom:
                    decimal_typo = True

        items.append({
            "ts": ts,
            "pengaju": pengaju.strip(),
            "kategori": kat.strip(),
            "vendor": vendor.strip(),
            "item": item_desc.strip(),
            "nominal": nom_val,
            "raw_nominal": s_nom,
            "decimal_typo": decimal_typo,
            "catatan": catatan.strip(),
            "bukti": bukti.strip(),
        })
    return items


def audit_purchasing_week(
    items: list[dict[str, Any]],
    as_of: dt.datetime | None = None,
    days: int = 7,
) -> dict[str, Any]:
    """Summarize last `days` of Purchasing Form + flag Perlu Review anomalies early."""
    now = as_of or (max((i["ts"] for i in items), default=dt.datetime.now()) if items else dt.datetime.now())
    win_start = now - dt.timedelta(days=days)
    prev_start = win_start - dt.timedelta(days=days)

    cur_items = [i for i in items if win_start <= i["ts"] <= now + dt.timedelta(hours=12)]
    prev_items = [i for i in items if prev_start <= i["ts"] < win_start]

    cur_total = sum(i["nominal"] for i in cur_items)
    prev_total = sum(i["nominal"] for i in prev_items)
    wow_pct = round(((cur_total - prev_total) / prev_total) * 100.0, 1) if prev_total > 0 else None

    by_kat: dict[str, float] = defaultdict(float)
    by_vendor: dict[str, float] = defaultdict(float)
    for i in cur_items:
        kat_short = (i["kategori"].split("(")[0].strip() or "Lainnya")
        by_kat[kat_short] += i["nominal"]
        by_vendor[i["vendor"] or "(Tanpa Vendor)"] += i["nominal"]

    # Historical vendor median/avg for spike detection
    hist_vendor: dict[str, list[float]] = defaultdict(list)
    for i in items:
        if i["ts"] < win_start and i["vendor"]:
            hist_vendor[i["vendor"].lower()].append(i["nominal"])

    flags: list[dict[str, Any]] = []
    for i in cur_items:
        reasons: list[str] = []
        if i["decimal_typo"]:
            reasons.append(f"Typo desimal nominal ('{i['raw_nominal']}' → dikoreksi jadi Rp{i['nominal']:,.0f})")
        if i["nominal"] >= 500_000 and not i["bukti"]:
            reasons.append("Nominal ≥ Rp500rb tanpa bukti/foto nota")
        if re.search(r"salah transfer|revisi|kurang bayar|double|dobel", i["catatan"], re.I):
            reasons.append(f"Catatan perlu cek: '{i['catatan'][:60]}'")
        if not i["vendor"] or re.fullmatch(r"[\d.Ee+]+", i["vendor"]):
            reasons.append("Nama vendor kosong / hanya nomor rekening")
        hist = hist_vendor.get(i["vendor"].lower(), [])
        if len(hist) >= 2:
            avg_v = sum(hist) / len(hist)
            if avg_v > 0 and i["nominal"] > avg_v * 1.5 and (i["nominal"] - avg_v) >= 300_000:
                reasons.append(f"Lonjakan vendor +{((i['nominal']/avg_v)-1)*100:.0f}% vs rata-rata Rp{avg_v:,.0f}")
        if reasons:
            flags.append({
                "date": i["ts"].strftime("%Y-%m-%d"),
                "pengaju": i["pengaju"],
                "vendor": i["vendor"],
                "nominal": i["nominal"],
                "reasons": reasons,
            })

    top_vendors = sorted(by_vendor.items(), key=lambda kv: -kv[1])[:5]
    return {
        "as_of": now.strftime("%Y-%m-%d"),
        "days": days,
        "count": len(cur_items),
        "total_rp": round(cur_total, 0),
        "prev_total_rp": round(prev_total, 0),
        "wow_pct": wow_pct,
        "by_kategori": {k: round(v, 0) for k, v in sorted(by_kat.items(), key=lambda kv: -kv[1])},
        "top_vendors": [{"vendor": v, "total_rp": round(t, 0)} for v, t in top_vendors],
        "perlu_review": flags,
    }
