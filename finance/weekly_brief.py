#!/usr/bin/env python3
"""Higround Monday Morning Weekly Ops Brief CLI.

Menggabungkan dalam satu laporan singkat (zero external deps):
  1. Purchasing Form 7-Hari: total belanja per kategori, top vendor, & early warning "Perlu Review"
  2. COGS Price-Drift Alert: bahan baku yang naik harga >= threshold% & dampak HPP/margin ke tiap menu
  3. COGS Sheet Health: deteksi rumus #N/A / #REF!, anomali satuan (mis. harga galon jadi harga gram), & menu over-COGS
  4. R&D Viral F&B Radar: ringkasan ide terbaru dari sibling repo `higround-rnd`

Contoh pemakaian:
  python3 weekly_brief.py --cogs-dir ../../higround-rnd/sumber-google --purchasing data/purchasing.xlsx
  python3 weekly_brief.py --pull-drive --ids data/ids.json --cogs-dir ../../higround-rnd/sumber-google
"""
from __future__ import annotations

import argparse
import csv
import datetime as dt
import json
import os
import subprocess
import sys
import tempfile
import urllib.request
from pathlib import Path
from typing import Any

from price_drift import (
    analyze_price_drift,
    audit_cogs_health,
    audit_purchasing_week,
    extract_purchase_unit_prices,
    parse_cogs_bahan,
    parse_cogs_recipes,
    parse_cogs_summary,
    parse_purchasing_rows,
    read_xlsx_sheet_rows,
)


def _fmt_rp(val: float | None) -> str:
    if val is None:
        return "–"
    return f"Rp{val:,.0f}".replace(",", ".")


def _find_default_cogs_dir(finance_dir: Path) -> Path | None:
    candidates = [
        finance_dir.parent.parent / "higround-rnd" / "sumber-google",
        Path.home() / "Projects/src/higround-rnd/sumber-google",
        Path.home() / "Projects/higround-rnd/sumber-google",
    ]
    for p in candidates:
        if (p / "cogs-harga-bahan-baku.csv").is_file():
            return p
    return None


def _find_latest_radar(cogs_dir: Path | None) -> tuple[str | None, str]:
    """Read newest radar-*.md snippet from sibling higround-rnd/rnd/ide-harian/."""
    roots: list[Path] = []
    if cogs_dir:
        roots.append(cogs_dir.parent / "rnd" / "ide-harian")
    roots.extend([
        Path.home() / "Projects/src/higround-rnd/rnd/ide-harian",
        Path.home() / "Projects/higround-rnd/rnd/ide-harian",
    ])
    for rdir in roots:
        if not rdir.is_dir():
            continue
        files = sorted(rdir.glob("radar-*.md"), reverse=True)
        if not files:
            files = sorted(rdir.glob("20*.md"), reverse=True)
        if files:
            f = files[0]
            lines = [ln.strip() for ln in f.read_text(encoding="utf-8", errors="replace").splitlines() if ln.strip()]
            headings = [ln for ln in lines if ln.startswith("#") or ln.startswith("- **")][:12]
            return f.name, "\n".join(headings) if headings else "\n".join(lines[:10])
    return None, ""


def load_purchasing_source(path: Path) -> tuple[str, list[dict[str, Any]]]:
    """Load Purchasing Form from .xlsx, .json (list of rows), or .csv."""
    suf = path.suffix.lower()
    if suf == ".xlsx":
        sheet_name, rows = read_xlsx_sheet_rows(path)
        return sheet_name, parse_purchasing_rows(rows)
    if suf == ".json":
        rows = json.loads(path.read_text(encoding="utf-8"))
        return path.name, parse_purchasing_rows(rows)
    with open(path, encoding="utf-8-sig", newline="") as f:
        rows = list(csv.reader(f))
    return path.name, parse_purchasing_rows(rows)


def pull_purchasing_via_gdrive(sheet_id: str, dest_xlsx: Path) -> Path:
    """Export Purchasing Form spreadsheet via connected `gdrive` CLI (readonly)."""
    subprocess.run(
        ["gdrive", "readonly", "export", sheet_id, str(dest_xlsx), "--format", "xlsx"],
        check=True,
        capture_output=True,
        text=True,
    )
    return dest_xlsx


