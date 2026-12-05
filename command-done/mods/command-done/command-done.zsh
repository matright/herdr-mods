# command-done: tell Herdr when a long command finishes in this terminal.
#
# Source it from ~/.zshrc (it does nothing outside a Herdr terminal):
#   [[ -n $HC_TERMINAL_ID && -r ~/.config/herdr-app/mods/command-done/command-done.zsh ]] && source ~/.config/herdr-app/mods/command-done/command-done.zsh
#
# It times every command line. One that ran at least HERDR_COMMAND_DONE_FLOOR
# seconds (default 5) is reported to the command-done mod by labelling this
# terminal, in the background:
#   hc label "$HC_TERMINAL_ID" 'command-done.event={"id":…,"cmd":…,"code":…,"secs":…,"at":…}'
# The mod decides the rest (settings.json "command_done": min_seconds, ignore…)
# and removes the label. Commands shorter than the floor cost no process at all.

[[ -n $HC_TERMINAL_ID ]] || return 0
[[ -o interactive ]] || return 0
# Inside tmux/screen the terminal Herdr sees isn't the pane you look at: stay out.
[[ -z $TMUX && -z $STY ]] || return 0
(( ${+functions[_command_done_precmd]} )) && return 0 # already loaded
(( ${+commands[hc]} )) || return 0

zmodload -F zsh/datetime p:EPOCHREALTIME p:EPOCHSECONDS 2>/dev/null || return 0
autoload -Uz add-zsh-hook

typeset -g _command_done_cmd= _command_done_start=
typeset -gi _command_done_seq=0

_command_done_preexec() {
  _command_done_cmd=$1 # the line as typed (history text)
  _command_done_start=$EPOCHREALTIME
}

# $1 as a JSON string in REPLY: backslash, quote, newline and tab escaped, other
# control characters dropped. (REPLY, not $(…): no subshell.)
_command_done_json() {
  local s=$1
  s=${s//\\/\\\\}
  s=${s//\"/\\\"}
  s=${s//$'\n'/\\n}
  s=${s//$'\t'/\\t}
  s=${s//$'\r'/}
  s=${s//[[:cntrl:]]/}
  REPLY="\"$s\""
}

_command_done_precmd() {
  local code=$? # zsh gives every precmd function the command's status
  [[ -n $_command_done_start ]] || return 0
  local -F secs=$(( EPOCHREALTIME - _command_done_start ))
  local cmd=$_command_done_cmd
  _command_done_start= _command_done_cmd=
  (( secs >= ${HERDR_COMMAND_DONE_FLOOR:-5} )) || return 0
  [[ -n $HC_TERMINAL_ID ]] || return 0
  (( ${#cmd} > 300 )) && cmd="${cmd[1,299]}…"
  local sig=
  (( code > 128 && code - 128 < ${#signals} )) && sig=${signals[code - 128 + 1]}
  (( _command_done_seq++ ))
  local REPLY
  _command_done_json "$cmd"
  local event="{\"id\":\"$HC_TERMINAL_ID-$$-$EPOCHSECONDS-$_command_done_seq\",\"cmd\":$REPLY,\"code\":$code,\"secs\":${secs%%.*},\"at\":$EPOCHSECONDS${sig:+,\"sig\":\"$sig\"}}"
  command hc label "$HC_TERMINAL_ID" "command-done.event=$event" &>/dev/null &!
  return 0
}

add-zsh-hook preexec _command_done_preexec
add-zsh-hook precmd _command_done_precmd
