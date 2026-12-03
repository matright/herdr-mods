# Resume Claude sessions after a lost terminal

When herdr-core recovers a kept terminal (reboot, logout, core crash, its
root process killed), it starts a login shell in the terminal's last folder
with the same address, the same `created_ms` and the same labels, but a new
root pid; the original program never runs again. Build a mod that remembers
the Claude Code session in each Herdr terminal and resumes it in the
recovered shell, with a status bar item and a popup.

![Status bar item and popup](preview.png)

**State, in terminal labels (`hc label <t> k=v ...`; `k=` removes):**

- `claude.session` (session id), `claude.cwd` (its folder), `claude.argv`
  (JSON array of the kept flags), `claude.root` (the terminal's root `pid`
  when recorded), `claude.sent` (the root pid a resume was sent for).
- Labels persist in the core across reboots and go with the terminal.

**Sync loop (the layout block's copy only; never under `checking()`):**

- `cx.timer.every(3000)`, plus a `watchFolder(home() + "/.claude/sessions")`
  loop that wakes it (at most once a second: Claude rewrites the file on every
  status change). One pass at a time.
- For each terminal in `terminals()` with no `/` in its address (this
  computer), `state === "live"` and a `herdr.space` label:
  1. **Claude in front**: `foreground.argv[0]` basename `claude` (or `node` +
     a claude script; `program.key === "claude"` only when the root shell isn't
     in front). Claude renames its process to its version, so don't go by
     `foreground.name`. Skip if argv has `-p` / `--print`. Read
     `~/.claude/sessions/<foreground.pid>.json`; need `kind === "interactive"`
     and a `sessionId` of `[0-9A-Za-z-]`. Missing or invalid: leave the labels
     alone (claude starting). Else want session, cwd (the file's, else
     `foreground.cwd`), argv, root = `String(pid)`, and no `claude.sent`; one
     `hc label` call with only what differs. Remember what was written for
     15 s so a lagging `terminals()` doesn't cause rewrites.
  2. **No claude, `claude.root === String(pid)`**: claude ended. If the root
     shell is in front (`foreground.pid === pid` and a shell) and no child of
     the shell (`ps -A -o pid=,ppid=`) has a sessions file with this session
     (ctrl-z), remove all five labels.
  3. **No claude, another root pid**: recovered. If `claude.sent !== pid`, the
     root shell is in front, the switch is on, and it has been so for ≥ 2.5 s
     (first seen on an earlier pass): send. Keep `address:pid` in memory too,
     so a lagging label can't cause a second send.
- Send: `hc send <address> <command>`, then `hc label <address> claude.sent=<pid>`.
  Command: `claude <flags> --resume <id>`, each word plain if it matches
  `[A-Za-z0-9_./:@+,%-][A-Za-z0-9_./:@+,%=-]*`, else POSIX single-quoted
  (`'` → `'\''`); prefixed with `cd -- <cwd> && ` when `foreground.cwd`
  differs from `claude.cwd`. One toast per batch ("Resumed N Claude
  sessions", `icons/claude.svg`); failures in an error toast.
- `hc` from the app process has no `HC_TERMINAL_ID`, so `hc send` types the
  text as is. (Run from inside an agent's terminal, `hc send` wraps it in
  `<hc from=…>` tags: unset `HC_TERMINAL_ID` to test by hand.)

**Kept flags (allow-list over the exact argv):**

- With one value (`--flag value` or `--flag=value`): `--model`,
  `--permission-mode`, `--agent`, `--fallback-model`, `--add-dir`,
  `--settings`, `--mcp-config`, `--append-system-prompt`, `--allowedTools`,
  `--allowed-tools`, `--disallowedTools`, `--disallowed-tools`.
- Switches: `--dangerously-skip-permissions`,
  `--allow-dangerously-skip-permissions`, `--verbose`, `--strict-mcp-config`,
  `--ide`, `--chrome`, `--no-chrome`, `--debug`.
- Everything else is dropped; `--session-id` takes its value with it, and
  `--resume` / `-r` theirs when the next word isn't a flag.

**State of a tracked terminal (for the item and the popup):**

- `claude.root === pid`: running. `claude.sent === pid`: "resume sent" while
  claude is in front or for 20 s after the send (the send time is in
  `shared("claude-resume.sent")`, so the popup copy sees it), then "resume
  sent, not running". Otherwise "to resume" (or "resume sent" if a claude is
  already in front).

**What you see (status item):**

- `mod.json`: `{"place": "none", "title": "Claude sessions", "palette": [...]}`.
  A 130 px block beside `workspace-status` in a 28 px row
  (`"resizable": false`), keeping `workspace-status`'s block id `status`.
- Same look as `workspace-status`: `bg(t.chrome)`, `border_t(1)`,
  `border_color(t.border)`, `text_size(11.8)`, right-aligned; an inner 20 px
  `h_flex` with 8 px padding, 5 px rounded, `hover` `bg(t.hover)`, a 13 px
  `svg("icons/claude.svg")` (Herdr's glyph; `svg()` tints it with the text
  color) and the text: "resuming…" (`working`), "N to resume" (`blocked`;
  counts "to resume" and "not running"), "N synced" (`muted`), "no sessions"
  (`dim`).
- Click: opens the same mod with `openOverlay({mod: "claude-resume", kind:
  "popup", width: 360, height, at, props: {popup: true}})`, `at` right-aligned
  with the item and just above it, from the `on_mouse_down` event's `bounds`.
  Read the props with `props()`, not `init`'s argument.

**What you see (popup, 360 px):**

- `popover` background, 6 px padding, 12.5 px text. Title row (28 px): icon,
  "Claude sessions" semibold, "Esc" dim.
- Rows (44 px, up to 8 then it scrolls; the list gets an explicit height, as
  a popup sizes to its content): a 7 px dot (running `ansi2`, to resume and
  not running `blocked`, resume sent `working`), the `where` label, the first
  8 characters of the session id (dim, right), then folder basename · state
  word (11 px, dim; the word `blocked` when it needs you). Hover `bg(t.hover)`;
  click: close, `space.select {id}`, `tab.select {id}`, `pane.focus {terminal}`.
  Rows to resume get 22 px Resume (`solid`) and Forget buttons that stop
  propagation.
- Footer (36 px, `border_t`): the "Resume automatically after a restart"
  checkbox (confirm-close's look) and "Resume all" when any row waits at its
  shell prompt. Esc closes (`closeOverlay(props().overlay)`).
- Height: 80 + rows × 44.

**The switch:**

- `settings.json` `"claude_resume": {"auto": bool}`, absent = true. Read the
  file with `readTextFile` (`settings()` drops unknown keys). The checkbox
  writes it: read, edit, `writeTextFile(path, text, raw)` with the read text
  as `expected`, up to 3 tries.

**Palette:** "Claude sessions" → `claude-resume.open`; "Resume Claude
sessions" → `claude-resume.resume`; the block's copy reads them with
`nextCommand()`.

**Done when:**

- `herdr-app check` passes.
- Running Claude terminals get the labels within seconds; the item says
  "N synced".
- In a throwaway space: start `claude` in a folder with a space in its name,
  send it a prompt, `kill -KILL` the terminal's root shell. Within ~10 s the
  core recovers it, the item shows "1 to resume", then the mod types
  `claude … --resume <id>`, the old conversation is back, a toast says so and
  `claude.root` is the new pid.
- Quitting claude removes the labels; ctrl-z keeps them.
- With `"auto": false`, a recovery shows "1 to resume" and nothing is sent;
  Resume brings it back.
- A resume that fails (bad session, untrusted folder) is not sent again and
  shows as "to resume".
