"""Google Sheets access for Higround finance using a service account (gspread).

Credentials and document IDs live in finance/data/ (git-ignored):
  finance/data/google-key.json   Google service account JSON key
  finance/data/ids.json          {"purchasing_form_sheet", "laporan_sheet", "folder_bon_cash"}
"""
import datetime as dt
import json
import re
from pathlib import Path

DATA = Path(__file__).resolve().parent / "data"
KEY_PATH = DATA / "google-key.json"
IDS_PATH = DATA / "ids.json"

BULAN_ID = [
    "", "Januari", "Februari", "Maret", "April", "Mei", "Juni",
    "Juli", "Agustus", "September", "Oktober", "November", "Desember",
]

RINGKASAN_TAB = "Ringkasan Bulanan"
RINGKASAN_HEADER = [
    "Bulan", "Penjualan Bersih", "COGS", "Laba Kotor", "Beban",
    "Laba Sebelum Pajak", "Food Cost %", "Labor %", "Prime Cost %",
]
SHEET_ERRORS = ("#REF!", "#N/A", "#ERROR!", "#VALUE!", "#NAME?", "#DIV/0!", "#NUM!")


def bulan_label(year, month):
    """(2026, 11) -> 'November 2026'."""
    return f"{BULAN_ID[int(month)]} {int(year)}"


def load_ids(path=None):
    p = Path(path) if path else IDS_PATH
    if not p.exists():
        raise FileNotFoundError(
            f"File ID dokumen tidak ditemukan: {p}. "
            "Buat finance/data/ids.json dengan kunci purchasing_form_sheet, laporan_sheet, folder_bon_cash."
        )
    return json.loads(p.read_text(encoding="utf-8"))


def _client(key_path=None):
    try:
        import gspread
    except ImportError as exc:
        raise RuntimeError("Library gspread belum terpasang. Jalankan: pip install gspread") from exc
    p = Path(key_path) if key_path else KEY_PATH
    if not p.exists():
        raise FileNotFoundError(
            f"Kunci service account tidak ditemukan: {p}. "
            "Simpan file JSON service account di finance/data/google-key.json."
        )
    return gspread.service_account(filename=str(p))


def baca_form(ids, key_path=None):
    """Ambil 'Form Responses 2'!A:AI (header ikut) sebagai list of lists."""
    gc = _client(key_path)
    sh = gc.open_by_key(ids["purchasing_form_sheet"])
    res = sh.values_get("'Form Responses 2'!A:AI")
    return res.get("values", [])


def tulis_payload(ids, payload, key_path=None):
    """Kosongkan range di clear lalu tulis semua item di write dengan USER_ENTERED."""
    gc = _client(key_path)
    sh = gc.open_by_key(ids["laporan_sheet"])
    clear_ranges = payload.get("clear") or []
    if clear_ranges:
        sh.values_batch_clear(body={"ranges": clear_ranges})
    writes = payload.get("write") or []
    if writes:
        data = [{"range": item["range"], "values": item["values"]} for item in writes]
        sh.values_batch_update(body={"valueInputOption": "USER_ENTERED", "data": data})


def arsip_bulan_lalu(ids, label, key_path=None):
    """Duplikat tab Laba Rugi dan Transaksi menjadi LR <label> dan Trx <label>, lalu paste values."""
    gc = _client(key_path)
    sh = gc.open_by_key(ids["laporan_sheet"])
    existing = {ws.title for ws in sh.worksheets()}
    created = []
    requests = []
    for src_name, dst_name in (("Laba Rugi", f"LR {label}"), ("Transaksi", f"Trx {label}")):
        if dst_name in existing:
            continue
        src_ws = sh.worksheet(src_name)
        new_ws = sh.duplicate_sheet(
            src_ws.id,
            insert_sheet_index=len(existing) + len(created),
            new_sheet_name=dst_name,
        )
        grid = {
            "sheetId": new_ws.id,
            "startRowIndex": 0,
            "endRowIndex": new_ws.row_count,
            "startColumnIndex": 0,
            "endColumnIndex": new_ws.col_count,
        }
        requests.append({
            "copyPaste": {
                "source": grid,
                "destination": grid,
                "pasteType": "PASTE_VALUES",
            }
        })
        created.append(dst_name)
    if requests:
        sh.batch_update({"requests": requests})
    return created


