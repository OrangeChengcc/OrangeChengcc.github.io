#!/bin/bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
LABEL="com.orangecc.magpie-usage-sync"
PLIST_DIR="$HOME/Library/LaunchAgents"
PLIST_FILE="$PLIST_DIR/$LABEL.plist"
LOG_FILE="$HOME/Library/Logs/magpie-usage-sync.log"
LAUNCHER_DIR="$HOME/Library/Application Support/MagpieUsageSync"
LAUNCHER_FILE="$LAUNCHER_DIR/Magpie Usage Sync"
HOUR="${1:-12}"
MINUTE="${2:-0}"

[[ "$HOUR" =~ ^[0-9]+$ ]] || {
    printf 'Hour must be between 0 and 23\n' >&2
    exit 1
}
[[ "$MINUTE" =~ ^[0-9]+$ ]] || {
    printf 'Minute must be between 0 and 59\n' >&2
    exit 1
}
HOUR=$((10#$HOUR))
MINUTE=$((10#$MINUTE))
(( HOUR <= 23 )) || {
    printf 'Hour must be between 0 and 23\n' >&2
    exit 1
}
(( MINUTE <= 59 )) || {
    printf 'Minute must be between 0 and 59\n' >&2
    exit 1
}

mkdir -p "$PLIST_DIR" "$(dirname "$LOG_FILE")" "$LAUNCHER_DIR"

xml_escape() {
    printf '%s' "$1" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g'
}

REPO_ROOT_XML="$(xml_escape "$REPO_ROOT")"
HOME_XML="$(xml_escape "$HOME")"
LOG_FILE_XML="$(xml_escape "$LOG_FILE")"
LAUNCHER_FILE_XML="$(xml_escape "$LAUNCHER_FILE")"
REPO_ROOT_SHELL="$(printf '%q' "$REPO_ROOT")"

cat > "$LAUNCHER_FILE" <<EOF
#!/bin/bash
exec /bin/bash ${REPO_ROOT_SHELL}/scripts/sync-magpie-usage.sh "\$@"
EOF

chmod 755 "$LAUNCHER_FILE"

cat > "$PLIST_FILE" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key>
    <string>${LABEL}</string>
    <key>ProgramArguments</key>
    <array>
        <string>${LAUNCHER_FILE_XML}</string>
    </array>
    <key>WorkingDirectory</key>
    <string>${REPO_ROOT_XML}</string>
    <key>EnvironmentVariables</key>
    <dict>
        <key>HOME</key>
        <string>${HOME_XML}</string>
        <key>PATH</key>
        <string>/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>
        <key>LANG</key>
        <string>en_US.UTF-8</string>
    </dict>
    <key>StartCalendarInterval</key>
    <dict>
        <key>Hour</key>
        <integer>${HOUR}</integer>
        <key>Minute</key>
        <integer>${MINUTE}</integer>
    </dict>
    <key>RunAtLoad</key>
    <true/>
    <key>StandardOutPath</key>
    <string>${LOG_FILE_XML}</string>
    <key>StandardErrorPath</key>
    <string>${LOG_FILE_XML}</string>
</dict>
</plist>
EOF

chmod 644 "$PLIST_FILE"

UID_NUM="$(id -u)"
launchctl bootout "gui/${UID_NUM}/${LABEL}" >/dev/null 2>&1 || true
launchctl bootstrap "gui/${UID_NUM}" "$PLIST_FILE"
launchctl enable "gui/${UID_NUM}/${LABEL}"

printf 'Installed %s\n' "$PLIST_FILE"
printf 'Launcher: %s\n' "$LAUNCHER_FILE"
printf 'Schedule: every day at %02d:%02d\n' "$HOUR" "$MINUTE"
printf 'Log: %s\n' "$LOG_FILE"
