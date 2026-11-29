#!/usr/bin/env bash
# test.sh — serve the guest in Viceroy (Fastly's local Compute emulator) and ask it for the page:  bash native/fastly/test.sh
#
# Viceroy: `cargo install viceroy --version 0.22.0 --locked` (or any viceroy on the PATH, or VICEROY=/path). Without it the test says SKIPPED and exits 0,
# unless E2E_VICEROY_REQUIRED is set. It checks the status, the text and that the guest is a WebAssembly GC module; it does not say how Fastly's own
# servers behave (see docs/other-platforms.md).
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
VICEROY="${VICEROY:-$(command -v viceroy || true)}"
[[ -f "$HERE/out/FastlyHello.wasm" ]] || bash "$HERE/build.sh"
if [[ -z "$VICEROY" ]]; then
  echo "SKIPPED: viceroy is not installed"
  [[ -n "${E2E_VICEROY_REQUIRED:-}" ]] && exit 1
  exit 0
fi
PORT="${PORT:-7676}"
"$VICEROY" serve -C "$HERE/fastly.toml" "$HERE/out/FastlyHello.wasm" --addr "127.0.0.1:$PORT" > "$HERE/out/viceroy.log" 2>&1 &
PID=$!; trap 'kill $PID 2>/dev/null' EXIT
for _ in $(seq 1 20); do curl -s -o /dev/null --max-time 2 "http://127.0.0.1:$PORT/" && break; sleep 0.5; done
BODY="$(curl -s -i --max-time 10 "http://127.0.0.1:$PORT/")"
want="Hello from F# on Fastly Compute, as WebAssembly GC."
fail=0
check() { if [[ "$2" == "ok" ]]; then echo "✓ $1"; else echo "✗ $1"; fail=1; fi; }
check "status 200" "$(grep -q '^HTTP/1.1 200' <<<"$BODY" && echo ok)"
check "the text of the guest" "$(grep -qF "$want" <<<"$BODY" && echo ok)"
WAT="$(wasm-tools print "$HERE/out/FastlyHello.wasm" 2>/dev/null)"   # into a variable: `grep -q` on a pipe would end it early, and pipefail would call that a failure
check "a WebAssembly GC module (it has array and struct types)" "$(grep -q '(array ' <<<"$WAT" && grep -q '(struct ' <<<"$WAT" && echo ok)"
exit $fail
