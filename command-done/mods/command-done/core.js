// command-done: the rules, kept apart from the view. The shell hook
// (command-done.zsh) labels its own terminal with one JSON event when a command
// took a while; this decides whether that event becomes a toast and what it says.

import { readTextFile, appHome, settings } from "herdr";

// The label the shell hook sets on its own terminal (hc label "$HC_TERMINAL_ID" ...).
export const LABEL = "command-done.event";

// Programs that are interactive or full screen (editors, pagers, monitors,
// remote shells, multiplexers, agents, REPLs): finishing them is the person
// leaving them, not a result worth a toast.
export const DEFAULT_IGNORE = [
  // editors
  "vi", "vim", "nvim", "view", "vimdiff", "nvimdiff", "nano", "pico", "emacs", "emacsclient",
  "micro", "hx", "helix", "kak", "joe", "ne",
  // pagers and docs
  "less", "more", "most", "man", "info", "tldr",
  // monitors
  "top", "htop", "btop", "btm", "atop", "glances", "nvtop", "watch", "iftop", "nethogs",
  // remote shells and sessions
  "ssh", "mosh", "telnet", "sftp", "ftp", "et", "tmux", "screen", "zellij", "hc", "herdr",
  // shells
  "sh", "bash", "zsh", "fish", "nu", "dash", "ksh", "tcsh", "csh", "xonsh", "pwsh", "su",
  // agents
  "claude", "codex", "gemini", "aider", "opencode", "cursor-agent", "agent", "amp", "copilot",
  "goose", "crush", "qwen", "kiro", "kiro-cli", "droid", "pi", "cline",
  // TUIs
  "lazygit", "lazydocker", "tig", "gitui", "k9s", "yazi", "ranger", "nnn", "lf", "mc",
  "fzf", "sk", "ncdu", "gdu", "visidata", "vd", "btop", "bpytop",
  // REPLs and database shells
  "ipython", "irb", "ghci", "psql", "mysql", "mariadb", "sqlite3", "redis-cli", "mongosh",
  "pgcli", "mycli", "litecli", "usql",
];

// Interpreters that are a REPL only when run with no arguments: `python` alone is
// ignored, `python train.py` is not.
const BARE_REPLS = ["python", "python3", "node", "bun", "deno", "ruby", "lua", "R", "julia", "erl", "iex", "scala", "clj", "php"];

// Words in front of the real program, skipped when naming it.
const PREFIXES = new Set(["sudo", "doas", "nohup", "time", "command", "builtin", "exec", "noglob", "nocorrect", "nice", "env", "caffeinate", "-", "!",
  // shell keywords in front of a command: `if make; then …`, `while sleep 1; do curl …`
  "if", "elif", "then", "else", "while", "until", "do"]);
// Shell keywords that start a step naming no program (`for i in 1 2`, `done`).
const NO_PROGRAM = new Set(["for", "foreach", "select", "case", "esac", "function", "done", "fi", "repeat", "coproc"]);
// Steps that set things up rather than do the work: `cd app && make` is "make".
const SETUP = new Set(["cd", "pushd", "popd", "export", "source", ".", "set", "unset", "alias", "echo", "printf", "print", "true", "false", ":", "sleep", "local", "typeset", "declare"]);

// Signals that mean the person stopped it themselves (ctrl-c, ctrl-z): they are there.
const QUIET_SIGNALS = new Set(["INT", "TSTP", "STOP", "TTIN", "TTOU"]);

export const DEFAULTS = { enabled: true, min_seconds: 30, sound: true, max_age_seconds: 600 };

