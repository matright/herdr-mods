// What claude-resume knows about a terminal, and what it does to one.
// State lives in labels on each Herdr terminal, so it survives a reboot and
// goes with the terminal:
//   claude.session  the Claude Code session id running there
//   claude.cwd      that session's folder
//   claude.argv     JSON array of the claude flags worth keeping
//   claude.root     the terminal's root identity when it was recorded
//   claude.sent     the root identity a resume was already sent for
// A root identity is "<root pid>@<boot id>" (rootId below): a pid alone can't tell a
// recovered shell from the recorded one after a reboot.

import { exec, home, appHome, readTextFile, writeTextFile, shared, setShared, terminals } from "herdr";

export const LABELS = ["claude.session", "claude.cwd", "claude.argv", "claude.root", "claude.sent"];
const SESSION_ID = /^[0-9A-Za-z][0-9A-Za-z-]{0,99}$/;
const SHELLS = /^(zsh|bash|fish|sh|dash|ksh|mksh|tcsh|csh|nu|elvish|xonsh|pwsh)$/;
// Shells the typed command is quoted for (POSIX `'…'`, `'\''`, `&&`). The others
// (fish, csh/tcsh, nu, elvish, xonsh, pwsh) quote or chain differently: never typed into.
const POSIX_SHELLS = new Set(["sh", "bash", "zsh", "dash", "ksh", "mksh"]);
const base = (p) => String(p ?? "").split("/").pop();

// ---- terminals ----

// This computer's live Herdr terminals: remote ones (machine/t7) are out of reach of
// ~/.claude/sessions here, and terminals without herdr.space aren't Herdr's.
export const ours = (t) => t && !String(t.address).includes("/") && t.state === "live" && Boolean(t.labels?.["herdr.space"]);

// The shell in front ("zsh", "-zsh" → "zsh"), or null.
function shellIn(fg) {
  for (const w of [fg?.argv?.[0], fg?.name]) {
    const b = base(w).replace(/^-/, "");
    if (SHELLS.test(b)) return b;
  }
  return null;
}

// The terminal's own root program is in front and it is a shell: after a recovery,
// the core's login shell at its prompt.
export function atRootShell(t) {
  const fg = t.foreground;
  if (!fg || fg.pid == null || fg.pid !== t.pid) return false;
  return Boolean(t.program?.shell) || shellIn(fg) !== null;
}

// The root shell is one the resume command can be typed into.
export const supportedShell = (t) => atRootShell(t) && POSIX_SHELLS.has(shellIn(t.foreground));

// Claude Code in front. Its process renames itself to its version ("2.1.335"),
// so go by argv; program.key only when the root shell isn't what's in front.
export function claudeInFront(t) {
  const a = t.foreground?.argv ?? [];
  if (base(a[0]) === "claude") return true;
  if (base(a[0]) === "node" && /(^|\/)claude(\.js|\.mjs)?$|claude-code/.test(a[1] ?? "")) return true;
  return t.program?.key === "claude" && !atRootShell(t);
}

// ---- the terminal's root identity ----

// Pids start over at each boot and macOS hands them out in order, so a shell the core
// recovers early in a later boot can get the very pid the label holds. So the labels
// keep "<pid>@<boot id>", the boot id read once per load: macOS kern.bootsessionuuid
// (kern.boottime's seconds if that's missing), Linux /proc/sys/kernel/random/boot_id.
// Unreadable: the pid alone, as before.
const BOOT_KEY = "claude-resume.boot";
let boot; // undefined until read, then the id or null
let bootLoad = null;

async function readBoot() {
  const clean = (s) => {
    s = String(s ?? "").trim();
    return /^[0-9A-Za-z-]{1,64}$/.test(s) ? s : null;
  };
  try {
    const r = await exec("sysctl", ["-n", "kern.bootsessionuuid"], { timeout: 5000 });
    if (r.code === 0 && clean(r.stdout)) return clean(r.stdout);
  } catch {}
  try {
    const r = await exec("sysctl", ["-n", "kern.boottime"], { timeout: 5000 });
    const m = /\bsec = (\d+)/.exec(r.stdout);
    if (r.code === 0 && m) return m[1];
  } catch {}
  try {
    return clean(await readTextFile("/proc/sys/kernel/random/boot_id"));
  } catch {}
  return null;
}

