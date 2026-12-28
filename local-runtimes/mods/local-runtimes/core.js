// local-runtimes: what to run and how to read it. Pure: no herdr, no gpui, so node can
// test it (`node --test` or a quick import) against real command output.

// One `sh -c` per refresh, the same on macOS and Linux. Sections start with a line `@@<name>`.
// - PATH: a GUI process may start without Homebrew's folders, where colima's docker and
//   ollama live; Docker Desktop / OrbStack / Rancher may put their CLI under ~.
// - lim: runs a command with a time limit (macOS has no `timeout`): perl forks it and kills
//   it after N seconds (exit 124). Not `alarm; exec`: docker is Go, and Go ignores SIGALRM.
//   Without perl it runs unlimited.
// - docker: one `ps -a` call (running and stopped in one go); its exit code tells an engine
//   that's down (non-zero, 124 on time-out) from one with no containers (0, no lines).
//   --size=false: a format reading every field (`{{json .}}`) turns --size on, and working
//   out each container's disk use can take seconds.
// - ollama: /api/ps; OLLAMA_HOST may be `host`, `host:port`, `:port`, a bare or bracketed
//   IPv6 address or a URL, spaces trimmed (0.0.0.0 and [::] are bind addresses: ask
//   127.0.0.1 and [::1]). curl skips any http_proxy / ALL_PROXY for the loopback addresses.
// - ds4: /v1/models; DS4_HOST accepts the same host forms as OLLAMA_HOST (default port 8000).
//   A local ds4-server process, a ds4-server CLI, or DS4_HOST makes the item visible.
//   The ds4 request runs in the background so its 2 s timeout overlaps Docker/Ollama.
// Worst case 1 + 2 s (docker) + 2 s (ollama), under the 6 s exec timeout; ds4 is parallel.
const SH = [
  "export LC_ALL=C",
  'export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH:$HOME/.docker/bin:$HOME/.orbstack/bin:$HOME/.rd/bin"',
  "lim() { if command -v perl >/dev/null 2>&1; then perl -e 'my $t = shift; my $p = fork; die unless defined $p; if (!$p) { exec @ARGV; exit 127 } local $SIG{ALRM} = sub { kill \"KILL\", $p; waitpid $p, 0; exit 124 }; alarm $t; waitpid $p, 0; exit($? & 127 ? 128 + ($? & 127) : $? >> 8)' \"$@\"; else shift; \"$@\"; fi; }",
  "echo @@ds4-cli; command -v ds4-server",
  "echo @@ds4-process; pgrep -x ds4-server >/dev/null 2>&1; rc=$?; echo; echo \"@@ds4-process-rc $rc\"",
  'd="$(printf %s "${DS4_HOST:-}" | tr -d " \\t\\r\\n")"; ds4_configured=0; [ -n "$d" ] && ds4_configured=1; [ -n "$d" ] || d=127.0.0.1:8000',
  'case "$d" in *://*) ;; \\[*\\]:*) d="http://$d" ;; \\[*\\]) d="http://$d:8000" ;; *:*:*) d="http://[$d]:8000" ;; :*) d="http://127.0.0.1$d" ;; *:*) d="http://$d" ;; *) d="http://$d:8000" ;; esac',
  'd="${d%/}"; case "$d" in *://0.0.0.0*) d="${d%%://*}://127.0.0.1${d#*://0.0.0.0}" ;; *://\\[::\\]*) d="${d%%://*}://[::1]${d#*://\\[::\\]}" ;; esac',
  'echo @@ds4-configured $ds4_configured',
  "ds4_dir=; ds4_pid=;",
  'if [ "$ds4_configured" -eq 1 ] || command -v ds4-server >/dev/null 2>&1 || pgrep -x ds4-server >/dev/null 2>&1; then',
  '  ds4_dir=$(mktemp -d "${TMPDIR:-/tmp}/local-runtimes.XXXXXX" 2>/dev/null);',
  '  if [ -n "$ds4_dir" ]; then (curl -s --noproxy 127.0.0.1,localhost,::1 -m 2 "$d/v1/models" >"$ds4_dir/models" 2>/dev/null; echo $? >"$ds4_dir/rc") & ds4_pid=$!; fi',
  "fi",
  "echo @@docker-cli; command -v docker",
  "if command -v docker >/dev/null 2>&1; then",
  "echo @@docker-context; lim 1 docker context show 2>/dev/null",
  "echo @@docker-ps; lim 2 docker ps -a --no-trunc --size=false --format '{{json .}}' 2>/dev/null; rc=$?; echo; echo \"@@docker-rc $rc\"",
  "fi",
  "echo @@ollama-cli; command -v ollama",
  'h="$(printf %s "${OLLAMA_HOST:-}" | tr -d " \\t\\r\\n")"; [ -n "$h" ] || h=127.0.0.1:11434',
  'case "$h" in *://*) ;; \\[*\\]:*) h="http://$h" ;; \\[*\\]) h="http://$h:11434" ;; *:*:*) h="http://[$h]:11434" ;; :*) h="http://127.0.0.1$h" ;; *:*) h="http://$h" ;; *) h="http://$h:11434" ;; esac',
  'h="${h%/}"; case "$h" in *://0.0.0.0*) h="${h%%://*}://127.0.0.1${h#*://0.0.0.0}" ;; *://\\[::\\]*) h="${h%%://*}://[::1]${h#*://\\[::\\]}" ;; esac',
  'echo @@ollama-ps; curl -s --noproxy 127.0.0.1,localhost,::1 -m 2 "$h/api/ps" 2>/dev/null; rc=$?; echo; echo "@@ollama-rc $rc"',
  'if [ -n "$ds4_pid" ]; then',
  '  wait "$ds4_pid";',
  '  echo @@ds4-models; cat "$ds4_dir/models"; echo; rc=$(cat "$ds4_dir/rc" 2>/dev/null); echo "@@ds4-rc $rc"',
  'else',
  '  echo "@@ds4-rc 127"',
  'fi',
  '[ -z "$ds4_dir" ] || rm -rf "$ds4_dir"',
].join("\n");

