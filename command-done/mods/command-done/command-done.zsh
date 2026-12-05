# command-done: tell Herdr when a long command finishes in this terminal.
#
# Source it from ~/.zshrc (it does nothing outside a Herdr terminal):
#   [[ -n $HC_TERMINAL_ID && -r ${HERDR_APP_HOME:-$HOME/.config/herdr-app}/mods/command-done/command-done.zsh ]] &&
#     source ${HERDR_APP_HOME:-$HOME/.config/herdr-app}/mods/command-done/command-done.zsh
#
# It times every command line. One that ran at least HERDR_COMMAND_DONE_FLOOR
# seconds (default 5) is reported to the command-done mod with one label per
# event on this terminal, set in the background:
#   hc label "$HC_TERMINAL_ID" 'command-done.event.<pid>-<n>={"id":…,"cmd":…,"run":…,"code":…,"secs":…,"at":…}'
# The mod decides the rest (settings.json "command_done": min_seconds, ignore…)
# and removes the labels it read. Commands shorter than the floor cost no process.
# Sourcing it again (source ~/.zshrc) reloads it in place.

[[ -n ${HC_TERMINAL_ID-} ]] || return 0
[[ -o interactive ]] || return 0
# Inside tmux/screen the terminal Herdr sees isn't the pane you look at: stay out.
[[ -z ${TMUX-} && -z ${STY-} ]] || return 0
(( ${+commands[hc]} )) || return 0

zmodload -F zsh/datetime p:EPOCHREALTIME p:EPOCHSECONDS 2>/dev/null || return 0
zmodload -F zsh/parameter p:jobstates p:jobtexts 2>/dev/null
autoload -Uz add-zsh-hook

typeset -g _command_done_cmd _command_done_run _command_done_start
typeset -gi _command_done_seq
typeset -gA _command_done_jobs # job number -> "<start>\t<typed>\t<expanded>" of a suspended job

