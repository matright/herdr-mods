// What claude-resume knows about a terminal, and what it does to one.
// State lives in labels on each Herdr terminal, so it survives a reboot and
// goes with the terminal:
//   claude.session  the Claude Code session id running there
//   claude.cwd      that session's folder
//   claude.argv     JSON array of the claude flags worth keeping
//   claude.root     the terminal's root pid when it was recorded
//   claude.sent     the root pid a resume was already sent for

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

// ---- claude's flags ----

const WITH_VALUE = new Set(["--model", "--permission-mode", "--agent", "--fallback-model", "--settings", "--append-system-prompt"]);
// Variadic in claude (`<values...>`): every following word that isn't an option is a value.
const VARIADIC = new Set(["--add-dir", "--mcp-config", "--allowedTools", "--allowed-tools", "--disallowedTools", "--disallowed-tools"]);
const SWITCHES = new Set(["--dangerously-skip-permissions", "--allow-dangerously-skip-permissions", "--verbose",
  "--strict-mcp-config", "--ide", "--chrome", "--no-chrome", "--debug"]);
const isOption = (w) => w.length > 1 && w[0] === "-";

// The flags of claude's exact argv worth passing to the resume, or null for a
// `claude -p` run (not a session to bring back). Everything else goes: --resume/-r,
// --continue/-c, --session-id, --fork-session, prompts and unknown flags.
export function keptFlags(argv) {
  const a = (argv ?? []).map(String);
  const start = base(a[0]) === "node" ? 2 : 1;
  const out = [];
  for (let i = start; i < a.length; i++) {
    const w = a[i];
    if (w === "-p" || w === "--print" || w.startsWith("--print=")) return null;
    if (w === "--") break;
    if (WITH_VALUE.has(w)) {
      if (i + 1 < a.length) out.push(w, a[++i]);
    } else if (VARIADIC.has(w)) {
      // As claude's parser does: values up to the next option (a prompt after them is one of them).
      const vals = [];
      while (i + 1 < a.length && !isOption(a[i + 1])) vals.push(a[++i]);
      if (vals.length) out.push(w, ...vals);
    } else if (w.startsWith("--") && w.includes("=") && (WITH_VALUE.has(w.slice(0, w.indexOf("="))) || VARIADIC.has(w.slice(0, w.indexOf("="))))) {
      out.push(w); // --flag=value: one value, and the words after it aren't the flag's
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
export async function heldUnder(tree, rootPid, session) {
  rootPid = Number(rootPid);
  if (!tree) return true;
  const seen = new Set([rootPid]);
  const todo = [...(tree.get(rootPid) ?? [])];
  while (todo.length && seen.size < 2000) {
    const p = todo.pop();
    if (seen.has(p)) continue;
    seen.add(p);
    if ((await readSession(p))?.session === session) return true;
    todo.push(...(tree.get(p) ?? []));
  }
  return false;
}

// ---- resumes sent: shared by every copy (the bar's, the popup's) ----

// shared("claude-resume.sent"): { "<address>:<root pid>": ms } for each resume sent or
// being sent. Copies run on one JS thread and shared() reads back a setShared() at
// once, so check-then-claim with no await between is atomic across copies.
const SENT_KEY = "claude-resume.sent";
export const SENT_GRACE = 20000; // "resume sent" this long after a send, whatever the labels say yet
const SENT_KEEP = 10 * 60000;

const sentMap = () => {
  const m = shared(SENT_KEY);
  return m && typeof m === "object" && !Array.isArray(m) ? m : {};
};
export const sentAt = (address, pid) => {
  const at = sentMap()[`${address}:${pid}`];
  return typeof at === "number" ? at : null;
};
export function sentRecently(address, pid) {
  const at = sentAt(address, pid);
  return at !== null && Date.now() - at < SENT_GRACE;
}
function setSent(key, at) {
  const m = { ...sentMap() };
  if (at === null) delete m[key];
  else m[key] = at;
  setShared(SENT_KEY, m);
}

// Drops entries of closed terminals, of earlier root pids and older than 10 minutes
// (the claude.sent label is the lasting record).
export function pruneSent(list) {
  if (!list.length) return; // terminals() not loaded yet
  const pids = new Map(list.map((t) => [String(t.address), String(t.pid)]));
  const m = sentMap(), now = Date.now();
  const keep = Object.fromEntries(Object.entries(m).filter(([k, at]) => {
    const i = k.lastIndexOf(":");
    return typeof at === "number" && now - at < SENT_KEEP && pids.get(k.slice(0, i)) === k.slice(i + 1);
  }));
  if (Object.keys(keep).length !== Object.keys(m).length) setShared(SENT_KEY, keep);
}

// ---- state of a tracked terminal, for the status item and the popup ----

// "running" | "waiting" (to resume) | "resuming" (sent, starting) | "failed" (sent, not running), or null.
export function stateOf(t) {
  const L = t.labels ?? {};
  if (!L["claude.session"]) return null;
  const pid = String(t.pid);
  if (L["claude.root"] === pid) return "running";
  if (claudeInFront(t) || sentRecently(t.address, pid)) return "resuming";
  if (L["claude.sent"] === pid || sentAt(t.address, pid) !== null) return "failed";
  return "waiting";
}

// Why a terminal to resume can't be resumed now, or null.
export function blocker(t) {
  if (!atRootShell(t)) return "shell busy";
  if (!supportedShell(t)) return "unsupported shell";
  return null;
}

export function tracked(list) {
  return list.filter((t) => ours(t) && stateOf(t))
    .sort((a, b) => String(a.labels.where ?? "").localeCompare(String(b.labels.where ?? "")) || String(a.address).localeCompare(String(b.address)));
}

// ---- acting on a terminal ----

// One shell word: plain if safe, else POSIX single quotes.
export function quote(w) {
  w = String(w);
  return /^[A-Za-z0-9_.\/:@+,%-][A-Za-z0-9_.\/:@+,%=-]*$/.test(w) ? w : `'${w.replace(/'/g, `'\\''`)}'`;
}

export function resumeCommand(t) {
  const L = t.labels ?? {};
  const id = String(L["claude.session"] ?? "");
  if (!SESSION_ID.test(id)) return null;
  let flags = [];
  try { flags = JSON.parse(L["claude.argv"] || "[]"); } catch {}
  if (!Array.isArray(flags)) flags = [];
  let cmd = ["claude", ...flags.map(String), "--resume", id].map(quote).join(" ");
  const cwd = L["claude.cwd"];
  if (cwd && t.foreground?.cwd !== cwd) cmd = `cd -- ${quote(cwd)} && ${cmd}`;
  return cmd;
}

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

const where = (t) => String(t.labels?.where ?? t.address);

// Types the resume into a terminal's shell, at most once per (address, root pid):
// - re-reads the terminal and gives up if it changed since `seen` (another root pid,
//   another session, claude started, the shell busy or not one we can type into);
// - `retry` (a person's Resume on a "resume sent, not running" row) may send again
//   once SENT_GRACE has passed; otherwise one claude.sent or entry in the shared
//   map for this root pid means never again;
// - claims the shared map, then writes claude.sent, then sends. If hc says the send
//   failed, both go back (nothing was typed); if hc didn't answer, they stay.
// Resolves "sent" or "skipped" (someone else sent it, or it no longer applies);
// throws with a message for the person.
export async function resume(seen, { retry = false } = {}) {
  const address = String(seen.address);
  const t = terminals().find((x) => x.address === address);
  if (!t || !ours(t) || String(t.pid) !== String(seen.pid)) return "skipped";
  const L = t.labels ?? {};
  const pid = String(t.pid), key = `${address}:${pid}`;
  if (!L["claude.session"] || L["claude.session"] !== seen.labels?.["claude.session"] || L["claude.root"] === pid) return "skipped";
  if (claudeInFront(t)) return "skipped";
  const at = sentAt(address, pid);
  if (at !== null && Date.now() - at < SENT_GRACE) return "skipped";
  if (!retry && (at !== null || L["claude.sent"] === pid)) return "skipped";
  if (!atRootShell(t)) throw new Error(`${where(t)} isn't at its shell prompt`);
  if (!supportedShell(t)) throw new Error(`${where(t)}: its shell (${shellIn(t.foreground) ?? "unknown"}) isn't supported; resume it by hand`);
  const cmd = resumeCommand(t);
  if (!cmd) throw new Error(`${where(t)}: no valid session id`);

  setSent(key, Date.now()); // the claim: no await since the checks above
  const before = L["claude.sent"];
  try {
    await setLabels(address, [`claude.sent=${pid}`]);
  } catch (e) {
    setSent(key, at);
    throw new Error(`${where(t)}: couldn't mark it (${errText(e)}); nothing sent`);
  }
  // That took a moment: still the same shell at its prompt?
  const now = terminals().find((x) => x.address === address);
  if (!now || String(now.pid) !== pid || !supportedShell(now) || claudeInFront(now)) {
    setSent(key, at);
    try {
      await setLabels(address, [`claude.sent=${before ?? ""}`]);
    } catch {}
    return "skipped";
  }
  let r;
  try {
    r = await hcRun(["send", address, cmd]);
  } catch (e) {
    throw new Error(`${where(t)}: hc send didn't answer (${errText(e)}); it may have been typed, so it isn't sent again`);
  }
  if (r.code !== 0) {
    setSent(key, at);
    try {
      await setLabels(address, [`claude.sent=${before ?? ""}`]);
    } catch {}
    throw new Error(`${where(t)}: ${hcError(r, "send")}`);
  }
  return "sent";
}

export async function forget(t) {
  await setLabels(t.address, LABELS.map((k) => `${k}=`));
}

export const errText = (e) => String(e?.message ?? e);

// ---- the switch: settings.json "claude_resume": {"auto": bool}, absent = true ----

const settingsFile = () => `${appHome()}/settings.json`;

// settings() drops keys Herdr doesn't know, so read the file.
export async function autoResume() {
  try {
    const s = JSON.parse((await readTextFile(settingsFile())) ?? "{}");
    return s?.claude_resume?.auto !== false;
  } catch {
    return true;
  }
}

// Read, edit, write only if nobody changed the file since; 3 tries, as Herdr's Settings does.
export async function setAutoResume(on) {
  for (let attempt = 0; ; attempt++) {
    const raw = await readTextFile(settingsFile());
    const s = raw ? JSON.parse(raw) : {};
    if (!s || typeof s !== "object" || Array.isArray(s)) throw new Error("settings.json isn't a JSON object");
    s.claude_resume = { ...(s.claude_resume ?? {}), auto: Boolean(on) };
    try {
      await writeTextFile(settingsFile(), JSON.stringify(s, null, 2) + "\n", raw);
      return;
    } catch (e) {
      if (attempt >= 2) throw e;
    }
  }
}