// Reads the boot id (once per load) and shares it with the other copies; resolves it or null.
export function loadBoot() {
  bootLoad ??= readBoot().catch(() => null).then((b) => {
    boot = b;
    setShared(BOOT_KEY, b ?? "");
    return b;
  });
  return bootLoad;
}

// The boot id, from this copy's load or another copy's; null if not known (yet).
function bootId() {
  if (typeof boot === "string") return boot;
  const b = shared(BOOT_KEY);
  return typeof b === "string" && b ? b : null;
}

// This terminal's root identity, as claude.root and claude.sent hold it.
export const rootId = (t) => {
  const b = bootId();
  return b ? `${t.pid}@${b}` : String(t.pid);
};

// The key of this terminal and root in maps (the shared sent map, the sync loop's).
export const rootKey = (t) => `${t.address}:${rootId(t)}`;
export const keyAddress = (k) => k.slice(0, k.lastIndexOf(":"));

// A claude.root / claude.sent value names this terminal's current root. A plain pid (written
// before boot ids, or when none could be read) can only be compared by pid: the sync loop
// rewrites claude.root in the new form as soon as it sees claude in front.
export function isRoot(value, t) {
  const v = String(value ?? "");
  if (!v) return false;
  const i = v.indexOf("@");
  if (i < 0) return v === String(t.pid);
  if (v.slice(0, i) !== String(t.pid)) return false;
  const b = bootId();
  return b === null || v.slice(i + 1) === b;
}

// ---- claude's flags ----

const WITH_VALUE = new Set(["--model", "--permission-mode", "--agent", "--fallback-model", "--settings", "--append-system-prompt"]);
// Variadic in claude (`<values...>`): every following word that isn't an option is a value.
const VARIADIC = new Set(["--add-dir", "--mcp-config", "--allowedTools", "--allowed-tools", "--disallowedTools", "--disallowed-tools"]);
const SWITCHES = new Set(["--dangerously-skip-permissions", "--allow-dangerously-skip-permissions", "--verbose",
  "--strict-mcp-config", "--ide", "--chrome", "--no-chrome", "--debug"]);