export const SCRIPT = { macos: SH, linux: SH };

// Splits the output into sections. A header may carry a value on its own line
// (`@@docker-rc 0`): that goes in `<name>` as the only line.
export function sections(text) {
  const out = {};
  let name = "head";
  for (const line of String(text ?? "").split("\n")) {
    const m = /^@@([\w-]+)(?:[ \t]+(.*?))?\s*$/.exec(line);
    if (m) {
      name = m[1];
      out[name] = m[2] != null ? [m[2]] : [];
    } else (out[name] ??= []).push(line);
  }
  return out;
}

const firstLine = (lines) => (lines ?? []).map((l) => l.trim()).find(Boolean) ?? null;
const rcOf = (lines) => {
  const value = firstLine(lines);
  if (value == null) return null; // Number(null) would incorrectly look like exit 0
  const n = Number(value);
  return Number.isInteger(n) ? n : null;
};

// `docker ps --format '{{json .}}'`'s Labels is every label as `k=v` joined by commas, and a
// value may hold commas itself (com.docker.compose.depends_on lists services). So only look
// for the one label: at the start or after a comma, the exact key, the value up to the next
// comma (compose project names can't hold one).
export function composeProject(labels) {
  const m = /(?:^|,)com\.docker\.compose\.project=([^,]*)/.exec(String(labels ?? ""));
  return m && m[1] ? m[1] : null;
}

// Ports "0.0.0.0:8787->8787/tcp, [::]:8787->8787/tcp, 5432/tcp" -> [":8787"]: only the
// published ones (with "->"), host side, IPv4 and IPv6 of the same port once; "/udp" kept.
export function hostPorts(ports) {
  const out = [];
  for (const part of String(ports ?? "").split(",")) {
    const m = /:(\d+(?:-\d+)?)->[\d-]+\/(\w+)/.exec(part.trim());
    if (!m) continue;
    const p = `:${m[1]}${m[2] === "tcp" ? "" : `/${m[2]}`}`;
    if (!out.includes(p)) out.push(p);
  }
  return out;
}

const ACTIVE = new Set(["running", "restarting", "paused"]);
const STOPPED = new Set(["exited", "dead"]);

function parseContainer(line) {
  let c;
  try {
    c = JSON.parse(line);
  } catch {
    return null;
  }
  if (!c || typeof c !== "object") return null;
  const state = String(c.State ?? "").toLowerCase();
  const status = String(c.Status ?? "");
  const health = String(c.HealthStatus ?? "").toLowerCase() || (/\(unhealthy\)/.test(status) ? "unhealthy" : /\(healthy\)/.test(status) ? "healthy" : "");
  return {
    name: String(c.Names ?? c.ID ?? "?").split(",")[0],
    image: String(c.Image ?? ""),
    state,
    status,
    health,
    ports: hostPorts(c.Ports),
    project: composeProject(c.Labels),
  };
}

