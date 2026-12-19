#!/usr/bin/env python3
"""Higround Finance — Tgl 1 Monthly Pre-Close Readiness Check & LunaPOS Export Reminder.

Berjalan otomatis tanpa perlu upload BCA / LunaPOS terlebih dahulu (read-only):
  1. Menarik Purchasing Form ('Form Responses 2'!A:AI dan fallback/gabung 'Form Responses 3'!A:Z)
     untuk bulan tutup buku (default: bulan lalu WIB).
  2. Memeriksa status pengajuan Gaji bulan tersebut (peringatan jika belum masuk form).
  3. Menangkap early blocker 'Perlu review' (tanpa bukti >500rb, kategori belum jelas,
     vendor baru >500rb, nota bulan lalu, kandidat duplikat) agar bisa dibereskan staf sebelum closing.
  4. Mengecek folder Drive 'Invoice Offline' (bon cash) vs pengajuan Kas di form.
  5. Menghasilkan checklist 10-menit untuk pemilik (BCA CSV + LunaPOS Ringkasan PDF + LunaPOS Loyalty CSV)
     dan opsional mengirimkannya lewat `gmail` CLI (`--send-gmail`).

Contoh:
  python3 finance/pre_close.py                                      # bulan lalu (WIB), online via gsheets
  python3 finance/pre_close.py 2026-12                              # bulan spesifik
  python3 finance/pre_close.py 2026-12 --send-gmail higround.business@gmail.com
  python3 finance/pre_close.py 2026-12 --form finance/data/2026-12/form_v2.csv --no-bon-cash
"""
from __future__ import annotations

import argparse
import csv
import datetime as dt
import json
import re
import shutil
import subprocess
import sys
import tempfile
from collections import defaultdict
from pathlib import Path
from typing import Any

import audit_review
import hgfin
import sheets


def default_closing_month(today: dt.date | None = None) -> str:
    """Return previous calendar month YYYY-MM based on WIB date."""
    wib = dt.timezone(dt.timedelta(hours=7))
    ref = today or dt.datetime.now(wib).date()
    first = ref.replace(day=1)
    prev_last = first - dt.timedelta(days=1)
    return f"{prev_last.year:04d}-{prev_last.month:02d}"


def _fmt_rp(val: float | int) -> str:
    return f"Rp{round(float(val)):,}".replace(",", ".")


def _read_sheet_tab(ids: dict[str, Any], tab_range: str, backend: str = "auto") -> list[list[Any]]:
    resolved = sheets.resolve_backend(backend)
    if resolved == "cli":
        res = subprocess.run(
            ["gsheets", "readonly", "read", ids["purchasing_form_sheet"], tab_range, "--json"],
            capture_output=True,
            text=True,
            check=False,
        )
        if res.returncode != 0 or not res.stdout.strip():
            return []
        try:
            data = json.loads(res.stdout)
            return data if isinstance(data, list) else []
        except json.JSONDecodeError:
            return []
    gc = sheets._client()
    sh = gc.open_by_key(ids["purchasing_form_sheet"])
    try:
        return sh.values_get(tab_range).get("values", [])
    except Exception:
        return []


def is_form_v2(values: list[list[Any]]) -> bool:
    """Detect 35-column Form Responses 2 header."""
    if not values or len(values[0]) < 27:
        return False
    h = [str(x).strip() for x in values[0]]
    return h[9].startswith("Nominal total") and h[19].startswith("Total transfer") and h[26].startswith("Nominal (Rp)")


