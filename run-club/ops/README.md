# Higround Run Club — Mac Mini Production Ops

Folder ini berisi script operasional produksi di Mac mini (PM2 `runclub` + Tailscale Funnel) supaya daily sync Strava/Intervals jalan otomatis (pengganti Vercel Cron) dan app auto-heal kalau sempat crash.

## Setup 1 Kali di Mac Mini

Pastikan repo sudah di branch `main`:

```bash
cd ~/higround-runclub-web
git fetch origin main && git checkout main && git pull origin main
chmod +x run-club/ops/*.sh
./run-club/ops/install-launchd.sh
```

Script ini memasang 2 job `launchd` di `~/Library/LaunchAgents/`:
1. **`com.higround.runclub.sync`** — jalan tiap hari jam **00:05 WIB**, memanggil `GET http://127.0.0.1:3000/api/cron/sync` memakai `CRON_SECRET` dari `run-club/apps/web/.env.local`.
2. **`com.higround.runclub.healthcheck`** — jalan tiap **15 menit**, mengecek lokal (`127.0.0.1:3000`) + publik (`NEXT_PUBLIC_SITE_URL` Tailscale Funnel). Kalau lokal down, otomatis `pm2 restart runclub`.

> **Opsional notifikasi Telegram:** tambahkan `TG_BOT_TOKEN` dan `TG_CHAT_ID` di `run-club/apps/web/.env.local` kalau mau langsung dapat ping Telegram saat sync gagal atau server auto-restart.

## Pemakaian Sehari-hari

```bash
# Deploy update terbaru dari branch main (pull + npm ci + build + pm2 restart + healthcheck)
~/higround-runclub-web/run-club/ops/deploy-macmini.sh

# Cek status job launchd & 5 baris log terakhir
~/higround-runclub-web/run-club/ops/install-launchd.sh --status

# Tes manual sync / healthcheck sekarang
~/higround-runclub-web/run-club/ops/cron-sync.sh
~/higround-runclub-web/run-club/ops/healthcheck.sh

# Copot job launchd kalau suatu saat pindah server
~/higround-runclub-web/run-club/ops/install-launchd.sh --uninstall
```

## Lokasi Log
- `~/Library/Logs/higround-runclub-sync.log`
- `~/Library/Logs/higround-runclub-health.log`