def _parse_sheet_date(val):
    """Parse tanggal dari Asumsi!B5 (serial Google Sheets atau string tanggal) -> (year, month) / None."""
    if val is None or val == "":
        return None
    if isinstance(val, (int, float)):
        # Google Sheets / Excel epoch: 1899-12-30
        d = dt.date(1899, 12, 30) + dt.timedelta(days=int(val))
        return (d.year, d.month)
    s = str(val).strip()
    for fmt in ("%Y-%m-%d", "%d/%m/%Y", "%m/%d/%Y", "%d-%m-%Y"):
        try:
            d = dt.datetime.strptime(s, fmt)
            return (d.year, d.month)
        except ValueError:
            pass
    m = re.search(r"(20\d\d)-(\d{1,2})", s)
    if m:
        return (int(m.group(1)), int(m.group(2)))
    return None


def periode_sheet_saat_ini(ids, key_path=None):
    """Baca Asumsi!B5 untuk mengetahui (year, month) yang sedang aktif di sheet laporan."""
    gc = _client(key_path)
    sh = gc.open_by_key(ids["laporan_sheet"])
    res = sh.values_get("Asumsi!B5", params={"valueRenderOption": "UNFORMATTED_VALUE"})
    vals = res.get("values") or []
    if not vals or not vals[0]:
        return None
    return _parse_sheet_date(vals[0][0])


def _as_number(val):
    if isinstance(val, (int, float)) and not isinstance(val, bool):
        return float(val)
    return None


def parse_laba_rugi_rows(rows):
    """Ekstrak metrik utama, baris Selisih, dan error rumus dari isi tab Laba Rugi (A1:C70)."""
    errors = []
    selisih = []
    by_label = []
    for r_idx, row in enumerate(rows, 1):
        for c_idx, cell in enumerate(row):
            if isinstance(cell, str) and any(err in cell.upper() for err in SHEET_ERRORS):
                errors.append((r_idx, c_idx + 1, cell))
        if not row:
            continue
        label_raw = str(row[0] or "").strip()
        if not label_raw:
            continue
        label = re.sub(r"\s+", " ", label_raw).lower()
        val_b = _as_number(row[1]) if len(row) > 1 else None
        val_c = _as_number(row[2]) if len(row) > 2 else None
        val = val_b if val_b is not None else val_c
        if "selisih" in label and "harus 0" in label:
            selisih.append((label_raw, val if val is not None else 0.0))
        by_label.append((label, val_b, val_c, val))

    def find_first(predicates):
        for pred in predicates:
            for label, val_b, val_c, val in by_label:
                if val is not None and pred(label):
                    return val
        return None

    penjualan_bersih = find_first([
        lambda l: l == "penjualan bersih" or l == "total penjualan bersih",
        lambda l: "penjualan bersih" in l and "%" not in l,
    ]) or 0.0

    cogs = find_first([
        lambda l: l in ("total cogs", "cogs", "total hpp", "hpp"),
        lambda l: ("total cogs" in l or "total hpp" in l) and "%" not in l,
    ])
    if cogs is None:
        cogs = sum(val for label, _, _, val in by_label if val is not None and label.startswith("cogs -"))

    laba_kotor = find_first([
        lambda l: l == "laba kotor",
        lambda l: "laba kotor" in l and "%" not in l and "margin" not in l,
    ])
    if laba_kotor is None:
        laba_kotor = penjualan_bersih - cogs

    laba_sebelum_pajak = find_first([
        lambda l: l in ("laba sebelum pajak", "laba bersih sebelum pajak"),
        lambda l: "laba sebelum pajak" in l and "%" not in l,
    ])

    beban = find_first([
        lambda l: l in ("total beban", "total beban operasional", "total biaya operasional", "beban operasional"),
        lambda l: ("total beban" in l or "total biaya" in l) and "%" not in l,
    ])
    if beban is None and laba_sebelum_pajak is not None:
        beban = laba_kotor - laba_sebelum_pajak
    beban = beban or 0.0
    if laba_sebelum_pajak is None:
        laba_sebelum_pajak = laba_kotor - beban

    food_cost_pct = find_first([
        lambda l: "food cost" in l,
    ])
    if food_cost_pct is None:
        food_cost_pct = (cogs / penjualan_bersih) if penjualan_bersih else 0.0

    labor_pct = find_first([
        lambda l: "labor" in l and ("%" in l or "cost" in l or l == "labor"),
    ])
    if labor_pct is None:
        labor_total = sum(
            val for label, _, _, val in by_label
            if val is not None and "%" not in label and (
                label.startswith("gaji") or "estimasi gaji" in label or "cadangan thr" in label
            )
        )
        labor_pct = (labor_total / penjualan_bersih) if penjualan_bersih else 0.0

    prime_cost_pct = find_first([
        lambda l: "prime cost" in l,
    ])
    if prime_cost_pct is None:
        prime_cost_pct = food_cost_pct + labor_pct

    return {
        "penjualan_bersih": penjualan_bersih,
        "cogs": cogs,
        "laba_kotor": laba_kotor,
        "beban": beban,
        "laba_sebelum_pajak": laba_sebelum_pajak,
        "food_cost_pct": food_cost_pct,
        "labor_pct": labor_pct,
        "prime_cost_pct": prime_cost_pct,
        "selisih": selisih,
        "errors": errors,
    }


