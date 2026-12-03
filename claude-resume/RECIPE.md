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
     `foreground.cwd`; left out when neither is known), argv, root =
     `String(pid)`, and no `claude.sent`; one `hc label` call with only what
     differs. Remember what was written for 15 s so a lagging `terminals()`
     doesn't cause rewrites.
  2. **No claude in front, `claude.root === String(pid)`** (whatever is in
     front): claude may have ended. Keep `{since, passes}` in memory per
     `address:root`; act only from the second pass on and ≥ 10 s after
     `since` (at shutdown claude exits a moment before Herdr; never clear on
     the first sighting). Then one `ps -A -o pid=,ppid=` per pass (5 s
     timeout): if any descendant of the root pid, at any depth, has a
     sessions file naming this session (ctrl-z, a nested bash), keep the
     labels; if ps fails, keep them too; else remove all five. Drop the
     entry when the condition no longer holds.
  3. **No claude, another root pid**: recovered. If `claude.sent !== pid`, no
     entry for `address:pid` in the shared sent map, not tried before by
     this copy, the root shell is in front and is a supported shell, the
     switch is on, and it has been so for ≥ 2.5 s (first seen on an earlier
     pass): resume it (automatic: once per `address:pid`, kept in memory).
  At the end of a pass, prune the shared sent map (below) and `cx.notify()`
  if any row is "resume sent" (it turns into "not running" with time alone).
- **Resume (every path: the pass, the palette, the popup's buttons; one
  function in core.js)**, given the terminal as last seen:
  1. Re-read it from `terminals()` by address; skip (no error) if it's gone,
     its pid differs, its session label differs or it is now recorded
     (`claude.root === pid`), or claude is in front.
  2. Shared map `shared("claude-resume.sent")` = `{ "<address>:<pid>": ms }`.
     Skip if it has this key less than 20 s old. Automatic: skip if it has
     the key at all or `claude.sent === pid`. A person's Resume on a "resume
     sent, not running" row may send again after those 20 s.
  3. Throw (shown in the error toast) if the root shell isn't in front, or
     isn't `sh`/`bash`/`zsh`/`dash`/`ksh`/`mksh` (basename of
     `foreground.argv[0]` or `name`, leading `-` dropped), or no valid id.
  4. Claim: `setShared` the key with `Date.now()`, with no await since the
     checks (copies share one JS thread and `shared()` reads a `setShared()`
     back at once, so this is atomic across the bar and popup copies).
  5. `hc label <address> claude.sent=<pid>`; on failure undo the claim and
     report "nothing sent". Re-read the terminal: if it changed, undo both
     and skip.
  6. `hc send <address> <command>`. Nonzero exit: undo both (nothing typed)
     and throw hc's message. Rejected (timeout, couldn't run): keep both
     (it may have been typed) and say so.