def _map_v3_kategori(raw_kat: str, catatan: str) -> tuple[str, str]:
    """Map simplified Form Responses 3 category + note into (kategori_resmi, jenis)."""
    k = (raw_kat or "").strip().lower()
    note = (catatan or "").strip().lower()
    if any(w in note for w in ("gaji", "payroll", "lembur", "thr", "salary")):
        return "Gaji & Tunjangan", "gaji"
    if k.startswith("cogs"):
        if any(w in note for w in ("cup", "lid", "sedotan", "paper bag", "box", "plastik", "stiker", "kemasan")):
            return "COGS - Packaging", "belanja"
        if any(w in note for w in ("susu", "milk", "oat", "kopi", "bean", "espresso", "matcha", "teh", "tea", "sirup", "syrup", "es ", "galon")):
            return "COGS - Bahan Minuman", "belanja"
        if any(w in note for w in ("ayam", "daging", "beef", "patty", "roti", "bun", "telur", "keju", "jamur", "sayur", "minyak", "saus", "bumbu")):
            return "COGS - Bahan Makanan", "belanja"
        return "COGS (perlu pilih sub-kategori)", "belanja"
    if k.startswith("aset") or "renovasi" in k:
        return "Aset (disusutkan)", "aset"
    if k.startswith("biaya tetap"):
        if any(w in note for w in ("listrik", "pln", "air", "pdam", "internet", "wifi", "indihome", "ipl")):
            return "Utilities", "belanja"
        return "Biaya Tetap (cek kategori)", "belanja"
    if k.startswith("biaya variabel"):
        if any(w in note for w in ("servis", "service", "tukang", "ac ", "kulkas", "mesin", "perbaikan")):
            return "Maintenance & Perbaikan", "belanja"
        if any(w in note for w in ("iklan", "ads", "konten", "desain", "cetak", "promo", "branding")):
            return "Marketing & Branding", "belanja"
        if any(w in note for w in ("event", "yoga", "run", "komunitas")):
            return "Event & Komunitas", "belanja"
        if any(w in note for w in ("gas", "lpg", "tisu", "sabun", "trash", "lap", "atk")):
            return "Perlengkapan Operasional", "belanja"
        return "Belum dikategorikan", "belanja"
    return "Belum dikategorikan", "belanja"


def parse_form_v3(values: list[list[Any]]) -> list[dict[str, Any]]:
    """Parse simplified Form Responses 3 rows into hgfin-compatible transaction dicts."""
    if not values or len(values) < 2:
        return []
    header = [str(x).strip().lower() for x in values[0]]

    def find_col(*prefixes: str) -> int | None:
        for idx, name in enumerate(header):
            if any(name.startswith(p) for p in prefixes):
                return idx
        return None

    c_ts = find_col("timestamp")
    c_pengaju = find_col("nama pengaju", "pengaju")
    c_kat = find_col("kategori")
    c_nom = find_col("nominal")
    c_rek = find_col("rekening")
    c_note = find_col("catatan")
    c_file = find_col("upload")

    def cell(row: list[Any], idx: int | None) -> str:
        return str(row[idx]).strip() if idx is not None and idx < len(row) else ""

    out: list[dict[str, Any]] = []
    for r in values[1:]:
        ts = hgfin.tgl(cell(r, c_ts))
        if not ts:
            continue
        nom = hgfin.rupiah(cell(r, c_nom))
        if not nom:
            continue
        pengaju = cell(r, c_pengaju)
        raw_kat = cell(r, c_kat)
        rek = cell(r, c_rek)
        note = cell(r, c_note)
        bukti = cell(r, c_file)
        if bukti.upper() in ("TRUE", "FALSE"):
            bukti = ""
        kat, jenis = _map_v3_kategori(raw_kat, note)
        is_cash = not rek or rek.lower().startswith(("kas", "cash", "tunai"))
        vendor = rek if not is_cash else (note.split(",")[0][:40] or "Kas/Tunai")
        item: dict[str, Any] = {
            "ts": ts,
            "tgl_nota": ts,
            "pengaju": pengaju,
            "vendor": vendor,
            "vendor_lain": False,
            "item": note or raw_kat,
            "nominal": float(nom),
            "kategori": kat,
            "cara": "Kas kecil" if is_cash else "Transfer",
            "bukti": bukti,
            "catatan": "",
            "ref": f"Form v3 ({raw_kat})" if raw_kat else "Form v3",
            "jenis": jenis,
            "periode": (ts.year, ts.month),
        }
        out.append(item)
    return out


