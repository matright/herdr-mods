# claude-resume

After a reboot, logout or core crash, herdr-core brings every kept terminal
back in place, but as a plain shell: "its original command is never run
again". Your Claude Code sessions are gone from their tabs, and nothing says
which session was where.

claude-resume is a Herdr mod that fixes that, like tmux-resurrect: it
remembers the Claude session running in each Herdr terminal, and when the
core brings the terminal back it types `claude --resume <that session>` into
the new shell, in the right folder, with the flags it was started with.

![Status bar item and popup](preview.png)

Tested on macOS with Herdr 0.1.18 and Claude Code 2.1.335.

## What you see

- A small item at the right end of the status bar, next to Herdr's own
  (`workspace-status`): the Claude glyph and
  - **N synced**: N Claude sessions are remembered, all running;
  - **N to resume** (in the theme's `blocked` color): N terminals came back
    without their session (auto-resume off, the terminal busy, or a resume
    that didn't start);
  - **resuming…** while it sends a resume;
  - **no sessions** (dim) when no Herdr terminal runs Claude Code.
- Click it for the **Claude sessions** popup: one row per remembered
  terminal with a state dot (running, to resume, resume sent, resume sent but
  not running), the space / tab, the folder and a short session id. Click a
  row to go to that terminal. Rows to resume get **Resume** and **Forget**
  buttons. At the bottom, **Resume automatically after a restart** and, when
  something waits, **Resume all**. Esc closes it.
- After a resume, a toast: "Resumed 2 Claude sessions".
- The command palette has **Claude sessions** (the popup) and **Resume Claude
  sessions** (resume every terminal waiting at its shell prompt).

## How it works

State lives in labels on each terminal, set with `hc label`, so the core
keeps it across reboots and it goes when the terminal closes:

| Label | Value |
|---|---|
| `claude.session` | the session id |
| `claude.cwd` | the session's folder |
| `claude.argv` | JSON array of the claude flags worth keeping |
| `claude.root` | the terminal's root pid when recorded |
| `claude.sent` | the root pid a resume was already sent for |

The status bar copy of the mod checks every 3 seconds, and whenever
`~/.claude/sessions/` changes, each live Herdr terminal on this computer:

- **Claude runs in front**: it reads Claude Code's own record of the running
  session, `~/.claude/sessions/<claude's pid>.json` (interactive sessions only;
  `claude -p` runs are skipped), and updates the labels if anything differs.
  That file follows `/clear` and `/resume`, so the labels name the session on
  screen.
- **Claude is gone, same root shell**: claude ended (you quit it), so the
  labels are removed. A claude suspended with ctrl-z keeps them.
- **Claude is gone, new root pid**: the core recovered the terminal (its
  address, `created_ms` and labels survive; its root process is new). Once
  the new shell has been at its prompt for a couple of seconds, the mod runs
  `hc send <terminal> "cd -- <folder> && claude <flags> --resume <id>"`
  (`cd` only if the shell isn't already there; every word shell-quoted) and
  sets `claude.sent`. When claude comes up, the labels pick up the new root
  pid. A resume is sent at most once per recovery: if it fails or you quit
  it, the terminal shows as "to resume" until you Resume or Forget it.

Kept flags, with their value: `--model`, `--permission-mode`, `--agent`,
`--fallback-model`, `--add-dir` (one value), `--settings`, `--mcp-config`
(one value), `--append-system-prompt`, `--allowedTools` / `--allowed-tools`,
`--disallowedTools` / `--disallowed-tools` (and their `--flag=value` forms);
switches: `--dangerously-skip-permissions`,
`--allow-dangerously-skip-permissions`, `--verbose`, `--strict-mcp-config`,
`--ide`, `--chrome`, `--no-chrome`, `--debug`. Everything else is dropped
(`--resume`, `--continue`, `--session-id`, `--fork-session`, a prompt). The
argv comes from the core exactly, so values with spaces survive.

## Install

Your Herdr home is `~/.config/herdr-app` unless `HERDR_APP_HOME` says
otherwise (`herdr-app --help` shows it).

1. Copy `mods/claude-resume/` (`main.js`, `core.js`, `check.svg`,
   `mod.json`) into `<herdr home>/mods/`.
2. Check it:

   ```sh
   herdr-app check ~/.config/herdr-app/mods/claude-resume
   ```

3. Put it in your layout. Shipped layouts are read-only, so use a clone
   (`herdr-app do layout.clone '{"name":"main","as":"my-main"}'`). In
   `layouts/my-main.json`, replace the bottom status block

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

   The mod only works while its block is in the shown layout (hidden is
   fine): the block's copy is the one that records and resumes.
4. Running Claude sessions get their labels within seconds:
   `hc get <terminal> --json | jq .labels`.

## Setting

In `<herdr home>/settings.json`:

```json
"claude_resume": { "auto": true }
```

`false`: remember sessions, but don't resume on your own; the status bar
says "N to resume" and the popup's Resume / Resume all do it. Absent means
`true`. The popup's checkbox writes it. Herdr's Settings screen can't show it
(its sections are built in), but keeps it when it saves.

## Limits

- This computer only: terminals on other machines (`machine/t7`) are skipped,
  since their `~/.claude/sessions` is over there.
- It relies on Claude Code's `~/.claude/sessions/<pid>.json`, which isn't
  documented and may change. It never reads the `.key` files beside it.
- Environment variables on the command line (`CLAUDE_TTS=1 claude`) aren't
  kept: the core reports argv, not the environment.
- Only the layout's copy records: in a layout without this mod's block,
  nothing is recorded or resumed. Herdr must be running after the reboot for
  the resume to happen (it happens when Herdr starts).
- A terminal whose shell has something else in front after recovery
  (you started typing a program) isn't resumed automatically; it shows as
  "to resume".

## Revert

Put the `status` block back in your layout in place of the row, then
delete `mods/claude-resume/`. To drop the labels it set:
`hc label <terminal> claude.session= claude.cwd= claude.argv= claude.root= claude.sent=`
(or just leave them; nothing else reads them).

## License

Apache License 2.0, see [LICENSE](../LICENSE). The icon is Herdr's own
`icons/claude.svg`, read from the Herdr home.
