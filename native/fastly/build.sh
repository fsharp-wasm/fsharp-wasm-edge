#!/usr/bin/env bash
# build.sh — compile the F# guest to a Fastly Compute module:  native/fastly/out/FastlyHello.wasm
#
#   bash native/fastly/build.sh
#
# The compiler is not part of this repository; first hit wins:
#   FSHARP_WASM_BIN   the self-contained `fsharp-wasm` executable of a release
#   FSHARP_WASM_DIR   a checkout of fsharp-wasm (its CLI runs through `dotnet run`; it needs FSHARP_COMPILER, see the compiler's README)
#   fsharp-wasm       the dotnet tool (`dotnet tool install -g FSharp.Wasm.Cli --prerelease`), when it is on the PATH
# The only package the program restores is FSharp.Wasm.Core from nuget.org; `wasm-tools` must be on the PATH.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
OUT="$HERE/out"
if [[ -n "${FSHARP_WASM_BIN:-}" ]]; then
  "$FSHARP_WASM_BIN" "$HERE" --outDir "$OUT" --noCache
elif [[ -n "${FSHARP_WASM_DIR:-}" ]]; then
  dotnet run -c Release --project "$FSHARP_WASM_DIR/tools/FSharp.Wasm.Cli" -- "$HERE" --outDir "$OUT" --noCache
elif command -v fsharp-wasm >/dev/null; then
  fsharp-wasm "$HERE" --outDir "$OUT" --noCache
else
  echo "no compiler: set FSHARP_WASM_BIN, FSHARP_WASM_DIR, or install the dotnet tool FSharp.Wasm.Cli" >&2
  exit 1
fi
command -v wasm-tools >/dev/null && wasm-tools validate "$OUT/FastlyHello.wasm" --features gc
echo "built: $OUT/FastlyHello.wasm ($(wc -c < "$OUT/FastlyHello.wasm") bytes)"
