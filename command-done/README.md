# command-done

Herdr alerts you when an *agent* finishes while you're not looking: a toast and
the "done" sound. A plain long command (`ollama pull qwen3`, `cargo build`,
`terraform apply`) gets nothing, because only agents report a status to Herdr.

command-done fixes that for zsh. When a command that ran for 30 seconds or more
finishes in a Herdr terminal you aren't looking at, you get a real Herdr toast
("ollama finished", "make failed (exit 2)") and the "done" sound. If you miss
the toast, a sidebar item ("2 finished · 1 failed") and the Dock badge keep it
until you look at that terminal. Click either the toast or the item's list to
go to the terminal.

![Toasts, the sidebar item and its popup](preview.png)

(The screenshot was taken with `min_seconds` lowered, hence the 6 s commands.)

Tested on macOS with Herdr 0.1.19 and zsh 5.9.

## What you see

- **A toast** at the bottom right, like Herdr's own:
  - **`<program> finished`** (the theme's success dot) when it exited 0;
  - **`<program> failed (exit N)`** (error dot) for any other exit code;
  - **`<program> killed (SIGKILL)`** (error dot) when a signal ended it.

  The second line is the command as you typed it (one line, cut at 120
  characters) and how long it took (`35s`, `2m 14s`, `1h 3m`). Clicking it
  goes to that terminal's pane, switching space and tab as needed.
- **The "done" sound** with it (Settings › Alerts' sound, or `sounds.done`),
  unless sounds are off in `settings.json` (`"sounds": {"enabled": false}`).
- **A sidebar item**, just above claude-resume's, while something is pending:
  `N finished` in the theme's `done` color, or `N finished · M failed` /
  `M failed` in its error (`blocked`) color when any failed. On the folded rail
  it is the terminal glyph alone. With nothing pending the row shrinks to
  0 px and the sidebar looks as before. Click it for the **Finished commands**
  popup, newest first: ✓ or ✗, the program, `done` / `exit N` / `SIGNAME`,
  the duration and how long ago, the command and the terminal's space / tab.
  Click a row to go to that terminal (and drop it from the list); **Clear
  all** empties it. Esc closes it.
- **The Dock badge**: the number pending, gone at 0.
- A command is **pending** from its toast until you look at that terminal
  (its pane focused in the shown tab, with the Herdr window in front), click
  it in the popup, clear it, or its terminal closes. After 24 hours it is
  dropped. Pending entries survive a Herdr restart.
- Nothing at all when:
  - the command took less than `min_seconds` (default 30);
  - you were already looking at that terminal when it finished (no toast,
    nothing pending);
  - the command runs a full-screen program (editors, pagers, `top`,
    `tmux`, TUIs such as `lazygit`), or an interactive session: a shell, a
    REPL, `ssh host`, `psql db`, an agent such as `claude` or `codex` (the
    lists are under [Settings](#settings)). The same programs doing a job do
    get a toast: `bash ./deploy.sh`, `ssh host make`, `psql -f x.sql`,
    `claude -p …`, `python train.py`. Anywhere in the line counts:
    `cd x && nvim` too. Aliases are expanded first, so `alias v=nvim` is
    ignored as nvim;
  - you stopped it yourself: ctrl-c (SIGINT) or ctrl-z (SIGTSTP);
  - the line starts with a space and zsh's `HIST_IGNORE_SPACE` is set (the
    way to keep a line out of history, e.g. one with a token in it): the
    hook doesn't time it at all, so its text never leaves the shell.
- A job you suspended (ctrl-z) and resumed with `fg` or `%2` is reported as
  the original command, timed from when you first started it.
- The program in the title is the first one in the line that does the work:
  `sudo -E cargo build` is "cargo", `cd app && make` is "make",
  `FOO=1 python train.py` is "python".
- The command palette has **Finished commands** (the popup) and **Command
  done: test toast**, which posts a sample toast: a quick way to see that the
  mod is running.

## How it works

Two pieces: a zsh hook that times commands, and a mod that turns the result
into a toast and keeps the list. Herdr has no command to post a toast from a
shell, `herdr-app do <mod>.<command>` can't carry arguments, and a shell can't
pose as a "done" agent (herdr-core drops OSC 7501 status reports while the
root shell is in front, even from `precmd`). So the hook writes a **label on
its own terminal**, which the mod sees in `terminals()`:

1. `command-done.zsh` (sourced from `~/.zshrc`; it does nothing unless
   `HC_TERMINAL_ID` is set, the shell is interactive, it isn't inside tmux or
   screen, and `hc` is on `PATH`) records the time in `preexec` and, in
   `precmd`, the duration and `$?`. Commands shorter than a floor (5 s) stop
   there: no process is started. Its functions run under `emulate -L zsh`,
   so your options (`err_return`, `nounset`, `ksh_arrays`…) and a `TRAPZERR`
   don't change what it does, and it doesn't trigger them.
2. For a longer one it starts a background job that sets one label per
   event on its own terminal:

   ```sh
   hc label "$HC_TERMINAL_ID" 'command-done.event.32793-2={"id":"t95-32793-1796428182-2","cmd":"ll","run":"ls -l","code":0,"secs":35,"at":1796428182}'
   ```

   `cmd` is the line as typed (shown in the toast), `run` the same with
   aliases expanded (also matched against the ignore lists); both are cut at
   300 characters. `sig` is added, e.g. `"INT"`, when the exit code is 128 +
   a real signal (zsh's pseudo-signals don't count: exit 160 is just 160).
   The key is `<shell pid>-<n>`, so two commands ending close together don't
   overwrite each other; a shell keeps at most its last 20 waiting.

   Before setting it, the job checks that this shell is its terminal's
   foreground process (`hc get <t> --json`, retried for up to 2 s since Herdr
   notices about half a second late). `HC_TERMINAL_ID` is inherited, so an
   editor or another app started from a Herdr shell could otherwise label a
   Herdr terminal for commands run in its own. If `hc` gives no foreground,
   it reports anyway.
3. The `command-done` mod, in a sidebar block of the layout, checks
   `terminals()` every second for those labels. It reads `settings.json`,
   decides (threshold, ignore lists, ctrl-c, stale events), checks whether
   you're looking at the terminal (`focused()` and `window().active` /
   `visible`), and posts `notify({title, body, level, action})` with
   `action` `pane.focus {terminal}` (`terminal.peek` for a terminal without a
   pane), then `playSound("done")`, and adds the entry to the shared state
   `command-done.pending`.
4. It then removes exactly the labels it read (`hc label <t>
   command-done.event.32793-2=`). Events older than `max_age_seconds` (10
   minutes: Herdr was closed when it finished) are dropped without a toast.
5. Every second it also drops pending entries you've looked at, whose
   terminal is gone, or older than a day; then sets the badge
   (`setBadge("2")` / `setBadge(null)`) and resizes its own block
   (`layout.resize {id, px: 28 | 0}`) when the count goes to or from 0.

**Told once.** Only one copy of the mod watches the labels: the owner, which
holds a lease in `<herdr home>/data/command-done/owner.json`, renewed every
5 s. Another copy (the block in a second layout, a reload) takes over when the
lease is 15 s old, so a hand-over can take up to about 20 s; labels wait
meanwhile. Each event id is also recorded in the shared state
`command-done.handled` (kept a day) before the toast, and pending entries are
kept unique by id, so an event is told at most once by one Herdr app, even if
removing its label fails. Two Herdr apps on the same machine don't share that
state; see [Limits](#limits). The owner also owns the badge: it clears it
when its block goes away.

The mod's last 20 decisions are in its `localStorage`, readable in
`<herdr home>/data/command-done/store-*.json` (`log`: terminal, outcome
such as `posted: make failed (exit 2)` / `skipped: short` / `skipped: looking`
/ `cleared: looked at` / `cleared: terminal gone`, and the window and focus
it judged "looking" on).

## Install

Your Herdr home is `~/.config/herdr-app` unless `HERDR_APP_HOME` says
otherwise. The hook needs Herdr's `hc` command on your `PATH` (the shell
inside a Herdr terminal; `command -v hc` should find it). Without it the hook
stays off.

1. Copy `mods/command-done/` (`main.js`, `core.js`, `ui.js`, `mod.json`,
   `command-done.zsh`) into `<herdr home>/mods/`.
2. Check it:

   ```sh
   herdr-app check ~/.config/herdr-app/mods/command-done
   ```

3. Put it in your layout. Shipped layouts are read-only, so use a clone
   (`herdr-app do layout.clone '{"name":"main","as":"my-main"}'`). In
   `layouts/my-main.json` (Herdr 0.1.19 `main`), in the `"sidebar"` column,
   add this block just before `"sidebar-footer"` (or before the
   `claude-resume` block if you have it):

   ```json
   { "id": "command-done", "type": "block", "size": { "px": 28 }, "content": { "mod": "command-done", "props": { "sidebar": true } } }
   ```

   The mod shrinks it to 0 px while nothing is pending (a saved size click,
   in `layouts/.state/`). With `"collapse": false` in its props it keeps the
   row at 28 px, saying "No finished commands" when empty; turning the
   option on later brings a shrunk row back. Without `"sidebar": true` the
   block draws nothing (toasts and badge only), so it can live in any
   always-shown spot at `px: 0`. Keep the block shown: a mod only runs while
   its block has been shown, so with Settings › Look › Sidebar button set to
   **Hide** and the sidebar hidden when Herdr starts, nothing is told until
   you show it. Then `herdr-app do command-done.test` should post a sample
   toast.
4. Add one line at the end of `~/.zshrc`:

   ```zsh
   [[ -n $HC_TERMINAL_ID && -r ${HERDR_APP_HOME:-$HOME/.config/herdr-app}/mods/command-done/command-done.zsh ]] && source ${HERDR_APP_HOME:-$HOME/.config/herdr-app}/mods/command-done/command-done.zsh
   ```

   It follows `HERDR_APP_HOME` when that is set in the shell; if your Herdr
   home is elsewhere and the variable isn't exported, write the path in.
   New Herdr terminals pick it up; in an open one, `source ~/.zshrc`.
   Sourcing it again, after an update, reloads the hook in place. A shell
   still running the first version of the hook (which ignored a second
   source) needs a new terminal.

## Settings

In `<herdr home>/settings.json`, all optional:

```json
"command_done": {
  "enabled": true,
  "min_seconds": 30,
  "ignore": ["vim", "nvim", "less", "…"],
  "also_ignore": ["terraform"],
  "sound": true,
  "max_age_seconds": 600
}
```

| Key | Default | Meaning |
|---|---|---|
| `enabled` | `true` | `false`: no toasts and nothing new pending (the hook keeps labelling; the mod clears the labels). |
| `min_seconds` | `30` | Shortest command that gets a toast. Below 5 needs the hook's floor lowered too (`HERDR_COMMAND_DONE_FLOOR`). |
| `ignore` | the always-ignored list below | Programs that never get a toast, whatever their arguments. Replaces the built-in always-ignored list. |
| `also_ignore` | `[]` | Added to the always-ignored list (built-in or yours). |
| `sound` | `true` | `false`: toast without the sound. `sounds.enabled: false` mutes it too. |
| `max_age_seconds` | `600` | An event older than this when the mod sees it is dropped. |

The mod reads the file each time an event arrives, so changes apply to the
next command. Herdr's `settings()` drops keys it doesn't know, which is why
the mod reads `settings.json` itself; Herdr's Settings screen keeps the key
when it saves. Comments and trailing commas are tolerated.

Programs are matched in two lists.

**Always ignored** (the built-in `ignore` list), full-screen tools whose end
is you leaving them: vi, vim, nvim, view, vimdiff, nvimdiff, nano, pico,
emacs, emacsclient, micro, hx, helix, kak, joe, ne; less, more, most, man,
info, tldr; top, htop, btop, btm, atop, glances, nvtop, watch, iftop,
nethogs, bpytop; tmux, screen, zellij, herdr; lazygit, lazydocker, tig,
gitui, k9s, yazi, ranger, nnn, lf, fzf, sk, ncdu, gdu, visidata, vd.

**Ignored only when run interactively**, built in and not changed by
`ignore`. Each is ignored as a session and gets a toast when it's given work:

| Programs | Interactive (ignored) | Doing work (toast) |
|---|---|---|
| sh, bash, zsh, fish, nu, dash, ksh, tcsh, csh, xonsh, pwsh | no script, no `-c`, input not redirected | `bash deploy.sh`, `zsh -c '…'`, `bash < x.sh` |
| su | no `-c` / `--command` | `su - app -c make` |
| python, python3, node, bun, ruby, lua, R, julia, erl, iex, scala, clj, ipython, irb, ghci | no file and no `-c` / `-m` / `-e` / `-p` / `-r` / `--eval` / `--print`, input not redirected | `python train.py`, `node -e …` |
| deno, php | no arguments, `deno repl`, `php -a` | `deno run x.ts`, `php x.php` |
| ssh, mosh, et | the host alone | `ssh host make` |
| telnet, ftp, sftp | input not redirected (sftp: no `-b`) | `sftp -b batch host` |
| psql, usql | no `-c` / `-f`, input not redirected | `psql -f x.sql`, `psql db < dump.sql` |
| mysql, mariadb, pgcli, mycli, litecli | no `-e` / `--execute`, input not redirected | `mysql -e '…'`, `mysql db < dump.sql` |
| sqlite3 | at most a database, input not redirected | `sqlite3 db 'select …'` |
| redis-cli | no command given | `redis-cli flushall` |
| mongosh | no `--eval` / `-f` / `.js` file | `mongosh x.js` |
| claude, codex, gemini, aider, opencode, cursor-agent, agent, amp, copilot, goose, crush, qwen, kiro, kiro-cli, droid, pi, cline | no `-p` / `--print` / `--prompt` / `-x` / `--execute` / `-m` / `--message`, no `exec` / `run` subcommand | `claude -p …`, `codex exec …` |
| mc | no arguments (Midnight Commander) | `mc mirror …` (MinIO's client) |
| hc | no arguments, or `attach` | `hc run …` |

A name in `ignore` or `also_ignore` wins: `"also_ignore": ["ssh"]` ignores
every `ssh`, with or without a remote command. Leaving a program out of
`ignore` doesn't affect the second list; to get toasts for, say, ended
`ssh` sessions, there's no setting (the second list is built in).

The shell side has one knob, an environment variable:
`HERDR_COMMAND_DONE_FLOOR` (seconds, default 5), the shortest command the
hook reports to the mod at all.

## Limits

- zsh only. bash or fish would need their own hook writing the same label.
- Inside tmux or screen the hook stays off: the terminal Herdr knows isn't
  the pane you're looking at.
- Finished commands are not in Herdr's Agents list or tab status dots: those
  only show agents, and a shell can't report as one. The item is separate.
- The Dock badge is the mod's alone: `setBadge` is last-call-wins, so another
  mod setting it would overwrite (none of Herdr's shipped mods does).
- A nested zsh in the same terminal reports its own commands; the outer one
  reports nothing for the nested shell (shells are ignored).
- The title names the first program that isn't a setup step (`cd`, `export`,
  `echo`, `sleep`…); for a line of only those (`sleep 35; false`) it's the
  first one. Naming is a rough word split, not a shell parser:
  `nice -n 10 make` comes out as "10".
- Aliases are expanded (zsh's own expansion, in `preexec`); functions and
  scripts are not looked into: a function `v() { nvim "$@" }` needs
  `"also_ignore": ["v"]`.
- "Told once" holds per Herdr app. Two Herdr apps attached to the same
  Herdr core each have their own shared state and lease, so both may tell
  the same command (as Herdr's own alerts do in each app).
- A suspended job is remembered only by the shell that suspended it; `fg`
  in a nested shell or after `disown` is timed from the `fg`.
- Only the layout's copy works: in a layout without the block (`main`,
  `terminals`, `win98`), long commands get no toast. The labels wait there,
  and are told when you switch back if they're under 10 minutes old.
- "Looking" means the window is active and visible and the terminal is the
  focused pane's (or what that pane shows). A terminal you see in a split but
  isn't focused still gets a toast, and stays pending until you focus it.
- Commands that end while Herdr isn't running get no toast (after 10 minutes
  their label is just removed).

## Revert

1. Remove the `[[ -n $HC_TERMINAL_ID … command-done.zsh ]]` line from
   `~/.zshrc`.
2. Remove the `command-done` block from your layout.
3. Delete `mods/command-done/` (and `data/command-done/`, which holds the
   log and `owner.json`, if you like). A leftover `command-done.event.*`
   label is harmless: `hc label <t> command-done.event.<pid>-<n>=` removes
   it. The `command-done.pending` and `command-done.handled` keys in
   `shared.json` are unused once the mod is gone.

## License

Apache License 2.0, see [LICENSE](../LICENSE). The item's glyph is Herdr's
own `icons/shell.svg`, read from the Herdr home.
