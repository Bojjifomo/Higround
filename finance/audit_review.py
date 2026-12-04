"""Audit harness for Higround finance: extract 'Perlu review' items, download Drive receipts, and check Invoice Offline.

Usage:
    python3 finance/audit_review.py 2026-12
    python3 finance/audit_review.py 2026-12 --download-nota --check-bon-cash --json
"""
import argparse
import json
import shutil
import subprocess
from pathlib import Path

import hgfin
import sheets

DATA = Path(__file__).resolve().parent / "data"


def extract_review_items(payload):
    """Return {'transaksi': [...], 'mutasi': [...]} with exact 1-indexed sheet row numbers."""
    trx_review = []
    mut_review = []
    for item in payload.get("write") or []:
        rng = item.get("range", "")
        vals = item.get("values") or []
        if rng.startswith("Transaksi!A5:"):
            for idx, r in enumerate(vals, 5):
                if len(r) >= 8 and r[7] == hgfin.RV:
                    bukti = r[10] if len(r) > 10 else ""
                    trx_review.append({
                        "tab": "Transaksi",
                        "row": idx,
                        "tanggal": r[0],
                        "tgl_nota": r[1],
                        "pengaju": r[2],
                        "vendor": r[3],
                        "item": r[4],
                        "nominal": r[5],
                        "kategori": r[6],
                        "status": r[7],
                        "catatan": r[8] if len(r) > 8 else "",
                        "ref": r[9] if len(r) > 9 else "",
                        "bukti": bukti,
                        "drive_file_id": hgfin.extract_drive_file_id(bukti),
                        "tercatat_bca": r[12] if len(r) > 12 else "",
                    })
        elif rng.startswith("'Mutasi BCA'!A5:") or rng.startswith("Mutasi BCA!A5:"):
            for idx, r in enumerate(vals, 5):
                if len(r) >= 7 and r[6] == hgfin.RV:
                    mut_review.append({
                        "tab": "Mutasi BCA",
                        "row": idx,
                        "tanggal": r[0],
                        "keterangan": r[1],
                        "jenis": r[2],
                        "nominal": r[3],
                        "kategori": r[6],
                        "catatan": r[7] if len(r) > 7 else "",
                    })
    return {"transaksi": trx_review, "mutasi": mut_review}


def download_receipts(trx_items, out_dir):
    """Download Drive receipt files for Perlu review items using gdrive CLI."""
    if not shutil.which("gdrive"):
        return []
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    downloaded = []
    for item in trx_items:
        fid = item.get("drive_file_id")
        if not fid:
            continue
        info = subprocess.run(
            ["gdrive", "readonly", "info", fid, "--json"],
            capture_output=True, text=True,
        )
        ext = ""
        if info.returncode == 0 and info.stdout.strip():
            try:
                meta = json.loads(info.stdout)
                name = meta.get("name") or ""
                if "." in name:
                    ext = "." + name.rsplit(".", 1)[1].lower()
            except json.JSONDecodeError:
                pass
        dest = out_dir / f"row_{item['row']}_{fid[:8]}{ext}"
        dl = subprocess.run(
            ["gdrive", "readonly", "download", fid, "--out", str(dest)],
            capture_output=True, text=True,
        )
        if dl.returncode == 0:
            item["local_nota"] = str(dest)
            downloaded.append(str(dest))
    return downloaded


def list_bon_cash_folder(folder_id):
    """List files in Invoice Offline Google Drive folder via gdrive CLI."""
    if not folder_id or not shutil.which("gdrive"):
        return []
    res = subprocess.run(
        ["gdrive", "readonly", "ls", folder_id, "--json"],
        capture_output=True, text=True,
    )
    if res.returncode != 0 or not res.stdout.strip():
        return []
    try:
        return json.loads(res.stdout)
    except json.JSONDecodeError:
        return []


def parse_args(argv=None):
    p = argparse.ArgumentParser(description="Audit item Perlu Review dan unduh bukti nota untuk analisa.")
    p.add_argument("month", help="Bulan laporan dalam format YYYY-MM")
    p.add_argument("--download-nota", action="store_true",
                   help="Unduh file bukti Drive untuk item Perlu Review ke finance/data/<month>/nota_review/")
    p.add_argument("--check-bon-cash", action="store_true",
                   help="Cek daftar file di folder Drive Invoice Offline")
    p.add_argument("--json", dest="as_json", action="store_true",
                   help="Cetak hasil audit dalam format JSON")
    return p.parse_args(argv)


def main(argv=None):
    args = parse_args(argv)
    src = DATA / args.month
    payload_path = src / "payload.json"
    if not payload_path.exists():
        raise FileNotFoundError(f"Payload tidak ditemukan: {payload_path}. Jalankan run_month.py {args.month} dulu.")
    payload = json.loads(payload_path.read_text(encoding="utf-8"))
    review = extract_review_items(payload)

    downloaded = []
    if args.download_nota:
        downloaded = download_receipts(review["transaksi"], src / "nota_review")

    bon_cash = []
    if args.check_bon_cash:
        ids = sheets.load_ids()
        bon_cash = list_bon_cash_folder(ids.get("folder_bon_cash"))

    result = {
        "month": args.month,
        "transaksi_review_count": len(review["transaksi"]),
        "transaksi_review_total": sum(float(x["nominal"] or 0) for x in review["transaksi"]),
        "mutasi_review_count": len(review["mutasi"]),
        "mutasi_review_total": sum(float(x["nominal"] or 0) for x in review["mutasi"]),
        "downloaded_nota": downloaded,
        "bon_cash_files": bon_cash,
        **review,
    }

    if args.as_json:
        print(json.dumps(result, ensure_ascii=False, indent=2))
        return

    print(f"=== AUDIT PERLU REVIEW {args.month} ===")
    print(f"Transaksi perlu review : {result['transaksi_review_count']} baris (Rp{result['transaksi_review_total']:,.0f})")
    for i, x in enumerate(review["transaksi"], 1):
        nota = f" | nota={x.get('local_nota') or x.get('drive_file_id') or '-'}"
        print(f"  {i}. [Transaksi!{x['row']}] {x['tanggal']} | {x['vendor']} | Rp{float(x['nominal']):,.0f} | {x['kategori']} | {x['catatan']}{nota}")
    print(f"Mutasi BCA perlu review: {result['mutasi_review_count']} baris (Rp{result['mutasi_review_total']:,.0f})")
    for i, x in enumerate(review["mutasi"], 1):
        print(f"  {i}. [Mutasi BCA!{x['row']}] {x['tanggal']} | {x['keterangan']} | Rp{float(x['nominal']):,.0f} | {x['catatan']}")
    if args.check_bon_cash:
        print(f"Folder Invoice Offline : {len(bon_cash)} file")
        for f in bon_cash:
            print(f"  - {f.get('name')} ({f.get('id')})")


if __name__ == "__main__":
    main()