def load_form_sources(
    form_path: Path | None,
    ids: dict[str, Any] | None,
    backend: str = "auto",
) -> tuple[list[dict[str, Any]], list[str]]:
    """Load Purchasing Form items from local file or live Form Responses 2 + Form Responses 3."""
    if form_path is not None:
        if form_path.suffix.lower() == ".json":
            raw = json.loads(form_path.read_text(encoding="utf-8"))
        else:
            with open(form_path, encoding="utf-8-sig", newline="") as f:
                raw = list(csv.reader(f))
        if is_form_v2(raw):
            return hgfin.parse_form_v2(raw), [f"{form_path.name} (v2)"]
        return parse_form_v3(raw), [f"{form_path.name} (v3)"]

    items: list[dict[str, Any]] = []
    sources: list[str] = []
    v2_rows = sheets.baca_form(ids, backend=sheets.resolve_backend(backend))
    if len(v2_rows) > 1 and is_form_v2(v2_rows):
        parsed_v2 = hgfin.parse_form_v2(v2_rows)
        if parsed_v2:
            items.extend(parsed_v2)
            sources.append(f"Form Responses 2 ({len(parsed_v2)} total)")

    v3_rows = _read_sheet_tab(ids, "'Form Responses 3'!A:Z", backend=backend)
    if len(v3_rows) > 1:
        parsed_v3 = parse_form_v3(v3_rows)
        if parsed_v3:
            items.extend(parsed_v3)
            sources.append(f"Form Responses 3 ({len(parsed_v3)} total)")

    return items, sources


def analyze_pre_close(
    form_input: list[Any],
    month: str,
    bon_cash_files: list[dict[str, Any]] | None = None,
    sources: list[str] | None = None,
) -> dict[str, Any]:
    """Analyze closing-month readiness purely from Purchasing Form + Invoice Offline folder.

    `form_input` may be either raw sheet rows (list[list]) or pre-parsed items (list[dict]).
    """
    year, mon = map(int, month.split("-"))
    if form_input and isinstance(form_input[0], list):
        history = hgfin.parse_form_v2(form_input) if is_form_v2(form_input) else parse_form_v3(form_input)
    else:
        history = list(form_input)

    rows = [dict(i) for i in history if hgfin.in_month(i, year, mon)]
    hgfin.detect_duplicates(rows)
    for i in rows:
        # Note: 'bca' key is intentionally absent so hgfin.flag only checks form-level blockers
        hgfin.flag(i, year, mon)
    rows.sort(key=lambda i: i.get("ts") or dt.datetime.min)

    by_kat: dict[str, float] = defaultdict(float)
    for i in rows:
        by_kat[i["kategori"]] += float(i.get("nominal") or 0)

    gaji_rows = [i for i in rows if i["kategori"] == "Gaji & Tunjangan" or i.get("jenis") == "gaji"]
    kas_rows = [i for i in rows if str(i.get("cara") or "").lower().startswith("kas")]
    review_rows = [i for i in rows if i.get("status") == hgfin.RV]
    dup_rows = [i for i in rows if i.get("duplikat")]
    no_receipt_rows = [
        i for i in rows if not i.get("bukti") and float(i.get("nominal") or 0) > hgfin.CFG["batas_review_rp"]
    ]

    # Filter Invoice Offline files that appear to belong to this month (by modifiedTime/createdTime or filename)
    month_bon_files: list[dict[str, Any]] = []
    month_prefix = f"{year:04d}-{mon:02d}"
    for f in bon_cash_files or []:
        ts_str = str(f.get("modifiedTime") or f.get("createdTime") or "")
        name = str(f.get("name") or "")
        if ts_str.startswith(month_prefix) or month_prefix in name:
            month_bon_files.append(f)

    blockers: list[str] = []
    if not rows:
        blockers.append(f"Belum ada satu pun pengajuan Purchasing Form untuk {month}.")
    if not gaji_rows:
        blockers.append(
            f"Pengajuan Gaji periode {sheets.bulan_label(year, mon)} belum masuk form "
            "(Laba Rugi akan memakai estimasi gaji acuan pro-rata bila belum diinput)."
        )
    if no_receipt_rows:
        blockers.append(f"{len(no_receipt_rows)} pengajuan di atas Rp500rb belum ada link bukti nota.")
    if dup_rows:
        blockers.append(f"{len(dup_rows)} kandidat pengajuan duplikat (vendor & nominal sama dalam 24 jam).")
    if month_bon_files and len(month_bon_files) > len(kas_rows):
        blockers.append(
            f"Ada {len(month_bon_files)} file di folder Drive 'Invoice Offline' bulan ini vs "
            f"{len(kas_rows)} pengajuan Kas di form — cek apakah ada bon cash yang belum diinput."
        )

    return {
        "month": month,
        "label": sheets.bulan_label(year, mon),
        "sources": sources or [],
        "total_rows": len(rows),
        "total_nominal": sum(float(i.get("nominal") or 0) for i in rows),
        "by_kategori": dict(sorted(by_kat.items(), key=lambda kv: -kv[1])),
        "gaji_count": len(gaji_rows),
        "gaji_total": sum(float(i.get("nominal") or 0) for i in gaji_rows),
        "kas_form_count": len(kas_rows),
        "kas_form_total": sum(float(i.get("nominal") or 0) for i in kas_rows),
        "review_count": len(review_rows),
        "review_total": sum(float(i.get("nominal") or 0) for i in review_rows),
        "dup_count": len(dup_rows),
        "no_receipt_count": len(no_receipt_rows),
        "bon_cash_month_files": [
            {"name": f.get("name"), "id": f.get("id"), "modifiedTime": f.get("modifiedTime")}
            for f in month_bon_files
        ],
        "bon_cash_total_folder_files": len(bon_cash_files or []),
        "review_items": [
            {
                "tanggal": i["ts"].strftime("%Y-%m-%d") if i.get("ts") else "",
                "pengaju": i.get("pengaju", ""),
                "vendor": i.get("vendor", ""),
                "nominal": float(i.get("nominal") or 0),
                "kategori": i.get("kategori", ""),
                "catatan": i.get("catatan", ""),
            }
            for i in review_rows
        ],
        "blockers": blockers,
        "ready": len(blockers) == 0,
    }


