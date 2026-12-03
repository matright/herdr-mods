// What claude-resume knows about a terminal, and what it does to one.
// State lives in labels on each Herdr terminal, so it survives a reboot and
// goes with the terminal:
//   claude.session  the Claude Code session id running there
//   claude.cwd      that session's folder
//   claude.argv     JSON array of the claude flags worth keeping
//   claude.root     the terminal's root pid when it was recorded
//   claude.sent     the root pid a resume was already sent for

import { hc, exec, home, appHome, readTextFile, writeTextFile, shared, setShared } from "herdr";

export const LABELS = ["claude.session", "claude.cwd", "claude.argv", "claude.root", "claude.sent"];
const SESSION_ID = /^[0-9A-Za-z][0-9A-Za-z-]{0,99}$/;
const SHELLS = /^-?(zsh|bash|fish|sh|dash|ksh|mksh|tcsh|csh|nu|elvish|xonsh|pwsh)$/;
const base = (p) => String(p ?? "").split("/").pop();

// ---- terminals ----

// This computer's live Herdr terminals: remote ones (machine/t7) are out of reach of
// ~/.claude/sessions here, and terminals without herdr.space aren't Herdr's.
export const ours = (t) => t && !String(t.address).includes("/") && t.state === "live" && Boolean(t.labels?.["herdr.space"]);

// The terminal's own root program is in front and it is a shell: after a recovery,
// the core's login shell at its prompt.
export function atRootShell(t) {
  const fg = t.foreground;
  if (!fg || fg.pid == null || fg.pid !== t.pid) return false;
  return Boolean(t.program?.shell) || SHELLS.test(base(fg.argv?.[0])) || SHELLS.test(base(fg.name));
}

// Claude Code in front. Its process renames itself to its version ("2.1.335"),
// so go by argv; program.key only when the root shell isn't what's in front.
export function claudeInFront(t) {
  const a = t.foreground?.argv ?? [];
  if (base(a[0]) === "claude") return true;
  if (base(a[0]) === "node" && /(^|\/)claude(\.js|\.mjs)?$|claude-code/.test(a[1] ?? "")) return true;
  return t.program?.key === "claude" && !atRootShell(t);
}

// ---- claude's flags ----

const WITH_VALUE = new Set(["--model", "--permission-mode", "--agent", "--fallback-model", "--add-dir", "--settings",
  "--mcp-config", "--append-system-prompt", "--allowedTools", "--allowed-tools", "--disallowedTools", "--disallowed-tools"]);
const SWITCHES = new Set(["--dangerously-skip-permissions", "--allow-dangerously-skip-permissions", "--verbose",
  "--strict-mcp-config", "--ide", "--chrome", "--no-chrome", "--debug"]);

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
    } else if (w.startsWith("--") && w.includes("=") && WITH_VALUE.has(w.slice(0, w.indexOf("=")))) {
      out.push(w);
    } else if (SWITCHES.has(w)) {
      out.push(w);
    } else if (w === "--session-id" || ((w === "--resume" || w === "-r") && !(a[i + 1] ?? "-").startsWith("-"))) {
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

// A claude still holds this session under this shell (suspended with ctrl-z):
// a child of the shell whose sessions file names it.
export async function heldByChild(shellPid, session) {
  try {
    const r = await exec("ps", ["-A", "-o", "pid=,ppid="], { timeout: 5000 });
    const kids = r.stdout.split("\n").map((l) => l.trim().split(/\s+/).map(Number)).filter(([p, pp]) => pp === shellPid && p > 0);
    for (const [p] of kids) if ((await readSession(p))?.session === session) return true;
  } catch {}
  return false;
}

// ---- state of a tracked terminal, for the status item and the popup ----

const SENT_KEY = "claude-resume.sent";
const SENT_GRACE = 20000;

export function sentRecently(address) {
  const at = shared(SENT_KEY)?.[address];
  return typeof at === "number" && Date.now() - at < SENT_GRACE;
}

// "running" | "waiting" (to resume) | "resuming" (sent, starting) | "failed" (sent, not running), or null.
export function stateOf(t) {
  const L = t.labels ?? {};
  if (!L["claude.session"]) return null;
  const pid = String(t.pid);
  if (L["claude.root"] === pid) return "running";
  if (L["claude.sent"] === pid) return claudeInFront(t) || sentRecently(t.address) ? "resuming" : "failed";
  return claudeInFront(t) ? "resuming" : "waiting";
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

async function hcOk(args) {
  const r = await hc(args);
  if (r.code !== 0) throw new Error((r.stderr || r.stdout || `hc ${args[0]} failed`).trim());
  return r;
}

export async function setLabels(address, pairs) {
  if (pairs.length) await hcOk(["label", address, ...pairs]);
}

// Types the resume into the terminal's shell and marks it sent for this root pid,
// so it is never sent twice for the same recovery.
export async function resume(t) {
  if (!atRootShell(t)) throw new Error(`${t.labels?.where ?? t.address} isn't at its shell prompt`);
  const cmd = resumeCommand(t);
  if (!cmd) throw new Error(`${t.address}: no valid session id`);
  setShared(SENT_KEY, { ...(shared(SENT_KEY) ?? {}), [t.address]: Date.now() });
  await hcOk(["send", t.address, cmd]);
  await setLabels(t.address, [`claude.sent=${t.pid}`]);
}

export async function forget(t) {
  await setLabels(t.address, LABELS.filter((k) => k in (t.labels ?? {})).map((k) => `${k}=`));
}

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
