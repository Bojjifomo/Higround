"""Unit tests for Higround price_drift.py and weekly_brief.py."""
from __future__ import annotations

import datetime as dt
from pathlib import Path

from price_drift import (
    analyze_price_drift,
    audit_cogs_health,
    audit_purchasing_week,
    extract_purchase_unit_prices,
    parse_cogs_bahan,
    parse_cogs_recipes,
    parse_cogs_summary,
    parse_id_number,
    parse_purchasing_rows,
)
from weekly_brief import render_weekly_brief


def test_parse_id_number():
    assert parse_id_number("Rp150.000,00") == 150000.0
    assert parse_id_number("1.000") == 1000.0
    assert parse_id_number("260,00") == 260.0
    assert parse_id_number("24,95%") == 24.95
    assert parse_id_number("#N/A") is None
    assert parse_id_number("#DIV/0!") is None


def test_cogs_drift_and_margin_impact(tmp_path: Path):
    bahan_csv = tmp_path / "cogs-harga-bahan-baku.csv"
    bahan_csv.write_text(
        'Bahan Baku Minuman,New Name,Brand,Harga,Berat (Gram),Harga / Gram,Vendor\n'
        'Matcha Powder,Matcha Powder,,"Rp175.000,00",1.000,"Rp175,00",Supplier A\n'
        'Air,Air,,"Rp20.500,00",12.000,"Rp1,71",Galon\n',
        encoding="utf-8",
    )

    recipe_csv = tmp_path / "cogs-menu-and-recipe.csv"
    recipe_csv.write_text(
        'F,,,,,,,,,,,,,,,,\n'
        'Minuman,,,,,,,,,Makanan,,,,,,,\n'
        ',Ice Matcha,,,,,,,,,Saus Smoked Tomato,,,,,,\n'
        ',No.,Items,Berat,Satuan,Harga/Satuan,Total,,,,No.,Items,Berat,Satuan,Harga/Satuan,Total,\n'
        ',1,Matcha Powder,20,Gram,"175,00",3.500,,,,1,Air,100,Gram,"20.500,00",2.050.000,\n'
        ',Grand Total COGS,,,,,8.000,,,,Grand Total COGS,,,,,"2.050.000,00",\n'
        ',Harga Jual,,,,,32.000,,,,Harga Jual,,,,,,\n',
        encoding="utf-8",
    )

    summary_csv = tmp_path / "cogs-summary-profit-menu.csv"
    summary_csv.write_text(
        'No.,Nama Menu,COGS,Harga Jual,Harga Include Tax 10%,Rounding,Profit,Profit (%),COGS (%),Online Order,,,No.,Nama Menu,COGS,Harga Jual,Profit,Profit (%),COGS (%),Online Price,Sales - Komisi,,\n'
        '1,Ice Matcha,"Rp8.000,00","Rp32.000,00","Rp35.200,00","Rp35.000,00","Rp24.000,00",300%,"25,00%","Rp38.400,00",,,1,Korean Chick Burger,#N/A,49.000,#N/A,#N/A,#N/A,57.500,46.000,,\n'
        '2,Manual Brew,"Rp16.440,00","Rp35.000,00","Rp38.500,00","Rp38.000,00","Rp18.560,00",113%,"46,97%","Rp42.000,00",,,,,,,,,,,,,\n',
        encoding="utf-8",
    )

    bahan = parse_cogs_bahan(bahan_csv)
    recipes = parse_cogs_recipes(recipe_csv)
    summary = parse_cogs_summary(summary_csv)

    assert bahan["matcha powder"]["unit_price"] == 175.0
    assert len(recipes) == 2

    # 1. Health audit catches Air unit-price explosion, Korean Chick Burger #N/A, and Manual Brew >38% COGS
    health = audit_cogs_health(recipes, summary)
    assert len(health["unit_anomalies"]) == 1
    assert health["unit_anomalies"][0]["recipe"] == "Saus Smoked Tomato"
    assert any(b["name"] == "Korean Chick Burger" for b in health["broken_menus"])
    assert any(h["name"] == "Manual Brew" for h in health["high_cogs_menus"])

    # 2. Price drift: Matcha Powder jumps +20% (Rp175 -> Rp210/gram) -> Ice Matcha HPP +Rp700
    drift = analyze_price_drift(bahan, {"Matcha Powder": 210.0}, recipes, summary, threshold_pct=8.0)
    assert len(drift["alerts_up"]) == 1
    alert = drift["alerts_up"][0]
    assert alert["drift_pct"] == 20.0
    assert alert["impacted_menus"][0]["menu"] == "Ice Matcha"
    assert alert["impacted_menus"][0]["delta_hpp_rp"] == 700.0
    assert alert["impacted_menus"][0]["old_cogs_pct"] == 25.0
    assert alert["impacted_menus"][0]["new_cogs_pct"] == 27.19


def test_purchasing_form_v3_audit_and_extract_prices(tmp_path: Path):
    rows = [
        ["Timestamp", "Nama pengaju", "Kategori", "Nominal (Rp)", "Rekening tujuan", "Catatan (opsional)", "Upload File"],
        ["2026-12-06 10:00:00", "Wilnardo", "COGS (bahan baku)", "880000", "Boga Group", "Pembayaran sebelumnya salah transfer rekening", "https://drive.google.com/open?id=abc"],
        ["2026-12-06 12:00:00", "Andreas", "COGS (bahan baku)", "138.475", "6.300185124E9", "", "https://drive.google.com/open?id=def"],
        ["2026-12-06 14:00:00", "Wilnardo", "COGS (bahan baku)", "420000", "Supplier Matcha", "Matcha Powder 2kg", "https://drive.google.com/open?id=ghi"],
        ["2026-12-06 15:00:00", "Wilnardo", "Operational", "650000", "Toko Listrik", "Lampu bar", ""],
    ]
    parsed = parse_purchasing_rows(rows)
    assert len(parsed) == 4
    # Decimal typo 138.475 -> corrected to 138475 and flagged
    typo_row = [r for r in parsed if r["pengaju"] == "Andreas"][0]
    assert typo_row["decimal_typo"] is True
    assert typo_row["nominal"] == 138475.0

    audit = audit_purchasing_week(parsed, as_of=dt.datetime(2026, 12, 7), days=7)
    assert audit["count"] == 4
    assert len(audit["perlu_review"]) == 3  # salah transfer, decimal typo + numeric vendor, missing bukti >=500rb

    # Extract Matcha Powder 2kg @ 420.000 -> Rp210/gram
    bahan = {"matcha powder": {"name": "Matcha Powder", "unit_price": 175.0}}
    prices = extract_purchase_unit_prices(parsed, bahan)
    assert prices["Matcha Powder"] == 210.0

    md = render_weekly_brief(
        purchasing_audit=audit,
        purchasing_tab="Form Responses 3",
        drift_report=None,
        cogs_health=None,
        radar_file="radar-2026-12-04.md",
        radar_excerpt="### Dark Opium Tiramisu Cloud",
    )
    assert "Higround Weekly Ops & Margin Brief" in md
    assert "Typo desimal nominal" in md
    assert "Dark Opium Tiramisu Cloud" in md
