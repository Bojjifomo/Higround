# Brief untuk agent (Antigravity)

Repo ini berisi dua proyek: `run-club/` (aplikasi run club) dan `finance/` (laporan laba rugi bulanan Higround Harapan Indah). Brief ini tentang `finance/`.

## Sistem yang sudah jalan

`finance/` membuat laporan laba rugi bulanan dari:

| Sumber | Cara masuk sekarang |
|---|---|
| Purchasing Form v2 (Google Form) → tab `Form Responses 2` di spreadsheet "Purchasing Form" | Dibaca lewat konektor Google milik Claude, atau di-download manual sebagai CSV (`finance/data/YYYY-MM/form_v2.csv`) |
| Mutasi BCA (CSV) | Pemilik download, simpan sebagai `finance/data/YYYY-MM/bca.csv` |
| LunaPOS "Ringkasan Penjualan" (PDF) | Pemilik download, simpan sebagai `finance/data/YYYY-MM/luna.pdf` |

`python3 finance/run_month.py YYYY-MM` mem-parse semua sumber, mencocokkan pengajuan form dengan transfer BCA, menandai item "Perlu review", lalu menulis `finance/data/YYYY-MM/payload.json` berisi `{"clear": [range...], "write": [{"range", "values"}...]}`. Selama ini payload itu ditulis ke Google Sheet laporan oleh Claude lewat konektornya. **Konektor itu tidak tersedia di Antigravity.**

Baca dulu: `finance/README.md` (aturan pencatatan, kontrak tata letak sheet), `finance/PANDUAN.md` (alur pemilik), `finance/hgfin.py`, `finance/run_month.py`.

## Yang perlu dibangun

1. **`finance/sheets.py`**: akses Google Sheets pakai service account (`gspread`).
   - Kredensial: `finance/data/google-key.json`. ID dokumen: `finance/data/ids.json` dengan kunci `purchasing_form_sheet`, `laporan_sheet`, `folder_bon_cash`. Pemilik yang membuat keduanya; jangan pernah di-commit (folder `finance/data/` sudah di-gitignore).
   - `baca_form(ids)`: ambil `'Form Responses 2'!A:AI` (header ikut) sebagai list of lists, format sama dengan hasil `csv.reader`.
   - `tulis_payload(ids, payload)`: `batch_clear` semua range di `clear`, lalu tulis tiap item `write` dengan `value_input_option="USER_ENTERED"` (nilai yang diawali `=` harus jadi rumus, tanggal `YYYY-MM-DD` jadi tanggal).
   - `arsip_bulan_lalu(ids, label)`: sebelum menulis bulan baru, duplikat tab `Laba Rugi` dan `Transaksi` menjadi `LR <Bulan Tahun>` dan `Trx <Bulan Tahun>`, lalu ubah isinya jadi nilai (paste values), supaya satu spreadsheet menyimpan semua bulan.
2. **Opsi di `run_month.py`**: `--form-online` (pakai `baca_form` alih-alih CSV) dan `--tulis` (jalankan arsip lalu `tulis_payload`). Tanpa opsi, perilaku tetap seperti sekarang (hanya membuat payload dan ringkasan).
3. **Tab `Ringkasan Bulanan`** di sheet laporan: satu baris per bulan (penjualan bersih, COGS, laba kotor, beban, laba sebelum pajak, food cost %, labor %, prime cost %), ditambahkan saat `--tulis`.
4. Branch utama repo sudah diganti dari `claude/lucid-meitner-sectkx` menjadi `main`.

## Syarat selesai

- `python3 finance/test_form_v2.py` lulus.
- `python3 finance/run_month.py 2026-11` dengan data November yang ada di laptop pemilik tetap mencetak `Transaksi 78 baris` dan `Cek: ... = 0`.
- Setelah `--tulis` untuk 2026-11, sheet laporan tab Laba Rugi menunjukkan laba sebelum pajak Rp21.272.265 dan dua baris "Selisih (harus 0)" bernilai 0 (data 1–23 Nov, sebelum review).
- Tidak ada file dari `finance/data/` atau kunci service account yang masuk ke git.

## Jangan diubah tanpa izin pemilik

- Posisi sel yang ditulis script (lihat "Kontrak tata letak sheet" di `finance/README.md`). Rumus tab Laba Rugi bergantung padanya.
- Nama kategori di `finance/config.json`. Kolom A tab Laba Rugi harus sama persis.
- Aturan pencatatan (basis bulan pengajuan, PB1 bukan pendapatan, aset disusutkan, cicilan di luar laba rugi).
