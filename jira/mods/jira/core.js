// jira: what to ask Jira and how to read its answers. Pure: no herdr, no gpui, so node can
// test it (a quick import) against sample responses.
//
// Jira Cloud REST v3: POST /rest/api/3/search/jql (enhanced search), GET /rest/api/3/issue/{key},
// GET /rest/api/3/issue/{key}/comment, GET /rest/api/3/field, GET /rest/api/3/myself,
// POST / DELETE /rest/api/3/issue/{key}/watchers.

// ---- config: settings.json "jira": {...} ----

export const DEFAULTS = {
  site: "",
  email: "",
  project: "",
  tokenEnv: "JIRA_API_TOKEN",
  refreshSeconds: 180,
};

export const REQUIRED = ["site", "email", "project"];
export const usable = (problems) => !REQUIRED.some((k) => problems.some((p) => p === k || p.startsWith(`${k}:`)));

const ENV_NAME = /^[A-Z_][A-Z0-9_]*$/;
const PROJECT = /^[A-Z][A-Z0-9_]*$/;
const EMAIL = /^[^\s@]+@[^\s@]+$/;

// settings.json's "jira" object -> { config, problems }. Bad values fall back to the defaults
// and are listed in problems; site, email and project have no default (problems "site", "email",
// "project" when missing; REQUIRED lists them).
export function parseConfig(raw) {
  const j = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const problems = [];
  const config = { ...DEFAULTS };
  if (j.site === undefined) problems.push("site");
  else {
    const m = typeof j.site === "string" ? /^(https:\/\/[A-Za-z0-9.-]+(?::\d+)?)\/*$/.exec(j.site.trim()) : null;
    if (m) config.site = m[1];
    else problems.push("site: an https:// address without a path, e.g. https://example.atlassian.net");
  }
  if (typeof j.email === "string" && EMAIL.test(j.email.trim())) config.email = j.email.trim();
  else problems.push("email");
  if (j.project === undefined) problems.push("project");
  else {
    const p = typeof j.project === "string" ? j.project.trim().toUpperCase() : "";
    if (PROJECT.test(p)) config.project = p;
    else problems.push("project: a project key such as ABC");
  }
  if (j.tokenEnv !== undefined) {
    if (typeof j.tokenEnv === "string" && ENV_NAME.test(j.tokenEnv)) config.tokenEnv = j.tokenEnv;
    else problems.push("tokenEnv: an environment variable name (A-Z, 0-9, _)");
  }
  if (j.refreshSeconds !== undefined) {
    const n = Number(j.refreshSeconds);
    if (Number.isFinite(n) && n > 0) config.refreshSeconds = Math.min(3600, Math.max(30, Math.round(n)));
    else problems.push("refreshSeconds: a number of seconds");
  }
  return { config, problems };
}

// What caches belong to: change any of these and the cached lists are someone else's.
export const configSig = (c) => `${c.site}|${c.email}|${c.project}`;

// JSON with // and /* */ comments and trailing commas taken out (outside strings), so a
// hand-commented settings.json is still read (as claude-resume reads it).
export function looseJson(text) {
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

// settings.json text -> its "jira" value (undefined when absent or unreadable).
export function jiraSettings(text) {
  if (typeof text !== "string" || !text.trim()) return undefined;
  let s;
  try {
    s = JSON.parse(text);
  } catch {
    try {
      s = looseJson(text);
    } catch {
      return undefined;
    }
  }
  return s && typeof s === "object" ? s.jira : undefined;
}

// ---- the token ----

export const validEnvName = (name) => typeof name === "string" && ENV_NAME.test(name);

// A zsh command printing $NAME between two RS (0x1e) marks, so whatever the profile prints
// (an instant prompt, a banner) can be told apart from the value. Only for a validated name.
export function printVarScript(name) {
  if (!validEnvName(name)) throw new Error("bad variable name");
  return `printf '\\036%s\\036' "\${${name}}"`;
}

// The value between the marks (or, without marks, the whole output trimmed: printenv).
export function extractValue(stdout, marked) {
  const s = String(stdout ?? "");
  if (!marked) return s.trim() || null;
  const a = s.indexOf("\x1e"), b = s.lastIndexOf("\x1e");
  if (a < 0 || b <= a) return null;
  return s.slice(a + 1, b).trim() || null;
}

// base64 of a string's UTF-8 bytes (no btoa / TextEncoder needed).
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
export function utf8(str) {
  const out = [];
  for (const ch of String(str)) {
    const c = ch.codePointAt(0);
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  return out;
}
export function base64(str) {
  const b = utf8(str);
  let out = "";
  for (let i = 0; i < b.length; i += 3) {
    const n = (b[i] << 16) | ((b[i + 1] ?? 0) << 8) | (b[i + 2] ?? 0);
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + (i + 1 < b.length ? B64[(n >> 6) & 63] : "=") + (i + 2 < b.length ? B64[n & 63] : "=");
  }
  return out;
}

export const basicAuth = (email, token) => `Basic ${base64(`${email}:${token}`)}`;

// ---- JQL ----

export const LIST_FIELDS = ["summary", "issuetype", "status", "priority", "assignee", "updated"];
export const DETAIL_FIELDS = ["summary", "issuetype", "status", "priority", "reporter", "assignee", "description", "watches"];
export const MAX_RESULTS = 100; // per page
export const MAX_ITEMS = 300; // per list, over pages: a sprint or a watch list can pass 100
export const MAX_PAGES = Math.ceil(MAX_ITEMS / MAX_RESULTS) + 1; // a guard against a token that never ends

// A JQL string literal's inside: backslash and double quote escaped, control characters gone.
export function jqlString(s) {
  return String(s ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

// Free text for `text ~ "…"`: Lucene's operators (+ - & | ! ( ) { } [ ] ^ ~ :) are escaped so
// "foo-bar" isn't read as foo NOT bar; * and ? stay wildcards. Lucene's escape is a backslash,
// itself escaped once more inside the JQL string: foo-bar -> "foo\\-bar".
export function textTerm(s) {
  const plain = String(s ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  return jqlString(plain.replace(/\\/g, " ").replace(/"/g, " ").replace(/\s+/g, " ").trim()).replace(/[+\-&|!(){}[\]^~:]/g, "\\\\$&");
}

export const JQL = {
  sprint: (project) => `project = "${jqlString(project)}" AND sprint in openSprints() ORDER BY status, rank`,
  mine: () => "assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC",
  watching: () => "watcher = currentUser() AND statusCategory != Done ORDER BY updated DESC",
  text: (project, text) => `project = "${jqlString(project)}" AND text ~ "${textTerm(text)}" ORDER BY updated DESC`,
};

const KEY = /^[A-Z][A-Z0-9_]*-[1-9][0-9]*$/;
export const isKey = (s) => typeof s === "string" && KEY.test(s);

// The search box: an issue key (any case) or an issue URL opens it; "jql:" runs the rest as
// JQL; anything else is a text search in the project.
export function parseQuery(input, project) {
  const s = String(input ?? "").trim();
  if (!s) return { kind: "empty" };
  const raw = /^jql:\s*([\s\S]*)$/i.exec(s);
  if (raw) return raw[1].trim() ? { kind: "jql", jql: raw[1].trim() } : { kind: "empty" };
  const url = /\/browse\/([A-Za-z][A-Za-z0-9_]*-[1-9][0-9]*)(?:[/?#]|$)/.exec(s);
  if (url) return { kind: "key", key: url[1].toUpperCase() };
  if (isKey(s.toUpperCase())) return { kind: "key", key: s.toUpperCase() };
  const term = textTerm(s);
  if (!term) return { kind: "empty" };
  return { kind: "text", jql: JQL.text(project, s) };
}

export const searchBody = (jql, nextPageToken) =>
  nextPageToken ? { jql, fields: LIST_FIELDS, maxResults: MAX_RESULTS, nextPageToken } : { jql, fields: LIST_FIELDS, maxResults: MAX_RESULTS };

// The enhanced search pages with a token; none (or isLast) means this was the last page.
export function nextPageToken(json) {
  const j = obj(json);
  return j && j.isLast !== true && typeof j.nextPageToken === "string" && j.nextPageToken ? j.nextPageToken : null;
}

// ---- reading answers ----

const obj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : null);
const str = (v) => (typeof v === "string" ? v : null);

// Jira's statusCategory keys: new (To Do), indeterminate (In Progress), done. Anything else: "other".
export const CATEGORIES = ["new", "indeterminate", "done"];
function status(v) {
  const s = obj(v);
  if (!s) return { name: "—", cat: "other" };
  const key = str(obj(s.statusCategory)?.key);
  return { name: str(s.name) ?? "—", cat: CATEGORIES.includes(key) ? key : "other" };
}

// Priority names -> a glyph and a level (high, raised, normal, low). Jira's defaults
// (Highest … Lowest) and the older Blocker / Critical / Major / Minor / Trivial.
const PRIORITY = [
  [/highest|blocker|critical|urgent|p0\b/i, "high", "⇈"],
  [/high|major|p1\b/i, "raised", "↑"],
  [/lowest|trivial|p4\b/i, "low", "⇊"],
  [/low|minor|p3\b/i, "low", "↓"],
  [/medium|normal|p2\b/i, "normal", "="],
];
export function priority(v) {
  const name = str(obj(v)?.name);
  if (!name) return null;
  for (const [re, level, glyph] of PRIORITY) if (re.test(name)) return { name, level, glyph };
  return { name, level: "normal", glyph: "·" };
}

const person = (v) => str(obj(v)?.displayName);

// POST /search/jql -> [{ key, summary, type, status: {name, cat}, priority, assignee, updated }],
// or null when the answer isn't a search result.
export function parseSearch(json) {
  const j = obj(json);
  if (!j || !Array.isArray(j.issues)) return null;
  const out = [];
  for (const it of j.issues) {
    const key = str(obj(it)?.key);
    if (!isKey(key)) continue;
    const f = obj(it.fields) ?? {};
    out.push({
      key,
      summary: str(f.summary) ?? "",
      type: str(obj(f.issuetype)?.name),
      status: status(f.status),
      priority: priority(f.priority),
      assignee: person(f.assignee),
      updated: str(f.updated),
    });
  }
  return out;
}

// Sprint list rows: grouped by status, To Do then In Progress then Done (then anything else),
// each group in the order Jira sent (rank).
export function groupByStatus(items) {
  const groups = new Map();
  for (const it of items ?? []) {
    const k = it.status?.name ?? "—";
    if (!groups.has(k)) groups.set(k, { status: k, cat: it.status?.cat ?? "other", items: [] });
    groups.get(k).items.push(it);
  }
  const rank = (cat) => { const i = CATEGORIES.indexOf(cat); return i < 0 ? CATEGORIES.length : i; };
  return [...groups.values()].map((g, i) => ({ g, i })).sort((a, b) => rank(a.g.cat) - rank(b.g.cat) || a.i - b.i).map((x) => x.g);
}

// What the list draws, top to bottom: { kind: "head", status, cat, count } and
// { kind: "issue", index (into the flat order), item }. `order` is the issues in drawn order,
// which is what ↑/↓ walk.
export function listRows(items, grouped) {
  const rows = [], order = [];
  const push = (item) => { rows.push({ kind: "issue", index: order.length, item }); order.push(item); };
  if (grouped) for (const g of groupByStatus(items)) {
    rows.push({ kind: "head", status: g.status, cat: g.cat, count: g.items.length });
    g.items.forEach(push);
  }
  else (items ?? []).forEach(push);
  return { rows, order };
}

// GET /rest/api/3/field -> the Sprint field's id (customfield_NNNNN), or null.
export function pickSprintField(json) {
  if (!Array.isArray(json)) return null;
  const f = json.find((x) => obj(x) && obj(x.schema)?.custom === "com.pyxis.greenhopper.jira:gh-sprint" && str(x.id));
  return f ? f.id : null;
}

// The Sprint field's value: the active sprint, else the last one. Objects (Cloud) or the
// legacy "com.atlassian.greenhopper.service.sprint.Sprint@…[id=1,state=ACTIVE,name=…]" strings.
export function pickSprint(value) {
  const list = (Array.isArray(value) ? value : value == null ? [] : [value]).map((v) => {
    if (obj(v)) return { name: str(v.name), state: str(v.state)?.toLowerCase() ?? null };
    if (typeof v === "string") {
      const name = /[[,]name=([^,\]]*)/.exec(v)?.[1] ?? null;
      const state = /[[,]state=([^,\]]*)/.exec(v)?.[1]?.toLowerCase() ?? null;
      return { name, state };
    }
    return null;
  }).filter((s) => s && s.name);
  if (!list.length) return null;
  const s = list.find((x) => x.state === "active") ?? list[list.length - 1];
  return { name: s.name, state: s.state, more: list.length - 1 };
}

const ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const escapeHtml = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ESC[c]);

const attr = (tag, name) => {
  const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i").exec(tag);
  return m ? m[1] ?? m[2] : null;
};

// Jira's rendered HTML, made fit for TextView.html: no scripts or styles, site-relative links
// made absolute, images (behind Jira's login, so they wouldn't load) turned into links.
export function cleanHtml(html, site) {
  if (typeof html !== "string") return null;
  const abs = (u) => (u.startsWith("/") && !u.startsWith("//") ? `${site}${u}` : u);
  let s = html.replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, "").replace(/<(script|style)\b[^>]*>/gi, "");
  s = s.replace(/<img\b[^>]*>/gi, (tag) => {
    const src = attr(tag, "src"), label = `[${escapeHtml(attr(tag, "alt") || "image")}]`;
    return src && /^(https?:)?\/[^\s"]*$/i.test(src) ? `<a href="${escapeHtml(abs(src))}">${label}</a>` : label;
  });
  s = s.replace(/(\s(?:href|src)\s*=\s*)(?:"(\/(?!\/)[^"]*)"|'(\/(?!\/)[^']*)'|(\/(?!\/)[^\s"'>]*))/gi,
    (_m, pre, dq, sq, bare) => `${pre}"${site}${dq ?? (sq ?? bare).replace(/"/g, "&quot;")}"`); // values are HTML already
  s = s.trim();
  const text = s.replace(/<[^>]*>/g, "").replace(/&nbsp;|&#160;/g, " ").trim();
  return text || /<a\s/i.test(s) ? s : null;
}

// Atlassian Document Format -> plain paragraphs as HTML, for when no rendered HTML came back.
export function adfToHtml(doc) {
  if (!obj(doc)) return null;
  const blocks = [];
  const text = (n) => {
    if (!obj(n)) return "";
    if (n.type === "text") return str(n.text) ?? "";
    if (n.type === "hardBreak") return "\n";
    if (n.type === "mention") return str(obj(n.attrs)?.text) ?? "@someone";
    if (n.type === "emoji") return str(obj(n.attrs)?.text) ?? str(obj(n.attrs)?.shortName) ?? "";
    if (n.type === "inlineCard") return str(obj(n.attrs)?.url) ?? "";
    return Array.isArray(n.content) ? n.content.map(text).join("") : "";
  };
  const walk = (n) => {
    if (!obj(n)) return;
    if (["paragraph", "heading", "codeBlock", "listItem", "blockquote", "panel", "tableCell", "tableHeader"].includes(n.type)) {
      if (n.type === "listItem" || n.type === "blockquote" || n.type === "panel" || n.type === "tableCell" || n.type === "tableHeader") {
        const inner = (n.content ?? []).map(text).join("\n").trim();
        if (inner) blocks.push(`<p>${n.type === "listItem" ? "• " : ""}${escapeHtml(inner).replace(/\n/g, "<br>")}</p>`);
        return;
      }
      const t = text(n).trim();
      if (t) blocks.push(n.type === "codeBlock" ? `<pre>${escapeHtml(t)}</pre>` : `<p>${escapeHtml(t).replace(/\n/g, "<br>")}</p>`);
      return;
    }
    if (Array.isArray(n.content)) n.content.forEach(walk);
  };
  walk(doc);
  return blocks.length ? blocks.join("") : null;
}

// GET /issue/{key}?…&expand=renderedFields -> what the detail shows, or null.
export function parseIssue(json, sprintField, site) {
  const j = obj(json);
  const key = str(j?.key);
  if (!j || !isKey(key)) return null;
  const f = obj(j.fields) ?? {};
  const r = obj(j.renderedFields) ?? {};
  const watches = obj(f.watches);
  return {
    key,
    url: `${site}/browse/${key}`,
    summary: str(f.summary) ?? "",
    type: str(obj(f.issuetype)?.name),
    status: status(f.status),
    priority: priority(f.priority),
    reporter: person(f.reporter),
    assignee: person(f.assignee),
    sprint: sprintField ? pickSprint(f[sprintField]) : null,
    description: cleanHtml(r.description, site) ?? adfToHtml(f.description),
    watching: typeof watches?.isWatching === "boolean" ? watches.isWatching : null,
    watchers: Number.isFinite(watches?.watchCount) ? watches.watchCount : null,
  };
}

// GET /issue/{key}/comment?orderBy=-created&expand=renderedBody -> newest first.
export function parseComments(json, site) {
  const j = obj(json);
  if (!j || !Array.isArray(j.comments)) return null;
  const out = [];
  for (const c of j.comments) {
    if (!obj(c)) continue;
    out.push({
      id: String(c.id ?? out.length),
      author: person(c.author) ?? "Someone",
      created: str(c.created),
      edited: Boolean(str(c.updated) && str(c.created) && c.updated !== c.created),
      html: cleanHtml(c.renderedBody, site) ?? adfToHtml(c.body) ?? "<p></p>",
    });
  }
  const t = (c) => parseTime(c.created) ?? 0;
  return out.sort((a, b) => t(b) - t(a));
}

export const parseMyself = (json) => str(obj(json)?.accountId);

// Jira's error body: { errorMessages: [...], errors: { field: msg } }.
export function errorText(status, body) {
  let msgs = [];
  try {
    const j = obj(JSON.parse(body));
    if (j) {
      if (Array.isArray(j.errorMessages)) msgs.push(...j.errorMessages.filter((m) => typeof m === "string"));
      if (obj(j.errors)) msgs.push(...Object.values(j.errors).filter((m) => typeof m === "string"));
      if (!msgs.length && typeof j.message === "string") msgs.push(j.message);
    }
  } catch {}
  msgs = msgs.map((m) => m.trim()).filter(Boolean);
  if (msgs.length) return msgs.join(" ").slice(0, 400);
  if (status === 404) return "Not found";
  if (status === 429) return "Jira is rate limiting; try again in a minute";
  if (status >= 500) return `Jira had a problem (HTTP ${status})`;
  return `HTTP ${status}`;
}

// ---- time ----

// Jira writes "2026-12-17T10:20:30.123+0100": the offset gets its colon for Date.parse.
export function parseTime(iso) {
  if (typeof iso !== "string") return null;
  const t = Date.parse(iso.replace(/([+-]\d\d)(\d\d)$/, "$1:$2"));
  return Number.isFinite(t) ? t : null;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export function relTime(iso, now = Date.now()) {
  const t = parseTime(iso);
  if (t === null) return "";
  const s = Math.round((now - t) / 1000);
  if (s < 45) return "just now";
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  if (s < 7 * 86400) return `${Math.round(s / 86400)}d ago`;
  const d = new Date(t);
  return `${d.getDate()} ${MONTHS[d.getMonth()]}${d.getFullYear() !== new Date(now).getFullYear() ? ` ${d.getFullYear()}` : ""}`;
}
