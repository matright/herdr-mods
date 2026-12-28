# Running Docker containers, Ollama models and a ds4-server model in the status bar

Build a mod that shows how many Docker containers run, how many Ollama
models are loaded, and the DwarfStar (ds4-server) model, each as the
runtime's logo and a count in a Herdr status row, with the detail in a
tooltip per runtime.

![The status row (Herdr 0.1.21)](preview.png)

**Reading (one process per refresh):**

- `cx.timer.every(10000)` plus one read at `init`; never under `checking()`.
  Skip a tick while another read runs or `window()?.visible` is false;
  `render` starts a read when the window is visible and the last one ended
  over 15 s ago (so it catches up as soon as the window shows again).
  `window()` is null during `herdr-app check`.
- One `exec("sh", ["-c", script], { timeout: 6000 })`, local only (no `on`),
  the same script on macOS and Linux. It starts with `export LC_ALL=C` and
  puts `/opt/homebrew/bin:/usr/local/bin` first in PATH (a GUI process may
  start without them; colima's docker and Homebrew's ollama live there),
  plus `~/.docker/bin`, `~/.orbstack/bin`, `~/.rd/bin` last. Sections, each
  after a line `@@<name>`, a value may sit on the header line
  (`@@docker-rc 0`):
  - `docker-cli`: `command -v docker`. Only if found: `docker-context`:
    `docker context show`; `docker-ps`: `docker ps -a --no-trunc --size=false
    --format '{{json .}}'`, then `@@docker-rc $?`. One call for running and
    stopped; the exit code tells an engine that's down (non-zero) from one
    with no containers (0, no lines). `--size=false`: a template reading
    every field turns `--size` on, and sizing each container can take
    seconds.
  - `ollama-cli`: `command -v ollama`; `ollama-ps`: `curl -s --noproxy
    127.0.0.1,localhost,::1 -m 2 "$host/api/ps"` (a proxy in `http_proxy` /
    `ALL_PROXY` would make a running Ollama look down), an `echo` (the body
    has no final newline), then `@@ollama-rc <curl's code>`. Host from
    `OLLAMA_HOST`, spaces trimmed: `host`, `host:port`, `:port`
    (`127.0.0.1`), a bare `::1` or bracketed `[::1]:port`, or a URL; no
    scheme: `http://`, no port: `:11434`; `0.0.0.0` and `[::]` are bind
    addresses: ask `127.0.0.1` and `[::1]`. Default `127.0.0.1:11434`.
  - `ds4-cli`: `command -v ds4-server`; `ds4-process`: `pgrep -x ds4-server`;
    `ds4-configured`: whether `DS4_HOST` is set. If any is present, start a
    background `curl ... "$host/v1/models"` (2 s), save its body and status
    in a temporary directory, then emit `ds4-models` and `@@ds4-rc`. Host
    forms, bind-address handling and loopback proxy bypass match Ollama;
    default `127.0.0.1:8000`.
- A hung daemon mustn't eat the exec's budget: docker commands run under a
  small `lim N cmd…` shell function, perl forking the command and
  `kill KILL` after N s (exit 124): 1 s for `context show`, 2 s for `ps`.
  Not `perl -e 'alarm N; exec @ARGV'`: docker is Go, and Go ignores SIGALRM.
  macOS has no `timeout`. Without perl, unlimited. Worst case 1 + 2 + 2 s;
  ds4's 2 s request overlaps them.
- Windows (or no window): no script, nothing shown. Exec rejected or nothing
  parsed: the empty strip until the next good read. `cx.notify()` only when
  what is shown changed, tooltips included (every redraw of a mod redraws
  the window); with a model loaded its "unloads in" changes, at most one
  redraw per refresh.

**Values (pure `core.js`, testable with node):**

- Docker: no `docker-cli` line: hidden. `docker-rc` not 0: engine not
  reachable. Else each JSON line is a container (skip lines that don't
  parse): running = State `running`, `restarting` or `paused`; stopped =
  `exited` or `dead` (`created` is neither). Troubled (yellow): a running
  one `restarting` or unhealthy (`HealthStatus`, or `(unhealthy)` in Status
  on an older CLI).