const isOption = (w) => w.length > 1 && w[0] === "-";
// These also take inline JSON, which may hold keys: such values aren't kept in labels.
const INLINE_JSON = new Set(["--settings", "--mcp-config"]);
const inlineJson = (flag, v) => INLINE_JSON.has(flag) && /^\s*\{/.test(v);

// The flags of claude's exact argv worth passing to the resume, or null for a
// `claude -p` run (not a session to bring back). Everything else goes: --resume/-r,
// --continue/-c, --session-id, --fork-session, prompts and unknown flags, and inline
// JSON given to --settings / --mcp-config.
export function keptFlags(argv) {
  const a = (argv ?? []).map(String);
  const start = base(a[0]) === "node" ? 2 : 1;
  const out = [];
  for (let i = start; i < a.length; i++) {
    const w = a[i];
    if (w === "-p" || w === "--print" || w.startsWith("--print=")) return null;
    if (w === "--") break;
    const eq = w.startsWith("--") ? w.indexOf("=") : -1;
    if (WITH_VALUE.has(w)) {
      if (i + 1 < a.length) {
        const v = a[++i];
        if (!inlineJson(w, v)) out.push(w, v);
      }
    } else if (VARIADIC.has(w)) {
      // As claude's parser does: values up to the next option (a prompt after them is one of them).
      const vals = [];
      while (i + 1 < a.length && !isOption(a[i + 1])) vals.push(a[++i]);
      const kept = vals.filter((v) => !inlineJson(w, v));
      if (kept.length) out.push(w, ...kept);
    } else if (eq > 0 && (WITH_VALUE.has(w.slice(0, eq)) || VARIADIC.has(w.slice(0, eq)))) {
      // --flag=value: one value, and the words after it aren't the flag's
      if (!inlineJson(w.slice(0, eq), w.slice(eq + 1))) out.push(w);
    } else if (SWITCHES.has(w)) {
      out.push(w);
    } else if (w === "--session-id" || ((w === "--resume" || w === "-r") && !isOption(a[i + 1] ?? "-"))) {
      i++;
    }
  }
  return out;
}

// ---- Claude Code's own record of a running session ----

// ~/.claude/sessions/<pid>.json, written by each interactive claude and removed when
// it exits. Only that file: never the .key files beside it.
export async function readSession(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return null;
  try {
    const s = JSON.parse((await readTextFile(`${home()}/.claude/sessions/${pid}.json`)) ?? "null");
    if (!s || s.kind !== "interactive" || !SESSION_ID.test(String(s.sessionId ?? ""))) return null;
    if (s.pid != null && s.pid !== pid) return null;
    return { session: String(s.sessionId), cwd: typeof s.cwd === "string" ? s.cwd : null };
  } catch {
    return null;
  }
}

// Every process's children, from one `ps`. Rejects if ps fails or times out.
export async function processTree() {
  const r = await exec("ps", ["-A", "-o", "pid=,ppid="], { timeout: 5000 });
  if (r.code !== 0) throw new Error(`ps exited ${r.code}`);
  const kids = new Map();
  for (const l of r.stdout.split("\n")) {
    const [p, pp] = l.trim().split(/\s+/).map(Number);
    if (!(p > 0) || !(pp >= 0)) continue;
    if (!kids.has(pp)) kids.set(pp, []);
    kids.get(pp).push(p);
  }
  if (!kids.size) throw new Error("ps listed no processes");
  return kids;
}

// A claude still holds this session somewhere under the terminal's root shell (suspended
// with ctrl-z, or in a nested shell): a descendant whose sessions file names it.
// When the process list can't be read, it counts as held: never clear on a guess.
// The root itself is looked at too; past 2000 processes it gives up and counts it as held.
export async function heldUnder(tree, rootPid, session) {
  rootPid = Number(rootPid);
  if (!tree) return true;
  const seen = new Set();
  const todo = [rootPid];
  while (todo.length) {
    if (seen.size >= 2000) return true;
    const p = todo.pop();
    if (seen.has(p)) continue;
    seen.add(p);
    if ((await readSession(p))?.session === session) return true;
    todo.push(...(tree.get(p) ?? []));
  }
  return false;
}

// ---- resumes sent: shared by every copy (the bar's, the popup's) ----

// shared("claude-resume.sent"): { rootKey: ms } for each resume sent or
// being sent. Copies run on one JS thread and shared() reads back a setShared() at
// once, so check-then-claim with no await between is atomic across copies.
const SENT_KEY = "claude-resume.sent";
export const SENT_GRACE = 20000; // "resume sent" this long after a send, whatever the labels say yet
const SENT_KEEP = 10 * 60000;

const sentMap = () => {
  const m = shared(SENT_KEY);
  return m && typeof m === "object" && !Array.isArray(m) ? m : {};
};
export const sentAt = (t) => {
  const at = sentMap()[rootKey(t)];
  return typeof at === "number" ? at : null;
};
export function sentRecently(t) {
  const at = sentAt(t);
  return at !== null && Date.now() - at < SENT_GRACE;
}
function setSent(key, at) {
  const m = { ...sentMap() };
  if (at === null) delete m[key];
  else m[key] = at;
  setShared(SENT_KEY, m);
}

// Drops entries of closed terminals, of earlier roots and older than 10 minutes
// (the claude.sent label is the lasting record).
export function pruneSent(list) {
  if (!list.length) return; // terminals() not loaded yet
  const keys = new Set(list.map(rootKey));
  const m = sentMap(), now = Date.now();
  const keep = Object.fromEntries(Object.entries(m).filter(([k, at]) => typeof at === "number" && now - at < SENT_KEEP && keys.has(k)));
  if (Object.keys(keep).length !== Object.keys(m).length) setShared(SENT_KEY, keep);
}

// ---- state of a tracked terminal, for the status item and the popup ----

// "running" | "waiting" (to resume) | "resuming" (sent, starting) | "failed" (sent, not running), or null.
export function stateOf(t) {
  const L = t.labels ?? {};
  if (!L["claude.session"]) return null;
  if (isRoot(L["claude.root"], t)) return "running";
  if (claudeInFront(t) || sentRecently(t)) return "resuming";
  if (isRoot(L["claude.sent"], t) || sentAt(t) !== null) return "failed";
  return "waiting";
}

const where = (t) => String(t.labels?.where ?? t.address);

// The command to type into a terminal to resume, as { cmd }, or why it can't be typed
// now as { reason } (short, for its row) and { message } (for a toast).
function prepare(t) {
  if (!atRootShell(t)) return { reason: "shell busy", message: `${where(t)} isn't at its shell prompt` };
  if (!supportedShell(t)) {
    return { reason: "unsupported shell", message: `${where(t)}: its shell (${shellIn(t.foreground) ?? "unknown"}) isn't supported; resume it by hand` };
  }
  try {
    const cmd = resumeCommand(t);
    return cmd ? { cmd } : { reason: "no valid session id", message: `${where(t)}: no valid session id` };
  } catch (e) {
    return { reason: "unsupported characters", message: `${where(t)}: ${errText(e)}` };
  }
}

// Why a terminal to resume can't be resumed now, or null.
export const blocker = (t) => prepare(t).reason ?? null;

export function tracked(list) {
  return list.filter((t) => ours(t) && stateOf(t))
    .sort((a, b) => String(a.labels.where ?? "").localeCompare(String(b.labels.where ?? "")) || String(a.address).localeCompare(String(b.address)));
}

// ---- acting on a terminal ----

// Control characters can't be typed safely (hc send pastes; ESC or CR could end the
// bracketed paste, ^C cancel the line): resumeCommand refuses them.
const CONTROL = /[\x00-\x1f\x7f-\x9f]/;

// One shell word: plain if safe, else POSIX single quotes.
export function quote(w) {
  w = String(w);
  return /^[A-Za-z0-9_.\/:@+,%-][A-Za-z0-9_.\/:@+,%=-]*$/.test(w) ? w : `'${w.replace(/'/g, `'\\''`)}'`;
}

// `claude <flags> --resume <id>`, after `cd` to the session's folder if the shell isn't
// there; null without a valid id. Throws on control characters. The cd bypasses cd
// functions (zoxide and the like): `command cd`, but `builtin cd` in zsh, where
// `command` runs /usr/bin/cd, which can't change the shell's folder.
export function resumeCommand(t) {
  const L = t.labels ?? {};
  const id = String(L["claude.session"] ?? "");
  if (!SESSION_ID.test(id)) return null;
  let flags = [];
  try { flags = JSON.parse(L["claude.argv"] || "[]"); } catch {}
  if (!Array.isArray(flags)) flags = [];
  // The label may come from an older version or a hand edit: through the allow-list again.
  flags = keptFlags(["claude", ...flags.map(String)]) ?? [];
  const words = ["claude", ...flags, "--resume", id];
  const cwd = L["claude.cwd"] ? String(L["claude.cwd"]) : "";
  const cd = cwd && t.foreground?.cwd !== cwd;
  if ((cd && CONTROL.test(cwd)) || words.some((w) => CONTROL.test(w))) {
    throw new Error("unsupported characters in the folder or flags; resume by hand");
  }
  const cmd = words.map(quote).join(" ");
  return cd ? `${shellIn(t.foreground) === "zsh" ? "builtin" : "command"} cd -- ${quote(cwd)} && ${cmd}` : cmd;
}

const SEND_TIMEOUT = 10000; // hc send waits while a person's draft is at the prompt

// hc with HC_TERMINAL_ID unset: with it, `hc send` wraps the text in <hc from=…> tags,
// which a shell would read as redirections. Rejects if hc can't run or times out.
export async function hcRun(args, timeout = 30000) {
  return exec("env", ["-u", "HC_TERMINAL_ID", "hc", ...args], { timeout });
}

async function hcOk(args) {
  const r = await hcRun(args);
  if (r.code !== 0) throw new Error(hcError(r, args[0]));
  return r;
}

function hcError(r, what) {
  const text = (r.stderr || r.stdout || "").trim();
  try {
    const m = JSON.parse(text)?.error?.message;
    if (m) return String(m);
  } catch {}
  return text || `hc ${what} failed`;
}

export async function setLabels(address, pairs) {
  if (pairs.length) await hcOk(["label", address, ...pairs]);
}

// Types the resume into a terminal's shell, at most once per (address, root):
// - re-reads the terminal and gives up if it changed since `seen` (another root pid,
//   another session, claude started);
// - `retry` (a person's Resume on a "resume sent, not running" row) may send again
//   once SENT_GRACE has passed; otherwise one claude.sent or entry in the shared
//   map for this root means never again;
// - a blocker (the shell busy, not one we can type into, characters that can't be
//   typed) throws; with `auto` (the sync loop's own resume) it resolves "blocked"
//   instead, so a later pass tries again and nobody gets a toast they didn't cause;
// - claims the shared map, then writes claude.sent, then sends. If hc says the send
//   failed, both go back (nothing was typed); if hc didn't answer, they stay.
// Resolves "sent", "skipped" (someone else sent it, or it no longer applies) or
// "blocked"; throws with a message for the person, and `attempted: true` on the error
// when hc send ran (it failed or didn't answer).
export async function resume(seen, { retry = false, auto = false } = {}) {
  const address = String(seen.address);
  const t = terminals().find((x) => x.address === address);
  if (!t || !ours(t) || String(t.pid) !== String(seen.pid)) return "skipped";
  const L = t.labels ?? {};
  const pid = String(t.pid), id = rootId(t), key = rootKey(t);
  if (!L["claude.session"] || L["claude.session"] !== seen.labels?.["claude.session"] || isRoot(L["claude.root"], t)) return "skipped";
  if (claudeInFront(t)) return "skipped";
  const at = sentAt(t);
  if (at !== null && Date.now() - at < SENT_GRACE) return "skipped";
  if (!retry && (at !== null || isRoot(L["claude.sent"], t))) return "skipped";
  const p = prepare(t);
  if (!p.cmd) {
    if (auto) return "blocked";
    throw new Error(p.message);
  }

  setSent(key, Date.now()); // the claim: no await since the checks above
  const before = L["claude.sent"];
  const undo = async () => {
    setSent(key, at);
    try {
      await setLabels(address, [`claude.sent=${before ?? ""}`]);
    } catch {}
  };
  try {
    await setLabels(address, [`claude.sent=${id}`]);
  } catch (e) {
    await undo(); // a timeout may still have written it
    throw new Error(`${where(t)}: couldn't mark it (${errText(e)}); nothing sent`);
  }
  // That took a moment: still the same shell at its prompt, with nothing in the way?
  const now = terminals().find((x) => x.address === address);
  const q = now && String(now.pid) === pid && !claudeInFront(now) ? prepare(now) : {};
  if (!q.cmd) {
    await undo();
    return auto && q.reason ? "blocked" : "skipped";
  }
  let r;
  try {
    r = await hcRun(["send", address, q.cmd], SEND_TIMEOUT);
  } catch (e) {
    throw Object.assign(new Error(`${where(t)}: hc send didn't answer (${errText(e)}); it may have been typed, so it isn't sent again`), { attempted: true });
  }
  if (r.code !== 0) {
    await undo();
    throw Object.assign(new Error(`${where(t)}: ${hcError(r, "send")}`), { attempted: true });
  }
  return "sent";
}

