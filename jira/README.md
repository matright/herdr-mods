# jira

A Jira panel for Herdr, next to Files and Changes in the side panel. It lists
the default project's active sprint, the tickets assigned to you, the tickets
you watch, and a search. Pick a ticket to see its detail: key, summary, type,
status, priority, reporter, assignee, sprint, description and comments. From
there you can open it in the browser, copy its key and start or stop watching
it.

![The Jira panel: the sprint list and a ticket (sample data)](preview.png)

Written for Herdr 0.1.21 on macOS, against Jira Cloud's REST API v3. It has not
yet been run against a live Jira site. The parsing is tested with node against
sample responses, and both mods pass `herdr-app check`.

It reaches the network (your Jira site only) and runs programs: `printenv`,
`/bin/zsh -lc` / `-lic` (to read the token variable) and `security` (the
Keychain). It reads `settings.json` in the Herdr home.

## What you see

- A **Jira** button in the tab bar after Files and Changes (the
  `sheet-tabs-jira` mod). It opens the panel and closes it again, the way the
  other two do.
- The panel header reads "Jira", with the project key on the right and a
  spinner while a request runs.
- A row of tabs: **Sprint**, **Mine**, **Watching**, **Search**, each with the
  number of tickets it last loaded.
  - **Sprint**: `project = <project> AND sprint in openSprints() ORDER BY status, rank`,
    grouped under status headings (To Do, then In Progress, then Done).
  - **Mine**: `assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC`.
  - **Watching**: `watcher = currentUser() AND statusCategory != Done ORDER BY updated DESC`,
    which uses Jira's own watch list.
  - **Search**: a field. Type an issue key (`ABC-123`, any case) or paste
    an issue URL to open that ticket. Start with `jql:` to run your own JQL.
    Anything else searches the project's text
    (`project = <project> AND text ~ "<words>" ORDER BY updated DESC`).
    Press Enter to run it.
- Each row is 28 px, like a Files row. It shows a priority mark (⇈ highest or
  blocker in red, ↑ high in yellow, = medium, ↓ low, ⇊ lowest), the key, the
  summary (cut to fit) and the status. The status is grey for To Do, blue for
  In Progress and green for Done. Hover a row for the full summary and the
  assignee. Each list shows at most 300 tickets.
- **Detail**: a back arrow, the key (click it to open the ticket in the
  browser) and type, the summary, then the buttons **Open ↗**, **Copy key**,
  **Watch** / **Watching** and **Refresh**. Below them: Status, Priority, Type,
  Reporter, Assignee and Sprint (the active sprint, or else the last one, with
  its state). Then the description and the comments, newest first, each with
  its author and age. Links open in the browser. Images in descriptions and
  comments show as `[name]` links, because Jira serves them only to a
  signed-in browser.

## Keys

With the panel focused (click it, or move to it with `pane.go`):

| Key | List | Detail |
|---|---|---|
| ↑ / ↓ | move the selection | |
| Enter | open the selected ticket | |
| Esc | | back to the list (also Backspace) |
| `/` | focus the search field | |
| `1`–`4` | switch tab | |
| `r` | refresh | refresh |
| `o` / `c` / `w` | | open in the browser / copy the key / watch or unwatch |

In the search field, Enter searches, ↑/↓ move the selection, and Esc leaves
the field.

## Setup

1. Add a `jira` object to `~/.config/herdr-app/settings.json`. `site`,
   `email` and `project` are required; `tokenEnv` and `refreshSeconds` have
   the defaults shown:

   ```json
   "jira": {
     "site": "https://example.atlassian.net",
     "email": "you@example.com",
     "project": "ABC",
     "tokenEnv": "JIRA_API_TOKEN",
     "refreshSeconds": 180
   }
   ```

   Until those three are set the panel shows these instructions. The mod reads the
   file itself, because `settings()` drops keys Herdr doesn't know. It reads
   it again every 30 seconds and when you refresh.

2. The API token (an Atlassian API token for that email) is looked up in this
   order and held in memory only:
   1. the variable named by `tokenEnv` in Herdr's own environment
      (`printenv`). A Herdr started from the Dock doesn't have your shell's
      variables;
   2. the same variable in a login shell (`/bin/zsh -lc`), which reads
      `.zprofile`;
   3. the same variable in a login and interactive shell (`/bin/zsh -lic`),
      which also reads `.zshrc`;
   4. the Keychain item with service `herdr-jira` and your email as the
      account. To store it there:

      ```sh
      security add-generic-password -s herdr-jira -a you@example.com -w
      ```

      `security` asks for the token, so it doesn't end up in your shell
      history.

   Requests use `Authorization: Basic base64(email:token)`. If Jira answers
   401 (or 403 on a list or on looking up your account), the panel says
   "Jira rejected the token for <email>", names where the token came from,
   and shows a Retry button (or press `r`). Retry looks the token up again:
   a token Jira refused is tried after the other places, so a new token in
   your shell wins over an old one still in Herdr's environment, and the
   same token is tried again when it's the only one.

## Install

Your Herdr home is `~/.config/herdr-app` unless `HERDR_APP_HOME` says
otherwise.

1. Copy `mods/jira/` and `mods/sheet-tabs-jira/` into `<herdr home>/mods/`.
2. Check both:

   ```sh
   herdr-app check ~/.config/herdr-app/mods/jira
   herdr-app check ~/.config/herdr-app/mods/sheet-tabs-jira
   ```

