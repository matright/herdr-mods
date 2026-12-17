# claude-resume

After a reboot, logout or core crash, herdr-core brings every kept terminal
back in place, but as a plain shell: "its original command is never run
again". Your Claude Code sessions are gone from their tabs, and nothing says
which session was where.

claude-resume is a Herdr mod that fixes that, like tmux-resurrect: it
remembers the Claude session running in each Herdr terminal, and when the
core brings the terminal back it types `claude --resume <that session>` into
the new shell, in the right folder, with the flags it was started with.

![Status bar item and popup (Herdr 0.1.18 layout)](preview.png)

Tested on macOS with Herdr 0.1.18 and 0.1.19 and Claude Code 2.1.335.

## What you see

- A small item: in Herdr 0.1.19's `main` layout, which has no status bar, a
  row in the sidebar just above its footer (the glyph alone when the sidebar
  is folded to the rail); in a layout that still has a status bar, at its
  right end next to Herdr's own (`workspace-status`). It shows the Claude
  glyph and
  - **N synced**: N Claude sessions are remembered, all running;
  - **N to resume** (in the theme's `blocked` color): N terminals came back
    without their session (auto-resume off, the terminal busy, or a resume
    that didn't start);
  - **resuming…** while a resume is under way (if others still wait, the
    text stays "N to resume" and the icon pulses instead);
  - **no sessions** (dim) when no Herdr terminal runs Claude Code.

  Hover it for the full count ("3 running, 1 resuming, 1 to resume").
- Click it for the **Claude sessions** popup: one row per remembered
  terminal with a state dot (running, to resume, resume sent, resume sent but
  not running), the space / tab, the folder and a short session id. Click a
  row to go to that terminal. Rows to resume get **Resume** and **Forget**
  buttons; a row that can't be resumed from here says why ("shell busy",
  "unsupported shell", "unsupported characters") and has only Forget. At the bottom, **Resume
  automatically after a restart** and, when something waits, **Resume all**.
  The list scrolls, so the footer stays in view. Esc closes it.
- After a resume, a toast: "Resumed 2 Claude sessions".
- The command palette has **Claude sessions** (the popup) and **Resume Claude
  sessions** (resume every terminal waiting at its shell prompt, "to resume"
  or "resume sent, not running": it sends again to those, as their Resume
  button does).

## How it works

State lives in labels on each terminal, set with `hc label`, so the core
keeps it across reboots and it goes when the terminal closes:

| Label | Value |
|---|---|
| `claude.session` | the session id |
| `claude.cwd` | the session's folder |
| `claude.argv` | JSON array of the claude flags worth keeping |
| `claude.root` | the terminal's root when recorded: `<pid>@<boot id>` |
| `claude.sent` | the root a resume was already sent for: `<pid>@<boot id>` |

A root pid alone can't tell "the same shell" from "a shell the core
recovered": pids start over at each boot and macOS hands them out in order,
so a shell recovered early in a later boot can get the very pid recorded.
So the root is kept with this boot's id (macOS `kern.bootsessionuuid`,
Linux `/proc/sys/kernel/random/boot_id`; the pid alone if neither can be
read). Labels written as a plain pid by an earlier version are compared by
pid and rewritten in the new form the next time claude is seen in front.

The layout block's copy of the mod checks every 3 seconds, and whenever
`~/.claude/sessions/` changes, each live Herdr terminal on this computer:

- **Claude runs in front**: it reads Claude Code's own record of the running
  session, `~/.claude/sessions/<claude's pid>.json` (interactive sessions only;
  `claude -p` runs are skipped), and updates the labels if anything differs.
  That file follows `/clear` and `/resume`, so the labels name the session on
  screen.
- **Claude is gone, same root shell**: claude ended (you quit it), so the
  labels are removed, but only once claude has been gone for 10 seconds
  over at least two checks (at shutdown claude can exit a moment before
  Herdr does, and that must not erase the record), and only if no process
  under the terminal's root shell, at any depth, still has a sessions file
  naming the session: a claude suspended with ctrl-z, or quit inside a
  nested `bash` / `poetry shell` / `nix develop`, is handled right. If the
  process list can't be read (or runs past 2000 processes), the labels stay.
