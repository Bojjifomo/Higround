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
    assert a0.month == "2026-11" and not a0.form_online and not a0.tulis
    a1 = run_month.parse_args(["2026-12", "--form-online", "--tulis"])
    assert a1.month == "2026-12" and a1.form_online and a1.tulis


if __name__ == "__main__":
    test_baca_form()
    test_tulis_payload()
    test_arsip_bulan_lalu_and_idempotency()
    test_periode_sheet_saat_ini()
    test_parse_laba_rugi_rows()
    test_tulis_ringkasan_bulanan_creates_and_updates()
    test_cli_flags()
    print("OK: sheets, arsip, ringkasan bulanan, CLI flags")
