# Claude Code started by hand also tells Relay what it does, through its own hooks, so the page can show the
# conversation. It is the installed program, with the user's own settings; these are added for this run.
__relay_agent=$RELAY_AGENT __relay_hook=$RELAY_HOOK __relay_line=$RELAY_LINE; unset RELAY_AGENT RELAY_HOOK RELAY_LINE
if [ -n "$__relay_agent" ] && ! typeset -f claude >/dev/null 2>&1; then
function claude {
  local a plain=
  [ -t 0 ] && [ -t 1 ] || plain=1
  for a in "$@"; do
    case $a in --) break;; -p|--print|--settings|--settings=*|-h|--help|-v|--version|--bare|--bg|--background) plain=1;; esac
  done
  # Its other commands, such as `claude mcp`, aren't conversations.
  case ${1:-} in accept-program|agents|attach|auth|auto-mode|daemon|doctor|gateway|import|install|kill|logs|mcp|plugin|plugins|project|purge|remote-control|respawn|rm|setup-token|stop|ultrareview|update|upgrade) plain=1;; esac
  if [ -n "$plain" ]; then command claude "$@"
  else RELAY_HOOK=$__relay_hook command claude --settings "$__relay_agent" "$@"; fi
}
fi
# Antigravity has no hooks for one run, but it can work without a screen. How it starts is asked each time, so a
# change in the settings counts at once. With anything after its name, it is left alone.
if [ -n "$__relay_hook" ] && ! typeset -f agy >/dev/null 2>&1; then
function agy {
  local d
  if [ $# -gt 0 ] || ! [ -t 0 ] || ! [ -t 1 ] || ! (unset -f agy; command -v agy >/dev/null 2>&1); then command agy "$@"; return; fi
  d=$(printf 'header = "Authorization: Bearer %s"\n' "$__relay_hook" | command curl -s -f -K - --data-binary "$PWD" "$__relay_line") || d=
  if [ -d "$d" ]; then command agy acp < "$d/in" > "$d/out"
  else command agy; fi
}
fi