# The number of the job that `fg`, `%n`, `%+`, `%-`, `%str` or `%?str` refers to, in REPLY.
_command_done_job() {
  emulate -L zsh
  local spec=$1 n s
  REPLY=
  case $spec in
    (''|%|%%|%+) for n s in ${(kv)jobstates}; do [[ $s == *:+:* ]] && REPLY=$n; done ;;
    (%-) for n s in ${(kv)jobstates}; do [[ $s == *:-:* ]] && REPLY=$n; done ;;
    (%<->) REPLY=${spec#%} ;;
    (%\?*) for n s in ${(kv)jobtexts}; do [[ $s == *${spec#%\?}* ]] && REPLY=$n; done ;;
    (%*) for n s in ${(kv)jobtexts}; do [[ $s == ${spec#%}* ]] && REPLY=$n; done ;;
  esac
  return 0
}

_command_done_preexec() {
  emulate -L zsh
  _command_done_start= _command_done_cmd= _command_done_run=
  # A line hidden from history (HIST_IGNORE_SPACE: ` TOKEN=… cmd`) is never reported.
  if [[ -o hist_ignore_space && $1 == [[:space:]]* ]]; then return 0; fi
  _command_done_cmd=$1 # the line as typed (shown in the toast)
  _command_done_run=$3 # with aliases expanded (also matched against the ignore list)
  _command_done_start=$EPOCHREALTIME
  # Resuming a suspended job (fg, fg %2, %2): report it as that job, timed from its start.
  local -a w=(${(z)1})
  if [[ ${w[1]-} == fg && ${#w} -le 2 ]] || [[ ${#w} -eq 1 && ${w[1]} == %* ]]; then
    local REPLY saved
    _command_done_job "${${w[1]:#fg}:-${w[2]-}}"
    [[ -n $REPLY ]] && saved=${_command_done_jobs[$REPLY]-}
    if [[ -n $saved ]]; then
      local -a f=("${(@ps:\t:)saved}")
      _command_done_start=$f[1] _command_done_cmd=$f[2] _command_done_run=$f[3]
    fi
  fi
  return 0
}

# $1 as a JSON string in REPLY: backslash, quote, newline and tab escaped, other
# control characters dropped. (REPLY, not $(…): no subshell.)
_command_done_json() {
  emulate -L zsh
  local s=$1
  s=${s//\\/\\\\}
  s=${s//\"/\\\"}
  s=${s//$'\n'/\\n}
  s=${s//$'\t'/\\t}
  s=${s//[[:cntrl:]]/}
  REPLY="\"$s\""
}

_command_done_precmd() {
  local code=$? # zsh gives every precmd function the command's status
  emulate -L zsh
  local n s
  # Forget suspended jobs that are gone.
  for n in ${(k)_command_done_jobs}; do
    if (( ! ${+jobstates[$n]} )); then unset "_command_done_jobs[$n]"; fi
  done
  if [[ -z $_command_done_start ]]; then return 0; fi
  local start=$_command_done_start cmd=$_command_done_cmd run=$_command_done_run
  _command_done_start= _command_done_cmd= _command_done_run=
  local sig=
  if (( code > 128 && code - 128 < ${#signals} )); then
    sig=${signals[code - 128 + 1]}
    # zsh's pseudo-signals (ZERR, DEBUG…) aren't real ones: 160 is just an exit code.
    if [[ $sig == (EXIT|ZERR|DEBUG|ERR) ]]; then sig=; fi
  fi
  # Suspended (ctrl-z): remember it as the current job, for a later fg.
  if [[ $sig == (TSTP|STOP|TTIN|TTOU) ]]; then
    for n s in ${(kv)jobstates}; do
      if [[ $s == *:+:* ]]; then _command_done_jobs[$n]="$start"$'\t'"$cmd"$'\t'"$run"; fi
    done
    return 0
  fi
  local -F secs=$(( EPOCHREALTIME - start ))
  if (( secs < ${HERDR_COMMAND_DONE_FLOOR:-5} )); then return 0; fi
  if (( ${#cmd} > 300 )); then cmd="${cmd[1,299]}…"; fi
  if (( ${#run} > 300 )); then run="${run[1,299]}…"; fi
  (( ++_command_done_seq ))
  local REPLY q_cmd q_run
  _command_done_json "$cmd"; q_cmd=$REPLY
  _command_done_json "$run"; q_run=$REPLY
  local key="command-done.event.$$-$_command_done_seq"
  local event="{\"id\":\"$HC_TERMINAL_ID-$$-$EPOCHSECONDS-$_command_done_seq\",\"cmd\":$q_cmd,\"run\":$q_run,\"code\":$code,\"secs\":${secs%%.*},\"at\":$EPOCHSECONDS${sig:+,\"sig\":\"$sig\"}}"
  # Keep at most 20 of this shell's events waiting (while the mod isn't running).
  local -a drop=()
  if (( _command_done_seq > 20 )); then drop=("command-done.event.$$-$(( _command_done_seq - 20 ))="); fi
  local terminal=$HC_TERMINAL_ID self=$$
  {
    # Only for the terminal this shell really runs in: HC_TERMINAL_ID may have leaked
    # into another app's terminal (an editor started from a Herdr shell). At the prompt
    # this shell is its terminal's foreground process. The core notices that up to
    # about half a second late, so ask for 2 s; if hc can't say, report anyway.
    local j fg i ok=
    for i in {1..10}; do
      j=$(command hc get "$terminal" --json 2>/dev/null)
      fg=${j#*\"foreground\":\{}
      if [[ $fg == "$j" ]]; then ok=1; break; fi # no foreground in the answer
      fg=${fg%%\}*}
      if [[ $fg =~ '"pid":([0-9]+)' && $match[1] == $self ]]; then ok=1; break; fi
      sleep 0.2
    done
    [[ -n $ok ]] || exit 0
    command hc label "$terminal" "$key=$event" $drop
  } &>/dev/null &!
  return 0
}

add-zsh-hook preexec _command_done_preexec
add-zsh-hook precmd _command_done_precmd
