# Handoff Context — Higround Run Club (Full Snapshot per 30 Nov 2026)

Dokumen ini merangkum 100% konteks, keputusan desain, arsitektur, aturan repo publik, integrasi Strava/Intervals, dan status live deploy hingga **Fase A–K + Strava Direct + Upload `.FIT`/`.GPX`** agar akun Antigravity khusus Higround bisa langsung melanjutkan pengembangan tanpa kehilangan konteks.

---

## 1. Visi Produk & Referensi yang Disepakati

### A. Visual & Rasa Game
- **Kairosoft** (feel cozy, hidup, animasi chibi halus, SFX retro crispy)
- **WorkAdventure / Gather.town** (dunia pixel 2D custom, member online kelihatan di peta, klik karakter langsung buka profil)
- **Habitica** (RPG pixel yang mengubah kebiasaan nyata jadi XP, party quest, modal level-up)
- **SnowHex Pixel Character Maker** (layout character creator: preview tengah dengan pose, palet warna, tab kategori + zoomed preview grid)
- **Akurasi Ruko Asli**: layout lantai 1 & lantai 2 mengacu pada foto ruko Higround Harapan Indah di `run-club/reference/photos/`.

### B. Referensi Game Loop & Integrasi Kafe
- **NIKELAND**: event dunia aktif saat member benar-benar olahraga.
- **Chipotle Burrito Builder & Starbucks Rewards**: quest/tier di game berujung hadiah/voucher kafe yang bisa ditukar di kasir atau giveaway.
- **Pokémon GO × McDonald's Indonesia**: bonus check-in QR di lokasi ruko fisik (Event + Daily Coffee Check-in QR).
- **Zombies, Run!**: akumulasi lari komunitas meng-upgrade prop dekorasi ruko (lampu string, balon maskot, piala emas).
- **Pikmin Bloom**: jejak visual langkah kaki di peta setelah lari.
- **Zwift**: dunia terlihat hidup saat orang aktif.
- **Runaddicts**: format event lokal & papan klub mingguan Indonesia.

### C. Stack Motion, Audio, 3D & Realtime
1. **Tone.js (`lib/audio/sfx.ts`)**: SFX retro 8-bit (`pop`, `select`, `dice`, `cheer`, `cashier`, `starDing`, `levelUp`) + ding timer Yoga (+ Screen Wake Lock API). BGM utama menggunakan embed playlist resmi Higround di Spotify.
2. **`@react-spring/web` (`components/SpringUI.tsx`)**: fisika pegas (`SpringPop`, `SpringBounce`, `AnimatedNumber`, `LevelUpModal`).
3. **Blender 2:1 Orthographic Pixel Studio (`run-club/tools/blender_higround_studio.py`)**: mendukung native Blender 4.x `bpy` dan `--standalone` pure-Python 3D ortho rasterizer (`public/assets/world/blender/`).
4. **Remotion (`remotion/RunStoryVideo.tsx`, `app/share/`)**: studio preview & export IG Story 9:16 (PNG 1080×1920, Transparent Sticker Overlay, dan WebM) termasuk Share per Run + deteksi Run Buddy.
5. **PWA + Supabase Realtime (`components/PwaAndTelemetry.tsx`, `lib/realtime/worldRealtime.ts`)**: manifest, service worker, multiplayer realtime presence & telemetry error reporting.

---

## 2. Status Terkini Kodebase (`main`)

Branch utama repo: **`main`** *(sebelumnya `claude/lucid-meitner-sectkx`)*.  
App Next.js berada di: **`run-club/apps/web`**.

### Fitur yang Sudah Dibangun & Live
- **v1–v3 (Fondasi Pixel World, Diorama & Audio/Motion)**:
  - Pipeline aset `run-club/tools/build_world_assets.py` (66 shaded sprites CC0 `PtDesigns` + `intellikat` + landmark & maskot Higround).
  - Onboarding flow: `/login` → `/onboarding` → `/onboarding/connect` → `/create` → `/world`.
