# local-runtimes

A status-bar item for Herdr with what runs locally: the Docker containers
running, the Ollama models loaded, and the DwarfStar (ds4-server) model,
each as its logo and a count, with the detail on hover:

```
[docker] 2   [ollama] 1   [ds4] 1
```

![The status row: machine-stats, then local-runtimes](preview.png)

Tested on macOS 26 with Herdr 0.1.21, Docker through colima and Ollama
installed with Homebrew. Linux runs the same script, untested on a Linux
desktop. Windows shows nothing.

## What you see

- **Docker** (the whale): how many containers run (`running`, `restarting`
  or `paused`, as `docker ps` lists them).
- **Ollama** (the llama): how many models are loaded in memory (Ollama's
  `/api/ps`, what `ollama ps` shows), not how many are pulled.
- Logos and numbers are muted, like the rest of the bar. Docker turns yellow
  (the theme's `ansi3`) when a running container is unhealthy or restarting.
  A runtime that is installed but not answering (Docker's engine stopped,
  `ollama serve` not running) is dim, with `–` for the count.
- A runtime that isn't installed isn't shown: Docker when there is no
  `docker` command; Ollama when there is no `ollama` command and nothing
  answers on its port; DwarfStar when there is no `ds4-server` process or
  command and `DS4_HOST` is unset. None: the item is empty.
- Hover the Docker logo for the containers, grouped by compose project:

  ```
  Docker (colima) — 3 running, 1 stopped
  shop
    db · postgres:16 · Up 3 hours (healthy) · :5432
    web · nginx:1.27 · Up 3 hours · :8080-8081
  (no compose project)
    scratch · alpine:3.20 · Up 5 minutes
  ```

  Name, image, status (health included, e.g. `Up 2 hours (unhealthy)`) and
  the published host ports. Containers outside compose come last, under
  `(no compose project)`; past 20 containers the list ends with
  `… and N more`. Engine down: `Docker — engine not reachable (colima)`.
- Hover the Ollama logo for the loaded models:

  ```
  Ollama — 1 model loaded
  qwen3.5:4b-ctx32k · 4.0 GB · 100% GPU · ctx 32768 · unloads in 5 min
  ```

  Size in decimal GB and where it sits (`100% GPU`, `100% CPU` or
  `48%/52% CPU/GPU`) as `ollama ps` shows them, the context length, and
  when the model leaves memory (`stays loaded` with `keep_alive: -1`).
  None loaded: `Ollama — no models loaded`; not answering: `Ollama — not
  running`.
- **DwarfStar / ds4-server** (the dwarf): the loaded model reported by
  `GET /v1/models`. ds4 exposes compatibility aliases for the same engine
  (`-chat`, `-reasoner`, Flash/Pro), so aliases are grouped rather than
  counted as separate loaded models. Hover for the model, context length
  and aliases:

  ```
  DwarfStar (ds4-server) — 1 model loaded
  Mistral 5 Nano · ctx 65536 · aliases mistral-5-nano, mistral-5-nano-chat, mistral-5-nano-reasoner
  ```

  Not answering: `DwarfStar (ds4-server) — not running`.
- No click action.

It refreshes every 10 seconds with one `sh -c` (`docker context show`,
`docker ps -a`, a `curl` to `/api/ps`, and ds4's `/v1/models` when ds4 is
present), and skips the refresh while the Herdr window isn't on screen
(minimized, hidden, covered, another Space); it catches up as soon as the
window shows again. A Docker engine that hangs is given 3 seconds at most
(1 for `context show`, 2 for `ps`), Ollama 2 seconds. The ds4 request also
has a 2-second limit, but runs in the background so it does not extend the
refresh's 6-second budget. Ollama is asked at `OLLAMA_HOST` if Herdr's
environment sets it, else `127.0.0.1:11434`; ds4 uses `DS4_HOST` with the
same host forms, else `127.0.0.1:8000`. Loopback requests never use a proxy
set in `http_proxy` / `ALL_PROXY`.

## Install

Your Herdr home is `~/.config/herdr-app` unless `HERDR_APP_HOME` says
otherwise (`herdr-app --help` shows it).

1. Copy `mods/local-runtimes/` (`main.js`, `ui.js`, `core.js`, `mod.json`
   and `icons/`) into `<herdr home>/mods/`.
2. Check it:

   ```sh
   herdr-app check ~/.config/herdr-app/mods/local-runtimes
   ```

3. Add a block to a status row of your own layout (a `layout.clone`, never
   a shipped one). It is left-aligned and about 180 px wide at Herdr's
   default zoom (room for three runtimes and two-digit counts):

   ```json
   {
     "id": "local-runtimes",
     "type": "block",
     "size": { "px": 180 },
     "content": { "mod": "local-runtimes", "props": { "border": false } }
   }
   ```

   In a 32 px row (`"resizable": false`), for example after machine-stats'
   block and before usage-limits. Leave `"border": false` out for a hairline
   along the top, as Herdr's own status bar has.

## Revert

Remove the block from the layout and delete `mods/local-runtimes/`.

## License

Apache License 2.0, see [LICENSE](../LICENSE). The Docker and Ollama logos
are Simple Icons (CC0 1.0), as Herdr ships them in its `icons/`. The
DwarfStar logo is from the ds4 project under the MIT License; see
`mods/local-runtimes/icons/LICENSE-ds4.txt`. The brands are their owners'
trademarks.