3. Edit your own layout (a `layout.clone` of `main`; `my-main` here). Shipped
   layouts are read-only. Make two changes in `layouts/my-main.json`:
   - In the stack `"panel-body"` (inside the column `"panel"`), add a third
     child after `files` and `changes`:

     ```json
     { "id": "jira", "type": "block", "content": { "mod": "jira", "props": { "bare": true } } }
     ```

     Keep the id `jira`: the tab bar's button and the panel's "is it shown"
     check both look for that id.
   - In the block `"tabs"`, change `"mod": "sheet-tabs"` to
     `"mod": "sheet-tabs-jira"`.

   `shared("workspace.panels")` doesn't need to change. That list, which the
   welcome screen writes, only knows Files and Changes. `sheet-tabs-jira`
   shows the Jira button whenever `panel-body` has a `jira` child.

4. Click **Jira** in the tab bar.

## Behaviour

- Each tab's last results are kept in `localStorage`. They show as soon as
  the panel opens and stay cached per site, email and project.
- The tab on screen refreshes every `refreshSeconds`, but only while the
  window is visible and the panel is open on Jira. A tab you switch to
  refreshes if its results are older than that. Requests time out after
  15 s. Each tab has at most one request in flight, and a late answer to a
  superseded request is dropped.
- Watch / Watching uses Jira's own watchers:
  `POST /rest/api/3/issue/{key}/watchers` with your account id (from
  `/rest/api/3/myself`, cached), or `DELETE …/watchers?accountId=…`. The
  button changes at once. If Jira refuses, the button changes back and a
  toast explains why. The Watching list then reloads the next time it shows.
- The Sprint field's id comes from `GET /rest/api/3/field` (the field whose
  `schema.custom` is `com.pyxis.greenhopper.jira:gh-sprint`) and is cached.

## Panel shortcuts

`sheet-tabs-jira` takes commands that do what clicking a panel button does:
open that panel, or close it when it's the one shown. The choice is
remembered per space, as a click is. `keys.json` in this folder binds them:

| Key | Command |
|---|---|
| Cmd-Shift-F | `sheet-tabs-jira.toggle-files` |
| Cmd-Shift-C | `sheet-tabs-jira.toggle-changes` |
| Cmd-Shift-J | `sheet-tabs-jira.toggle-jira` |
| Cmd-Shift-B | `sheet-tabs-jira.toggle-browser` (with the Browser panel below) |

Merge its `"global"` keys into `<herdr home>/keys.json`, after checking that
you don't already use one of them. Editing `keys.json` makes the whole file
yours, so Herdr stops adding new default keys to it.

- A command for a panel that isn't enabled does nothing: one turned off on
  the welcome screen, or one whose block isn't in the layout. In a narrow
  window the buttons hide, but the keys still work.
- The keys are in `global`, so they also take those combinations in layouts
  without `sheet-tabs-jira` (`main`, `terminals`), where they do nothing.
  Put them in a `"layout:<your layout>"` section instead to limit them to
  yours.
- On Linux and Windows, don't just swap cmd for ctrl: Ctrl-Shift-C is
  terminal copy and Ctrl-Shift-F the terminal's find bar (the `terminal`
  section wins over `global` while a terminal has focus), and Ctrl-Shift-B
  toggles the sidebar. Pick free keys, such as alt-shift ones.

## Browser panel (optional)

With [herdr-browser](https://github.com/noxire-dev/herdr-browser) installed
(its installer, not a copy: the mod needs its `browser.mjs`), the side panel
can hold a browser too. Add a fourth child to `panel-body`:

```json
{ "id": "browser", "type": "block", "content": { "mod": "herdr-browser", "props": { "url": "about:blank", "key": "panel" } } }
```

`sheet-tabs-jira` then shows a **Browser** button (a globe, the
herdr-browser mod's `globe.svg`) after Jira, and `toggle-browser` opens and
closes it. Bind it with `"cmd-shift-b": "sheet-tabs-jira.toggle-browser"`.

- It is one browser for every space and tab. It starts the first time the
  panel shows and keeps its tabs while hidden; the `key` prop lets it find
  its tab again after a reload.
- herdr-browser's MCP server opens a new pane only when the browser has no
  page open. Once the panel's browser has run, agents drive its tab, even
  while the panel is hidden: open the panel to watch them.
- While hidden it still receives frames when the page repaints, so leave a
  busy page (video, animation) in it and it keeps working in the background.
- The `panel` column is capped by its `max` (900 px in the shipped `main`).
  For a wider browser, raise it in your layout (`"max": 2400`) and drag the
  panel's edge. The four panels share that one width.

## Revert

In `my-main.json`, remove the `jira` child (and the `browser` child, if you
added it) from `panel-body` and set the `tabs` block back to
`"mod": "sheet-tabs"`. Then delete `mods/jira/` and `mods/sheet-tabs-jira/`,
and the `sheet-tabs-jira.*` keys from `keys.json`. You can also remove the
`jira` object from `settings.json` and the `herdr-jira` Keychain item.

## Updating Herdr

`sheet-tabs-jira` is a fork of the shipped `sheet-tabs` mod from Herdr 0.1.21.
If a Herdr update changes `sheet-tabs`, clone it again
(`herdr-app do mod.clone '{"name":"sheet-tabs","as":"sheet-tabs-jira-new"}'`)
and re-apply the lines marked `jira` in `main.js`.

`sheet-tabs-jira` keeps its own saved state, so the panel each space had
open (Files or Changes) is forgotten once when you switch the layout to it.

## License

Apache License 2.0, see [LICENSE](../LICENSE). `sheet-tabs-jira` is a
derivative work of the `sheet-tabs` mod shipped with the Herdr app
(Apache-2.0). Its changes are marked `jira` in
`mods/sheet-tabs-jira/main.js`.
