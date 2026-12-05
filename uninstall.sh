#!/usr/bin/env bash
set -euo pipefail

UUID="qq-whitesur-lights@zzxxchen.github.io"
OLD_UUID="qq-whitesur-lights@snail"
DEST_DIR="$HOME/.local/share/gnome-shell/extensions/$UUID"
OLD_DEST_DIR="$HOME/.local/share/gnome-shell/extensions/$OLD_UUID"

if command -v gnome-extensions >/dev/null 2>&1; then
    gnome-extensions disable "$UUID" || true
    gnome-extensions disable "$OLD_UUID" || true
fi

python3 - "$OLD_UUID" "$UUID" <<'PY'
import ast
import subprocess
import sys

old_uuid, new_uuid = sys.argv[1], sys.argv[2]
raw = subprocess.check_output(
    ['gsettings', 'get', 'org.gnome.shell', 'enabled-extensions'],
    text=True,
).strip()
if raw != '@as []':
    enabled = [item for item in ast.literal_eval(raw)
               if item not in (old_uuid, new_uuid)]
    value = '[' + ', '.join(repr(item) for item in enabled) + ']'
    subprocess.check_call(
        ['gsettings', 'set', 'org.gnome.shell', 'enabled-extensions', value]
    )
PY

rm -rf "$DEST_DIR" "$OLD_DEST_DIR"

echo "已移除 $UUID"
echo "扩展设置仍保留在 dconf 中；如需彻底清理："
echo "  dconf reset -f /org/gnome/shell/extensions/qq-whitesur-lights/"