def render_markdown(report: dict[str, Any]) -> str:
    label = report["label"]
    month = report["month"]
    status_badge = "✅ SIAP TUTUP BUKU" if report["ready"] else f"⚠️ PERLU CEK ({len(report['blockers'])} catatan)"
    src_str = ", ".join(report["sources"]) if report.get("sources") else "Purchasing Form"
    lines = [
        f"# Pre-Close Finance & LunaPOS Reminder — {label}",
        "",
        f"**Status Kesiapan Form ({month}):** {status_badge}",
        f"**Sumber Form:** `{src_str}`",
        "",
        "## 1. Ringkasan Purchasing Form",
        f"- Total pengajuan: **{report['total_rows']} baris** senilai **{_fmt_rp(report['total_nominal'])}**",
        (
            f"- Status Gaji ({label}): ✅ **{report['gaji_count']} pengajuan** ({_fmt_rp(report['gaji_total'])})"
            if report["gaji_count"] > 0
            else f"- Status Gaji ({label}): 🚨 **BELUM ADA** di form (segera input sebelum tutup buku)"
        ),
        f"- Pengajuan Kas / Kas kecil di form: **{report['kas_form_count']} baris** ({_fmt_rp(report['kas_form_total'])})",
        f"- Folder Drive `Invoice Offline`: **{len(report['bon_cash_month_files'])} file** bulan ini (total {report['bon_cash_total_folder_files']} file di folder)",
        f"- Early warning `Perlu review` (sebelum cocok BCA): **{report['review_count']} baris** ({_fmt_rp(report['review_total'])})",
    ]

    if report["by_kategori"]:
        top_kat = ", ".join(f"{k}: {_fmt_rp(v)}" for k, v in list(report["by_kategori"].items())[:6])
        lines.append(f"- Top kategori: {top_kat}")
    lines.append("")

    if report["blockers"]:
        lines.append("## 2. Hal yang Sebaiknya Dibereskan Dulu")
        for b in report["blockers"]:
            lines.append(f"- ⚠️ {b}")
        lines.append("")

    if report["review_items"]:
        lines.append(f"## 3. Detail Early Warning `Perlu review` ({len(report['review_items'])} item)")
        for idx, it in enumerate(report["review_items"][:15], 1):
            lines.append(
                f"{idx}. `{it['tanggal']}` · **{it['vendor'] or '(tanpa vendor)'}** ({it['pengaju'] or '-'}) "
                f"**{_fmt_rp(it['nominal'])}** [{it['kategori']}] — {it['catatan']}"
            )
        if len(report["review_items"]) > 15:
            lines.append(f"- *(+{len(report['review_items']) - 15} item lainnya)*")
        lines.append("")

    if report["bon_cash_month_files"]:
        lines.append("## 4. File Bon Cash Bulan Ini di `Invoice Offline`")
        for f in report["bon_cash_month_files"][:15]:
            lines.append(f"- `{f.get('name')}` (mod: {str(f.get('modifiedTime') or '-')[:10]})")
        lines.append("")

    lines.extend(
        [
            "## Ritual Export 10 Menit (Pemilik — Awal Bulan)",
            "Biar sekali buka dashboard langsung beres Finance + Run Club, export 3 file ini sekaligus:",
            f"1. **Mutasi BCA ({label}, 1 bulan penuh)** → format **CSV**",
            f"2. **LunaPOS `Ringkasan Penjualan` ({label}, 1 bulan penuh)** → format **PDF** *(bukan laporan per transaksi)*",
            f"3. **LunaPOS Data Member / Loyalty** → format **CSV/Excel** *(untuk upload sync di `/admin` Higround Run Club)*",
            "",
            f"Setelah file 1 & 2 diupload ke Antigravity, cukup ketik: **`jalankan laporan {label}`**.",
        ]
    )
    return "\n".join(lines)