def _format_ringkasan_tab(sh, ws):
    """Set bold header, format angka Rp (kolom B-F), dan persen (kolom G-I)."""
    sh.batch_update({
        "requests": [
            {
                "repeatCell": {
                    "range": {
                        "sheetId": ws.id,
                        "startRowIndex": 0,
                        "endRowIndex": 1,
                        "startColumnIndex": 0,
                        "endColumnIndex": len(RINGKASAN_HEADER),
                    },
                    "cell": {"userEnteredFormat": {"textFormat": {"bold": True}}},
                    "fields": "userEnteredFormat.textFormat.bold",
                }
            },
            {
                "repeatCell": {
                    "range": {
                        "sheetId": ws.id,
                        "startRowIndex": 1,
                        "endRowIndex": ws.row_count,
                        "startColumnIndex": 1,
                        "endColumnIndex": 6,
                    },
                    "cell": {"userEnteredFormat": {"numberFormat": {"type": "NUMBER", "pattern": "#,##0"}}},
                    "fields": "userEnteredFormat.numberFormat",
                }
            },
            {
                "repeatCell": {
                    "range": {
                        "sheetId": ws.id,
                        "startRowIndex": 1,
                        "endRowIndex": ws.row_count,
                        "startColumnIndex": 6,
                        "endColumnIndex": 9,
                    },
                    "cell": {"userEnteredFormat": {"numberFormat": {"type": "PERCENT", "pattern": "0.0%"}}},
                    "fields": "userEnteredFormat.numberFormat",
                }
            },
        ]
    })


def tulis_ringkasan_bulanan(ids, month, key_path=None):
    """Baca hasil Laba Rugi lalu tambah/perbarui baris bulan ini di tab 'Ringkasan Bulanan'."""
    year, mon = map(int, month.split("-"))
    label = bulan_label(year, mon)

    gc = _client(key_path)
    sh = gc.open_by_key(ids["laporan_sheet"])

    lr_res = sh.values_get("'Laba Rugi'!A1:C70", params={"valueRenderOption": "UNFORMATTED_VALUE"})
    summary = parse_laba_rugi_rows(lr_res.get("values") or [])

    existing_tabs = {ws.title: ws for ws in sh.worksheets()}
    created_tab = False
    if RINGKASAN_TAB in existing_tabs:
        ws = existing_tabs[RINGKASAN_TAB]
    else:
        ws = sh.add_worksheet(title=RINGKASAN_TAB, rows=100, cols=len(RINGKASAN_HEADER))
        created_tab = True

    col_a = (sh.values_get(f"'{RINGKASAN_TAB}'!A1:A100").get("values") or [])
    if created_tab or not col_a:
        sh.values_batch_update(body={
            "valueInputOption": "USER_ENTERED",
            "data": [{"range": f"'{RINGKASAN_TAB}'!A1:I1", "values": [RINGKASAN_HEADER]}],
        })
        _format_ringkasan_tab(sh, ws)
        col_a = [[RINGKASAN_HEADER[0]]]

    target_row = None
    for idx, r in enumerate(col_a[1:], 2):
        cell = str(r[0]).strip() if r else ""
        if cell in (label, month):
            target_row = idx
            break
    if target_row is None:
        target_row = max(len(col_a) + 1, 2)

    row_values = [
        label,
        summary["penjualan_bersih"],
        summary["cogs"],
        summary["laba_kotor"],
        summary["beban"],
        summary["laba_sebelum_pajak"],
        summary["food_cost_pct"],
        summary["labor_pct"],
        summary["prime_cost_pct"],
    ]
    sh.values_batch_update(body={
        "valueInputOption": "USER_ENTERED",
        "data": [{"range": f"'{RINGKASAN_TAB}'!A{target_row}:I{target_row}", "values": [row_values]}],
    })
    summary["label"] = label
    summary["row_index"] = target_row
    return summary
