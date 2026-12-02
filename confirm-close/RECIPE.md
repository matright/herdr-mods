# Close, confirmed

Cmd-W and Cmd-Q no longer act straight away. Cmd-W opens a small dialog
that names the tab, says what runs in it and closes it only when you confirm;
Cmd-Q does the same for quitting Herdr. Pressing the key a second time
confirms, Esc cancels.

![Close tab](preview.png)

**What you see (Cmd-W):**

- A centered dialog, 420×160 px, that dims the window; `popover` background,
  18px padding, 12px gaps, 13px text.
- Top row: the title in 15px semibold `foreground`, truncated with an
  ellipsis, and "Esc" in 11px `dim` on the right. The title is
  `Close "<name>"?`: the tab's name if someone named it, else the name or
  title of its first pane (what the tab bar shows), else `Close tab <n>?`.
- Body in `muted`: "Ends N terminal(s)", then ", including M agent(s)" when
  some report a status, with the non-idle counts in brackets
  ("1 working, 1 blocked"). If it is the space's last tab, it adds
  `It is the last tab, so the space "<space>" closes too.` The body turns
  `blocked` colored when an agent in the tab is working or blocked.
- Bottom row, 12px text: on the left a "Don't ask again" checkbox (a 14px
  box, 4px rounded, `input` border; checked: `solid` fill with an 11px
  `check.svg` in `solid_foreground`; label `muted`, `foreground` on hover;
  the whole row toggles). On the right Cancel (32px high, `raised` with an
  `input` border) and Close tab (`solid` / `solid_foreground`), 8px rounded.
- If no tab is focused the title is "No tab to close" and only Cancel shows
  (no checkbox).

**How it behaves (Cmd-W):**

- Cmd-W opens the dialog for the tab shown when it opens; that tab is fixed,
  so a tab change behind the dialog can't redirect the close.
- Cmd-W again, Enter or Close tab: closes the dialog and runs
  `tab.close {id, confirmed: true}`. `confirmed` skips Herdr's own
  "Close space?" for the last tab, since this dialog already said so.
- Esc, Cancel or a click beside the dialog: the dialog closes and the tab
  stays.
- The second Cmd-W reaches the dialog through the `mod:confirm-close-tab`
  key section as `confirm-close-tab.confirm`, read with `nextCommand()`;
  `on_key_down` also takes `e.keystroke === "cmd-w"` as a fallback. A
  `done` flag keeps it from closing twice.
- Agent statuses: only counted in the body text (working, blocked, done shown;
  idle counted as an agent only).

**Turning them off:**

- `settings.json` `"confirm_close": {"tab": bool, "quit": bool}`; absent or
  `true` asks. Each dialog reads `<appHome()>/settings.json` with
  `readTextFile` when it opens (`settings()` passes only Herdr's own keys).
  Until the read finishes it draws an empty `popover` panel. If the switch
  is `false` it closes itself and runs the plain action: `tab.close {id}`
  (Herdr still asks for a space's last tab) or `app.quit`. Under
  `herdr-app check` (`checking()`) it always shows the dialog, so a check
  never closes or quits anything. Unreadable or invalid settings: it asks.

- "Don't ask again" ticked, then confirming: the dialog first writes
  `confirm_close.<tab|quit> = false` (read the file, edit, `writeTextFile`
  with the read text as `expected`, up to 3 tries, as Herdr's Settings
  does), then closes and acts. It saves before closing because closing the
  overlay ends the mod copy and its tasks. A failed save posts an error
  toast and still acts. Cancel never saves.
- The settings code, `button` and `checkbox` live in `dialog.js`, one copy
  in each mod folder (a mod can't import another mod's files).

**What you see (Cmd-Q):**

- The same dialog frame, size and buttons. Title "Quit Herdr?". Body in
  `muted`: "Agents: N working, M waiting for you. " (only the parts that
  aren't zero, counted over every agent in `agents()`), then "Terminals and
  agents keep running; they are back when you open Herdr again." The body
  turns `blocked` colored when an agent is blocked. The same "Don't ask
  again" checkbox, then Cancel and Quit.

**How it behaves (Cmd-Q):**

- Cmd-Q again, Enter or Quit: closes the dialog and runs `app.quit`.
- Esc, Cancel or a click beside the dialog: Herdr stays open.
- The second Cmd-Q arrives the same way as Cmd-W's: the
  `mod:confirm-quit` key section sends `confirm-quit.confirm` to
  `nextCommand()`, with an `on_key_down` fallback and a `done` flag.

**Built from:**

- Two mods. `mods/confirm-close-tab/`: `mod.json`
  `{"place": "none", "title": "Close tab", "overlay": {"kind": "dialog", "width": 420, "height": 160}}`
  and `main.js`, a `View` that reads `focused()` once in `init`, then
  `spaces()` and `panes()` on render. `mods/confirm-quit/`: the same
  `mod.json` with `"title": "Quit Herdr"`, and a `main.js` that reads
  `agents()` on render.
- `keys.json`: in `global`, `"cmd-w": "mod.open:confirm-close-tab"` and
  `"cmd-q": "mod.open:confirm-quit"` (replacing `tab.close` and `app.quit`);
  `"mod:confirm-close-tab": {"cmd-w": "confirm-close-tab.confirm"}` and
  `"mod:confirm-quit": {"cmd-q": "confirm-quit.confirm"}`.
- Two mods, not one: `mod.open` takes only a name, so a key can't pass a
  dialog props saying what to confirm.

**Edge cases:**

- Other ways to close a tab (its × button, the menu bar, the CLI) don't ask.
- Other ways to quit (Herdr > Quit in the menu bar, the Dock) don't ask.
- A tab on another machine works the same; ids keep their `<machine>/` prefix.

**Done when:**

- `herdr-app check` passes for `mods/confirm-close-tab` and `mods/confirm-quit`.
- Cmd-W shows the dialog; Esc leaves the tab; Cmd-W again or Enter closes it.
- On a space's only tab, the dialog mentions the space and Enter closes both
  without a second question.
- With `"confirm_close": {"tab": false}`, Cmd-W closes the tab with no
  dialog; back to `true`, it asks again, without a restart.
- Ticking "Don't ask again" and confirming sets the switch to `false` and
  the next press acts at once.
- Cmd-Q shows the quit dialog; Esc leaves Herdr open; Cmd-Q again or Enter
  quits, and the terminals are still there after reopening.
