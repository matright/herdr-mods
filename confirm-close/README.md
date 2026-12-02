# confirm-close

Two small Herdr mods that ask before Cmd-W closes a tab and before Cmd-Q
quits Herdr. Herdr 0.1.18 closes a tab at once (it asks only for a space's
last tab) and quits at once, and has no setting to always ask. These bind
the keys to a dialog instead: press the key again (or Enter) to confirm, Esc
to cancel.

- `confirm-close-tab`: names the tab and says what runs in it ("Ends 2
  terminals, including 1 agent (1 working)"), and whether its space closes
  too.
- `confirm-quit`: says how many agents are working or waiting for you, and
  that terminals and agents keep running in herdr-core after quitting.

See [RECIPE.md](RECIPE.md) for exactly what they do and how they are built.

![Close tab](preview.png)

Tested on macOS with Herdr 0.1.18. Cmd-Q is macOS only; on Linux/Windows,
bind your own close-tab key to the same actions.

## Install

Your Herdr home is `~/.config/herdr-app` unless `HERDR_APP_HOME` says
otherwise (`herdr-app --help` shows it).

1. Copy `mods/confirm-close-tab/` and `mods/confirm-quit/` (each with its
   `main.js`, `dialog.js`, `check.svg` and `mod.json`) into
   `<herdr home>/mods/`. Take only one if you want only one.
2. Merge this folder's `keys.json` into `<herdr home>/keys.json`: in
   `"global"`, replace `"cmd-w": "tab.close"` and `"cmd-q": "app.quit"`,
   then add the two sections that make a second press confirm:

   ```json
   "global": {
     "cmd-w": "mod.open:confirm-close-tab",
     "cmd-q": "mod.open:confirm-quit"
   },
   "mod:confirm-close-tab": { "cmd-w": "confirm-close-tab.confirm" },
   "mod:confirm-quit": { "cmd-q": "confirm-quit.confirm" }
   ```

   Editing `keys.json` makes the whole file yours: Herdr stops adding new
   default keys to it on upgrade.
3. Check them:

   ```sh
   herdr-app check ~/.config/herdr-app/mods/confirm-close-tab
   herdr-app check ~/.config/herdr-app/mods/confirm-quit
   ```

4. Press Cmd-W or Cmd-Q: a second press (or Enter) confirms, Esc cancels.

## Turning a confirmation off

In `<herdr home>/settings.json`:

```json
"confirm_close": { "tab": true, "quit": true }
```

Tick **Don't ask again** in a dialog and confirm, and it sets that switch
to `false` for you. Or set `"tab"` or `"quit"` to `false` by hand: that key
acts at once again, as
Herdr's own would (closing a space's last tab still asks, as in Herdr).
Set it back to `true` (or delete it) to be asked again. Absent means
`true`. It applies the next time you press the key, no restart.
Herdr's Settings screen can't show it: its sections are built in, so the
switch lives in the file. (Herdr's Settings keeps the key when it saves.)

## Revert

Set `"cmd-w"` back to `"tab.close"` and `"cmd-q"` back to `"app.quit"`,
remove the two `"mod:…"` sections and delete the two mod folders.

## Notes

- Only the keys ask. A tab's × button, the menu bar's Close Tab and Quit,
  the Dock's Quit and `herdr-app do tab.close` act at once. The menu bar
  no longer shows Cmd-W / Cmd-Q next to those items, since it shows only
  keys bound to the command itself.
- Cmd-Shift-W (`pane.close`) is unchanged.

## License

Apache License 2.0, see [LICENSE](../LICENSE). The dialogs' look follows the
`confirm` mod shipped with the Herdr app (Apache-2.0).
