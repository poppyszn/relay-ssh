
# Tells the page that zsh-autosuggestions is at work, so that it doesn't suggest as well. Some setups load it late.
__relay_suggests() {
  (( $+functions[_zsh_autosuggest_start] )) || return 0
  print -n '\e]7771;suggests\a'
  precmd_functions=(${precmd_functions:#__relay_suggests})
}
precmd_functions+=(__relay_suggests)
