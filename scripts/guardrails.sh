#!/usr/bin/env bash
# Enforces the rules in CLAUDE.md that a machine can check.
set -euo pipefail
cd "$(dirname "$0")/.."
fail=0
refuse() { echo "guardrail: $1"; echo "$2" | sed 's/^/  /'; fail=1; }

# Rule 1: Go never interprets terminal output.
hit=$(grep -rnE '"[^"]*(vt10x|x/ansi|go-ansi|bubbletea|termenv|tcell|/vt|x/crypto/ssh)[^"]*"$' --include='*.go' app internal || true)
[ -z "$hit" ] || refuse "Go must not parse terminal output or speak SSH" "$hit"
hit=$(grep -nE 'bytes\.(Index|Contains|Split|HasPrefix)|strings\.(Index|Contains|Split)|regexp' internal/term/session.go || true)
[ -z "$hit" ] || refuse "the session must carry bytes without reading them" "$hit"

# Rule 4: ssh and friends get argument lists, not shell lines.
hit=$(grep -rnE 'exec\.Command(Context)?\([^)]*"(sh|bash|zsh|/bin/sh)"' --include='*.go' --exclude='*_test.go' app internal || true)
[ -z "$hit" ] || refuse "programs are started from an argument list, never through a shell" "$hit"

# The page talks only to this machine.
hit=$(grep -rnE 'https?://|fetch\(' app/web/src --include='*.ts' --include='*.svelte' --include='*.css' --exclude='*.test.ts' | grep -v 'svelte-ignore\|svelte\.dev' || true)
[ -z "$hit" ] || refuse "the page must not reach the network" "$hit"

[ $fail = 0 ] && echo "guardrails: ok"
exit $fail
