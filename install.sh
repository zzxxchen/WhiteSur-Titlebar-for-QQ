#!/usr/bin/env bash
set -euo pipefail

UUID="whitesur-titlebar-for-qq@zzxxchen.github.io"
OLD_UUIDS=(
    "qq-whitesur-lights@snail"
    "qq-whitesur-lights@zzxxchen.github.io"
    "whitesur-traffic-lights-for-qq@zzxxchen.github.io"
)
SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
[[ -n "${HOME:-}" ]] || {
    printf '错误: HOME 环境变量未设置\n' >&2
    exit 1
}
DATA_HOME="${XDG_DATA_HOME:-$HOME/.local/share}"
EXT_ROOT="$DATA_HOME/gnome-shell/extensions"
DEST_DIR="$EXT_ROOT/$UUID"
STAGING_DIR=""
BACKUP_DIR=""
ENABLED_UPDATED=1
declare -A OLD_WAS_ENABLED=()

warn() {
    printf '警告: %s\n' "$*" >&2
}

die() {
    printf '错误: %s\n' "$*" >&2
    exit 1
}

cleanup() {
    local status=$?

    if [[ -n "$STAGING_DIR" && -d "$STAGING_DIR" ]]; then
        rm -rf -- "$STAGING_DIR" || true
    fi

    # The backup only survives here when the install failed before the new
    # directory was fully moved into place.
    if [[ -n "$BACKUP_DIR" && -d "$BACKUP_DIR" ]]; then
        rm -rf -- "$DEST_DIR" || true
        if ! mv -- "$BACKUP_DIR" "$DEST_DIR"; then
            warn "无法自动恢复旧版本，备份仍在: $BACKUP_DIR"
        fi
        BACKUP_DIR=""
    fi

    # If a late step failed after the legacy UUIDs were disabled, put back
    # only the ones that were enabled before this install.
    if [[ "$status" -ne 0 ]] && command -v gnome-extensions >/dev/null 2>&1; then
        for old_uuid in "${OLD_UUIDS[@]}"; do
            if [[ "${OLD_WAS_ENABLED[$old_uuid]:-0}" -eq 1 &&
                  -d "$EXT_ROOT/$old_uuid" ]]; then
                gnome-extensions enable "$old_uuid" >/dev/null 2>&1 || true
            fi
        done
    fi

    return "$status"
}
trap cleanup EXIT

case "$DATA_HOME" in
    /*) ;;
    *) die "XDG_DATA_HOME 必须是绝对路径: $DATA_HOME" ;;
esac
case "$DEST_DIR" in
    "$EXT_ROOT"/*) ;;
    *) die "安装路径异常: $DEST_DIR" ;;
esac
[[ "$UUID" != */* && "$UUID" != "." && "$UUID" != ".." ]] ||
    die "UUID 非法: $UUID"

command -v glib-compile-schemas >/dev/null 2>&1 ||
    die "缺少 glib-compile-schemas，请先安装 libglib2.0-bin"
if ! command -v python3 >/dev/null 2>&1; then
    ENABLED_UPDATED=0
    warn "未找到 python3，将跳过 enabled-extensions 迁移；请在“扩展”应用中手动启用"
fi

mkdir -p -- "$EXT_ROOT"
STAGING_DIR="$(mktemp -d "$EXT_ROOT/.${UUID}.XXXXXX")"

cp -a -- \
    "$SRC_DIR/metadata.json" \
    "$SRC_DIR/extension.js" \
    "$SRC_DIR/stylesheet.css" \
    "$SRC_DIR/prefs.js" \
    "$SRC_DIR/schemas" \
    "$SRC_DIR/assets" \
    "$SRC_DIR/LICENSE" \
    "$SRC_DIR/NOTICE" \
    "$STAGING_DIR/"

glib-compile-schemas "$STAGING_DIR/schemas"

# Move the previous install aside first. If anything below fails, the EXIT
# trap restores it instead of leaving a half-copied extension behind.
BACKUP_DIR="$EXT_ROOT/.${UUID}.backup.$$"
if [[ -e "$DEST_DIR" ]]; then
    mv -- "$DEST_DIR" "$BACKUP_DIR"
fi
if ! mv -- "$STAGING_DIR" "$DEST_DIR"; then
    die "无法写入扩展目录: $DEST_DIR"
fi
STAGING_DIR=""

# Disable legacy UUIDs only after the new files are in place, so a failed
# copy or schema build cannot change their enabled state. Record which ones
# were enabled so cleanup can restore them on a later failure.
if command -v gnome-extensions >/dev/null 2>&1; then
    enabled_uuids="$(gnome-extensions list --enabled 2>/dev/null || true)"
    for old_uuid in "${OLD_UUIDS[@]}"; do
        if grep -Fxq -- "$old_uuid" <<<"$enabled_uuids"; then
            OLD_WAS_ENABLED["$old_uuid"]=1
        fi
        gnome-extensions disable "$old_uuid" >/dev/null 2>&1 || true
    done
else
    warn "未找到 gnome-extensions，将只更新 enabled-extensions"
fi

# Migrate the enabled-extensions list to the new UUID. GSettings or D-Bus may
# be unavailable in a bare TTY; warn and continue instead of aborting the
# install, because the files are already in place.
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

try:
    enabled = [] if raw == "@as []" else list(ast.literal_eval(raw))
except (SyntaxError, ValueError) as error:
    fail(f"无法解析 enabled-extensions: {error}")

if not isinstance(enabled, list) or not all(
    isinstance(item, str) for item in enabled
):
    fail("enabled-extensions 的格式无法识别")

new_uuid = sys.argv[1]
old_uuids = set(sys.argv[2:])
enabled = [item for item in enabled if item not in old_uuids]
if new_uuid not in enabled:
    enabled.append(new_uuid)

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
        ENABLED_UPDATED=0
        warn "未能更新 enabled-extensions；请在“扩展”应用中手动启用 $UUID"
    fi
fi

# The old directories are only copies of previous installs. Remove them after
# the new version is in place, and never touch unrelated extension folders.
for old_uuid in "${OLD_UUIDS[@]}"; do
    [[ "$old_uuid" != */* && "$old_uuid" != "." && "$old_uuid" != ".." ]] ||
        continue
    rm -rf -- "$EXT_ROOT/$old_uuid"
done

if [[ -n "$BACKUP_DIR" && -d "$BACKUP_DIR" ]]; then
    rm -rf -- "$BACKUP_DIR"
    BACKUP_DIR=""
fi

if command -v gnome-extensions >/dev/null 2>&1; then
    gnome-extensions enable "$UUID" >/dev/null 2>&1 ||
        warn "暂时无法通过 gnome-extensions 启用，请注销后检查扩展列表"
fi

echo "已安装到: $DEST_DIR"
echo "当前 GNOME Shell 不会立即识别新扩展，请注销并重新登录一次。"
if [[ "$ENABLED_UPDATED" -eq 1 ]]; then
    echo "重新登录后，扩展会出现在“扩展”应用中并自动启用。"
else
    echo "重新登录后，请在“扩展”应用中手动启用。"
fi