def send_gmail_reminder(to_addr: str, subject: str, markdown_body: str, dry_run: bool = False) -> bool:
    """Send markdown reminder email via connected `gmail` CLI."""
    if not shutil.which("gmail"):
        raise RuntimeError("CLI `gmail` tidak ditemukan di PATH.")
    if dry_run:
        print(f"[DRY-RUN] Akan kirim email ke {to_addr} | Subject: {subject}", file=sys.stderr)
        return False
    with tempfile.NamedTemporaryFile("w", suffix=".md", delete=False, encoding="utf-8") as tmp:
        tmp.write(markdown_body)
        tmp_path = Path(tmp.name)
    try:
        subprocess.run(
            ["gmail", "send", "--to", to_addr, "--subject", subject, "--body-file", str(tmp_path), "--md"],
            check=True,
            capture_output=True,
            text=True,
        )
        return True
    finally:
        tmp_path.unlink(missing_ok=True)


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    ap = argparse.ArgumentParser(description="Higround Tgl 1 Pre-Close Finance & LunaPOS Export Reminder.")
    ap.add_argument("month", nargs="?", default=None, help="Bulan tutup buku YYYY-MM (default: bulan lalu WIB)")
    ap.add_argument("--form", type=Path, default=None, help="File CSV/JSON Purchasing Form lokal (alih-alih tarik online)")
    ap.add_argument("--backend", choices=("auto", "gspread", "cli"), default="auto", help="Backend Google Sheets")
    ap.add_argument("--no-bon-cash", action="store_true", help="Lewati cek folder Drive Invoice Offline")
    ap.add_argument("--send-gmail", metavar="EMAIL", default=None, help="Kirim laporan & reminder ke email lewat gmail CLI")
    ap.add_argument("--dry-run", action="store_true", help="Jangan kirim email meskipun --send-gmail diset")
    ap.add_argument("--json", dest="as_json", action="store_true", help="Output JSON mentah")
    return ap.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    month = args.month or default_closing_month()

    ids = None
    if args.form is None or not args.no_bon_cash:
        ids = sheets.load_ids()

    items, sources = load_form_sources(args.form, ids, backend=args.backend)
    bon_files = [] if args.no_bon_cash else audit_review.list_bon_cash_folder((ids or {}).get("folder_bon_cash"))
    report = analyze_pre_close(items, month, bon_cash_files=bon_files, sources=sources)

    if args.as_json:
        print(json.dumps(report, ensure_ascii=False, indent=2))
    else:
        md = render_markdown(report)
        print(md)
        if args.send_gmail:
            subj = f"[Higround Finance] Pre-Close & Reminder Export BCA/LunaPOS — {report['label']}"
            sent = send_gmail_reminder(args.send_gmail, subj, md, dry_run=args.dry_run)
            if sent:
                print(f"\n✅ Reminder terkirim ke {args.send_gmail}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