export async function forget(t) {
  await setLabels(t.address, LABELS.map((k) => `${k}=`));
}

export const errText = (e) => String(e?.message ?? e);

// ---- the switch: settings.json "claude_resume": {"auto": bool}, absent = true ----

const settingsFile = () => `${appHome()}/settings.json`;

// JSON with // and /* */ comments and trailing commas taken out (outside strings), so a
// hand-commented settings.json is still read.
function looseJson(text) {
  const strip = (src, keep) => {
    let out = "";
    for (let i = 0; i < src.length; ) {
      const c = src[i];
      if (c === '"') {
        let j = i + 1;
        while (j < src.length && src[j] !== '"') j += src[j] === "\\" ? 2 : 1;
        out += src.slice(i, j + 1);
        i = j + 1;
      } else {
        const n = keep(src, i);
        if (n === 0) out += c;
        i += Math.max(n, 1);
      }
    }
    return out;
  };
  const noComments = strip(text, (src, i) => {
    if (src[i] !== "/") return 0;
    if (src[i + 1] === "/") { const e = src.indexOf("\n", i); return (e < 0 ? src.length : e) - i; }
    if (src[i + 1] === "*") { const e = src.indexOf("*/", i + 2); return (e < 0 ? src.length : e + 2) - i; }
    return 0;
  });
  return JSON.parse(strip(noComments, (src, i) => (src[i] === "," && /^\s*[}\]]/.test(src.slice(i + 1)) ? 1 : 0)));
}

