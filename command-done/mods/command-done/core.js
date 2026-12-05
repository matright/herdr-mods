// command-done: the rules, kept apart from the view. The shell hook
// (command-done.zsh) labels its own terminal with one JSON event per command that
// took a while; this decides whether that event becomes a toast and what it says.

import { readTextFile, appHome, settings } from "herdr";

// The labels the shell hook sets on its own terminal, one per event:
// `command-done.event.<shell pid>-<n>` (and `command-done.event` from the first version).
export const LABEL = "command-done.event";
export const isEventKey = (k) => k === LABEL || k.startsWith(`${LABEL}.`);

// Always left alone, whatever their arguments: full-screen and interactive tools
// (editors, pagers, monitors, multiplexers, TUIs). Finishing them is the person
// leaving them, not a result worth a toast. `ignore` in settings replaces this list.
export const DEFAULT_IGNORE = [
  // editors
  "vi", "vim", "nvim", "view", "vimdiff", "nvimdiff", "nano", "pico", "emacs", "emacsclient",
  "micro", "hx", "helix", "kak", "joe", "ne",
  // pagers and docs
  "less", "more", "most", "man", "info", "tldr",
  // monitors
  "top", "htop", "btop", "btm", "atop", "glances", "nvtop", "watch", "iftop", "nethogs", "bpytop",
  // multiplexers
  "tmux", "screen", "zellij", "herdr",
  // TUIs
  "lazygit", "lazydocker", "tig", "gitui", "k9s", "yazi", "ranger", "nnn", "lf",
  "fzf", "sk", "ncdu", "gdu", "visidata", "vd",
];

// Left alone only when run interactively; with work to do they get a toast:
// `bash` vs `bash ./deploy.sh`, `ssh host` vs `ssh host make`, `psql db` vs
// `psql -f x.sql` / `mysql < dump.sql`, `claude` vs `claude -p …`, `python` vs
// `python train.py`, `mc` vs `mc mirror …`. Each rule gets the step's arguments
// (redirections left out) and whether its input is redirected or piped, and says
// whether that run is interactive.

// Any of these options given: `-c`, `-cfoo`, `--command`, `--command=foo`.
function hasFlag(args, flags) {
  return args.some((a) => flags.some((f) => a === f
    || (f.startsWith("--") ? a.startsWith(`${f}=`) : !a.startsWith("--") && a.startsWith(f) && a.length > 2)));
}
// The arguments that aren't options (nor values of the options given).
function positionals(args, valueFlags = []) {
  const out = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--") { out.push(...args.slice(i + 1)); break; }
    if (a.startsWith("-") && a.length > 1) {
      if (valueFlags.includes(a)) i++;
      continue;
    }
    out.push(a);
  }
  return out;
}
const SHELL = (args, input) => !input && !hasFlag(args, ["-c"]) && positionals(args).length === 0;
const REPL = (args, input) => !input && !hasFlag(args, ["-c", "-m", "-e", "-p", "-r", "--eval", "--print"]) && positionals(args).length === 0;
const SSH_VALUES = ["-b", "-c", "-D", "-E", "-e", "-F", "-I", "-i", "-J", "-L", "-l", "-m", "-O", "-o", "-p", "-Q", "-R", "-S", "-W", "-w"];
const REMOTE = (args) => positionals(args, SSH_VALUES).length <= 1; // the host alone: a session
const DB = (flags) => (args, input) => !input && !hasFlag(args, flags);
const AGENT = (args) => !hasFlag(args, ["-p", "--print", "--prompt", "-x", "--execute", "-m", "--message"])
  && !["exec", "run"].includes(positionals(args)[0]);
