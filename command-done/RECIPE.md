# Command done

A Herdr toast and the "done" sound when a long shell command finishes in a
Herdr terminal you aren't looking at, the way Herdr alerts for agents:
"ollama finished" / "make failed (exit 2)", with the command and its
duration. Click it to go to that terminal. Missed it? A sidebar item
("2 finished · 1 failed") and the Dock badge keep it until you look at that
terminal. zsh only.

![Command done](preview.png)

**What you see:** nothing on screen until a command qualifies; then a toast
from the layout's toast mod (default `toast`, bottom right). Title:
`<program> finished` (level `success`), `<program> failed (exit N)` (level
`error`), or `<program> killed (SIG<NAME>)` (level `error`) when the exit code
is 128 + a signal other than INT/TSTP/STOP/TTIN/TTOU. Body, one line:
the typed command (newlines shown as ` ⏎ `, cut at 120 characters with `…`),
` · `, the duration (`35s`, `2m 14s`, `1h 3m`). No icon (the level dot). The
"done" sound plays with each toast.

The sidebar item (28 px row in the `sidebar` column, just above claude-resume,
sheet-side footer style: `px(8)` padding, 1 px `border` hairline above, row
`h(28)` `rounded(7)`, `text_size(12.5)`, hover `hover`): the 15 px glyph
`icons/shell.svg` (Herdr's own, tinted) and `N finished` in `theme().done`,
or `N finished · M failed` / `M failed` in `theme().blocked`; tooltip "Long
commands that finished while you weren't looking: …". Under 160 px sidebar
(the rail): the glyph alone, centred, no hairline. Nothing pending: the block
is resized to 0 px (text would be "No finished commands" in `dim`).

The popup (`openOverlay` kind `popup`, 380 px wide, `80 + rows × 44` px tall
for 1 to 8 rows, opened just above the item from its left edge; at the
pointer from the palette): header (glyph, "Finished commands", "Esc"), then
newest first one 44 px row each: ✓ (`done`) or ✗ (`blocked`), the program
(semibold), `done` / `exit N` / `SIG<NAME>`, right-aligned `<duration> · <N>m
ago`; second line the command (truncated) and the pane's `space / tab`; then
a footer "Click one to go to its terminal" and a **Clear all** button.

Dock badge: `setBadge(String(n))` with n pending, `setBadge(null)` at 0.

Palette: "Finished commands" (`command-done.open`), "Command done: test
toast" (`command-done.test`: an `info` toast "command-done is on").

**How it behaves:**
- A toast only when all hold: `command_done.enabled` isn't false; the command
  ran ≥ `min_seconds` (30); the event is ≤ `max_age_seconds` (600) old; no
  program in the line, as typed (`cmd`) or alias-expanded (`run`), is left
  alone; it wasn't ended by INT/TSTP/STOP/TTIN/TTOU; and the
  person isn't looking: not (`window().active && window().visible` and
  `(focused().shown ?? focused().terminal) === address`).
