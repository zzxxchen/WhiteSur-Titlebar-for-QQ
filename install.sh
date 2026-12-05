#!/usr/bin/env bash
set -euo pipefail

UUID="whitesur-titlebar-for-qq@zzxxchen.github.io"
OLD_UUIDS=(
    "qq-whitesur-lights@snail"
    "qq-whitesur-lights@zzxxchen.github.io"
    "whitesur-traffic-lights-for-qq@zzxxchen.github.io"
)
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
    "$SRC_DIR/LICENSE" \
    "$SRC_DIR/NOTICE" \
    "$DEST_DIR/"

glib-compile-schemas "$DEST_DIR/schemas"

if command -v gnome-extensions >/dev/null 2>&1; then
    for old_uuid in "${OLD_UUIDS[@]}"; do
        if gnome-extensions info "$old_uuid" >/dev/null 2>&1; then
            gnome-extensions disable "$old_uuid" || true
        fi
    done
fi

# Migrate the enabled-extensions list to the new UUID.
python3 - "$UUID" "${OLD_UUIDS[@]}" <<'PY'
import ast
import subprocess
import sys

new_uuid = sys.argv[1]
old_uuids = set(sys.argv[2:])
raw = subprocess.check_output(
    ['gsettings', 'get', 'org.gnome.shell', 'enabled-extensions'],
    text=True,
).strip()
enabled = [] if raw == '@as []' else list(ast.literal_eval(raw))
enabled = [item for item in enabled if item not in old_uuids]
if new_uuid not in enabled:
    enabled.append(new_uuid)
value = '[' + ', '.join(repr(item) for item in enabled) + ']'
subprocess.check_call(
    ['gsettings', 'set', 'org.gnome.shell', 'enabled-extensions', value]
)
PY

# The old directories are only copies of previous installs.
for old_uuid in "${OLD_UUIDS[@]}"; do
    rm -rf "$HOME/.local/share/gnome-shell/extensions/$old_uuid"
done

if command -v gnome-extensions >/dev/null 2>&1; then
    if gnome-extensions info "$UUID" >/dev/null 2>&1; then
        gnome-extensions enable "$UUID" || true
    fi
fi

echo "已安装到: $DEST_DIR"
echo "当前 GNOME Shell 不会立即识别新扩展，请注销并重新登录一次。"
echo "重新登录后，扩展会出现在“扩展”应用中并自动启用。"
