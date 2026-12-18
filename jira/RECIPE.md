# Jira panel

A Jira panel in Herdr's side panel, next to Files and Changes, opened from a
**Jira** button in the tab bar. It has four lists: the default project's active
sprint grouped by status, your open tickets, the open tickets you watch, and a
search. Pick a ticket to see its detail: key, summary, type, status, priority,
reporter, assignee, sprint, description and comments, newest first. From the
detail you can open it in the browser, copy the key, and watch or unwatch it in
Jira.

![The Jira panel: the sprint list and a ticket (sample data)](preview.png)

**What you see:**

- Tab bar: a **Jira** button after Files and Changes, in the same style. It
  is 28 px tall with 9 px padding, a 14 px ticket icon (`jira.svg`) and the
  label "Jira", about 60 px wide. It falls back to the icon alone when the
  bar is narrow, as the other two do. The background is `selected` while the
  panel shows Jira.
- Panel (about 368 px wide, the `panel` column): with props `{ bare: true }`,
  a 32 px header in 12.5 px text with no line beneath, and no border,
  rounding or background. Without it, a 42 px header with a `border` line
  beneath, 10 px rounding, `background` and a `border`. This matches the
  Files panel exactly. The header shows "Jira" (`font_medium` when bare,
  `font_semibold` otherwise), a flexible gap, a 12 px spinner in `dim` while
  a request runs, and the project key in `dim` (the issue key in the detail).
  The detail view starts with a `←` in `muted`.
- Tabs row, 30 px: Sprint | Mine | Watching | Search. Each tab is 24 px tall
  with 8 px padding, 6 px rounding and 12 px text: `selected` background and
  `foreground` text when chosen, else `muted`. The tab's last count follows
  in 11 px `dim`.
- Search (Search tab only): a 30 px field with 7 px rounding, a `border` that
  turns `accent` while typing, a 13 px magnifier in `dim` and 12 px text. The
  placeholder is "Key, text, or jql: …".
- List: 6 px padding, scrolls. Rows are 28 px with 8 px padding and 7 px
  rounding, `hover` on hover and `selected` for the keyboard selection. Each
  row shows a 12 px priority glyph (⇈ `ansi1`, ↑ `ansi3`, = / ↓ / ⇊ / · in
  `dim`), the key (11.5 px `dim`), the summary (13 px, truncated) and the
  status (11 px, at most 96 px). The status is colored by status category:
  new `muted`, indeterminate `ansi4`, done `ansi2`. The Sprint tab has 26 px
  group headings (11 px `dim`, a 6 px dot in the category color, the name and
  count), ordered To Do, In Progress, Done, then anything else. Each group
  keeps Jira's rank order. Hovering a row shows a tooltip with the key and
  summary, status · priority · type, and the assignee or "Unassigned".
- Detail (scrolls, 14 px side padding, 8 px gaps): the key in `accent` (click
  to open) · type, the summary (15 px semibold), and a wrapping row of 24 px
  outlined buttons (11.5 px `muted`): "Open ↗", "Copy key" (it reads
  "Copied" for 1.5 s), "Watch" / "Watching" (filled `selected` when
  watching; the tooltip gives the watcher count) and "Refresh". Then the
  fields: a 68 px `dim` label column with Status (category color), Priority
  (glyph + name), Type, Reporter, Assignee ("Unassigned" in `dim`) and Sprint
  ("Name (closed)" when not active, "—" if none). Then a `dim` "Description"
  heading with the description as selectable `TextView.html`, and
  "Comments · N" with each comment above a `border` line: the author
  (medium), the age ("3h ago", "2 Nov", "· edited") and the HTML body.
- Problems show inside the panel as an 8 px rounded, outlined box: a title in
  `ansi1`, `muted` lines and a Retry button. There are four kinds: "Jira
  rejected the token for <email>" (where the token came from, and what to
  check), "No Jira API token" (how to export it or store it in the
  Keychain), "Couldn't load the list" and "Couldn't open <key>". Without an
  email in settings the panel shows setup steps, a JSON sample in the
  terminal font, and what's wrong with the config.

**How it behaves:**

- Agent statuses are not shown; this panel is about Jira.
- Click a row or press Enter to open the detail; press Esc, press Backspace or
  click ← to go back. ↑/↓ move the selection and scroll it into view. `/`
  focuses the search, `1`–`4` switch tabs and `r` refreshes. In the detail,
  `o` opens the ticket, `c` copies its key, `w` toggles watching and `r`
  refreshes. Keys with cmd, ctrl or alt are left to Herdr. While the search
  field has the keyboard, typing goes there: Enter searches, ↑/↓ move the
  selection, Esc leaves the field.
