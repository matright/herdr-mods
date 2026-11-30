# files-open-with

A Herdr mod: the shipped Files panel plus a right-click menu on each row with
**Open with default app**, **Reveal in Finder** (Show in Explorer / Open
containing folder) and **Copy path**. Left-click is unchanged.

See [RECIPE.md](RECIPE.md) for exactly what it does and how it is built.

## Install

Your Herdr home is `~/.config/herdr-app` unless `HERDR_APP_HOME` says
otherwise (`herdr-app --help` shows it).

1. Copy `mods/files-open-with/` into `<herdr home>/mods/`. Never overwrite a
   mod of the same name; rename the folder and the `mods/files-open-with/`
   paths and `mod: "files-open-with"` in `main.js` if the name is taken.
2. Check it:

   ```sh
   herdr-app check ~/.config/herdr-app/mods/files-open-with
   ```

3. Point a personal layout's Files block at it. Shipped layouts are
   read-only, so clone `main` first (skip this if you already use your own
   layout):

   ```sh
   herdr-app do layout.clone '{"name":"main","as":"my-main"}'
   ```

   In `<herdr home>/layouts/my-main.json`, find the block with
   `"id": "files"` (inside the stack `"panel-body"`) and change its
   `"content": { "mod": "files" }` to `"content": { "mod": "files-open-with" }`.
   Keep the id `files`: the tab bar's Files button and the
   `workspace.panels` shared setting refer to the block id, so nothing else
   needs to change.

4. Open the Files panel from the tab bar and right-click a file.

## Revert

Switch back to the shipped layout (`herdr-app do layout.switch '{"name":"main"}'`
or `ctrl-shift-l`), or set the block's `content.mod` back to `"files"`. Delete
`mods/files-open-with/` and your cloned layout to remove it completely.

## Updating Herdr

This is a fork of the shipped `files` mod from Herdr 0.1.18. If a Herdr update
changes `files`, clone it again (`herdr-app do mod.clone '{"name":"files","as":"files-open-with-new"}'`)
and re-apply the lines marked `files-open-with` in `main.js`.

## License

Apache License 2.0, see [LICENSE](LICENSE). This mod is a derivative work of
the Files mod shipped with the Herdr app (Apache-2.0); the changes to it are
marked `files-open-with` in `mods/files-open-with/main.js`.

## Preview

`preview.png` is not included yet: take a screenshot of the Files panel with
the menu open (`herdr-app shot preview.png` while the menu is showing) and add
it before publishing. Use a folder without private names in it.
