#!/bin/sh
# Prints the page process's memory (MB) while a check runs: ./mem.sh memory | ./mem.sh tail:600
out="${TMPDIR:-/tmp}/relay-prototype"
before=$(pgrep -f com.apple.WebKit.WebContent | sort)
RELAY_BENCH="$1" "$out" 2>/dev/null & app=$!
sleep 2
new=$(pgrep -f com.apple.WebKit.WebContent | sort | comm -13 "$(printf '%s\n' "$before" > /tmp/relay-wc; echo /tmp/relay-wc)" -)
while kill -0 $app 2>/dev/null; do
  for p in $new; do echo "$(date +%T) $(footprint -p "$p" 2>/dev/null | sed -n 's/.*Footprint: \([0-9.]* [KMG]B\).*/\1/p')"; done
  sleep "${2:-3}"
done
