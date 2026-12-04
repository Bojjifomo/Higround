"""Unit tests for finance/sheets.py and run_month.py CLI flags (mocked gspread, no real credentials)."""
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import run_month
import sheets


def _fake_ws(title, ws_id, rows=100, cols=15):
    return SimpleNamespace(title=title, id=ws_id, row_count=rows, col_count=cols)


def test_baca_form():
    sh = MagicMock()
    sh.values_get.return_value = {"values": [["Timestamp", "Nama"], ["12/2/2026", "Wilnardo"]]}
    gc = MagicMock()
    gc.open_by_key.return_value = sh
    ids = {"purchasing_form_sheet": "FORM_ID", "laporan_sheet": "LAP_ID"}

    with patch.object(sheets, "_client", return_value=gc):
        rows = sheets.baca_form(ids)

    gc.open_by_key.assert_called_once_with("FORM_ID")
    sh.values_get.assert_called_once_with("'Form Responses 2'!A:AI")
    assert rows == [["Timestamp", "Nama"], ["12/2/2026", "Wilnardo"]]


def test_tulis_payload():
    sh = MagicMock()
    gc = MagicMock()
    gc.open_by_key.return_value = sh
    ids = {"laporan_sheet": "LAP_ID"}
    payload = {
        "clear": ["Transaksi!A5:M1000", "'Mutasi BCA'!A5:I1000"],
        "write": [
            {"range": "Asumsi!B5:B6", "values": [["2026-11-01"], ["2026-11-23"]]},
            {"range": "Asumsi!B15", "values": [["=SUM(E48:E200)"]]},
        ],
    }

    with patch.object(sheets, "_client", return_value=gc):
        sheets.tulis_payload(ids, payload)

    sh.values_batch_clear.assert_called_once_with(body={"ranges": payload["clear"]})
    sh.values_batch_update.assert_called_once_with(
        body={"valueInputOption": "USER_ENTERED", "data": payload["write"]}
    )


def test_arsip_bulan_lalu_and_idempotency():
    ws_lr = _fake_ws("Laba Rugi", 1, rows=60, cols=10)
    ws_trx = _fake_ws("Transaksi", 2, rows=600, cols=13)
    sh = MagicMock()
    sh.worksheets.return_value = [ws_lr, ws_trx]
    sh.worksheet.side_effect = lambda name: {"Laba Rugi": ws_lr, "Transaksi": ws_trx}[name]
    sh.duplicate_sheet.side_effect = [
        _fake_ws("LR November 2026", 101, rows=60, cols=10),
        _fake_ws("Trx November 2026", 102, rows=600, cols=13),
    ]
    gc = MagicMock()
    gc.open_by_key.return_value = sh
    ids = {"laporan_sheet": "LAP_ID"}

    with patch.object(sheets, "_client", return_value=gc):
        created = sheets.arsip_bulan_lalu(ids, "November 2026")

    assert created == ["LR November 2026", "Trx November 2026"]
    assert sh.duplicate_sheet.call_count == 2
    reqs = sh.batch_update.call_args[0][0]["requests"]
    assert len(reqs) == 2
    assert all(r["copyPaste"]["pasteType"] == "PASTE_VALUES" for r in reqs)

    # Second call when archive tabs already exist should skip both
    sh.reset_mock()
    sh.worksheets.return_value = [
        ws_lr, ws_trx, _fake_ws("LR November 2026", 101), _fake_ws("Trx November 2026", 102)
    ]
    with patch.object(sheets, "_client", return_value=gc):
        created_again = sheets.arsip_bulan_lalu(ids, "November 2026")
    assert created_again == []
    sh.duplicate_sheet.assert_not_called()
    sh.batch_update.assert_not_called()


def test_periode_sheet_saat_ini():
    assert sheets._parse_sheet_date("2026-11-01") == (2026, 11)
    assert sheets._parse_sheet_date("01/11/2026") == (2026, 11)
    # 2026-11-01 is 46327 days after 1899-12-30
    assert sheets._parse_sheet_date(46327) == (2026, 11)
    assert sheets._parse_sheet_date("") is None