- **Claude is gone, another root** (a new pid, or the same pid in a later
  boot): the core recovered the terminal (its address, `created_ms` and
  labels survive; its root process is new). Once the new shell has been at
  its prompt for a couple of seconds, the mod runs
  `hc send <terminal> "command cd -- <folder> && claude <flags> --resume <id>"`
  (`cd` only if the shell isn't already there, `command` so a `cd` function
  such as zoxide's is skipped, `builtin` instead in zsh; every word
  shell-quoted). `hc send` pastes into the terminal, so a folder or flag
  with a control character (ESC, CR, ^C…) is never typed: the row says
  "unsupported characters" and you resume by hand. When claude comes up,
  the labels pick up the new root.
- **Once per recovery**: every way of resuming (the automatic one, the
  popup's buttons, the palette) goes through one step that re-reads the
  terminal just before sending, skips it if anything changed (root pid,
  session, claude already in front, the shell busy), and claims the
  terminal in shared state (`claude-resume.sent`, keyed by terminal and
  root pid) before its first await, so two copies of the mod can't both
  send. It then sets `claude.sent=<root>` and only then sends; if
  `hc send` reports a failure, both are undone (nothing was typed) and the
  error toast says why; if `hc send` doesn't answer within 10 seconds (it
  waits while you have something typed at the prompt), they stay, so it is
  not typed twice. The automatic resume sends to a terminal once: after it
  sent, or `hc send` failed, the terminal shows as "resume sent, not
  running" (or "to resume") until you Resume or Forget it. If something is
  in the way at that moment (the shell busy), it says nothing and tries
  again on a later check. Resume on such a row sends again, but never
  within 20 seconds of the last send.
- **Shells**: the command uses POSIX quoting and `&&`, so it is only typed
  into `sh`, `bash`, `zsh`, `dash`, `ksh` and `mksh`. Other root shells
  (fish, csh/tcsh, nu, elvish, xonsh, pwsh) quote differently: their
  terminals show as "to resume (unsupported shell)" and you resume by hand.
- `hc` runs with `HC_TERMINAL_ID` unset (`env -u HC_TERMINAL_ID hc …`), so
  `hc send` never wraps the text in `<hc from=…>` tags.

Kept flags, with their value: `--model`, `--permission-mode`, `--agent`,
`--fallback-model`, `--settings`, `--append-system-prompt`; with all their
values: `--add-dir`, `--mcp-config`, `--allowedTools` / `--allowed-tools`,
`--disallowedTools` / `--disallowed-tools` (every following word up to the
next option, as claude's own parser reads them: a prompt right after them
was one of their values to claude too); the `--flag=value` form of any of
these keeps that one value; switches: `--dangerously-skip-permissions`,
`--allow-dangerously-skip-permissions`, `--verbose`, `--strict-mcp-config`,
`--ide`, `--chrome`, `--no-chrome`, `--debug`. Everything else is dropped
(`--resume`, `--continue`, `--session-id`, `--fork-session`, a prompt). Inline
JSON given to `--settings` or `--mcp-config` (a value starting with `{`) is
dropped too, since it may hold keys and labels aren't a place for them: a
file path is kept, and `--mcp-config` keeps its other values (the flag goes
if none is left). The argv comes from the core exactly, so values with
spaces survive.

## Install

Your Herdr home is `~/.config/herdr-app` unless `HERDR_APP_HOME` says
otherwise (`herdr-app --help` shows it).

1. Copy `mods/claude-resume/` (`main.js`, `core.js`, `ui.js`, `check.svg`,
   `mod.json`) into `<herdr home>/mods/`.
2. Check it:

   ```sh
   herdr-app check ~/.config/herdr-app/mods/claude-resume
   ```

