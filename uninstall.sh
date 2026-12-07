#!/usr/bin/env bash
set -euo pipefail

UUID="whitesur-titlebar-for-qq@zzxxchen.github.io"
OLD_UUIDS=(
    "qq-whitesur-lights@snail"
    "qq-whitesur-lights@zzxxchen.github.io"
    "whitesur-traffic-lights-for-qq@zzxxchen.github.io"
)

warn() {
    printf '警告: %s\n' "$*" >&2
}

die() {
    printf '错误: %s\n' "$*" >&2
    exit 1
}

[[ -n "${HOME:-}" ]] || die "HOME 环境变量未设置"
DATA_HOME="${XDG_DATA_HOME:-$HOME/.local/share}"
EXT_ROOT="$DATA_HOME/gnome-shell/extensions"
DEST_DIR="$EXT_ROOT/$UUID"

case "$DATA_HOME" in
    /*) ;;
    *) die "XDG_DATA_HOME 必须是绝对路径: $DATA_HOME" ;;
esac
case "$DEST_DIR" in
    "$EXT_ROOT"/*) ;;
    *) die "卸载路径异常: $DEST_DIR" ;;
esac
[[ "$UUID" != */* && "$UUID" != "." && "$UUID" != ".." ]] ||
    die "UUID 非法: $UUID"

if command -v gnome-extensions >/dev/null 2>&1; then
    gnome-extensions disable "$UUID" >/dev/null 2>&1 || true
    for old_uuid in "${OLD_UUIDS[@]}"; do
        gnome-extensions disable "$old_uuid" >/dev/null 2>&1 || true
    done
else
    warn "未找到 gnome-extensions，将只更新 enabled-extensions"
fi

if command -v python3 >/dev/null 2>&1; then
    if ! python3 - "$UUID" "${OLD_UUIDS[@]}" <<'PY'
import ast
import subprocess
import sys


def fail(message):
    print(f"警告: {message}", file=sys.stderr)
    sys.exit(2)


try:
    raw = subprocess.run(
        ["gsettings", "get", "org.gnome.shell", "enabled-extensions"],
        check=True,
        capture_output=True,
        text=True,
    ).stdout.strip()
except (OSError, subprocess.CalledProcessError) as error:
    fail(f"无法读取 GSettings/D-Bus: {error}")

if raw == "@as []":
    sys.exit(0)

try:
    enabled = list(ast.literal_eval(raw))
except (SyntaxError, ValueError) as error:
    fail(f"无法解析 enabled-extensions: {error}")

if not isinstance(enabled, list) or not all(
    isinstance(item, str) for item in enabled
):
    fail("enabled-extensions 的格式无法识别")

new_uuid = sys.argv[1]
old_uuids = set(sys.argv[2:])
enabled = [
    item for item in enabled
    if item != new_uuid and item not in old_uuids
]

value = "[" + ", ".join(repr(item) for item in enabled) + "]"
try:
    subprocess.run(
        ["gsettings", "set", "org.gnome.shell", "enabled-extensions", value],
        check=True,
    )
except (OSError, subprocess.CalledProcessError) as error:
    fail(f"无法写入 GSettings/D-Bus: {error}")
PY
    then
        warn "未能更新 enabled-extensions；扩展文件仍会被移除"
    fi
else
    warn "未找到 python3，跳过 enabled-extensions 清理"
fi

# Only remove the hardcoded UUID directories under the extension root.
for uuid in "$UUID" "${OLD_UUIDS[@]}"; do
    [[ "$uuid" != */* && "$uuid" != "." && "$uuid" != ".." ]] || continue
    rm -rf -- "$EXT_ROOT/$uuid"
done

echo "已移除 $UUID"
echo "扩展设置仍保留在 dconf 中；如需彻底清理："
echo "  dconf reset -f /org/gnome/shell/extensions/qq-whitesur-lights/"