function parseDocker(s) {
  if (!firstLine(s["docker-cli"])) return null; // no docker CLI: hidden
  const context = firstLine(s["docker-context"]);
  const rc = rcOf(s["docker-rc"]);
  if (rc !== 0) return { up: false, context };
  const all = (s["docker-ps"] ?? []).map((l) => l.trim()).filter((l) => l.startsWith("{")).map(parseContainer).filter(Boolean);
  const running = all.filter((c) => ACTIVE.has(c.state));
  const stopped = all.filter((c) => STOPPED.has(c.state)).length;
  return { up: true, context, running, stopped };
}

function parseModel(m) {
  if (!m || typeof m !== "object") return null;
  const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  const expires = m.expires_at ? Date.parse(m.expires_at) : NaN;
  return {
    name: String(m.name ?? m.model ?? "?"),
    size: num(m.size),
    vram: num(m.size_vram),
    ctx: num(m.context_length),
    expires: Number.isFinite(expires) ? expires : null,
  };
}

function parseOllama(s) {
  const cli = Boolean(firstLine(s["ollama-cli"]));
  let body = null;
  if (rcOf(s["ollama-rc"]) === 0) {
    try {
      body = JSON.parse((s["ollama-ps"] ?? []).join("\n"));
    } catch {
      body = null;
    }
  }
  const up = Boolean(body && Array.isArray(body.models));
  if (!up) return cli ? { up: false } : null; // neither CLI nor server: hidden
  return { up: true, models: body.models.map(parseModel).filter(Boolean) };
}

function parseDs4Model(m) {
  if (!m || typeof m !== "object" || m.owned_by !== "ds4.c") return null;
  const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  return {
    id: String(m.id ?? "?"),
    name: String(m.name ?? m.id ?? "?") || "?",
    ctx: num(m.context_length),
  };
}

function parseDs4(s) {
  const cli = Boolean(firstLine(s["ds4-cli"]));
  const process = rcOf(s["ds4-process-rc"]) === 0;
  const configured = firstLine(s["ds4-configured"]) === "1";
  if (!cli && !process && !configured) return null;

  let body = null;
  if (rcOf(s["ds4-rc"]) === 0) {
    try {
      body = JSON.parse((s["ds4-models"] ?? []).join("\n"));
    } catch {
      body = null;
    }
  }
  const data = body && body.object === "list" && Array.isArray(body.data) ? body.data : null;
  if (data === null) return { up: false }; // reachable, but not a valid model list
  const models = data.map(parseDs4Model).filter(Boolean);

  // ds4 exposes compatibility aliases (-chat, -reasoner, Flash/Pro) for the one
  // engine loaded at startup. Group aliases by model name and context so the
  // status bar reports the loaded model, not the number of API aliases.
  const groups = new Map();
  for (const m of models) {
    const key = `${m.name}\0${m.ctx ?? ""}`;
    if (!groups.has(key)) groups.set(key, { name: m.name, ctx: m.ctx, aliases: [] });
    const group = groups.get(key);
    if (!group.aliases.includes(m.id)) group.aliases.push(m.id);
  }
  return { up: true, models: [...groups.values()] };
}

// Script output -> { docker: null | { up, context, running: [...], stopped },
// ollama: null | { up, models: [...] }, ds4: null | { up, models: [...] } }, or null
// when none is here (or the platform has no script).
export function parse(platform, stdout) {
  if (!SCRIPT[platform]) return null;
  const s = sections(stdout);
  const r = { docker: parseDocker(s), ollama: parseOllama(s), ds4: parseDs4(s) };
  return r.docker || r.ollama || r.ds4 ? r : null;
}

const NONE = "–";
const MAX_LINES = 20; // containers listed in the tooltip, then "… and N more"

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// Decimal GB as `ollama ps` shows; one decimal under 10.
export const gb = (b) => `${(b / 1e9).toFixed(b / 1e9 < 10 ? 1 : 0)} GB`;

// As `ollama ps`'s PROCESSOR column: share of the model in system memory vs on the GPU.
export function processor(size, vram) {
  if (size == null || vram == null) return null;
  if (vram === 0) return "100% CPU";
  if (vram === size) return "100% GPU";
  if (vram > size || size === 0) return null;
  const cpu = Math.round(((size - vram) / size) * 100);
  return `${cpu}%/${100 - cpu}% CPU/GPU`;
}

