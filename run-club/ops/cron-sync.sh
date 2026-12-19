#!/usr/bin/env bash
# Higround Run Club — Daily 00:05 WIB sync cron for Mac mini (replaces Vercel Cron)
# Calls GET /api/cron/sync with Authorization: Bearer $CRON_SECRET from .env.local
set -euo pipefail

REPO_DIR="${HIGROUND_REPO_DIR:-$HOME/higround-runclub-web}"
ENV_FILE="${HIGROUND_ENV_FILE:-$REPO_DIR/run-club/apps/web/.env.local}"
LOCAL_URL="${HIGROUND_LOCAL_URL:-http://127.0.0.1:3000}"
LOG_DIR="${HIGROUND_LOG_DIR:-$HOME/Library/Logs}"
LOG_FILE="$LOG_DIR/higround-runclub-sync.log"

mkdir -p "$LOG_DIR"

timestamp() {
  date '+%Y-%m-%d %H:%M:%S %Z'
}

read_env_var() {
  local key="$1"
  local file="$2"
  [[ -f "$file" ]] || return 0
  # Read last matching KEY=VALUE line, strip surrounding quotes and CR
  local val
  val="$(grep -E "^[[:space:]]*(export[[:space:]]+)?${key}=" "$file" | tail -n 1 | sed -E "s/^[[:space:]]*(export[[:space:]]+)?${key}=//; s/\r$//; s/^[\"']//; s/[\"']$//" || true)"
  printf '%s' "$val"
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

CRON_SECRET_VAL="${CRON_SECRET:-$(read_env_var CRON_SECRET "$ENV_FILE")}"
if [[ -z "$CRON_SECRET_VAL" ]]; then
  echo "[$(timestamp)] ERROR: CRON_SECRET tidak ditemukan di env maupun $ENV_FILE" | tee -a "$LOG_FILE" >&2
  send_telegram_alert "⚠️ Higround Run Club cron-sync gagal: CRON_SECRET tidak ditemukan."
  exit 2
fi

TMP_BODY="$(mktemp)"
trap 'rm -f "$TMP_BODY"' EXIT

HTTP_CODE="$(curl -sS -o "$TMP_BODY" -w '%{http_code}' --max-time 120 \
  -H "Authorization: Bearer ${CRON_SECRET_VAL}" \
  "${LOCAL_URL}/api/cron/sync" || echo "000")"

BODY_SNIPPET="$(head -c 500 "$TMP_BODY" | tr '\n' ' ')"
if [[ "$HTTP_CODE" == "200" ]]; then
  echo "[$(timestamp)] OK (HTTP 200) ${BODY_SNIPPET}" >> "$LOG_FILE"
  exit 0
else
  echo "[$(timestamp)] FAIL (HTTP ${HTTP_CODE}) ${BODY_SNIPPET}" | tee -a "$LOG_FILE" >&2
  send_telegram_alert "🚨 Higround Run Club daily sync GAGAL (HTTP ${HTTP_CODE}): ${BODY_SNIPPET}"
  exit 1
fi
