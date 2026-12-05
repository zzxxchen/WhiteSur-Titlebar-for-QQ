#!/usr/bin/env bash
set -euo pipefail

UUID="whitesur-titlebar-for-qq@zzxxchen.github.io"
OLD_UUIDS=(
    "qq-whitesur-lights@snail"
    "qq-whitesur-lights@zzxxchen.github.io"
    "whitesur-traffic-lights-for-qq@zzxxchen.github.io"
)

if command -v gnome-extensions >/dev/null 2>&1; then
    gnome-extensions disable "$UUID" || true
    for old_uuid in "${OLD_UUIDS[@]}"; do
        gnome-extensions disable "$old_uuid" || true
    done
fi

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
if raw != '@as []':
    enabled = [item for item in ast.literal_eval(raw)
               if item not in old_uuids and item != new_uuid]
    value = '[' + ', '.join(repr(item) for item in enabled) + ']'
    subprocess.check_call(
        ['gsettings', 'set', 'org.gnome.shell', 'enabled-extensions', value]
    )
PY

rm -rf "$HOME/.local/share/gnome-shell/extensions/$UUID"
for old_uuid in "${OLD_UUIDS[@]}"; do
    rm -rf "$HOME/.local/share/gnome-shell/extensions/$old_uuid"
done

echo "已移除 $UUID"
echo "扩展设置仍保留在 dconf 中；如需彻底清理："
echo "  dconf reset -f /org/gnome/shell/extensions/qq-whitesur-lights/"
