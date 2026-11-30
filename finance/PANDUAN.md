# Panduan laporan laba rugi Higround

Baca ini kalau lupa. Versi teknis untuk Claude ada di `README.md`.

## Gambaran besar

```
SELAMA BULAN JALAN          AWAL BULAN BERIKUTNYA (lu, ±15 menit)         CLAUDE                       LU
Staf isi Purchasing Form ─► Download mutasi BCA + LunaPOS ─► upload ke ─► baca form + foto nota,  ─► review tab
(1 halaman, wajib foto)     Claude, bilang "jalankan laporan <bulan>"     cocokkan ke BCA, tulis       "Perlu Review"
                                                                         ke Google Sheet laporan      → laporan final
```

Yang **tidak bisa otomatis**: mutasi BCA dan LunaPOS harus lu download sendiri (dua-duanya tidak punya akses otomatis).

## Dokumen penting (simpan linknya di catatan HP)

| Nama | Gunanya |
|---|---|
| Purchasing Form (link isi) | Dibagikan ke staf untuk semua pengeluaran |
| Spreadsheet "Purchasing Form" | Tempat jawaban form masuk |
| Sheet "Laporan Laba Rugi" | Hasil laporan. Ini yang lu buka |
| Folder "Invoice Offline" | Cadangan bon cash (sebaiknya bon cash tetap lewat form) |
| Repo GitHub `Bojjifomo/Higround` | Script laporan (folder `finance/`) |

Link-nya sengaja tidak ditulis di GitHub. Waktu buka sesi Claude baru, tempel ketiga link Google (form, sheet laporan, folder bon cash).

## Selama bulan berjalan (staf)

- **Semua pengeluaran lewat Purchasing Form**: belanja bahan, gaji, listrik, renovasi, bon cash.
- 1 pengajuan = 1 vendor. Wajib upload foto/PDF nota.
- Pilih kategori:
  - **COGS**: bahan baku makanan & minuman, packaging
  - **Biaya variabel**: gaji harian/part-time, lembur, gas, sabun/tisu, servis kecil, marketing, event
  - **Biaya tetap**: gaji karyawan, sewa, listrik, air, internet, IPL, BPJS
  - **Aset / renovasi**: renovasi, beli alat/mesin, furnitur
- Sudah dibayar pakai uang cash? Kosongkan kolom rekening.

## Awal bulan berikutnya (lu)

1. **Download mutasi BCA** 1 bulan penuh, format CSV.
2. **Download LunaPOS "Ringkasan Penjualan"** 1 bulan penuh, format PDF (bukan yang per produk, bukan "Penjualan" yang ratusan halaman).
3. **Buka chat Claude**, upload dua file itu, lalu ketik:
   > jalankan laporan Desember 2026

   Kalau sesi baru: pilih repo **Higround** waktu membuka sesi, lalu tempel 3 link Google tadi.
4. **Tunggu Claude selesai.** Claude akan melaporkan laba sementara dan jumlah item yang perlu direview.
5. **Buka sheet laporan → tab "Perlu Review".** Untuk tiap baris, buka tab **Transaksi**, cari barisnya, pilih **Kategori** yang benar dan ubah **Status** jadi **OK**. Baris hilang dari Perlu Review dan angkanya masuk laba rugi.
6. **Cek tab Laba Rugi paling bawah**: dua baris "Selisih (harus 0)" harus berisi `-`.

Selesai. Laporan bulan itu final.

## Cek sendiri di laptop (opsional)

Pertama kali saja (sudah pernah dilakukan, folder `~/Higround` sudah ada):

```bash
cd ~ && git clone https://github.com/Bojjifomo/Higround.git
```

Tiap bulan:

```bash
cd ~/Higround && git pull
```

```bash
mkdir -p finance/data/2026-12
```

Copy file ke folder itu. Nama file yang ada spasinya diapit tanda kutip. Contoh:

```bash
cp ~/Downloads/ANDREASK9731_xxxxxxxxx.CSV finance/data/2026-12/bca.csv
```

```bash
cp ~/Downloads/"Ringkasan Penjualan.pdf" finance/data/2026-12/luna.pdf
```

Jawaban form: buka spreadsheet Purchasing Form → tab jawaban form → File → Download → CSV, lalu:

```bash
cp ~/Downloads/*Form*.csv finance/data/2026-12/form.csv
```

Jalankan:

```bash
cd finance && python3 run_month.py 2026-12
```

Baris `Cek: ... = 0` artinya semua uang keluar di BCA cocok dengan pengajuan form. Ini **hanya pengecekan**; Google Sheet tetap diupdate oleh Claude.

Lupa nama file di Downloads? Cari dengan:

```bash
find ~/Downloads -maxdepth 1 -iname "*enjualan*" -o -maxdepth 1 -iname "*ANDREASK*"
```

## Kalau ada masalah

| Masalah | Artinya | Solusi |
|---|---|---|
| `No such file or directory` | Lokasi atau nama file salah | Cari dulu dengan perintah `find` di atas. Biasanya file ada di `~/Downloads` |
| Nama file ada spasi | Terminal memotong nama | Apit nama file dengan tanda kutip, atau drag file dari Finder ke Terminal |
| `Cek: ... = <bukan 0>` | Ada transfer BCA yang tidak cocok dengan form | Kirim hasilnya ke Claude |
| `PERHATIAN: metode/tipe LunaPOS baru` | LunaPOS punya metode bayar baru | Kirim ke Claude untuk ditambahkan |
| `fatal: destination path 'Higround' already exists` | Repo sudah pernah di-clone | Abaikan, lanjut `cd ~/Higround` |

## Aturan yang dipakai di laporan

- **Bulan dihitung dari tanggal pengisian form**, bukan tanggal nota.
- **PB1 bukan pendapatan**: uang titipan pajak, disisihkan untuk disetor.
- **Sewa** Rp75 jt/tahun dibagi rata per bulan. **Cadangan THR** 1/12 gaji per bulan.
- **Renovasi dan alat** tidak jadi biaya sekaligus; dicicil per bulan sesuai umur pakai (penyusutan).
- **Cicilan utang** tidak masuk laba rugi.
- **Komisi GoFood/Grab/Shopee** diestimasi 20% (bisa diubah di tab Asumsi).
- Masuk **Perlu Review** kalau: kategori tidak jelas, tanpa bukti di atas Rp500 rb, transfer BCA tanpa pengajuan, atau uang masuk di luar penjualan.