// settings() drops keys Herdr doesn't know, so read the file.
export async function autoResume() {
  try {
    const raw = (await readTextFile(settingsFile())) ?? "{}";
    let s;
    try {
      s = JSON.parse(raw);
    } catch {
      s = looseJson(raw);
    }
    return s?.claude_resume?.auto !== false;
  } catch {
    return true;
  }
}

// settings.json with s.claude_resume changed, touching only that key's text when it can
// (replaced in place, or added before the last "}"), else the whole file re-indented.
function withSwitch(raw, s) {
  // Already in the form Herdr's Settings writes: keep that form.
  if (raw === JSON.stringify(JSON.parse(raw), null, 2) + "\n") return JSON.stringify(s, null, 2) + "\n";
  const want = JSON.stringify(s);
  const value = JSON.stringify(s.claude_resume);
  const tries = [];
  const m = raw.match(/"claude_resume"\s*:\s*\{[^{}]*\}/g);
  if (m?.length === 1) tries.push(raw.replace(m[0], () => `"claude_resume": ${value}`));
  const end = raw.lastIndexOf("}");
  if (!m && end > 0) {
    const head = raw.slice(0, end).replace(/\s*$/, "");
    const indent = /\n([ \t]+)"/.exec(raw)?.[1] ?? "  ";
    tries.push(`${head}${head.endsWith("{") ? "" : ","}\n${indent}"claude_resume": ${value}\n${raw.slice(end)}`);
  }
  for (const text of tries) {
    try {
      if (JSON.stringify(JSON.parse(text)) === want) return text;
    } catch {}
  }
  return JSON.stringify(s, null, 2) + "\n";
}

// Read, edit, write only if nobody changed the file since; 3 tries, as Herdr's Settings does.
// A settings.json that isn't plain JSON (comments, trailing commas) is never rewritten.
export async function setAutoResume(on) {
  for (let attempt = 0; ; attempt++) {
    const raw = await readTextFile(settingsFile());
    let s = {};
    if (raw && raw.trim()) {
      try {
        s = JSON.parse(raw);
      } catch {
        throw new Error("settings.json isn't plain JSON (comments or trailing commas?), so it wasn't changed; set \"claude_resume\": {\"auto\": …} in it by hand");
      }
    }
    if (!s || typeof s !== "object" || Array.isArray(s)) throw new Error("settings.json isn't a JSON object, so it wasn't changed");
    s.claude_resume = { ...(s.claude_resume ?? {}), auto: Boolean(on) };
    try {
      await writeTextFile(settingsFile(), raw && raw.trim() ? withSwitch(raw, s) : JSON.stringify(s, null, 2) + "\n", raw);
      return;
    } catch (e) {
      if (attempt >= 2) throw e;
    }
  }
}
