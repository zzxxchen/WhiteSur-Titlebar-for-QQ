#!/usr/bin/env bash
set -euo pipefail

UUID="whitesur-titlebar-for-qq@zzxxchen.github.io"
SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
OUT_DIR="${1:-$SRC_DIR/dist}"

die() {
    printf '错误: %s\n' "$*" >&2
    exit 1
}

command -v zip >/dev/null 2>&1 || die "缺少 zip，请先安装 zip"
command -v glib-compile-schemas >/dev/null 2>&1 ||
    die "缺少 glib-compile-schemas，请先安装 libglib2.0-bin"

mkdir -p -- "$OUT_DIR"
OUT_DIR="$(cd "$OUT_DIR" && pwd)"
STAGE_DIR="$(mktemp -d "${TMPDIR:-/tmp}/${UUID}.XXXXXX")"
trap 'rm -rf -- "$STAGE_DIR"' EXIT

cp -a -- \
    "$SRC_DIR/metadata.json" \
    "$SRC_DIR/extension.js" \
    "$SRC_DIR/stylesheet.css" \
    "$SRC_DIR/prefs.js" \
    "$SRC_DIR/schemas" \
    "$SRC_DIR/assets" \
    "$SRC_DIR/LICENSE" \
    "$SRC_DIR/NOTICE" \
    "$STAGE_DIR/"

glib-compile-schemas "$STAGE_DIR/schemas"

ZIP="$OUT_DIR/$UUID.shell-extension.zip"
rm -f -- "$ZIP"

# List the files explicitly so .git, node_modules, screenshots, and other
# development-only files can never end up in the published package.
(
    cd "$STAGE_DIR"
    zip -r -q "$ZIP" \
        metadata.json \
        extension.js \
        stylesheet.css \
        prefs.js \
        schemas \
        assets \
        LICENSE \
        NOTICE
)

echo "已生成: $ZIP"