def test_parse_laba_rugi_rows():
    rows = [
        ["Laporan Laba Rugi"],
        ["Penjualan bersih", 100000000],
        ["COGS - Bahan Makanan", 20000000],
        ["COGS - Bahan Minuman", 10000000],
        ["Total COGS", 30000000],
        ["Laba Kotor", 70000000],
        ["Gaji & Tunjangan", 18000000],
        ["Cadangan THR", 1500000],
        ["Total Beban", 48727735],
        ["Laba Sebelum Pajak", 21272265],
        ["Selisih cek 1 (harus 0)", 0],
        ["Selisih cek 2 (harus 0)", 0],
    ]
    res = sheets.parse_laba_rugi_rows(rows)
    assert res["penjualan_bersih"] == 100000000
    assert res["cogs"] == 30000000
    assert res["laba_kotor"] == 70000000
    assert res["beban"] == 48727735
    assert res["laba_sebelum_pajak"] == 21272265
    assert abs(res["food_cost_pct"] - 0.30) < 1e-9
    assert abs(res["labor_pct"] - 0.195) < 1e-9
    assert abs(res["prime_cost_pct"] - 0.495) < 1e-9
    assert res["selisih"] == [("Selisih cek 1 (harus 0)", 0.0), ("Selisih cek 2 (harus 0)", 0.0)]
    assert res["errors"] == []


def test_tulis_ringkasan_bulanan_creates_and_updates():
    lr_rows = [
        ["Penjualan bersih", 100000000],
        ["Total COGS", 30000000],
        ["Laba Kotor", 70000000],
        ["Gaji & Tunjangan", 20000000],
        ["Total Beban", 48727735],
        ["Laba Sebelum Pajak", 21272265],
        ["Selisih A (harus 0)", 0],
    ]
    ws_ring = _fake_ws("Ringkasan Bulanan", 99, rows=100, cols=9)
    sh = MagicMock()
    sh.worksheets.return_value = [_fake_ws("Laba Rugi", 1)]
    sh.add_worksheet.return_value = ws_ring
    sh.values_get.side_effect = [
        {"values": lr_rows},
        {"values": []},
    ]
    gc = MagicMock()
    gc.open_by_key.return_value = sh
    ids = {"laporan_sheet": "LAP_ID"}

    with patch.object(sheets, "_client", return_value=gc):
        s1 = sheets.tulis_ringkasan_bulanan(ids, "2026-11")

    assert s1["label"] == "November 2026"
    assert s1["row_index"] == 2
    assert s1["laba_sebelum_pajak"] == 21272265
    sh.add_worksheet.assert_called_once()
    last_write = sh.values_batch_update.call_args_list[-1][1]["body"]["data"][0]
    assert last_write["range"] == "'Ringkasan Bulanan'!A2:I2"
    assert last_write["values"][0][0] == "November 2026"

    # Re-running same month updates row 2 in place instead of appending row 3
    sh.reset_mock()
    sh.worksheets.return_value = [_fake_ws("Laba Rugi", 1), ws_ring]
    sh.values_get.side_effect = [
        {"values": lr_rows},
        {"values": [["Bulan"], ["November 2026"]]},
    ]
    with patch.object(sheets, "_client", return_value=gc):
        s2 = sheets.tulis_ringkasan_bulanan(ids, "2026-11")
    assert s2["row_index"] == 2
    sh.add_worksheet.assert_not_called()


def test_cli_flags():
    a0 = run_month.parse_args(["2026-11"])
    assert a0.month == "2026-11" and not a0.form_online and not a0.tulis and a0.backend == "auto"
    a1 = run_month.parse_args(["2026-12", "--form-online", "--tulis", "--backend", "cli"])
    assert a1.month == "2026-12" and a1.form_online and a1.tulis and a1.backend == "cli"


def test_formatted_number_parsing_and_env_ids():
    import os
    assert sheets._as_number("Rp65,783,017") == 65783017.0
    assert sheets._as_number("(Rp2,881,300)") == -2881300.0
    assert sheets._as_number("-") == 0.0
    assert abs(sheets._as_number("26.7%") - 0.267) < 1e-9
    assert abs(sheets._as_number("54,4%") - 0.544) < 1e-9
    assert sheets._as_number("Teks biasa") is None

    with patch.dict(os.environ, {"HG_LAPORAN_SHEET_ID": "ENV_LAP", "HG_FORM_SHEET_ID": "ENV_FORM"}, clear=False):
        ids = sheets.load_ids(path="/nonexistent/ids.json")
        assert ids["laporan_sheet"] == "ENV_LAP" and ids["purchasing_form_sheet"] == "ENV_FORM"


