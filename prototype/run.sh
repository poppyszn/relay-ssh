#!/bin/sh
# Builds the prototype and runs the named checks: ./run.sh many finish
set -e
cd "$(dirname "$0")"
out="${TMPDIR:-/tmp}/relay-prototype"
(cd web && npm run build >/dev/null)
go build -tags production -o "$out" . 2>/dev/null
for b in "${@:-all}"; do RELAY_BENCH="$b" "$out" 2>/dev/null; done