- In Search, a key (`abc-12` becomes `ABC-12`) or an `/browse/KEY` URL
  opens the detail directly, `jql:` runs the rest as JQL, and anything else
  runs `project = "<P>" AND text ~ "<escaped>" ORDER BY updated DESC`.
  Escaping drops `"` and `\` and puts `\\` before Lucene's
  `+ - & | ! ( ) { } [ ] ^ ~ :`. `*` and `?` stay as wildcards.
- Lists come from `POST /rest/api/3/search/jql` with
  `{ jql, fields: [summary, issuetype, status, priority, assignee, updated], maxResults: 100 }`,
  following `nextPageToken` (until `isLast`, an empty page, or 4 pages) up to 300 tickets: a team's sprint can pass 70 and
  a watch list can pass 200, and one page sorted by status would hide In Progress.
  Each tab's results are cached in `localStorage` (key `list:<tab>:<site>|<email>|<project>`)
  and shown at once. The tab on screen refreshes when its data is older than
  `refreshSeconds`, but only while `window()?.visible` and while the layout's
  `panel` is shown with `panel-body` on the `jira` child. A 5 s timer checks
  this, and so does `render`, which catches up once the window shows again.
  There is one request per tab, numbered: a newer request (r, a search)
  makes an older answer stale, and it is dropped. An answer that comes back
  after a timeout is ignored. A failed refresh waits a full period before
  trying again on its own.
- Detail: `GET /rest/api/3/issue/{key}?fields=summary,issuetype,status,priority,reporter,assignee,description,watches,<sprint field>&expand=renderedFields`
  and, at the same time,
  `GET /rest/api/3/issue/{key}/comment?orderBy=-created&maxResults=50&expand=renderedBody`.
  The issue shows as soon as it arrives, and comments follow. If the comments
  fail, the issue still shows. A 404 or 403 reads "No issue KEY, or you can't
  see it".
- Watch: optimistic. `POST /rest/api/3/issue/{key}/watchers` with the JSON
  body `"<accountId>"`, or `DELETE …/watchers?accountId=…`. The account id
  comes from `GET /rest/api/3/myself` and is cached. On failure the button
  rolls back and an error toast says why. On success the Watching list is
  marked stale.
- Auth: a 401 (or a 403 on lists and `/myself`) puts the whole panel in the
  "rejected" state, with no toast, until Retry or `r`. Those look the token
  up again; a value that got a 401 is tried after every other source (a stale
  `printenv` value can't hide a newer login-shell one) and is still the
  fallback when it's the only one. A 401 that comes back for a token already
  replaced changes nothing.

**Built from:**

- Two mods in `mods/`:
  - `jira/`: `mod.json` `{"place":"none","title":"Jira","focusable":true}`.
    `main.js` holds the state, requests, timers and keys; `ui.js` draws;
    `core.js` is pure (config, JQL, key detection, parsing into view models,
    the Sprint field, HTML cleaning, relative time, UTF-8 base64) and
    node-testable. Icons: `jira.svg` (a ticket outline), `search.svg` and
    `spinner.svg` (an arc turned with `.spin(900)`), all 24 px stroke icons
    tinted with the text color.
  - `sheet-tabs-jira/`: a marked `mod.clone` of the shipped `sheet-tabs`
    (Herdr 0.1.21; `cloned_from` in `mod.json`). Every change carries
    `// jira`. `withJira(enabled, root)` adds `"jira"` to
    `shared("workspace.panels")` when `findNode(root, "panel-body")` has a
    child with id `jira`. The button widths add `JIRA_WIDTH = 60` with its
    label or 32 for the icon alone, and `panelButton("jira", "Jira",
    "mods/jira/jira.svg")` follows Changes. Clicking runs the same
    `layout.select {stack: "panel-body", child: "jira"}` +
    `layout.show {id: "panel"}`, and the choice is remembered per space.
    `withPanels(enabled, root)` (was `withJira`) does the same for a child
    with id `browser`: a **Browser** button (`BROWSER_WIDTH = 84`, icon
    `mods/herdr-browser/globe.svg`) after Jira. `init` (not the hidden-tabs
    popup, not under `checking()`) loops on `nextCommand()`:
    `toggle-files`, `toggle-changes`, `toggle-jira` and `toggle-browser`
    call `togglePanel(id)`, which does nothing for a panel that isn't enabled
    (`withPanels`) and otherwise runs
    `choosePanel(activeSpace, shown === id ? null : id)`, exactly as the
    button's click does. `shown` is `this.pending.want` while a switch is
    still on its way, so two quick presses open and then close.
- Layout (a personal clone of `main`): the child
  `{ "id": "jira", "type": "block", "content": { "mod": "jira", "props": { "bare": true } } }`
  in stack `panel-body`, and the `tabs` block's `content.mod` set to
  `sheet-tabs-jira`. Optionally a fourth child,
  `{ "id": "browser", "type": "block", "content": { "mod": "herdr-browser", "props": { "url": "about:blank", "key": "panel" } } }`,
  for the third-party herdr-browser mod (installed with its own installer).
- Keys (`keys.json`, `global`): `cmd-shift-f` / `cmd-shift-c` / `cmd-shift-j`
  run `sheet-tabs-jira.toggle-files` / `toggle-changes` / `toggle-jira`, and
  with the Browser panel `cmd-shift-b` runs `toggle-browser`.