def render_weekly_brief(
    *,
    purchasing_audit: dict[str, Any] | None,
    purchasing_tab: str | None,
    drift_report: dict[str, Any] | None,
    cogs_health: dict[str, Any] | None,
    radar_file: str | None,
    radar_excerpt: str,
    generated_at: dt.datetime | None = None,
) -> str:
    now = generated_at or dt.datetime.now()
    lines = [
        f"# Higround Weekly Ops & Margin Brief — {now.strftime('%d %b %Y')}",
        "",
    ]

    # 1. Purchasing Form Weekly Summary & Early Perlu Review
    lines.append("## 1. Belanja & Early Warning 'Perlu Review' (7 Hari Terakhir)")
    if purchasing_audit:
        wow = f" ({purchasing_audit['wow_pct']:+.1f}% WoW)" if purchasing_audit.get("wow_pct") is not None else ""
        lines.append(
            f"- Sumber: `{purchasing_tab or 'Purchasing Form'}` (s.d. **{purchasing_audit['as_of']}**)"
        )
        lines.append(
            f"- Total pengajuan ({purchasing_audit['days']}H): **{_fmt_rp(purchasing_audit['total_rp'])}** "
            f"dari **{purchasing_audit['count']}** form{wow}"
        )
        if purchasing_audit["by_kategori"]:
            kat_str = ", ".join(f"{k}: {_fmt_rp(v)}" for k, v in purchasing_audit["by_kategori"].items())
            lines.append(f"- Breakdown kategori: {kat_str}")
        if purchasing_audit["top_vendors"]:
            tv = ", ".join(f"{v['vendor']} ({_fmt_rp(v['total_rp'])})" for v in purchasing_audit["top_vendors"][:4])
            lines.append(f"- Top vendor: {tv}")
        flags = purchasing_audit.get("perlu_review") or []
        if flags:
            lines.append(f"- **⚠️ Perlu Review Segera ({len(flags)} item):**")
            for fl in flags[:10]:
                lines.append(
                    f"  - `{fl['date']}` · **{fl['vendor'] or '(kosong)'}** ({fl['pengaju']}) "
                    f"{_fmt_rp(fl['nominal'])} → {'; '.join(fl['reasons'])}"
                )
        else:
            lines.append("- ✅ Tidak ada anomali 'Perlu Review' minggu ini.")
    else:
        lines.append("- *(Data Purchasing Form belum diberikan — jalankan dengan `--purchasing` atau `--pull-drive`)*")
    lines.append("")

    # 2. Ingredient Price-Drift & Menu Margin Impact
    lines.append("## 2. Price-Drift Bahan Baku & Dampak HPP Menu")
    if drift_report and drift_report["alerts_up"]:
        for d in drift_report["alerts_up"][:8]:
            lines.append(
                f"- 🔺 **{d['ingredient']}** naik **+{d['drift_pct']:.1f}%** "
                f"({_fmt_rp(d['old_unit_price'])} → {_fmt_rp(d['new_unit_price'])}/unit)"
            )
            for m in d["impacted_menus"][:5]:
                mc = f" · COGS {m['old_cogs_pct']:.1f}% → **{m['new_cogs_pct']:.1f}%**" if m["new_cogs_pct"] is not None else ""
                lines.append(f"  - `{m['menu']}`: HPP +{_fmt_rp(m['delta_hpp_rp'])}{mc}")
    elif drift_report:
        lines.append(f"- ✅ Tidak ada bahan baku naik ≥ {drift_report['threshold_pct']:.0f}% dari harga yang dibandingkan.")
    else:
        lines.append("- *(Snapshot COGS belum ditemukan — berikan `--cogs-dir`)*")
    lines.append("")

    # 3. COGS Sheet Health Audit
    lines.append("## 3. Kesehatan Sheet COGS ('Menu Recipe and Cost')")
    if cogs_health:
        anoms = cogs_health.get("unit_anomalies") or []
        broken = cogs_health.get("broken_menus") or []
        high = cogs_health.get("high_cogs_menus") or []
        if anoms:
            lines.append(f"- 🚨 **Bug Satuan COGS ({len(anoms)} resep):**")
            for a in anoms[:5]:
                lines.append(
                    f"  - `{a['recipe']}` → bahan `{a['ingredient']}` ({a['qty']} {a['unit']} × {_fmt_rp(a['unit_price'])} = **{_fmt_rp(a['line_total'])}**) — {a['hint']}"
                )
        if broken:
            names = ", ".join(f"`{b['name']}` ({b['raw_cogs']})" for b in broken[:8])
            more = f" (+{len(broken) - 8} lagi)" if len(broken) > 8 else ""
            lines.append(f"- ⚠️ **Menu jualan tanpa COGS valid / rumus error ({len(broken)} menu):** {names}{more}")
        if high:
            lines.append(f"- 📉 **Menu COGS melewati target ({len(high)} menu):**")
            for h in high[:6]:
                lines.append(
                    f"  - `{h['name']}` ({h['section']}): COGS **{h['cogs_pct']:.1f}%** (target ≤ {h['target_pct']:.0f}%, HPP {_fmt_rp(h['cogs'])} / jual {_fmt_rp(h['harga_jual'])})"
                )
        if not (anoms or broken or high):
            lines.append("- ✅ Semua rumus dan target COGS% sehat.")
    else:
        lines.append("- *(Audit COGS dilewati — `--cogs-dir` tidak tersedia)*")
    lines.append("")

    # 4. R&D Viral Radar
    lines.append("## 4. R&D Viral F&B Radar")
    if radar_file:
        lines.append(f"- Terbaru: `{radar_file}`")
        for ln in radar_excerpt.splitlines()[:8]:
            lines.append(f"  {ln}")
    else:
        lines.append("- *(Belum ada file `radar-*.md` di `higround-rnd/rnd/ide-harian/`)*")
    lines.append("")
    return "\n".join(lines)


