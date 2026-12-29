#!/usr/bin/env bash
# assemble.sh <dir> — the npm package @fsharp-wasm/edge, made of this checkout in <dir> (replaced).  The one place that says what is in it: release.yml packs the folder.
set -euo pipefail
SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
DEST="${1:?usage: assemble.sh <dir>}"
rm -rf "$DEST"; mkdir -p "$DEST/runtime"
cp "$SRC"/tools/npm-package/{package.json,README.md} "$SRC"/{LICENSE,NOTICE} "$DEST/"
cp "$SRC"/host/runtime/*.js "$DEST/runtime/"