- **Fase A–D (Mobile UX, Character Creator v2, Profil v2 & Gameplay `/world`)**:
  - Nickname-only onboarding (tanpa input username; auto-generate unique `handle`; anti simbol/emoji).
  - Online-only presence di `/world` (`/api/world/presence`), HUD mobile portrait bebas tumpang tindih, touch-pan peta HP, player auto-focus, Virtual Gamepad + auto-walk fallback, Leaderboard KM + medali unik Top 1–3 di atas kepala, Menu Higround (`config/cafe_menu.json`), link Google Maps Review, Yoga Quest lock sementara.
  - Character Creator v2 (`36×48` smooth sprites, 10 ekspresi termasuk mata sipit & wajah lucu/negatif, 5 atasan, 3 bawahan, 6 sepatu unik, alignment topi + topeng, 3 aksesori).
  - Profil v2: tracking Jalan Kaki (`Walk`), tanpa elevasi & tanpa riwayat XP, KM/minggu, Heatmap 31 Hari, PB Badges (`1K`, `5K`, `10K`, `21K`, `42K`, `50K`), pemisahan Run vs Yoga Badge, Run Buddy detection, Share Story per Run.
- **Fase E–K (AI Coach, Komunitas, Kafe Loyalty, Admin CRM & Minigame)**:
  - MMORPG World Chat + profanity filter Bahasa Indonesia (`lib/chat/`), always-visible minimized Mini-Chat.
  - AI Running Coach Gemini (`lib/ai/coach.ts`, `/api/coach`) dengan fallback lokal otomatis.
  - Daily Coffee Check-in QR (`/coffee-checkin`), 5-Stamp Free Coffee & Anti-Screenshot Kasir Voucher Redemption (`/api/rewards/redeem`), Giveaway Free Drinks via Resend (`lib/email/resend.ts`), Admin Mission Control (`/admin`) + LunaPOS CSV Sync + live broadcast.
  - Anti-freeze mobile Canvas renderer, zero-scroll iPhone UX, in-world Profile Modal popup, walk-through door/stairs floor portals, profile bio + Instagram link, in-world Feedback/Guestbook Booth, interactive tables/dance emotes, dan Yoga Rhythm Arrow Minigame.
- **Integrasi Jam Lengkap — Strava Direct + Upload `.FIT`/`.GPX` + Intervals.icu (30 Nov 2026)**:
  - **Strava Direct OAuth + Auto-Refresh + Webhook** (`lib/providers/strava.ts`, `/api/strava/connect`, `/callback`, `/webhook`, migration `20261130000000_strava_provider.sql`): khusus mendukung **G-SHOCK GBD-H2000 (CASIO WATCHES)**, Apple Watch, Huawei, Amazfit, Samsung, Xiaomi, dll tanpa terblokir aturan perantara Intervals.icu.
  - **Upload `.FIT` / `.GPX` Manual** (`lib/providers/file-import.ts`, `FileUploadForm.tsx`): parser pure-TypeScript zero-dependency dengan idempotency hash (`file:<sha256-16>`), mendukung GPX & binary FIT (termasuk `302 = CASIO G-SHOCK`).
  - **Auto-sync multi-provider**: `syncIfStale` (tiap ≥15 menit saat buka `/world` atau Profil), `/api/cron/sync`, dan `/api/admin/sync-all` otomatis menyinkronkan baik Intervals.icu maupun Strava Direct.
  - **Kepatuhan Strava API**: badge *"Powered by Strava"* tampil di UI, manual Strava runs (`manual: true`) diblokir anti-cheat, dan `/api/coach` otomatis memakai coach lokal (tidak pernah mengirim data `STRAVA_DIRECT` ke Gemini).

### Baseline Verifikasi Terakhir (Commit `8569156`)
- `npm test`: **166 passed | 1 skipped (167)** (18 test files termasuk PGlite Postgres SQL migrations, RLS, Strava OAuth/refresh/webhook, GPX + binary FIT parser, CRM, chat, coach, coffee).
- `npm run typecheck`: 0 errors.
- `npm run lint`: 0 warnings/errors.
- `npm run build`: clean production build (`next build`).

