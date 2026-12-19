#!/usr/bin/env bash
# Higround Run Club — Install / Manage macOS launchd jobs on Mac mini
#   1. com.higround.runclub.sync        -> Daily 00:05 local time (WIB)
#   2. com.higround.runclub.healthcheck -> Every 15 minutes (900s)
#
# Usage:
#   ./install-launchd.sh              # install & load both jobs
#   ./install-launchd.sh --status     # inspect loaded jobs & recent logs
#   ./install-launchd.sh --uninstall  # unload & remove both plists
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)"
AGENTS_DIR="$HOME/Library/LaunchAgents"
LOG_DIR="$HOME/Library/Logs"
SYNC_LABEL="com.higround.runclub.sync"
HEALTH_LABEL="com.higround.runclub.healthcheck"
SYNC_PLIST="$AGENTS_DIR/${SYNC_LABEL}.plist"
HEALTH_PLIST="$AGENTS_DIR/${HEALTH_LABEL}.plist"

MODE="${1:-install}"

case "$MODE" in
  --status)
    echo "=== launchctl status ==="
    launchctl list | grep -E "higround\.runclub" || echo "(tidak ada job higround.runclub yang ter-load)"
    echo ""
    echo "=== Last 5 lines: sync log ==="
    tail -n 5 "$LOG_DIR/higround-runclub-sync.log" 2>/dev/null || echo "(belum ada log sync)"
    echo ""
    echo "=== Last 5 lines: health log ==="
    tail -n 5 "$LOG_DIR/higround-runclub-health.log" 2>/dev/null || echo "(belum ada log health)"
    exit 0
    ;;
  --uninstall)
    for plist in "$SYNC_PLIST" "$HEALTH_PLIST"; do
      if [[ -f "$plist" ]]; then
        launchctl unload "$plist" 2>/dev/null || true
        rm -f "$plist"
        echo "🗑️  Removed $plist"
      fi
    done
    exit 0
    ;;
  install)
    ;;
  *)
    echo "Usage: $0 [--status | --uninstall]" >&2
    exit 2
    ;;
esac

if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "ERROR: install-launchd.sh khusus untuk macOS (Mac mini)." >&2
  exit 1
fi

chmod +x "$SCRIPT_DIR/cron-sync.sh" "$SCRIPT_DIR/healthcheck.sh" "$SCRIPT_DIR/deploy-macmini.sh"
mkdir -p "$AGENTS_DIR" "$LOG_DIR"

cat > "$SYNC_PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${SYNC_LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>${SCRIPT_DIR}/cron-sync.sh</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>HIGROUND_REPO_DIR</key>
    <string>${REPO_DIR}</string>
  </dict>
  <key>StartCalendarInterval</key>
  <dict>
    <key>Hour</key>
    <integer>0</integer>
    <key>Minute</key>
    <integer>5</integer>
  </dict>
  <key>StandardOutPath</key>
  <string>${LOG_DIR}/higround-runclub-sync.stdout.log</string>
  <key>StandardErrorPath</key>
  <string>${LOG_DIR}/higround-runclub-sync.stderr.log</string>
</dict>
</plist>
EOF

cat > "$HEALTH_PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${HEALTH_LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>${SCRIPT_DIR}/healthcheck.sh</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>HIGROUND_REPO_DIR</key>
    <string>${REPO_DIR}</string>
  </dict>
  <key>StartInterval</key>
  <integer>900</integer>
  <key>RunAtLoad</key>
  <true/>
  <key>StandardOutPath</key>
  <string>${LOG_DIR}/higround-runclub-health.stdout.log</string>
  <key>StandardErrorPath</key>
  <string>${LOG_DIR}/higround-runclub-health.stderr.log</string>
</dict>
</plist>
EOF

launchctl unload "$SYNC_PLIST" 2>/dev/null || true
launchctl unload "$HEALTH_PLIST" 2>/dev/null || true
launchctl load -w "$SYNC_PLIST"
launchctl load -w "$HEALTH_PLIST"

echo "✅ launchd jobs terpasang & aktif di Mac mini:"
echo "   - ${SYNC_LABEL}        (harian jam 00:05 lokal/WIB)"
echo "   - ${HEALTH_LABEL} (setiap 15 menit, auto-restart PM2 jika down)"
echo ""
echo "Cek status kapan saja: ${SCRIPT_DIR}/install-launchd.sh --status"
