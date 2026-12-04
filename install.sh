#!/usr/bin/env bash
set -euo pipefail

UUID="qq-whitesur-lights@snail"
SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEST_DIR="$HOME/.local/share/gnome-shell/extensions/$UUID"

mkdir -p "$DEST_DIR"
rm -rf "$DEST_DIR"/*

cp -a \
    "$SRC_DIR/metadata.json" \
    "$SRC_DIR/extension.js" \
    "$SRC_DIR/stylesheet.css" \
    "$SRC_DIR/prefs.js" \
    "$SRC_DIR/schemas" \
    "$SRC_DIR/assets" \
    "$DEST_DIR/"

glib-compile-schemas "$DEST_DIR/schemas"

# The running shell only discovers newly installed extensions on restart.
# Add the UUID to the enabled list now so it starts automatically after login.
python3 - "$UUID" <<'PY'
import ast
import subprocess
import sys

uuid = sys.argv[1]
raw = subprocess.check_output(
    ['gsettings', 'get', 'org.gnome.shell', 'enabled-extensions'],
    text=True,
).strip()
if raw == '@as []':
    enabled = []
else:
    enabled = list(ast.literal_eval(raw))
if uuid not in enabled:
    enabled.append(uuid)
    value = '[' + ', '.join(repr(item) for item in enabled) + ']'
    subprocess.check_call(
        ['gsettings', 'set', 'org.gnome.shell', 'enabled-extensions', value]
    )
PY

if command -v gnome-extensions >/dev/null 2>&1; then
    if gnome-extensions info "$UUID" >/dev/null 2>&1; then
        gnome-extensions enable "$UUID" || true
    fi
fi

echo "已安装到: $DEST_DIR"
echo "当前 GNOME Shell 不会立即识别新扩展，请注销并重新登录一次。"
echo "重新登录后，扩展会出现在“扩展”应用中并自动启用。"