export const INTERACTIVE = {
  // shells
  sh: SHELL, bash: SHELL, zsh: SHELL, fish: SHELL, nu: SHELL, dash: SHELL, ksh: SHELL,
  tcsh: SHELL, csh: SHELL, xonsh: SHELL, pwsh: SHELL,
  su: (args) => !hasFlag(args, ["-c", "--command"]),
  // REPLs
  python: REPL, python3: REPL, node: REPL, bun: REPL, ruby: REPL, lua: REPL, R: REPL, julia: REPL,
  erl: REPL, iex: REPL, scala: REPL, clj: REPL, ipython: REPL, irb: REPL, ghci: REPL,
  deno: (args, input) => !input && (args.length === 0 || args[0] === "repl"),
  php: (args, input) => !input && (args.length === 0 || args.includes("-a")),
  // remote sessions
  ssh: REMOTE, mosh: REMOTE, et: REMOTE,
  telnet: (_args, input) => !input,
  ftp: (_args, input) => !input,
  sftp: (args, input) => !input && !hasFlag(args, ["-b"]),
  // database shells
  psql: DB(["-c", "-f", "--command", "--file"]),
  usql: DB(["-c", "-f", "--command", "--file"]),
  pgcli: DB(["-e", "--execute"]),
  mysql: DB(["-e", "--execute"]),
  mariadb: DB(["-e", "--execute"]),
  mycli: DB(["-e", "--execute"]),
  litecli: DB(["-e", "--execute"]),
  sqlite3: (args, input) => !input && positionals(args).length <= 1, // `sqlite3 db "select …"` does work
  "redis-cli": (args, input) => !input && positionals(args, ["-h", "-p", "-a", "-n", "-u", "-s", "--user", "--pass"]).length === 0,
  mongosh: (args, input) => !input && !hasFlag(args, ["--eval", "-f", "--file"]) && !positionals(args).some((a) => a.endsWith(".js")),
  // agents: a one-shot prompt (-p, --print…) or an `exec` / `run` subcommand does work
  claude: AGENT, codex: AGENT, gemini: AGENT, aider: AGENT, opencode: AGENT, "cursor-agent": AGENT,
  agent: AGENT, amp: AGENT, copilot: AGENT, goose: AGENT, crush: AGENT, qwen: AGENT, kiro: AGENT,
  "kiro-cli": AGENT, droid: AGENT, pi: AGENT, cline: AGENT,
  // Midnight Commander alone; `mc mirror …` is MinIO's client
  mc: (args) => args.length === 0,
  // hc alone (its picker) or attached to a terminal; `hc run …` waits for work
  hc: (args) => args.length === 0 || args[0] === "attach",
};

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

// The simple commands of a command line, each as { words, piped } (rough: split on
// ; && || | & and newlines, outside quotes; good enough to name a program).
// `piped`: its input comes from the step before (`cat x | mysql`).
function steps(cmd) {
  const out = [];
  let words = [], word = "", quote = null, piped = false, nextPiped = false;
  const endWord = () => { if (word) words.push(word); word = ""; };
  const endStep = () => {
    endWord();
    if (words.length) out.push({ words, piped });
    words = [];
    piped = nextPiped;
    nextPiped = false;
  };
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
    } else if (c === "\\" && i + 1 < cmd.length) word += cmd[++i];
    else if (/\s/.test(c) && c !== "\n") endWord();
    else if ((c === "<" || c === ">") && word && !/^[0-9]+$/.test(word) && !/[<>&]$/.test(word)) {
      endWord(); // `mysql<dump.sql`: the redirection starts a word (`2>` stays one)
      word = c;
    }
    else if (c === "|") {
      if (cmd[i + 1] === "|") i++; // ||
      else {
        nextPiped = true; // | and |&
        if (cmd[i + 1] === "&") i++;
      }
      endStep();
    } else if (c === ";" || c === "&" || c === "\n" || c === "(" || c === ")" || c === "{" || c === "}") endStep();
    else word += c;
  }
  endStep();
  return out;
}

// The program a step runs (past VAR=value, sudo, env, time...; its base name), its
// arguments (redirections left out) and whether its input is redirected or piped.
function program({ words, piped }) {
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
  const rest = words.slice(i + 1);
  let input = piped;
  const args = [];
  for (let j = 0; j < rest.length; j++) {
    const a = rest[j];
    const redir = /^[0-9]*(<<<|<<|<>|<|>>|>\||>|&>>|&>)/.exec(a);
    if (redir) {
      if (redir[1].startsWith("<")) input = true;
      if (a === redir[0]) j++; // `< file`: the next word is the file
      continue;
    }
    args.push(a);
  }
  return { name: w.split("/").pop(), args, input };
}

// A step to leave alone: an always-ignored program, or an interactive-only one run
// interactively.
const leaveAlone = (p, ignore) => ignore.has(p.name) || Boolean(INTERACTIVE[p.name]?.(p.args, p.input));

// What the toast is called after (from the line as typed), and whether the line runs
// something to leave alone (in the typed line or the alias-expanded one).
export function describe(cmd, ignore, run = "") {
  const progs = steps(cmd).map(program).filter(Boolean);
  const expanded = run && run !== cmd ? steps(run).map(program).filter(Boolean) : [];
  const ignored = [...progs, ...expanded].some((p) => leaveAlone(p, ignore));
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

// Decide what to do with one event: { skip: reason } or { name, toast }.
export function decide(e, cfg, nowSec) {
  if (!cfg.enabled) return { skip: "disabled" };
  if (e.secs < cfg.min_seconds) return { skip: "short" };
  if (typeof e.at === "number" && nowSec - e.at > cfg.max_age_seconds) return { skip: "stale" };
  if (e.sig && QUIET_SIGNALS.has(e.sig)) return { skip: `signal ${e.sig}` };
  const d = describe(e.cmd, cfg.ignore, typeof e.run === "string" ? e.run : "");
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
