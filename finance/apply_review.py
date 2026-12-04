"""Safely apply owner-approved 'Perlu review' decisions to the Higround P&L Google Sheet.

Validates every category against finance/config.json before touching the sheet,
updates only the narrow target cells (Transaksi!G{row}:H{row} or 'Mutasi BCA'!G{row}),
and refreshes Ringkasan Bulanan + final P&L verification.

Decision JSON format:
[
  {"tab": "Transaksi", "row": 12, "kategori": "COGS - Bahan Makanan", "status": "OK"},
  {"tab": "Mutasi BCA", "row": 8, "kategori": "Pendapatan kelas yoga"}
]

Usage:
    python3 finance/apply_review.py 2026-12 --decisions /tmp/decisions.json
    python3 finance/apply_review.py 2026-12 --decisions /tmp/decisions.json --dry-run
"""
import argparse
import json
from pathlib import Path

import hgfin
import sheets

VALID_KATEGORI = set(hgfin.CFG["kategori"])
VALID_STATUS = {hgfin.OK, hgfin.RV}
VALID_MUTASI_KATEGORI = {
    "Setoran QRIS",
    "Setoran QRIS (penjualan bulan lain)",
    "Setoran EDC debit",
    "Setoran kartu kredit",
    "Setoran ShopeePay/ShopeeFood",
    "Setoran GoFood",
    "Setoran OVO/Visionet (GrabFood?)",
    "Pendapatan kelas yoga",
    "Biaya bank",
    "Bayar pengajuan bulan lalu",
    "Pengeluaran (lihat Transaksi)",
    "Modal / setoran pemilik",
    "Perlu review",
}


def build_updates(decisions):
    """Validate decisions and convert to narrow cell update payloads."""
    updates = []
    errors = []
    for idx, d in enumerate(decisions, 1):
        tab = str(d.get("tab", "Transaksi")).strip()
        row = d.get("row")
        if not isinstance(row, int) or row < 5:
            errors.append(f"Item #{idx}: row tidak valid ({row!r}, harus integer >= 5).")
            continue
        kat = str(d.get("kategori", "")).strip()
        if tab == "Transaksi":
            status = str(d.get("status", hgfin.OK)).strip()
            if kat not in VALID_KATEGORI:
                errors.append(f"Item #{idx} (Transaksi!{row}): kategori {kat!r} tidak ada di config.json.")
                continue
            if status not in VALID_STATUS:
                errors.append(f"Item #{idx} (Transaksi!{row}): status {status!r} harus 'OK' atau 'Perlu review'.")
                continue
            updates.append({"range": f"Transaksi!G{row}:H{row}", "values": [[kat, status]]})
            if "catatan" in d and d["catatan"] is not None:
                updates.append({"range": f"Transaksi!I{row}", "values": [[str(d["catatan"])]]})
        elif tab in ("Mutasi BCA", "'Mutasi BCA'"):
            if not kat:
                errors.append(f"Item #{idx} (Mutasi BCA!{row}): kategori kosong.")
                continue
            updates.append({"range": f"'Mutasi BCA'!G{row}", "values": [[kat]]})
            if "catatan" in d and d["catatan"] is not None:
                updates.append({"range": f"'Mutasi BCA'!H{row}", "values": [[str(d["catatan"])]]})
        else:
            errors.append(f"Item #{idx}: tab {tab!r} tidak didukung (harus 'Transaksi' atau 'Mutasi BCA').")
    if errors:
        raise ValueError("Validasi keputusan gagal:\n  - " + "\n  - ".join(errors))
    return updates


def parse_args(argv=None):
    p = argparse.ArgumentParser(description="Terapkan keputusan Perlu Review ke sheet laporan dengan validasi ketat.")
    p.add_argument("month", help="Bulan laporan dalam format YYYY-MM")
    p.add_argument("--decisions", required=True, help="Path file JSON berisi daftar keputusan review")
    p.add_argument("--backend", choices=("auto", "gspread", "cli"), default="auto")
    p.add_argument("--dry-run", action="store_true", help="Validasi & tampilkan perubahan tanpa menulis ke sheet")
    return p.parse_args(argv)


def main(argv=None):
    args = parse_args(argv)
    decisions = json.loads(Path(args.decisions).read_text(encoding="utf-8"))
    updates = build_updates(decisions)
    if args.dry_run:
        print(f"DRY-RUN OK: {len(updates)} sel valid untuk diperbarui:")
        for u in updates:
            print(f"  {u['range']} -> {u['values']}")
        return
    ids = sheets.load_ids()
    backend = sheets.resolve_backend(args.backend)
    sheets.update_cells(ids, updates, backend=backend)
    summary = sheets.tulis_ringkasan_bulanan(ids, args.month, backend=backend)
    print(f"Berhasil update {len(updates)} range ({backend}). Ringkasan Bulanan baris {summary['row_index']} ({summary['label']}):")
    print(f"  Penjualan bersih   : Rp{summary['penjualan_bersih']:,.0f}")
    print(f"  COGS               : Rp{summary['cogs']:,.0f} ({summary['food_cost_pct']*100:.1f}%)")
    print(f"  Laba kotor         : Rp{summary['laba_kotor']:,.0f}")
    print(f"  Beban operasional  : Rp{summary['beban']:,.0f}")
    print(f"  Laba sebelum pajak : Rp{summary['laba_sebelum_pajak']:,.0f}")
    for lbl, val in summary["selisih"]:
        print(f"  {lbl}: {val:,.0f}")
    if summary["errors"]:
        print("PERHATIAN: ada error rumus di Laba Rugi:", summary["errors"])


if __name__ == "__main__":
    main()