- Config: `settings.json` `"jira": { site, email, project, tokenEnv, refreshSeconds }`,
  read with `readTextFile(appHome() + "/settings.json")` (it accepts comments
  and trailing commas). `site`, `email` and `project` are required (the
  panel shows setup instructions until they are set); `tokenEnv` defaults to
  `JIRA_API_TOKEN` and `refreshSeconds` to 180 (clamped to 30–3600). The file is read again every 30 s while shown, and on
  refresh.
- Token: `exec("printenv", [name])`, then
  `exec("/bin/zsh", ["-lc", "printf '\\036%s\\036' \"${NAME}\""])`, then the
  same with `-lic` (the name must match `^[A-Z_][A-Z0-9_]*$` before it goes
  into the script; the RS marks separate the value from anything the profile
  prints), then `security find-generic-password -s herdr-jira -a <email> -w`.
  Each lookup has an 8 s timeout. The token is kept in memory only, and
  never logged or shown.
- Requests: global `fetch(url, { method, headers, body })` with
  `Authorization: Basic …`, `Accept: application/json`, and
  `Content-Type: application/json` when there is a body. It is raced against
  `cx.timer.after(15000)`.
- `herdr`: `layout()`, `window()`, `props()`, `theme()`, `settings()`
  (`font_family` for the JSON sample), `notify()`, `nextCommand()` ("focus"
  from `pane.go`), `appHome()`, `readTextFile()`, `exec()`, `checking()`.
  Also `cx.open_url()` and `cx.write_to_clipboard()`.
- `gpui-base`: `InputState` + `Input`, `ScrollHandle` (`scroll_to_item` on the
  list), `TextView.html(...).selectable(true).on_link_click(...)`.

**Watch out:**

- `herdr-app check` only renders the "Reading settings…" state: init makes no
  requests under `checking()`. Render the list and detail with sample data
  (a scratch mod importing `ui.js` and `core.js`) to check them.
- `settings()` drops unknown keys, so read the file yourself.
- A Herdr started from the Dock doesn't inherit the shell's variables: that is
  why there are the zsh and Keychain fallbacks. `zsh -lic` can print things
  (a prompt, a banner), so the value is read between marks.
- Jira's rendered HTML has site-relative links (made absolute here) and
  images behind a login (shown as `[name]` links). TextView takes no CSS.
- The welcome screen's `workspace.panels` only knows `files` and `changes`.
  Don't write `jira` into it; derive the button from the layout instead.
- `fetch` has no timeout of its own. Race it, and ignore the late answer.
- A mod copy's timers run while hidden. The tick checks `window()?.visible`
  and the panel's state before doing anything.
- `sheet-tabs-jira` keeps its own `localStorage`, so the panel each space
  had open under `sheet-tabs` is forgotten once when switching to it.
- `sheet-tabs-jira` is a fork. When Herdr changes `sheet-tabs`, re-clone it
  and re-apply the `jira` lines.
- Limits: 300 tickets per list and 50 comments (the comment count shows "+"
  when there are more). No editing, no transitions and no commenting.
- `sheet-tabs-jira` uses `mods/jira/jira.svg`, so it needs the jira mod.
  The Browser button uses `mods/herdr-browser/globe.svg`; it only shows when
  the layout has the `browser` block, which needs that mod anyway.
- `<mod>.<command>` reaches only shown copies. The tab row always shows, so
  the toggle commands live there rather than in the panel mods, which don't
  run until their panel first shows.
- herdr-browser splits a new pane for an agent only when its browser has no
  page. With the Browser panel, agents drive the panel's tab, even hidden.
  Its screencast keeps running while hidden (frames come on repaint).

**Done when:**

- `herdr-app check` passes for `mods/jira` and `mods/sheet-tabs-jira`, and
  `herdr-app status` shows no errors.
- With the layout changed, the tab bar shows Files, Changes and Jira. Jira
  opens the panel on the Jira block, and clicking it again closes it.
- Cmd-Shift-F, Cmd-Shift-C and Cmd-Shift-J open Files, Changes and Jira
  (switching between them while the panel is open), and the same key closes
  its panel; switching space and back restores the choice as a click does.
  With the `browser` block, a Browser button shows after Jira and
  Cmd-Shift-B opens and closes it; the browser shows a page you type in.
- Without `jira.email`, the panel shows the setup steps. With a wrong token,
  it shows "Jira rejected the token for <email>", and Retry tries again.
- Sprint lists the project's open-sprint tickets grouped by status. Mine and
  Watching match the same JQL in Jira's issue search. Typing `ABC-1` in
  Search and pressing Enter opens it, and `jql: …` runs that JQL.
- The detail shows every field, the description and the comments, newest
  first. `o` opens the browser, `c` copies the key, and `w` toggles watching:
  the watcher list in Jira changes, and the Watching tab follows.
- core.js run with node: JQL escaping with quotes and backslashes, key
  detection, parsing with missing fields (no assignee, no priority, no
  sprint, empty description), and empty or garbage input (null, no crash).