3. Put it in your layout. Shipped layouts are read-only, so use a clone
   (`herdr-app do layout.clone '{"name":"main","as":"my-main"}'`).

   **Herdr 0.1.19 `main`** (no status bar): in `layouts/my-main.json`, in the
   `"sidebar"` column, add this block just before the `"sidebar-footer"`
   block:

   ```json
   { "id": "claude-resume", "type": "block", "size": { "px": 28 }, "content": { "mod": "claude-resume", "props": { "sidebar": true } } }
   ```

   `sidebar: true` draws it in the sidebar footer's style: left-aligned, a
   hairline above, the glyph alone when the sidebar is folded to the rail
   (under 160 px), and the popup opening from its left edge.

   A mod's copy starts the first time it shows. With Settings › Look ›
   Sidebar button set to **Hide** and the sidebar hidden when Herdr starts,
   nothing is recorded or resumed until you show the sidebar. The default,
   **Fold to rail**, keeps the item shown.

   **A layout with a status bar** (Herdr 0.1.18's `main`): replace the
   bottom status block

   ```json
   { "id": "status", "type": "block", "size": { "px": 28 }, "content": { "mod": "workspace-status" } }
   ```

   with a row holding it and this mod:

   ```json
   {
     "id": "status-bar",
     "type": "row",
     "size": { "px": 28 },
     "resizable": false,
     "children": [
       { "id": "status", "type": "block", "size": { "weight": 1 }, "content": { "mod": "workspace-status" } },
       { "id": "claude-resume", "type": "block", "size": { "px": 130 }, "content": { "mod": "claude-resume" } }
     ]
   }
   ```

   At the left end of a status row, add `"props": { "align": "left" }` to the
   block's `content`: the item is drawn left-aligned and its popup opens from
   its left edge instead of its right.

   The mod only works while its block is in the shown layout (hidden is
   fine): the block's copy is the one that records and resumes.
4. Running Claude sessions get their labels within seconds:
   `hc get <terminal> --json | jq .labels`.

## Setting

In `<herdr home>/settings.json`:

```json
"claude_resume": { "auto": true }
```

`false`: remember sessions, but don't resume on your own; the item
says "N to resume" and the popup's Resume / Resume all do it. Absent means
`true`. The popup's checkbox writes it, changing only that key's text. A
settings.json with comments or trailing commas is still read, but the
checkbox won't rewrite it (an error toast says so): set it by hand there.
Herdr's Settings screen can't show it (its sections are built in), but keeps
it when it saves.

## Limits

- This computer only: terminals on other machines (`machine/t7`) are skipped,
  since their `~/.claude/sessions` is over there.
- It relies on Claude Code's `~/.claude/sessions/<pid>.json`, which isn't
  documented and may change. It never reads the `.key` files beside it.
  `CLAUDE_CONFIG_DIR` isn't supported: it reads `~/.claude/sessions` only.
- The 2.5 second wait checks that the recovered root shell is in front, not
  that its prompt has finished loading. A slow rc file, a p10k instant
  prompt or an update question at login can swallow or garble the typed
  command; the row then shows "resume sent, not running" and Resume (or the
  palette's Resume Claude sessions) sends it again.
- A session quit while Herdr isn't running (say, in `hc attach` from another
  terminal) keeps its labels, and is resumed after the next recovery.
- Quitting claude removes its record about 10 seconds later, not at once; a
  recovery within those seconds still resumes it.
- Only `sh`, `bash`, `zsh`, `dash`, `ksh` and `mksh` root shells are resumed
  (see Shells above).
- Environment variables on the command line (`CLAUDE_TTS=1 claude`) aren't
  kept: the core reports argv, not the environment.
- Only the layout's copy records: in a layout without this mod's block,
  nothing is recorded or resumed. Herdr must be running after the reboot for
  the resume to happen (it happens when Herdr starts).
- A terminal whose shell has something else in front after recovery
  (you started a program) isn't resumed while it does; it shows as "to
  resume (shell busy)", and is resumed once its shell is back in front.
- A record written by an earlier version (a plain root pid) can't be told
  apart from a later boot's shell with the same pid; it is upgraded as soon
  as claude is seen running in front, so this only matters for a session
  that was not running when this version was installed.

## Revert

Remove the `claude-resume` block from your layout (in a status bar, put
the `status` block back in place of the row), then delete
`mods/claude-resume/`. To drop the labels it set:
`hc label <terminal> claude.session= claude.cwd= claude.argv= claude.root= claude.sent=`
(or just leave them; nothing else reads them).

## License

Apache License 2.0, see [LICENSE](../LICENSE). The icon is Herdr's own
`icons/claude.svg`, read from the Herdr home.
