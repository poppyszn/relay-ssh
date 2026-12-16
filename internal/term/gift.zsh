# Takes a variable Relay offers for the next command only, through a pipe nobody else is told about. The
# value never touches the command line, the history or the screen.
__relay_pipe=$RELAY_PIPE; unset RELAY_PIPE
__relay_take() {
  emulate -L zsh +x
  [[ -n $__relay_pipe && -p $__relay_pipe ]] || return 0
  local name programs value; local -a words
  { IFS= read -r name; IFS= read -r programs; IFS= read -r value } < $__relay_pipe
  [[ -n $name ]] || return 0
  words=(${(z)1})
  if [[ " $programs " != *" ${words[1]:t} "* ]]; then
    print -r -- "Relay: $name wasn't passed on. It is for ${programs// /, }." >&2
    return 0
  fi
  __relay_gift=$name __relay_had=${(P)+name} __relay_was=${(P)name}
  export "$name=$value"
}
__relay_return() {
  emulate -L zsh +x
  [[ -n $__relay_gift ]] || return 0
  if [[ $__relay_had = 1 ]]; then export "$__relay_gift=$__relay_was"; else unset $__relay_gift; fi
  unset __relay_gift __relay_had __relay_was
}
preexec_functions+=(__relay_take)
precmd_functions+=(__relay_return)