- Command: `claude <flags> --resume <id>`, each word plain if it matches
  `[A-Za-z0-9_./:@+,%-][A-Za-z0-9_./:@+,%=-]*`, else POSIX single-quoted
  (`'` → `'\''`); prefixed with `cd -- <cwd> && ` when `foreground.cwd`
  differs from `claude.cwd`. One toast per batch ("Resumed N Claude
  sessions", `icons/claude.svg`); failures in an error toast; a person's
  Resume that sent nothing: an info toast "Nothing to resume".
- Prune the shared map each pass (when `terminals()` isn't empty): drop keys
  whose terminal is gone or has another pid, and entries over 10 minutes old
  (the `claude.sent` label is the lasting record).
- Run hc as `exec("env", ["-u", "HC_TERMINAL_ID", "hc", ...args])`: with
  that variable set (Herdr started from one of its own terminals, or testing
  by hand from an agent's terminal), `hc send` wraps the text in
  `<hc from=…>` tags, which a shell reads as redirections. `exec` and `hc()`
  otherwise behave the same (same binary from PATH, same JSON errors).

**Kept flags (allow-list over the exact argv):**

- With one value (`--flag value` or `--flag=value`): `--model`,
  `--permission-mode`, `--agent`, `--fallback-model`, `--settings`,
  `--append-system-prompt`.
- Variadic, as in claude's parser: `--add-dir`, `--mcp-config`,
  `--allowedTools`, `--allowed-tools`, `--disallowedTools`,
  `--disallowed-tools` keep every following word up to the next option (a
  word of 2+ characters starting with `-`), dropped if there is none;
  their `--flag=value` form keeps that one value only.
- Switches: `--dangerously-skip-permissions`,
  `--allow-dangerously-skip-permissions`, `--verbose`, `--strict-mcp-config`,
  `--ide`, `--chrome`, `--no-chrome`, `--debug`.
- Everything else is dropped; `--session-id` takes its value with it, and
  `--resume` / `-r` theirs when the next word isn't a flag.

**State of a tracked terminal (for the item and the popup):**

- `claude.root === pid`: running. Else claude in front, or the shared map
  has `address:pid` under 20 s old: "resume sent". Else `claude.sent === pid`
  or the map has the key: "resume sent, not running". Else "to resume".
- A row to resume says why it can't be resumed from here: "shell busy" (the
  root shell isn't in front) or "unsupported shell"; such rows get no
  Resume button.

**What you see (status item):**

- `mod.json`: `{"place": "none", "title": "Claude sessions", "palette": [...]}`.
  A 130 px block beside `workspace-status` in a 28 px row
  (`"resizable": false`), keeping `workspace-status`'s block id `status`.
- Same look as `workspace-status`: `bg(t.chrome)`, `border_t(1)`,
  `border_color(t.border)`, `text_size(11.8)`, right-aligned; an inner 20 px
  `h_flex` with 8 px padding, 5 px rounded, `hover` `bg(t.hover)`, a 13 px
  `svg("icons/claude.svg")` (Herdr's glyph; `svg()` tints it with the text
  color) and the text: "N to resume" (`blocked`; counts "to resume" and
  "not running"; if a resume is also under way the icon turns `working` and
  pulses with `.loop("opacity", …)` on a wrapper), else "resuming…"
  (`working`, pulsing), "N synced" (`muted`), "no sessions" (`dim`). A
  `tooltip` gives the full count ("3 running, 1 resuming, 1 to resume").
- Click: opens the same mod with `openOverlay({mod: "claude-resume", kind:
  "popup", width: 360, height, at, props: {popup: true}})`, `at` right-aligned
  with the item and just above it, from the `on_mouse_down` event's `bounds`.
  Read the props with `props()`, not `init`'s argument.

**What you see (popup, 360 px):**

- `popover` background, 6 px padding, 12.5 px text. Title row (28 px): icon,
  "Claude sessions" semibold, "Esc" dim.
- Rows (44 px): a 7 px dot (running `ansi2`, to resume and
  not running `blocked`, resume sent `working`), the `where` label, the first
  8 characters of the session id (dim, right), then folder basename · state
  word (11 px, dim; the word `blocked` when it needs you; "(reason)" after
  it). Hover `bg(t.hover)`;
  click: close, `space.select {id}`, `tab.select {id}`, `pane.focus {terminal}`.
  Rows to resume get 22 px Resume (`solid`) and Forget buttons that stop
  propagation. Forget removes all five labels (`k=` for each, whatever the
  row's snapshot shows).
- Footer (36 px, `border_t`): the "Resume automatically after a restart"
  checkbox (confirm-close's look) and "Resume all" when any row has a
  Resume button. Esc closes (`closeOverlay(props().overlay)`).
- Height at open: 80 + min(max(rows, 1), 8) × 44, with the row count passed
  in the props (`fit`). A popup is only as tall as its content's minimum
  height, so the list is `flex_1().min_h(min(max(fit, 1), 8) × 44)
  .overflow_y_scrollbar()` between the fixed title and footer (with
  `min_h(44)` it showed one row of seven); rows added later scroll, the
  footer stays.
- Draw both from plain data in `ui.js` (`statusItem(counts, theme, on)`,
  `popupView({rows, auto, resumeAll}, theme, on)`, rows
  `{key, where, session, folder, state, reason, canResume}`); `main.js`
  maps terminals to that data. A scratch mod can then draw the real UI with
  made-up rows (for a screenshot) from a copy of `ui.js`: a mod can't import
  outside its own folder.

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
- Quitting claude removes the labels about 10 s later; ctrl-z keeps them;
  claude quit inside a nested `bash` (staying in bash) removes them too.
- The palette's `claude-resume.resume` (or the popup's Resume) fired while
  the automatic resume is pending, or just after it, sends nothing more:
  `hc read` shows one `claude … --resume`.
- With `"auto": false`, a recovery shows "1 to resume" and nothing is sent;
  Resume brings it back.
- A resume that fails (bad session, untrusted folder) is not sent again and
  shows as "to resume".