- Left alone: a program in the always list (`ignore`, default
  `DEFAULT_IGNORE`: editors, pagers, monitors, multiplexers, TUIs; plus
  `also_ignore`), or one in the built-in `INTERACTIVE` map whose rule says
  this run is a session. Each rule gets the step's arguments (redirections
  taken out) and whether its input is redirected (`<`, `<<`, piped in):
  shells without a script / `-c` / input; REPLs without a file or
  `-c/-m/-e/-p/-r/--eval/--print`; deno bare or `repl`, php bare or `-a`;
  ssh/mosh/et with at most the host (SSH's value flags skipped); telnet/ftp
  without input, sftp also without `-b`; psql/usql without `-c/-f`,
  mysql/mariadb/pgcli/mycli/litecli without `-e/--execute`, each without
  input; sqlite3 with at most a database; redis-cli with no command;
  mongosh without `--eval/-f/*.js`; agents without
  `-p/--print/--prompt/-x/--execute/-m/--message` or an `exec`/`run`
  subcommand; mc and hc bare (hc also `attach`). `ignore` doesn't change
  the map; a name in `ignore`/`also_ignore` is left alone whatever the
  rule says.
- Sound: `playSound("done")` with every toast, unless `command_done.sound` is
  false or `sounds.enabled` is false in settings.json.
- Click: `pane.focus {terminal}` when `panes()` has a pane with that terminal
  (switches space and tab), else `terminal.peek {terminal}`.
- Pending: each toast adds `{id, terminal, name, cmd, code, sig, secs, at}` to
  shared state `command-done.pending` (persisted in shared.json, so it
  survives restarts, and the popup copy sees it). Every second the block's
  copy drops entries whose terminal the person is looking at (same rule as
  above), whose terminal is no longer in `terminals()` (only when that list
  is non-empty: empty means not loaded yet), or older than 24 h, logging
  `cleared: looked at | terminal gone | expired`. A popup row click drops
  that entry and goes there; Clear all empties the list. Events skipped
  because the person was looking never become pending.
- Badge and height follow the count, called only on change: `setBadge`, and
  `run("layout.resize", {id: <own block id, found in layout()>, px: 28 | 0})`
  (only with props `sidebar: true`; with `collapse: false` the target is
  always 28, so a row shrunk earlier comes back). Each sidebar copy sizes
  its own block; only the owner sets the badge, and clears it in `close()`.
- One owner: every copy calls `claim()` at start and every 5 s. It reads
  `appHome()/data/command-done/owner.json` (`{id, at}`); if another id
  renewed it under 15 s ago this copy isn't the owner, else it writes
  `{id: <own uid>, at: now}` with `writeTextFile(file, text, <text read>)`
  (compare-and-swap: a racing copy's write fails). Only the owner reads the
  labels, tidies pending, sets the badge and answers `command-done.test` /
  `open`. `close()`: the owner sets `setBadge(null)` and writes
  `{id: null, at: 0}` the same way, so the next copy takes over at once.
- Each event is acted on once per Herdr app: its id goes into shared state
  `command-done.handled` (`{id: ms}`, pruned after 24 h) before anything
  awaits (shared state reads back synchronously), pending is deduped by id,
  and the labels read are removed by key in one `hc label` call.
- Program name: split the line into steps on `; & | ( ) { }` and newlines
  outside quotes (`${…}` and `$(…)` stay inside their word); in each step skip `VAR=value` words, prefixes (sudo, doas,
  nohup, time, command, builtin, exec, noglob, nocorrect, nice, env,
  caffeinate, `-`, `!`, if, elif, then, else, while, until, do) and flags
  right after a prefix; steps starting with for/foreach/select/case/esac/
  function/done/fi/repeat/coproc name nothing; take the basename. The title
  uses the first program not in cd, pushd, popd, export, source, `.`, set,
  unset, alias, echo, printf, print, true, false, `:`, sleep, local, typeset,
  declare (else the first program, else "command").

**Built from:**
- `mods/command-done/command-done.zsh`, sourced from `~/.zshrc` with
  `[[ -n $HC_TERMINAL_ID && -r <file> ]] && source <file>`, `<file>` being
  `${HERDR_APP_HOME:-$HOME/.config/herdr-app}/mods/command-done/command-done.zsh`.
  Returns at once unless `${HC_TERMINAL_ID-}` is set, the shell is
  interactive, `${TMUX-}`/`${STY-}` are empty and `hc` is in `$commands`.
  No "loaded already" guard: sourcing again redefines the functions and
  `add-zsh-hook` doesn't add them twice. `zmodload` zsh/datetime
  (`EPOCHREALTIME`, `EPOCHSECONDS`) and zsh/parameter (`jobstates`,
  `jobtexts`). Every function starts with `emulate -L zsh`.
  `add-zsh-hook preexec`: with `hist_ignore_space` set and `$1` starting
  with whitespace, return without a start time. Else keep `$1` (typed) and
  `$3` (aliases expanded) and the start. For `fg`, `fg %n` or a lone `%n` /
  `%+` / `%-` / `%str` / `%?str`, resolve the job number from
  `jobstates`/`jobtexts` and, if the shell saved that job, take its start,
  `$1` and `$3` instead. `add-zsh-hook precmd`: `local code=$?` first, before
  `emulate` (zsh gives each precmd function the command's status); forget
  saved jobs no longer in `jobstates`; no start → return;
  `sig=${signals[code-128+1]}` when 128 < code < 128 + `${#signals}`, unless
  it's EXIT/ZERR/DEBUG/ERR; on TSTP/STOP/TTIN/TTOU save
  `start\tcmd\trun` under the current (`+`) job and return; duration below
  `${HERDR_COMMAND_DONE_FLOOR:-5}` → return (no process started); cut both
  lines to 300 characters; `(( ++seq ))`; build the JSON with pure
  parameter expansion into `REPLY` (escape `\`, `"`, newline, tab; drop
  other control characters). Key `command-done.event.$$-$seq`; past 20, also
  `command-done.event.$$-$((seq-20))=` to drop this shell's oldest. Then, in
  `{ … } &>/dev/null &!`: up to 10 times, `hc get "$terminal" --json`; go on
  if `"foreground":{…"pid":N}` has N = `$$` or there is no `foreground`;
  else `sleep 0.2` and retry; give up (no label) after 10;
  `command hc label "$terminal" "$key=$event" $drop`.
  Event: `{"id":"<terminal>-<shell pid>-<epoch>-<seq>","cmd":…,"run":…,"code":N,"secs":N,"at":<epoch>[,"sig":"INT"]}`.
- `mods/command-done/main.js`: a `View`. Props `{popup: true}`: the popup
  (`Popup` class, reads shared `command-done.pending`). Otherwise `init`:
  return under `checking()`; `claim()` now and every 5 s;
  `cx.timer.every(1000)` tick; a `nextCommand()` loop for `test` and `open`
  (acted on by the owner only); render the item when props `sidebar` is
  true, else `div()`. Its own block in `layout()`: `content.mod ===
  "command-done"` and the same `props.sidebar`. Tick: `tidy()` (pending,
  badge, height), then, on the owner, collect every `isEventKey` label of
  each terminal (skip a key whose same value was just removed, for 30 s,
  since `terminals()` lags); then in one `cx.spawn`, `loadConfig()` once and
  handle each terminal. Handle: per label, claim the id in `handled`, decide,
  maybe `notify` + `playSound` + add to pending (if the id isn't there),
  append `{at, terminal, id, outcome, window, focus}` to `localStorage` `log`
  (last 20); then one `hc(["label", address, "<key>=", …])` for exactly the
  keys read.
- `mods/command-done/core.js`: `LABEL`, `isEventKey` (the key or
  `LABEL.`-prefixed), `DEFAULT_IGNORE`, `INTERACTIVE`, `loadConfig()`
  (reads `appHome()/settings.json` with `readTextFile`, plain JSON then a
  comment/trailing-comma tolerant parse; `settings()` would drop the key),
  `parseEvent`, `describe`, `duration`, `decide` (returns `{skip}` or
  `{name, toast}`).
- `mods/command-done/ui.js`: `item(list, theme, on, {narrow})`,
  `popupView({list, fit, now}, theme, {show, clearAll})`, `popupHeight(n)`.
- `mod.json`: `{"place":"none","title":"Command done","palette":[{"title":"Finished commands","command":"command-done.open",…},{"title":"Command done: test toast","command":"command-done.test",…}]}`.
- Layout: `{"id":"command-done","type":"block","size":{"px":28},"content":{"mod":"command-done","props":{"sidebar":true}}}`
  in Herdr 0.1.19 `main`'s `sidebar` column, before `claude-resume` (or
  `sidebar-footer`).

**Watch out:**
- A mod runs only while a copy is shown: it needs a layout block that is
  shown at start (a hidden block never starts). So the empty state is a
  0 px resize, not `layout.hide`: a 0 px block still starts after a restart
  (the size click is saved in `layouts/.state/`), `<mod>.<command>` still
  reaches it, and a hidden one would never come back.
- The popup is another copy with other props, so it has its own
  `localStorage`: keep the pending list in shared state, not localStorage.
- `terminals()` has no `where`; take space / tab names from `panes()` and
  `spaces()`.
- `herdr-app do <mod>.<command>` takes no arguments, and there is no CLI to
  post a toast: hence the label channel. Faking an agent status from the
  shell doesn't work (tested with Herdr 0.1.19's herdr-core): the report
  `ESC]7501;state=done:app=<name>ESC\` (the format Claude Code emits; `title`
  and `msg` are base64, `state=clear` clears) is dropped while the root
  interactive shell is in front, whether a command prints it, `precmd`
  does, it carries an `id=`, or a background job sends it after the prompt.
  A helper terminal (`hc run --bg`, non-shell root) keeps `done`, but Herdr
  lists helpers only under a parent agent and posts no toast for it.
- Import herdr's `window` under another name (`window as appWindow`):
  `window` is a global in gpui-kit.
- `window()` is null under `herdr-app check`; `console.log` output isn't shown
  by the check, and the check renders the mod without the layout's props
  (the item and popup only get exercised in the app).
- `shared.json` is written in the background: read it a few seconds after a
  change when checking from outside.
- Don't fork for every command: no `$(…)` in the hook's fast path, and the
  JSON helper returns through `REPLY`.
- Ignore matching checks the typed line and zsh's alias expansion
  (preexec's `$3`); the title names the program from the typed line.
  Naming splits glued redirections (`mysql<dump.sql` is mysql reading
  input) but keeps `2>` as one word.
- `hc get <t> --json` reports the shell as `foreground` about half a second
  after a command ends; asked at once it still names the finished command,
  so the hook's leak check retries for 2 s rather than asking once.
- One label per event, never one shared key: two commands ending in the same
  second would overwrite each other's label before the mod's tick reads it.
- Several copies run when the block is in two layouts, or briefly across a
  reload, and each has its own `localStorage`: keep the "already told" ids
  in shared state and let one copy (the lease) do the work.
- `hist_ignore_space` lines are a privacy promise: never time or label them.
- A user's zsh options apply inside hook functions unless they
  `emulate -L zsh`; but take `$?` before `emulate`, which resets it.

**Done when:**
- `herdr-app check ~/.config/herdr-app/mods/command-done` passes and
  `herdr-app do command-done.test` shows the sample toast.
- In a background tab (`herdr-app do tab.new '{"focus":false}'`), `sleep 35`
  gives "sleep finished · sleep 35 · 35s" and `sleep 35; false` gives
  "sleep failed (exit 1)" (red dot); `herdr-app status` lists a `toast`
  overlay; the label is gone afterwards (`hc get <t> --json`).
- `sleep 2` sets no label; `sleep 6` sets one that the mod logs as
  `skipped: short` and removes.
- Two terminals whose commands end in the same second both get a toast;
  two labels on one terminal both get one, and both labels are removed.
- With `setopt hist_ignore_space`, ` sleep 35` (leading space) sets no
  label. `bash -c 'sleep 35'` gets "bash finished"; a bare `bash` that you
  exit after 35 s gets nothing.
- With `err_return nounset ksh_arrays` and a `TRAPZERR` set, the hook still
  reports and the trap fires only for the user's own failing commands;
  sourcing the hook twice reports each command once.
- ctrl-z on `sleep 35`, then `fg` (or `%1`): reported as `sleep 35`, timed
  from the first start.
- With `HC_TERMINAL_ID` pointing at a terminal whose foreground isn't this
  shell, no label is set.
- The same with the terminal focused and the window in front: logged as
  `skipped: looking`, no toast.
- Clicking a toast goes to the terminal's tab and pane.
- After a toast the item shows "1 finished" (or "1 failed" in red), the
  Dock badge says 1 (`lsappinfo info -only StatusLabel -app dev.herdr.app`),
  and `herdr-app do command-done.open` lists it. Looking at the terminal (or
  closing it) empties the list (logged `cleared: …`), removes the badge and
  shrinks the row to 0 px (`layouts/.state/<layout>.json` nodes
  `command-done` size 0).