- Compose project: `Labels` is every `k=v` joined by commas, and values hold
  commas too (`com.docker.compose.depends_on=db:service_started:false,
  cache:…`), so don't split it: match `(?:^|,)com\.docker\.compose\.project=
  ([^,]*)` (exact key: not `project.config_files`; project names hold no
  commas).
- Ports: `0.0.0.0:8787->8787/tcp, [::]:8787->8787/tcp` → `:8787`; only
  published ones (with `->`), host side, IPv4 and IPv6 once, ranges as
  they come (`:8080-8081`), `/udp` kept, `/tcp` dropped.
- Ollama: `ollama-rc` 0 and a JSON body with a `models` array: up. Else, with
  the CLI: not running (dim); without it: hidden. Per model `name`, `size`,
  `size_vram`, `context_length`, `expires_at` (RFC 3339).
- ds4: visible with a `ds4-server` CLI/process or `DS4_HOST`; `ds4-rc` 0 and
  a JSON body with `object: "list"` and a `data` array: up. Keep entries with
  `owned_by: "ds4.c"`. Group compatibility aliases by `name` and
  `context_length`, retaining the API `id` values for the tooltip, so the
  count is loaded engines rather than aliases. A valid empty list is up with
  0; an invalid or unreachable response with the runtime present is not
  running (dim); absent runtime is hidden.
- Processor as `ollama ps`: vram 0 `100% CPU`; vram = size `100% GPU`;
  between: CPU share `round((size − vram) / size × 100)` as
  `48%/52% CPU/GPU`; vram > size: left out.
- Unload time from `expires_at − now`: past `unloading`; over a year
  (`keep_alive: -1` sets it centuries ahead) `stays loaded`; under a minute
  `unloads in <1 min`; then minutes, hours under 48, days.
- `view(parsed, now)` → `{ items: [{ id, icon, text, level, tip }] }` or
  null: per runtime present its count (`–` when unreachable), level `ok`,
  `warn` (Docker troubled) or `none` (unreachable), and the tooltip:
  - `Docker (<context>) — N running, M stopped`; then per compose project
    (sorted) a header line and its containers, indented, sorted by name:
    `name · image · status · ports`; containers outside compose last under
    `(no compose project)`, or unindented with no header when no container
    has a project. 20 container lines at most, then `… and N more`; a project header
    left with none of its containers is dropped.
    Unreachable: `Docker — engine not reachable (<context>)`.
  - `Ollama — N model(s) loaded` then per model `name · 4.0 GB · 100% GPU ·
    ctx 32768 · unloads in 5 min` (GB decimal, one decimal under 10);
    `Ollama — no models loaded`; `Ollama — not running`.
  - `DwarfStar (ds4-server) — N model(s) loaded`, then per grouped model
    `name · ctx 65536 · aliases id1, id2`; `DwarfStar (ds4-server) — not
    running` when unreachable.

**What you see:**

- `mod.json`: `{"place": "none", "title": "Local runtimes"}`. A block of px
  180 in the 32 px `status-row` (`"resizable": false`), after machine-stats
  and before usage-limits, props `{ "border": false }` like usage-limits'.
- Strip: `h_flex` `size_full().px(6)`, left-aligned, `bg(t.chrome)`,
  `text_size(13.5)`, `text_color(t.muted)`, `overflow_hidden`;
  `border_t(1)` `border_color(t.border)` unless props `border` is false.
  No gap between items: their own padding spaces them (16 px from one count
  to the next logo).
- Item, one per runtime, each its own hover target with its own id and
  tooltip: `h_flex().h(23).px(8).gap(5).rounded(5)`, the logo then the
  count (no wrap). No click, no pointer cursor, no hover background.
- Logo: `svg("mods/local-runtimes/icons/<docker|ollama>.svg").size(15)`
  tinted with `text_color` in the level color, as usage-limits draws its
  one-color provider glyphs. Docker and Ollama's SVGs are copied from
  Herdr's own `icons/` (Simple Icons, CC0), one path each, so they take the
  tint. `ds4.svg` is the DwarfStar logo from the ds4 project (MIT; see
  `icons/LICENSE-ds4.txt`).
- Level colors (logo and number): ok `muted`; warn `ansi3` (`blocked` if
  missing); none `dim`.
- Width: at 100% zoom the three items with one-digit counts take about 150 px;
  180 leaves room for two-digit counts. Nothing is padded to a fixed width.

**Watch out:**

- `herdr-app check` renders only the empty strip (no window, no exec).
  Check the item in the app: `herdr-app shot` shows the status row.
- The tooltip is a string, not an element: no columns, so fields are joined
  with ` · `.
- Timers keep running while the window is hidden; the visible check is what
  keeps it from spawning a process every 10 s for nothing.
- `docker context show` says `default` when `DOCKER_HOST` is set.

**Done when:**

- `herdr-app check` passes; `herdr-app status` shows no errors.
- The bar shows the whale with the count `docker ps` gives, the llama
  with the count `ollama ps` gives, and the DwarfStar mark with the grouped
  ds4 model count; loading a small Ollama model
  (`curl …/api/generate -d '{"model":"<small>","keep_alive":"5m"}'`) makes it
  1 within a refresh and back to 0 when it unloads.
- core.js run with node on this machine's real script output, plus: engine
  down (non-zero and 124), no docker CLI, zero containers, an unhealthy and
  a restarting container (yellow), labels with commas inside values, mixed
  compose and loose containers, more than 20 containers, a loaded model per
  processor split with a near, a far-future and a past `expires_at`, Ollama
  down, up without CLI, absent, ds4 aliases grouped, ds4 down/up without a
  CLI, absent, and empty or garbage input (null or a partial view, no crash).