// JSON with // and /* */ comments and trailing commas taken out (outside strings), so a
// hand-commented settings.json is still read.
function looseJson(text) {
  const strip = (src, skip) => {
    let out = "";
    for (let i = 0; i < src.length; ) {
      const c = src[i];
      if (c === '"') {
        let j = i + 1;
        while (j < src.length && src[j] !== '"') j += src[j] === "\\" ? 2 : 1;
        out += src.slice(i, j + 1);
        i = j + 1;
      } else {
        const n = skip(src, i);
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

// settings() drops keys Herdr doesn't know, so read settings.json itself, each time
// an event comes (rare), so edits apply without reloading the mod.
export async function loadConfig() {
  let file = {};
  try {
    const raw = (await readTextFile(`${appHome()}/settings.json`)) ?? "{}";
    try { file = JSON.parse(raw); } catch { file = looseJson(raw); }
  } catch {
    file = {};
  }
  const c = file?.command_done && typeof file.command_done === "object" ? file.command_done : {};
  const num = (v, d) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : d);
  const list = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === "string") : null);
  const sounds = file?.sounds ?? settings()?.sounds;
  return {
    enabled: c.enabled !== false,
    min_seconds: num(c.min_seconds, DEFAULTS.min_seconds),
    max_age_seconds: num(c.max_age_seconds, DEFAULTS.max_age_seconds),
    sound: c.sound !== false && sounds?.enabled !== false,
    ignore: new Set([...(list(c.ignore) ?? DEFAULT_IGNORE), ...(list(c.also_ignore) ?? [])]),
  };
}

// The label's value, or null when it isn't one of ours.
export function parseEvent(value) {
  if (typeof value !== "string" || !value) return null;
  try {
    const e = JSON.parse(value);
    if (!e || typeof e.id !== "string" || typeof e.cmd !== "string") return null;
    if (typeof e.secs !== "number" || typeof e.code !== "number") return null;
    return e;
  } catch {
    return null;
  }
}

// The simple commands of a command line, each as its words (rough: split on
// ; && || | & and newlines, outside quotes; good enough to name a program).
function steps(cmd) {
  const out = [];
  let words = [], word = "", quote = null;
  const endWord = () => { if (word) words.push(word); word = ""; };
  const endStep = () => { endWord(); if (words.length) out.push(words); words = []; };
  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i];
    if (quote) {
      if (c === quote) quote = null;
      else word += c;
    } else if (c === "'" || c === '"') quote = c;
    else if (c === "$" && (cmd[i + 1] === "{" || cmd[i + 1] === "(")) {
      // ${…} and $(…) belong to the word: take them whole, nested ones too.
      const open = cmd[i + 1], close = open === "{" ? "}" : ")";
      let depth = 0, j = i + 1;
      for (; j < cmd.length; j++) {
        if (cmd[j] === open) depth++;
        else if (cmd[j] === close && --depth === 0) break;
      }
      word += cmd.slice(i, j + 1);
      i = j;
    }
    else if (c === "\\" && i + 1 < cmd.length) word += cmd[++i];
    else if (/\s/.test(c) && c !== "\n") endWord();
    else if (c === ";" || c === "|" || c === "&" || c === "\n" || c === "(" || c === ")" || c === "{" || c === "}") endStep();
    else word += c;
  }
  endStep();
  return out;
}

// The program a step runs: past VAR=value, sudo, env, time...; its base name.
function program(words) {
  let i = 0;
  for (; i < words.length; i++) {
    const w = words[i];
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(w)) continue;
    if (PREFIXES.has(w)) continue;
    if (w.startsWith("-") && i > 0 && PREFIXES.has(words[i - 1])) continue; // sudo -E, nice -n 10 (roughly)
    break;
  }
  const w = words[i];
  if (!w || NO_PROGRAM.has(w)) return null;
  return { name: w.split("/").pop(), bare: i === words.length - 1 };
}

// What the toast is called after, and whether the line runs something to leave alone.
export function describe(cmd, ignore) {
  const progs = steps(cmd).map(program).filter(Boolean);
  const ignored = progs.some((p) => ignore.has(p.name) || (p.bare && BARE_REPLS.includes(p.name)));
  const main = progs.find((p) => !SETUP.has(p.name)) ?? progs[0];
  return { name: main?.name ?? "command", ignored };
}

export function duration(secs) {
  const s = Math.max(0, Math.round(secs));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${s % 60}s`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

function clip(text, max) {
  const one = text.replace(/\s*\n\s*/g, " ⏎ ").trim();
  return one.length > max ? `${one.slice(0, max - 1)}…` : one;
}

// Decide what to do with one event: { skip: reason } or { toast }.
export function decide(e, cfg, nowSec) {
  if (!cfg.enabled) return { skip: "disabled" };
  if (e.secs < cfg.min_seconds) return { skip: "short" };
  if (typeof e.at === "number" && nowSec - e.at > cfg.max_age_seconds) return { skip: "stale" };
  if (e.sig && QUIET_SIGNALS.has(e.sig)) return { skip: `signal ${e.sig}` };
  const d = describe(e.cmd, cfg.ignore);
  if (d.ignored) return { skip: "ignored" };
  const ok = e.code === 0;
  const title = ok
    ? `${d.name} finished`
    : e.sig
      ? `${d.name} killed (SIG${e.sig})`
      : `${d.name} failed (exit ${e.code})`;
  return {
    name: d.name,
    toast: {
      title,
      body: `${clip(e.cmd, 120)} · ${duration(e.secs)}`,
      level: ok ? "success" : "error",
    },
  };
}
