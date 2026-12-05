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
  - the command runs an interactive or full-screen program (editors,
    pagers, `top`, `ssh`, `tmux`, agents such as `claude` or `codex`, REPLs;
    the full list is below), anywhere in the line: `cd x && nvim` too;
  - you stopped it yourself: ctrl-c (SIGINT) or ctrl-z (SIGTSTP).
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
   `HC_TERMINAL_ID` is set) records the time in `preexec` and, in `precmd`,
   the duration and `$?`. Commands shorter than a floor (5 s) stop there: no
   process is started.
2. For a longer one it runs, in the background,

   ```sh
   hc label "$HC_TERMINAL_ID" 'command-done.event={"id":"t95-32793-1796428182-2","cmd":"sleep 35","code":0,"secs":35,"at":1796428182}'
   ```

   (`sig` is added, e.g. `"INT"`, when the exit code is 128 + a signal).
3. The `command-done` mod, in a sidebar block of the layout, checks
   `terminals()` every second for that label. It reads `settings.json`,
   decides (threshold, ignore list, ctrl-c, stale events), checks whether
   you're looking at the terminal (`focused()` and `window().active` /
   `visible`), and posts `notify({title, body, level, action})` with
   `action` `pane.focus {terminal}` (`terminal.peek` for a terminal without a
   pane), then `playSound("done")`, and adds the entry to the shared state
   `command-done.pending`.
4. It then removes the label (`hc label <t> command-done.event=`), and keeps
   the event's id in its `localStorage` for a day, so a command is never told
   twice, even if the removal fails or the mod reloads. Events older than
   `max_age_seconds` (10 minutes: Herdr was closed when it finished) are
   dropped without a toast.
5. Every second it also drops pending entries you've looked at, whose
   terminal is gone, or older than a day; then sets the badge
   (`setBadge("2")` / `setBadge(null)`) and resizes its own block
   (`layout.resize {id, px: 28 | 0}`) when the count goes to or from 0.

The mod's last 20 decisions are in its `localStorage`, readable in
`~/.config/herdr-app/data/command-done/store-*.json` (`log`: terminal, outcome
such as `posted: make failed (exit 2)` / `skipped: short` / `skipped: looking`
/ `cleared: looked at` / `cleared: terminal gone`, and the window and focus
it judged "looking" on).

## Install

Your Herdr home is `~/.config/herdr-app` unless `HERDR_APP_HOME` says
otherwise.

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
   in `layouts/.state/`). `"collapse": false` in its props keeps the row,
   saying "No finished commands" when empty. Without `"sidebar": true` the
   block draws nothing (toasts and badge only), so it can live in any
   always-shown spot at `px: 0`. Keep the block shown: a mod only runs while
   its block has been shown, so with Settings › Look › Sidebar button set to
   **Hide** and the sidebar hidden when Herdr starts, nothing is told until
   you show it. Then `herdr-app do command-done.test` should post a sample
   toast.
4. Add one line at the end of `~/.zshrc`:

   ```zsh
   [[ -n $HC_TERMINAL_ID && -r ~/.config/herdr-app/mods/command-done/command-done.zsh ]] && source ~/.config/herdr-app/mods/command-done/command-done.zsh
   ```

   New Herdr terminals pick it up; in an open one, `source ~/.zshrc`.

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
| `ignore` | the list below | Programs that never get a toast. Replaces the built-in list. |
| `also_ignore` | `[]` | Added to the list (built-in or yours). |
| `sound` | `true` | `false`: toast without the sound. `sounds.enabled: false` mutes it too. |
| `max_age_seconds` | `600` | An event older than this when the mod sees it is dropped. |

The mod reads the file each time an event arrives, so changes apply to the
next command. Herdr's `settings()` drops keys it doesn't know, which is why
the mod reads `settings.json` itself; Herdr's Settings screen keeps the key
when it saves. Comments and trailing commas are tolerated.

The built-in `ignore` list: vi, vim, nvim, view, vimdiff, nvimdiff, nano,
pico, emacs, emacsclient, micro, hx, helix, kak, joe, ne; less, more, most,
man, info, tldr; top, htop, btop, btm, atop, glances, nvtop, watch, iftop,
nethogs; ssh, mosh, telnet, sftp, ftp, et, tmux, screen, zellij, hc, herdr;
sh, bash, zsh, fish, nu, dash, ksh, tcsh, csh, xonsh, pwsh, su; claude,
codex, gemini, aider, opencode, cursor-agent, agent, amp, copilot, goose,
crush, qwen, kiro, kiro-cli, droid, pi, cline; lazygit, lazydocker, tig,
gitui, k9s, yazi, ranger, nnn, lf, mc, fzf, sk, ncdu, gdu, visidata, vd,
bpytop; ipython, irb, ghci, psql, mysql, mariadb, sqlite3, redis-cli,
mongosh, pgcli, mycli, litecli, usql. Also python, python3, node, bun, deno,
ruby, lua, R, julia, erl, iex, scala, clj and php when run with no arguments
(a REPL); `python train.py` is not ignored.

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
- Aliases are matched as typed: `alias v=nvim` needs `"also_ignore": ["v"]`.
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
3. Delete `mods/command-done/` (and `data/command-done/` if you like).
   A leftover `command-done.event` label is harmless:
   `hc label <t> command-done.event=` removes it. The `command-done.pending`
   key in `shared.json` is unused once the mod is gone.

## License

Apache License 2.0, see [LICENSE](../LICENSE). The item's glyph is Herdr's
own `icons/shell.svg`, read from the Herdr home.
