# Files, open with

Herdr's Files panel, unchanged, plus a right-click menu on every file and
folder row: **Open with default app**, **Reveal in Finder** (Show in Explorer
on Windows, Open containing folder on Linux) and **Copy path**. It is the
`open <file>` you would type in a terminal, one click away from the tree.
Left-click still expands folders and previews files inside Herdr.

![Files, open with](preview.png)

**What you see:**

- The Files panel exactly as Herdr 0.1.19 ships it: a 42px header ("Files",
  the folder or previewed file name on the right in `dim`), or with props
  `{ bare: true }` (as 0.1.19's `main` layout sets) a 32px header with no
  line beneath and no border, rounded corners or background, then the tree of
  the focused pane's folder with 28px rows, chevrons, folder/file icons in
  `muted` and git marks (A in `ansi2`, D/U in `ansi1`, M in `blocked`).
- Right-clicking a row opens a popup at the pointer, 240px wide, `popover`
  background, 5px padding, 12.8px text. Each item is a 31px row with a 14px
  icon in `muted` and its label in `foreground`; rows are rounded 7px,
  `hover` on hover, `selected` for the keyboard choice. A 1px `border` line
  separates Copy path from the two opening items.
- For a space on another machine, the menu shows only Copy path (41px tall);
  on this computer it shows all three (112px tall).

**How it behaves:**

- Left-click: unchanged (folders expand/collapse, files open the read-only
  preview).
- Right-click a row: the menu opens for that row, whatever is focused.
  Click an item, or use ↑/↓ and Enter; Esc or a click elsewhere closes it.
- Open with default app: macOS `open <path>`, Linux `xdg-open <path>`,
  Windows `explorer.exe <path>`. A folder opens in the file manager.
- Reveal: macOS `open -R <path>` (Finder, item selected), Windows
  `explorer.exe /select,<path>`, Linux `xdg-open <parent folder>`.
- Copy path: the absolute path to the clipboard (backslashes on Windows; for
  a remote machine, the path on that machine).
- Programs run with the path as its own argument, never through a shell. A
  non-zero exit (except explorer.exe, which exits 1 on success) posts an
  error toast with the program's output. The menu closes when the program
  returns.
- Agent statuses (working, blocked, done, idle) are not shown by this mod.

**Built from:**

- One mod, `mods/files-open-with/`, `mod.json` `{"place":"none"}`. It is a
  `mod.clone` of the shipped `files` mod (Herdr 0.1.19); every changed line is
  marked `files-open-with` in `main.js`.
- The menu is the same mod opened as a popup:
  `openOverlay({ mod: "files-open-with", kind: "popup", at: "pointer", width: 240, height, props: { menu: { path, dir, on } } })`.
  `init` reads `props().menu` (Herdr props come from `props()`, not
  from `init`'s first argument) and builds the menu instead of the panel; it
  closes itself with `closeOverlay(props().overlay)`.
- Rows get `.on_mouse_down("right", …)` with `cx.stop_propagation()`.
- `exec(cmd, args, { timeout: 15000 })` locally (never with `on`),
  `cx.write_to_clipboard(path)`, `notify({ level: "error" })`,
  `window().platform` to pick the commands, `theme()` colors.
- The menu items follow the shipped `menu` mod's look and keys.
- Icons: the shipped chevrons, file and folder; `open.svg` (file-text),
  `reveal.svg` (folder) and `copy.svg` (two squares), 24px stroke icons
  tinted with the text color.
- Swapping it in: a personal layout (`layout.clone` of `main`) whose block
  `files` inside stack `panel-body` has `"mod": "files-open-with"` in its
  `content`, keeping the layout's `props` (`{ "bare": true }` in 0.1.19).
  The block id stays `files`, so the tab bar's Files button and
  `shared("workspace.panels")` keep working.

**Watch out:**

- It is a fork of the shipped `files` mod from Herdr 0.1.19. When Herdr
  updates `files`, clone it again and re-apply the marked changes.
- Shipped layouts are read-only: edit a cloned layout, never `main.json`.
  Keep the block id `files`; only `content.mod` changes.
- The popup has a fixed height from the item count (10 + 31 per item + 9 for
  the separator). Adding an item means changing `menuHeight`.
- Remote spaces: `on` is the space's machine; the opening items are hidden
  because the files are not on this computer. Copy path still works.
- WSL (Windows with `settings.wsl`, new in 0.1.19's `files`): the tree is
  the Linux guest's, so the opening items are hidden and Copy path keeps the
  guest path with forward slashes.
- Windows: explorer.exe always exits 1, so failures there are silent.
  `/select,` with paths containing commas or quotes is untested.
- Linux: needs `xdg-open` (xdg-utils). Reveal opens the parent folder; it
  cannot select the item.
- `herdr-app check` renders only the panel, not the menu: it has no overlay
  props, so test the menu by right-clicking in the app.

**Done when:**

- `herdr-app check mods/files-open-with` passes.
- With the personal layout shown, the Files panel looks and behaves like the
  shipped one on left-click.
- Right-clicking a file on this computer shows three items; Open with default
  app opens it in the system's app for that type; Reveal shows it in the file
  manager; Copy path puts its absolute path on the clipboard.
- Right-clicking a folder does the same for the folder.
- In a space on another machine, the menu shows only Copy path, with that
  machine's path.
- A path with spaces opens correctly.