---

## 3. Aturan Wajib & Batasan Penting

1. **Repo ini PUBLIC (`Bojjifomo/Higround`)**:
   - **JANGAN PERNAH** commit atau push aset vendor non-redistributable (`run-club/assets/vendor/` — Cryovex, Kabukidanshi, dotplays). Folder tersebut sengaja di-gitignore. Lihat `run-club/ASSET_LICENSES.md`.
   - **JANGAN PERNAH** commit `.env.local`, API key, client secret, database URL, atau data pribadi (email pribadi, IP internal).
   - Hanya aset berlisensi **CC0** (`PtDesigns`, `intellikat`) dan aset original Higround yang boleh masuk repo.
2. **Jangan sentuh folder di luar `run-club/`** (misalnya `finance/`) kecuali diminta eksplisit.
3. **Kepatuhan Strava API Agreement**:
   - Jangan pernah kirim aktivitas dengan `source === "STRAVA_DIRECT"` ke model AI/ML eksternal (seperti Gemini).
   - Pertahankan label *"Powered by Strava"* pada UI koneksi Strava.
   - Akun Strava Standard Tier mulai dari 1 atlet → self-upgrade instan ke **10 atlet** → submit Strava Developer Program Review Form saat mendekati 10 atlet untuk naik hingga 9.999 atlet.
4. **Kompatibilitas Supabase**:
   - Migrasi SQL saat ini (semua sudah dijalankan di Supabase produksi):
     1. `20261124000000_init.sql`
     2. `20261125000000_app_store.sql`
     3. `20261130000000_strava_provider.sql`
   - Perubahan pada `profiles.avatar` JSONB harus tetap opsional & backward-compatible dengan `normalizeAvatar()`. Jika menambah tabel/kolom baru, buat file SQL migration baru di `run-club/supabase/migrations/` dan infokan user untuk menjalankannya di Supabase SQL Editor.

---

## 4. Infrastruktur & Cara Deploy di Mac Mini

- **Host produksi**: Mac mini (running Next.js di port `3000`, diekspos lewat Tailscale Funnel HTTPS).
- **Folder produksi di Mac mini**: `~/higround-runclub-web/run-club/apps/web` (branch `main`).
- **Process manager**: **PM2** dengan nama app **`runclub`** (auto-start via launchd).
  - *Catatan*: Jangan suruh user menjalankan `npm run start` manual karena port `3000` sudah dipegang PM2 `runclub`.
- **Command update standar di Mac mini setelah push ke GitHub**:
  ```bash
  ~/higround-runclub-web/run-club/ops/deploy-macmini.sh
  ```
  *(atau manual: `cd ~/higround-runclub-web && git pull origin main && cd run-club/apps/web && npm ci && npm run build && pm2 restart runclub --update-env`)*
- **Daily cron sync & healthcheck (`launchd`)**: lihat `run-club/ops/README.md` (`./run-club/ops/install-launchd.sh` memasang daily sync 00:05 WIB + healthcheck 15 menit).
- **Env produksi**: `.env.local` sudah terpasang di Mac mini (Supabase, `NEXT_PUBLIC_SITE_URL`, Intervals.icu, dan Strava Direct OAuth).

---

## 5. Panduan Mulai Sesi di Akun Antigravity Khusus Higround

- Baca `run-club/CLAUDE.md`, `run-club/HANDOFF_CONTEXT.md` (file ini), `run-club/REVISI_ROADMAP_V4.md`, dan `run-club/SPEC.md`.
- Gunakan gaya komunikasi Bahasa Indonesia santai ("gue/lu"), ringkas, langsung ke poin, dan jujur soal trade-off teknis.
- Setiap selesai perubahan kode: jalankan `npm test && npm run typecheck && npm run lint && npm run build`, pastikan tidak ada secret/vendor assets yang ikut ter-stage, push ke `main`, lalu berikan 1 baris command update Mac mini ke user.