def send_telegram(text: str, token: str, chat_id: str) -> None:
    payload = json.dumps({"chat_id": chat_id, "text": text[:4000]}).encode("utf-8")
    req = urllib.request.Request(
        f"https://api.telegram.org/bot{token}/sendMessage",
        data=payload,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=15) as resp:
        resp.read()


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Higround Monday Morning Weekly Ops & Margin Brief")
    ap.add_argument("--cogs-dir", type=Path, default=None, help="Folder berisi cogs-*.csv (default: auto-detect higround-rnd/sumber-google)")
    ap.add_argument("--new-bahan-csv", type=Path, default=None, help="CSV harga bahan terbaru untuk dibandingkan dengan baseline")
    ap.add_argument("--purchasing", type=Path, default=None, help="File Purchasing Form (.xlsx/.csv/.json)")
    ap.add_argument("--pull-drive", action="store_true", help="Tarik Purchasing Form terbaru lewat gdrive CLI (butuh --ids atau HIGROUND_PURCHASING_SHEET_ID)")
    ap.add_argument("--ids", type=Path, default=Path(__file__).resolve().parent / "data" / "ids.json", help="Path ke finance/data/ids.json")
    ap.add_argument("--days", type=int, default=7, help="Rentang hari audit Purchasing Form (default: 7)")
    ap.add_argument("--threshold", type=float, default=8.0, help="Ambang alert kenaikan harga bahan %% (default: 8.0)")
    ap.add_argument("--out", type=Path, default=None, help="Simpan output Markdown ke file")
    ap.add_argument("--telegram", action="store_true", help="Kirim ringkasan ke Telegram (TG_BOT_TOKEN & TG_CHAT_ID)")
    args = ap.parse_args(argv)

    finance_dir = Path(__file__).resolve().parent
    cogs_dir = args.cogs_dir or _find_default_cogs_dir(finance_dir)

    baseline_bahan = {}
    recipes = []
    summary = []
    cogs_health = None
    if cogs_dir and (cogs_dir / "cogs-harga-bahan-baku.csv").is_file():
        baseline_bahan = parse_cogs_bahan(cogs_dir / "cogs-harga-bahan-baku.csv")
        if (cogs_dir / "cogs-menu-and-recipe.csv").is_file():
            recipes = parse_cogs_recipes(cogs_dir / "cogs-menu-and-recipe.csv")
        if (cogs_dir / "cogs-summary-profit-menu.csv").is_file():
            summary = parse_cogs_summary(cogs_dir / "cogs-summary-profit-menu.csv")
        cogs_health = audit_cogs_health(recipes, summary)

    purchasing_items: list[dict[str, Any]] = []
    purchasing_tab: str | None = None
    purchasing_audit: dict[str, Any] | None = None

    purch_path = args.purchasing
    tmp_dir_obj = None
    if args.pull_drive and not purch_path:
        sheet_id = os.environ.get("HIGROUND_PURCHASING_SHEET_ID", "").strip()
        if not sheet_id and args.ids.is_file():
            ids_data = json.loads(args.ids.read_text(encoding="utf-8"))
            sheet_id = str(ids_data.get("purchasing_form_sheet") or "").strip()
        if not sheet_id:
            print("ERROR: --pull-drive butuh HIGROUND_PURCHASING_SHEET_ID atau purchasing_form_sheet di ids.json", file=sys.stderr)
            return 2
        tmp_dir_obj = tempfile.TemporaryDirectory()
        purch_path = pull_purchasing_via_gdrive(sheet_id, Path(tmp_dir_obj.name) / "purchasing_form.xlsx")

    if purch_path and purch_path.is_file():
        purchasing_tab, purchasing_items = load_purchasing_source(purch_path)
        purchasing_audit = audit_purchasing_week(purchasing_items, days=args.days)

    if tmp_dir_obj:
        tmp_dir_obj.cleanup()

    # Build current prices dict from --new-bahan-csv and/or Purchasing Form descriptions
    current_prices: dict[str, float] = {}
    if purchasing_items and baseline_bahan:
        current_prices.update(extract_purchase_unit_prices(purchasing_items, baseline_bahan))
    if args.new_bahan_csv and args.new_bahan_csv.is_file():
        newer = parse_cogs_bahan(args.new_bahan_csv)
        for rec in newer.values():
            current_prices[rec["name"]] = rec["unit_price"]

    drift_report = (
        analyze_price_drift(baseline_bahan, current_prices, recipes, summary, threshold_pct=args.threshold)
        if baseline_bahan
        else None
    )

    radar_file, radar_excerpt = _find_latest_radar(cogs_dir)
    md = render_weekly_brief(
        purchasing_audit=purchasing_audit,
        purchasing_tab=purchasing_tab,
        drift_report=drift_report,
        cogs_health=cogs_health,
        radar_file=radar_file,
        radar_excerpt=radar_excerpt,
    )

    if args.out:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_text(md, encoding="utf-8")
    print(md)

    if args.telegram:
        tok = os.environ.get("TG_BOT_TOKEN", "").strip()
        cid = os.environ.get("TG_CHAT_ID", "").strip()
        if tok and cid:
            send_telegram(md, tok, cid)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
