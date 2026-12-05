#!/usr/bin/env bash
set -euo pipefail

UUID="qq-whitesur-lights@zzxxchen.github.io"
OLD_UUID="qq-whitesur-lights@snail"
SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEST_DIR="$HOME/.local/share/gnome-shell/extensions/$UUID"
OLD_DEST_DIR="$HOME/.local/share/gnome-shell/extensions/$OLD_UUID"

mkdir -p "$DEST_DIR"
rm -rf "$DEST_DIR"/*

cp -a \
    "$SRC_DIR/metadata.json" \
    "$SRC_DIR/extension.js" \
    "$SRC_DIR/stylesheet.css" \
    "$SRC_DIR/prefs.js" \
    "$SRC_DIR/schemas" \
    "$SRC_DIR/assets" \
    "$SRC_DIR/LICENSE" \
    "$SRC_DIR/NOTICE" \
    "$DEST_DIR/"

glib-compile-schemas "$DEST_DIR/schemas"

if command -v gnome-extensions >/dev/null 2>&1; then
    if gnome-extensions info "$OLD_UUID" >/dev/null 2>&1; then
        gnome-extensions disable "$OLD_UUID" || true
    fi
fi

# Migrate the enabled-extensions list from the old UUID to the new one.
python3 - "$OLD_UUID" "$UUID" <<'PY'
import ast
import subprocess
import sys

old_uuid, new_uuid = sys.argv[1], sys.argv[2]
raw = subprocess.check_output(
    ['gsettings', 'get', 'org.gnome.shell', 'enabled-extensions'],
    text=True,
).strip()
enabled = [] if raw == '@as []' else list(ast.literal_eval(raw))
enabled = [item for item in enabled if item != old_uuid]
if new_uuid not in enabled:
    enabled.append(new_uuid)
value = '[' + ', '.join(repr(item) for item in enabled) + ']'
subprocess.check_call(
    ['gsettings', 'set', 'org.gnome.shell', 'enabled-extensions', value]
)
PY

# The old directory is only a copy of the previous install.
if [ -d "$OLD_DEST_DIR" ]; then
    rm -rf "$OLD_DEST_DIR"
fi

if command -v gnome-extensions >/dev/null 2>&1; then
    if gnome-extensions info "$UUID" >/dev/null 2>&1; then
        gnome-extensions enable "$UUID" || true
    fi
fi

echo "已安装到: $DEST_DIR"
echo "当前 GNOME Shell 不会立即识别新扩展，请注销并重新登录一次。"
echo "重新登录后，扩展会出现在“扩展”应用中并自动启用。"
