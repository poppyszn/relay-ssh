# Relay shell integration. Prints: D;<exit>;<shell> when a command has finished, A;<branch>;<folder>;<shell>
# before a prompt, B after it, and C;<command> when one starts. Control characters are removed from
# every value, so no folder or branch name can smuggle in a sequence of its own. <shell> is
# user@host/pid, which tells a shell from the one that started it.
__relay_shell="$(id -un)@${HOSTNAME:-$HOST}/$$"
# Finds the branch by reading .git/HEAD: starting git before every prompt is slow enough to see. git is
# asked only when the file doesn't say, as with the reftable format. Sets b.
__relay_branch() {
  local dir=$PWD g h
  b=
  while [ ! -e "$dir/.git" ]; do
    [ -n "$dir" ] || return 0
    dir=${dir%/*}
  done
  g=$dir/.git
  if [ -f "$g" ]; then # a worktree or submodule: the file names the real folder
    IFS= read -r h < "$g" || [ -n "$h" ] || return 0
    g=${h#gitdir: }
    case $g in /*) ;; *) g=$dir/$g;; esac
  fi
  [ -r "$g/HEAD" ] || return 0
  IFS= read -r h < "$g/HEAD" || [ -n "$h" ] || return 0
  case $h in
    "ref: refs/heads/.invalid") b=$(git symbolic-ref --short -q HEAD 2>/dev/null || git rev-parse --short HEAD 2>/dev/null);;
    "ref: refs/heads/"*) b=${h#ref: refs/heads/};;
    "ref: "*) b=${h#ref: };;
    *) b=${h%"${h#???????}"};; # no branch: the commit, short
  esac
}
__relay_where() {
  local e=$1 d=$PWD b
  case $d in "$HOME") d='~';; "$HOME"/*) d="~/${d#"$HOME"/}";; esac
  __relay_branch
  printf '\033]133;D;%s;%s\007\033[0m\r\033[J\033]133;A;%s;%s;%s\007' "$e" "$__relay_shell" \
    "${b//[[:cntrl:];]/}" "${d//[[:cntrl:];]/}" "$__relay_shell"
  return "$e" # the user's own prompt hooks still see the command's status
}
if [ -n "$ZSH_VERSION" ]; then
  __relay_precmd() { __relay_where $?; }
  # zsh's own mark for a missing final newline would end up inside the output.
  unsetopt PROMPT_SP
  __relay_ps1() {
    [ -n "$__relay_past" ] && { unset __relay_past; __relay_tell; }
    if [ -n "$RELAY_KEEP_PROMPT" ]; then
      case $PS1 in *133\;B*) ;; *) PS1="$PS1%{"$'\033]133;B\007'"%}";; esac
    else PS1=$'%{\033]133;B\007%}'; RPS1=; fi
  }
  __relay_preexec() {
    local c=${1[1,4096]}
    c=${c//\%/%25}; c=${c//$'\n'/%0A}
    print -rn -- $'\033]133;C;'"${c//[[:cntrl:]]/}"$'\007'
  }
  precmd_functions=(__relay_precmd $precmd_functions __relay_ps1)
  preexec_functions=($preexec_functions __relay_preexec)
elif [ -n "$BASH_VERSION" ]; then
  __relay_ps1() {
    [ -n "$__relay_past" ] && { unset __relay_past; __relay_tell; }
    if [ -n "$RELAY_KEEP_PROMPT" ]; then
      case $PS1 in *133\;B*) ;; *) PS1="$PS1\[\033]133;B\007\]";; esac
    else PS1='\[\033]133;B\007\]'; fi
    __relay_idle=1
  }
  # bash can't tell a hook what was typed, so this sends the last history entry as a hint. The page
  # only believes it if the screen shows the same.
  __relay_mark() {
    local c; c=$(HISTTIMEFORMAT='' history 1); c=${c#*[0-9][ \*] }; c=${c:0:4096}
    c=${c//\%/%25}; c=${c//$'\n'/%0A}
    printf '\033]133;C;%s\007' "${c//[[:cntrl:]]/}"
  }
  __relay_start() { [ -n "$__relay_idle" ] && [ -z "$COMP_LINE" ] && { __relay_idle=; __relay_mark; }; }
  if [ -n "${PROMPT_COMMAND[1]}" ]; then PROMPT_COMMAND=('__relay_where $?' "${PROMPT_COMMAND[@]}" __relay_ps1)
  else PROMPT_COMMAND='__relay_where $?'"${PROMPT_COMMAND:+;${PROMPT_COMMAND%;}};__relay_ps1"; fi
  if [ "${BASH_VERSINFO[0]}${BASH_VERSINFO[1]}" -ge 44 ]; then PS0='$(__relay_mark)'"$PS0"
  elif [ -n "$bash_preexec_imported$__bp_imported" ]; then preexec_functions+=(__relay_start)
  elif [ -z "$(trap -p DEBUG)" ]; then trap __relay_start DEBUG; fi
else
  echo "Relay: blocks need bash or zsh"
fi
