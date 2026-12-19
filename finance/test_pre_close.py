"""Offline unit tests for finance/pre_close.py."""
from __future__ import annotations

import datetime as dt
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import pre_close


HEADER = [
    "Timestamp", "Nama pengaju", "Cabang", "Jenis pengajuan", "Tanggal nota", "Kategori", "Vendor / toko", "Nama vendor lain",
    "Rincian barang / jasa", "Nominal total (Rp)", "Cara bayar", "Rekening tujuan", "Catatan (opsional)", "Nama karyawan",
    "Periode gaji", "Gaji pokok (Rp)", "Lembur / tunjangan / bonus (Rp)", "Potongan (Rp)", "BPJS yang ditanggung toko (Rp)",
    "Total transfer (Rp)", "Hari kerja", "Rekening tujuan", "Jenis", "Tanggal nota / tagihan", "Vendor", "Barang / pekerjaan apa",
    "Nominal (Rp)", "Kalau cicilan", "Perkiraan umur pakai", "Cara bayar", "Rekening tujuan", "Catatan (opsional)",
    "Upload Invoice/Photo", "Upload Slip Gaji", "Upload Invoice",
]


def make_row(**kw):
    r = [""] * 35
    for k, v in kw.items():
        r[int(k[1:])] = v
    return r


class TestPreClose(unittest.TestCase):
    def test_default_closing_month_january_rolls_back_year(self):
        self.assertEqual(pre_close.default_closing_month(dt.date(2027, 1, 1)), "2026-12")
        self.assertEqual(pre_close.default_closing_month(dt.date(2026, 12, 1)), "2026-11")

    def test_analyze_pre_close_flags_missing_salary_missing_receipt_and_bon_cash(self):
        rows = [
            HEADER,
            make_row(
                c0="12/05/2026 10:00:00",
                c1="Budi",
                c3="Belanja / biaya operasional",
                c4="12/05/2026",
                c5="Bahan makanan (daging, roti, ...)",
                c6="Toko Daging",
                c8="Beef patty 10kg",
                c9="1200000",
                c10="Transfer langsung ke vendor",
                c32="",  # missing receipt > 500k -> should flag!
            ),
            make_row(
                c0="12/06/2026 11:00:00",
                c1="Sari",
                c3="Belanja / biaya operasional",
                c4="12/06/2026",
                c5="Bahan minuman (kopi, susu, ...)",
                c6="Roastery X",
                c8="Beans 5kg",
                c9="750000",
                c10="Transfer langsung ke vendor",
                c32="https://drive.google.com/open?id=abc123456789",
            ),
        ]
        bon_files = [
            {"id": "f1", "name": "bon_gas_2026-12-10.jpg", "modifiedTime": "2026-12-10T05:00:00Z"},
            {"id": "f2", "name": "bon_nov.jpg", "modifiedTime": "2026-11-20T05:00:00Z"},
        ]
        rep = pre_close.analyze_pre_close(rows, "2026-12", bon_cash_files=bon_files)
        self.assertEqual(rep["total_rows"], 2)
        self.assertEqual(rep["gaji_count"], 0)
        self.assertEqual(rep["no_receipt_count"], 1)
        self.assertEqual(rep["review_count"], 1)
        self.assertEqual(len(rep["bon_cash_month_files"]), 1)
        self.assertFalse(rep["ready"])
        md = pre_close.render_markdown(rep)
        self.assertIn("BELUM ADA", md)
        self.assertIn("Ritual Export 10 Menit", md)
        self.assertIn("LunaPOS Data Member / Loyalty", md)

    def test_analyze_pre_close_ready_when_clean_with_salary(self):
        rows = [
            HEADER,
            make_row(
                c0="12/28/2026 09:00:00",
                c1="Andreas",
                c3="Gaji karyawan",
                c13="Karyawan A",
                c14="Desember 2026",
                c15="18500000",
                c19="18500000",
                c33="https://drive.google.com/open?id=slip123456",
            ),
            make_row(
                c0="12/15/2026 14:00:00",
                c1="Budi",
                c3="Belanja / biaya operasional",
                c4="12/15/2026",
                c5="Bahan minuman (kopi, susu, ...)",
                c6="Supplier Susu",
                c8="Fresh milk",
                c9="850000",
                c10="Transfer langsung ke vendor",
                c32="https://drive.google.com/open?id=xyz987654321",
            ),
        ]
        rep = pre_close.analyze_pre_close(rows, "2026-12", bon_cash_files=[])
        self.assertTrue(rep["ready"])
        self.assertEqual(rep["gaji_count"], 1)
        self.assertEqual(rep["gaji_total"], 18500000.0)
        self.assertEqual(rep["review_count"], 0)

    def test_analyze_pre_close_supports_form_v3_simplified(self):
        v3_rows = [
            ["Timestamp", "Nama pengaju", "Kategori", "Nominal (Rp)", "Rekening tujuan", "Catatan (opsional)", "Upload File"],
            ["12/1/2026 14:15:08", "Wilnardo", "COGS (bahan baku makanan & minuman, packaging)", "186480", "Sukanda", "Oatmilk", "https://drive.google.com/open?id=abc"],
            ["12/2/2026 09:00:00", "Wilnardo", "Biaya variabel (gas, tisu, ...)", "750000", "Toko X", "Servis AC", ""],
            ["12/3/2026 10:00:00", "Sari", "COGS (bahan baku)", "50000", "", "Es batu cash", ""],
        ]
        rep = pre_close.analyze_pre_close(v3_rows, "2026-12", bon_cash_files=[])
        self.assertEqual(rep["total_rows"], 3)
        self.assertEqual(rep["kas_form_count"], 1)
        self.assertEqual(rep["no_receipt_count"], 1)
        self.assertEqual(rep["by_kategori"]["COGS - Bahan Minuman"], 236480.0)
        self.assertEqual(rep["by_kategori"]["Maintenance & Perbaikan"], 750000.0)


if __name__ == "__main__":
    unittest.main()
