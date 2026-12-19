#!/usr/bin/env bash
# Higround Run Club — 1-command production deploy on Mac mini (branch: main, PM2 app: runclub)
set -euo pipefail

REPO_DIR="${HIGROUND_REPO_DIR:-$HOME/higround-runclub-web}"
WEB_DIR="$REPO_DIR/run-club/apps/web"
BRANCH="${HIGROUND_BRANCH:-main}"
PM2_APP="${HIGROUND_PM2_APP:-runclub}"
LOCAL_URL="${HIGROUND_LOCAL_URL:-http://127.0.0.1:3000}"

export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.nvm/versions/node/$(ls "$HOME/.nvm/versions/node" 2>/dev/null | tail -n 1)/bin:$PATH"

echo "==> [1/4] Sync repo ($REPO_DIR, branch $BRANCH)..."
cd "$REPO_DIR"
git fetch origin "$BRANCH"
git checkout "$BRANCH"
git pull --ff-only origin "$BRANCH"

echo "==> [2/4] Install dependencies & build Next.js..."
cd "$WEB_DIR"
npm ci
npm run build

echo "==> [3/4] Restart PM2 app ($PM2_APP)..."
if pm2 describe "$PM2_APP" >/dev/null 2>&1; then
  pm2 restart "$PM2_APP" --update-env
else
  pm2 start npm --name "$PM2_APP" -- start
fi
pm2 save >/dev/null 2>&1 || true

echo "==> [4/4] Verify local HTTP health ($LOCAL_URL)..."
for i in $(seq 1 15); do
  code="$(curl -sS -o /dev/null -w '%{http_code}' --max-time 5 "$LOCAL_URL/" || echo "000")"
  if [[ "$code" =~ ^[23][0-9][0-9]$ ]]; then
    echo "✅ Deploy sukses! $PM2_APP aktif di $LOCAL_URL (HTTP $code)"
    exit 0
  fi
  sleep 2
done

echo "❌ Healthcheck gagal setelah deploy (HTTP terakhir: ${code:-000}). Cek: pm2 logs $PM2_APP --lines 50" >&2
exit 1