// expires_at -> when the model leaves memory. keep_alive -1 sets it centuries ahead.
export function until(expires, now) {
  if (expires == null) return null;
  const s = (expires - now) / 1000;
  if (s <= 0) return "unloading";
  if (s > 365 * 86400) return "stays loaded";
  if (s < 60) return "unloads in <1 min";
  const min = Math.round(s / 60);
  if (min < 60) return `unloads in ${min} min`;
  const h = Math.round(s / 3600);
  if (h < 48) return `unloads in ${h} h`;
  return `unloads in ${Math.round(s / 86400)} days`;
}

const containerLine = (c, indent) => [c.name, c.image, c.status, c.ports.join(" ")].filter(Boolean).map((x, i) => (i ? x : `${indent}${x}`)).join(" · ");

function dockerItem(d) {
  const ctx = d.context ? ` (${d.context})` : "";
  if (!d.up) return { id: "docker", icon: "docker", text: NONE, level: "none", tip: `Docker — engine not reachable${ctx}` };
  const run = d.running;
  const troubled = run.some((c) => c.state === "restarting" || c.health === "unhealthy");
  const tip = [`Docker${ctx} — ${run.length} running, ${d.stopped} stopped`];
  const groups = new Map();
  for (const c of [...run].sort((a, b) => a.name.localeCompare(b.name))) {
    const k = c.project ?? "";
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(c);
  }
  const named = [...groups.keys()].filter(Boolean).sort((a, b) => a.localeCompare(b));
  const loose = groups.get("") ?? [];
  const lines = [];
  for (const p of named) {
    lines.push(p);
    for (const c of groups.get(p)) lines.push(containerLine(c, "  "));
  }
  if (loose.length) {
    if (named.length) lines.push("(no compose project)");
    for (const c of loose) lines.push(containerLine(c, named.length ? "  " : ""));
  }
  // Cut by container lines, keeping their project headers.
  let shown = 0, cut = lines.length;
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].includes(" · ")) continue;
    if (++shown > MAX_LINES) {
      cut = i;
      break;
    }
  }
  const kept = lines.slice(0, cut);
  // A project header left with none of its containers goes too.
  while (kept.length && !kept[kept.length - 1].includes(" · ")) kept.pop();
  tip.push(...kept);
  if (shown > MAX_LINES) tip.push(`… and ${run.length - MAX_LINES} more`);
  return { id: "docker", icon: "docker", text: String(run.length), level: troubled ? "warn" : "ok", tip: tip.join("\n") };
}

function ollamaItem(o, now) {
  if (!o.up) return { id: "ollama", icon: "ollama", text: NONE, level: "none", tip: "Ollama — not running" };
  const n = o.models.length;
  const tip = [n ? `Ollama — ${plural(n, "model")} loaded` : "Ollama — no models loaded"];
  for (const m of o.models) {
    tip.push([m.name, m.size != null ? gb(m.size) : null, processor(m.size, m.vram), m.ctx ? `ctx ${m.ctx}` : null, until(m.expires, now)]
      .filter(Boolean).join(" · "));
  }
  return { id: "ollama", icon: "ollama", text: String(n), level: "ok", tip: tip.join("\n") };
}

function ds4Item(d) {
  const label = "DwarfStar (ds4-server)";
  if (!d.up) return { id: "ds4", icon: "ds4", text: NONE, level: "none", tip: `${label} — not running` };
  const n = d.models.length;
  const tip = [n ? `${label} — ${plural(n, "model")} loaded` : `${label} — no models loaded`];
  for (const m of d.models) {
    const aliases = m.aliases.length > 1 ? `aliases ${m.aliases.join(", ")}` : null;
    tip.push([m.name, m.ctx ? `ctx ${m.ctx}` : null, aliases].filter(Boolean).join(" · "));
  }
  return { id: "ds4", icon: "ds4", text: String(n), level: "ok", tip: tip.join("\n") };
}

// parse()'s result -> what the strip shows: { items: [{ id, icon, text, level, tip }] }
// (level: ok, warn, or none for unreachable), or null when there is nothing to show.
// `now` (ms) is for Ollama's unload times.
export function view(r, now = Date.now()) {
  if (!r) return null;
  const items = [];
  if (r.docker) items.push(dockerItem(r.docker));
  if (r.ollama) items.push(ollamaItem(r.ollama, now));
  if (r.ds4) items.push(ds4Item(r.ds4));
  return items.length ? { items } : null;
}