def test_cli_backend_operations():
    ids = {"purchasing_form_sheet": "FORM_ID", "laporan_sheet": "LAP_ID"}
    with patch.object(sheets, "_cli_run", return_value=[["Timestamp"], ["12/1/2026"]]) as mock_cli:
        rows = sheets.baca_form(ids, backend="cli")
        assert rows == [["Timestamp"], ["12/1/2026"]]
        mock_cli.assert_called_once()

    with patch.object(sheets, "_cli_run", return_value=[["01/11/2026"]]):
        assert sheets.periode_sheet_saat_ini(ids, backend="cli") == (2026, 11)

    with patch.object(sheets, "_cli_run", return_value="") as mock_cli:
        sheets.tulis_payload(ids, {"clear": ["Transaksi!A5:M1000"], "write": [{"range": "Asumsi!B8", "values": [[30]]}]}, backend="cli")
        assert mock_cli.call_args[0][0][:3] == ["mutate", "batch", "LAP_ID"]


def test_hgfin_accuracy_fixes():
    import datetime as dt
    import hgfin

    # 1) rupiah() 1-digit and 2-digit decimals
    assert hgfin.rupiah("432600.5") == 432600.0
    assert hgfin.rupiah("25000,0") == 25000.0
    assert hgfin.rupiah("432.600,00") == 432600.0
    assert hgfin.rupiah("Rp 1.250.000,-") == 1250000.0

    # 2) extract_drive_file_id()
    assert hgfin.extract_drive_file_id('=HYPERLINK("https://drive.google.com/open?id=1AbCdEfGhIjKlMnOpQr","Buka bukti")') == "1AbCdEfGhIjKlMnOpQr"
    assert hgfin.extract_drive_file_id("https://drive.google.com/file/d/1XyZ9876543210AbCd/view") == "1XyZ9876543210AbCd"

    # 3) parse_luna_text() with negative Total Penyesuaian and no Void block
    sample_luna = """
    Periode: 01/12/2026 - 31/12/2026
    Total Penjualan         Rp. 50.000.000,00
    Total Diskon            Rp. 1.000.000,00
    Total Service           Rp. 0,00
    Total Pajak             Rp. 4.900.000,00
    Total Penyesuaian       -Rp. 15.000,00
    TOTAL                   Rp. 53.885.000,00
    Jumlah Invoice          700
    Ringkasan Berdasarkan Tipe Penjualan
    Normal                  Rp. 53.885.000,00
    TOTAL                   Rp. 53.885.000,00
    Ringkasan Berdasarkan Pembayaran
    Cash                    Rp. 3.885.000,00
    EDC                     Rp. 50.000.000,00
    TOTAL                   Rp. 53.885.000,00
    """
    luna = hgfin.parse_luna_text(sample_luna)
    assert luna["penyesuaian"] == -15000.0
    assert luna["void"] == 0.0
    assert luna["penjualan"] - luna["diskon"] + luna["pajak"] + luna["penyesuaian"] == luna["total"]

    # 4) pure gaji reconciliation (BPJS ignored, matches exact transfer in BCA with Cek = 0)
    g1 = {"ts": dt.datetime(2026, 12, 28, 10, 0), "tgl_nota": None, "pengaju": "Noriva", "vendor": "Karyawan A",
          "item": "Gaji Desember 2026 (26)", "nominal": 2400000.0, "kategori": "Gaji & Tunjangan", "cara": "Transfer",
          "rek": "", "catatan": "", "bukti": "", "periode": (2026, 12), "jenis": "gaji", "transfer": 2400000.0}
    g2 = {"ts": dt.datetime(2026, 12, 28, 10, 5), "tgl_nota": None, "pengaju": "Noriva", "vendor": "Karyawan B",
          "item": "Gaji Desember 2026 (26)", "nominal": 3000000.0, "kategori": "Gaji & Tunjangan", "cara": "Transfer",
          "rek": "", "catatan": "", "bukti": "", "periode": (2026, 12), "jenis": "gaji", "transfer": 3000000.0}
    items = [g1, g2]
    bca = [
        {"date": dt.datetime(2026, 12, 28), "desc": "TRSF KARYAWAN A", "typ": "DB", "amt": 2400000.0, "bruto": 2400000.0, "mdr": 0, "kat": "Pengeluaran (lihat Transaksi)", "note": ""},
        {"date": dt.datetime(2026, 12, 28), "desc": "TRSF KARYAWAN B", "typ": "DB", "amt": 3000000.0, "bruto": 3000000.0, "mdr": 0, "kat": "Pengeluaran (lihat Transaksi)", "note": ""},
    ]
    hgfin.reconcile(items, bca, 2026, 12)
    assert len(items) == 2
    assert all(i["bca"] is not None for i in items)
    assert sum(i["nominal"] for i in items) == 5400000.0

    # 5) duplicate form submission detection
    dup_rows = [
        {"ts": dt.datetime(2026, 12, 5, 9, 0), "vendor": "Toko Kopi", "nominal": 500000.0, "jenis": "belanja", "kategori": "COGS - Bahan Minuman", "bukti": "x"},
        {"ts": dt.datetime(2026, 12, 5, 9, 10), "vendor": "toko kopi", "nominal": 500000.0, "jenis": "belanja", "kategori": "COGS - Bahan Minuman", "bukti": "x"},
    ]
    hgfin.detect_duplicates(dup_rows)
    assert not dup_rows[0].get("duplikat") and dup_rows[1].get("duplikat")
    hgfin.flag(dup_rows[1], 2026, 12)
    assert dup_rows[1]["status"] == "Perlu review" and "duplikat" in dup_rows[1]["catatan"].lower()


