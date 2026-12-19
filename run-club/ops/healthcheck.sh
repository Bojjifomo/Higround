#!/usr/bin/env bash
# Higround Run Club — Production Healthcheck & Auto-Heal for Mac mini (PM2 + Tailscale Funnel)
set -euo pipefail

REPO_DIR="${HIGROUND_REPO_DIR:-$HOME/higround-runclub-web}"
ENV_FILE="${HIGROUND_ENV_FILE:-$REPO_DIR/run-club/apps/web/.env.local}"
PM2_APP="${HIGROUND_PM2_APP:-runclub}"
LOCAL_URL="${HIGROUND_LOCAL_URL:-http://127.0.0.1:3000}"
LOG_DIR="${HIGROUND_LOG_DIR:-$HOME/Library/Logs}"
LOG_FILE="$LOG_DIR/higround-runclub-health.log"

export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.nvm/versions/node/$(ls "$HOME/.nvm/versions/node" 2>/dev/null | tail -n 1)/bin:$PATH"

mkdir -p "$LOG_DIR"

timestamp() {
  date '+%Y-%m-%d %H:%M:%S %Z'
}

read_env_var() {
  local key="$1"
  local file="$2"
  [[ -f "$file" ]] || return 0
  grep -E "^[[:space:]]*(export[[:space:]]+)?${key}=" "$file" | tail -n 1 | sed -E "s/^[[:space:]]*(export[[:space:]]+)?${key}=//; s/\r$//; s/^[\"']//; s/[\"']$//" || true
}

send_telegram_alert() {
  local msg="$1"
  local tok="${TG_BOT_TOKEN:-$(read_env_var TG_BOT_TOKEN "$ENV_FILE")}"
  local cid="${TG_CHAT_ID:-$(read_env_var TG_CHAT_ID "$ENV_FILE")}"
  if [[ -n "$tok" && -n "$cid" ]]; then
    curl -sS -X POST "https://api.telegram.org/bot${tok}/sendMessage" \
      -H "Content-Type: application/json" \
      -d "{\"chat_id\":\"${cid}\",\"text\":\"${msg//\"/\\\"}\"}" \
      --max-time 10 >/dev/null 2>&1 || true
  fi
}

trim_log() {
  if [[ -f "$LOG_FILE" ]] && [[ "$(wc -l < "$LOG_FILE")" -gt 3000 ]]; then
    tail -n 1500 "$LOG_FILE" > "${LOG_FILE}.tmp" && mv "${LOG_FILE}.tmp" "$LOG_FILE"
  fi
}

check_http() {
  local url="$1"
  local timeout="${2:-10}"
  curl -sS -o /dev/null -w '%{http_code}' --max-time "$timeout" "$url" || echo "000"
}

SITE_URL="${NEXT_PUBLIC_SITE_URL:-$(read_env_var NEXT_PUBLIC_SITE_URL "$ENV_FILE")}"
LOCAL_CODE="$(check_http "${LOCAL_URL}/" 10)"

if [[ ! "$LOCAL_CODE" =~ ^[23][0-9][0-9]$ ]]; then
  echo "[$(timestamp)] WARN: Local $LOCAL_URL down (HTTP $LOCAL_CODE). Restarting PM2 '$PM2_APP'..." >> "$LOG_FILE"
  if command -v pm2 >/dev/null 2>&1; then
    pm2 restart "$PM2_APP" --update-env >> "$LOG_FILE" 2>&1 || true
  fi
  sleep 6
  RETRY_CODE="$(check_http "${LOCAL_URL}/" 10)"
  if [[ "$RETRY_CODE" =~ ^[23][0-9][0-9]$ ]]; then
    echo "[$(timestamp)] RECOVERED: Local $LOCAL_URL kembali sehat (HTTP $RETRY_CODE) setelah auto-restart PM2." >> "$LOG_FILE"
    send_telegram_alert "♻️ Higround Run Club sempat down (HTTP $LOCAL_CODE), berhasil auto-restart PM2 (HTTP $RETRY_CODE)."
  else
    echo "[$(timestamp)] CRITICAL: Local $LOCAL_URL masih down (HTTP $RETRY_CODE) setelah restart PM2!" >> "$LOG_FILE"
    send_telegram_alert "🚨 CRITICAL: Higround Run Club di Mac mini DOWN (HTTP $RETRY_CODE) dan gagal auto-restart!"
    trim_log
    exit 1
  fi
fi

# Check public Tailscale Funnel URL if configured
if [[ -n "$SITE_URL" && "$SITE_URL" != http://localhost* && "$SITE_URL" != http://127.0.0.1* ]]; then
  PUBLIC_CODE="$(check_http "${SITE_URL%/}/" 15)"
  if [[ ! "$PUBLIC_CODE" =~ ^[23][0-9][0-9]$ ]]; then
    echo "[$(timestamp)] WARN: Local OK (HTTP $LOCAL_CODE) tapi Tailscale Funnel ($SITE_URL) HTTP $PUBLIC_CODE!" >> "$LOG_FILE"
    send_telegram_alert "⚠️ Higround Run Club lokal OK, tapi publik ($SITE_URL) tidak bisa diakses (HTTP $PUBLIC_CODE). Cek Tailscale Funnel di Mac mini."
    trim_log
    exit 1
  fi
  echo "[$(timestamp)] OK: local=$LOCAL_CODE public=$PUBLIC_CODE ($SITE_URL)" >> "$LOG_FILE"
else
  echo "[$(timestamp)] OK: local=$LOCAL_CODE" >> "$LOG_FILE"
fi

trim_log
exit 0
