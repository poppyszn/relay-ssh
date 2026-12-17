# The end of this shell's own history, for the suggestions at its prompt: read once, only told to the page.
__relay_tell() {
  local h
  if [ -n "$ZSH_VERSION" ]; then h=$(fc -ln 1 2>/dev/null | tail -n 500)
  else h=$(HISTTIMEFORMAT='' history 500 | sed -n 's/^ *[0-9]\{1,\}[* ] //p'); fi
  printf '\033]7771;past;%s\007' "$(printf %s "$h" | tail -c 60000 | base64 | tr -d '\r\n')"
}
__relay_past=1