def test_audit_and_apply_review():
    import audit_review
    import apply_review

    payload = {
        "write": [
            {"range": "Transaksi!A5:M6", "values": [
                ["2026-12-01", "2026-12-01", "Noriva", "Vendor A", "Item A", 100000, "COGS - Bahan Makanan", "OK", "", "Ref 1", "", "", "Ya"],
                ["2026-12-02", "2026-12-02", "Noriva", "Vendor B", "Item B", 750000, "Belum dikategorikan", "Perlu review", "Kategori belum jelas.", "Ref 2", '=HYPERLINK("https://drive.google.com/open?id=1AbCdEfGhIjKlMnOp","Buka bukti")', "", "Ya"],
            ]},
            {"range": "'Mutasi BCA'!A5:I5", "values": [
                ["2026-12-03", "TRSF CR RANDOM", "CR", 500000, 500000, 0, "Perlu review", "Uang masuk di luar POS.", ""],
            ]},
        ]
    }
    rev = audit_review.extract_review_items(payload)
    assert len(rev["transaksi"]) == 1 and rev["transaksi"][0]["row"] == 6
    assert rev["transaksi"][0]["drive_file_id"] == "1AbCdEfGhIjKlMnOp"
    assert len(rev["mutasi"]) == 1 and rev["mutasi"][0]["row"] == 5

    updates = apply_review.build_updates([
        {"tab": "Transaksi", "row": 6, "kategori": "COGS - Bahan Minuman", "status": "OK"},
        {"tab": "Mutasi BCA", "row": 5, "kategori": "Pendapatan kelas yoga"},
    ])
    assert updates == [
        {"range": "Transaksi!G6:H6", "values": [["COGS - Bahan Minuman", "OK"]]},
        {"range": "'Mutasi BCA'!G5", "values": [["Pendapatan kelas yoga"]]},
    ]
    try:
        apply_review.build_updates([{"tab": "Transaksi", "row": 6, "kategori": "Kategori Ngawur", "status": "OK"}])
        assert False, "Should have raised ValueError for invalid category"
    except ValueError as exc:
        assert "tidak ada di config.json" in str(exc)


if __name__ == "__main__":
    test_baca_form()
    test_tulis_payload()
    test_arsip_bulan_lalu_and_idempotency()
    test_periode_sheet_saat_ini()
    test_parse_laba_rugi_rows()
    test_tulis_ringkasan_bulanan_creates_and_updates()
    test_cli_flags()
    test_formatted_number_parsing_and_env_ids()
    test_cli_backend_operations()
    test_hgfin_accuracy_fixes()
    test_audit_and_apply_review()
    print("OK: sheets, cli backend, hgfin fixes, audit_review, apply_review")
