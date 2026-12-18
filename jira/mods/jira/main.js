// jira: a side panel next to Files and Changes with Jira tickets: the default project's
// active sprint, what's assigned to you, what you watch, and a search; Enter or a click
// opens a ticket's detail (fields, description, comments), Esc goes back.
//
// State, requests, timers and keys live here; core.js builds queries and reads answers
// (pure, node-testable); ui.js draws. Config: settings.json "jira" (read from the file:
// settings() drops keys Herdr doesn't know). The API token comes from the environment
// variable it names, or the Keychain, and is kept in memory only: never logged or shown.

import { View } from "gpui-kit";
import { ScrollHandle, InputState } from "gpui-base";
import { exec, appHome, readTextFile, theme, window, checking, props, layout, notify, nextCommand, settings } from "herdr";
import * as core from "./core.js";
import { panel } from "./ui.js";

const TABS = [
  { id: "sprint", label: "Sprint" },
  { id: "mine", label: "Mine" },
  { id: "watching", label: "Watching" },
  { id: "search", label: "Search" },
];
const TIMEOUT_MS = 15000;
const TICK_MS = 5000;
const CONFIG_EVERY_MS = 30000;
const TOKEN_TIMEOUT_MS = 8000;
const KEYCHAIN_SERVICE = "herdr-jira";

class JiraError extends Error {
  constructor(kind, message, status) {
    super(message);
    this.kind = kind; // auth | missing-token | timeout | http | network | bad
    this.status = status ?? null;
  }
}

const msg = (e) => String(e?.message ?? e);

// Depth-first search of the layout tree.
function findNode(node, pred) {
  if (!node || typeof node !== "object") return null;
  if (pred(node)) return node;
  for (const c of node.children ?? []) {
    const hit = findNode(c, pred);
    if (hit) return hit;
  }
  return null;
}

// In the side panel: shown when the panel is open on our child of panel-body. Placed anywhere
// else (a pane, another layout), it counts as shown.
function panelShown() {
  const root = layout();
  const body = findNode(root, (n) => n.id === "panel-body");
  const mine = body?.children?.find((c) => c?.content?.mod === "jira");
  if (!mine) return true;
  const panel = findNode(root, (n) => n.id === "panel");
  return !panel?.hidden && (body.active ?? body.children[0]?.id) === mine.id;
}

const store = {
  get(key) {
    try {
      const v = localStorage.getItem(key);
      return v == null ? null : JSON.parse(v);
    } catch {
      return null;
    }
  },
  set(key, value) {
    if (checking()) return;
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {}
  },
};

export default class Jira extends View {
  init(_props, cx) {
    this.handle = cx.focus_handle();
    this.listScroll = ScrollHandle.new();
    this.detailScroll = ScrollHandle.new();
    this.config = null; // core.parseConfig()'s config, once read
    this.problems = [];
    this.configLoaded = false;
    this.configAt = 0;
    this.sig = "";
    this.token = null; // { value, source }, in memory only
    this.tokenTask = null;
    this.rejected = new Set(); // token values Jira refused: tried last, so a stale one can't mask a newer source
    this.auth = null; // { email, source, detail } | { missing: true, email, tokenEnv }
    this.lists = Object.fromEntries(TABS.map((t) => [t.id, this.emptyList()]));
    this.tab = TABS.some((t) => t.id === store.get("tab")) ? store.get("tab") : "sprint";
    this.detail = null;
    this.detailSeq = 0;
    this.typing = false;
    this.flash = null;
    this.input = InputState.new({ placeholder: "Key, text, or jql: …" });
    this.input.on("change", (_e, cx) => { this.query = this.input.value(); cx.notify(); });
    this.input.on("submit", (_e, cx) => this.submitSearch(cx));
    this.input.on("focus", (_e, cx) => { this.typing = true; cx.notify(); });
    this.input.on("blur", (_e, cx) => { this.typing = false; cx.notify(); });
    this.query = "";
    if (checking()) return;
    cx.spawn(async (cx) => {
      await this.loadConfig(true);
      cx.notify();
    });
    cx.timer.every(TICK_MS, (cx) => this.tick(cx));
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        if (c === "focus") this.handle.focus();
        cx.notify();
      }
    });
  }

  emptyList() {
    return { items: [], at: 0, error: null, loading: false, seq: 0, sel: 0, query: "", loaded: false };
  }

  // ---- config and caches ----

  async loadConfig(force = false) {
    if (!force && Date.now() - this.configAt < CONFIG_EVERY_MS) return;
    this.configAt = Date.now();
    let raw = null;
    try {
      raw = await readTextFile(`${appHome()}/settings.json`);
    } catch {}
    const { config, problems } = core.parseConfig(core.jiraSettings(raw));
    this.problems = problems;
    this.configLoaded = true;
    const usable = core.usable(problems);
    const sig = usable ? `${core.configSig(config)}|${config.tokenEnv}` : "";
    if (sig !== this.sig) {
      // Another account, site or project: what we hold is someone else's.
      this.sig = sig;
      this.token = null;
      this.tokenTask = null;
      this.rejected.clear();
      this.auth = null;
      this.detail = null;
      this.lists = Object.fromEntries(TABS.map((t) => [t.id, this.restore(t.id, config, usable)]));
      if (this.lists.search.query) { this.query = this.lists.search.query; this.input.set_value(this.query); }
    }
    this.config = usable ? config : null;
    this._defaults = config;
  }

  cacheKey(tab, config) {
    return `list:${tab}:${core.configSig(config)}`;
  }

  // Cached lists show at once; a refresh follows when they're older than refreshSeconds.
  restore(tab, config, usable) {
    const l = this.emptyList();
    if (!usable) return l;
    const c = store.get(this.cacheKey(tab, config));
    if (c && Array.isArray(c.items)) {
      l.items = c.items;
      l.at = Number(c.at) || 0;
      l.query = typeof c.query === "string" ? c.query : "";
      l.loaded = true;
    }
    return l;
  }

  save(tab) {
    const l = this.lists[tab];
    if (this.config) store.set(this.cacheKey(tab, this.config), { items: l.items, at: l.at, query: l.query });
  }

  // ---- the token ----

  async ensureToken() {
    if (this.token) return this.token;
    if (!this.tokenTask) {
      const task = this.findToken(this.config);
      this.tokenTask = task;
      task.then(() => { if (this.tokenTask === task) this.tokenTask = null; });
    }
    const sig = this.sig;
    const found = await this.tokenTask;
    if (!found) throw new JiraError("missing-token", "No Jira API token");
    if (sig === this.sig) this.token = found; // not if the settings changed meanwhile
    return found;
  }

  // Herdr's own environment first; a Dock launch lacks the shell's, so then a login shell,
  // then a login + interactive one (for exports in .zshrc), then the Keychain.
  async findToken(config) {
    const name = config.tokenEnv;
    // A value Jira refused before is kept as a fallback: a newer source wins, but a single
    // token that got a passing 401 is still tried again on Retry.
    let fallback = null;
    const pick = (value, source) => {
      if (!value) return null;
      if (!this.rejected.has(value)) return { value, source };
      fallback ??= { value, source };
      return null;
    };
    if (core.validEnvName(name)) {
      const tries = [
        ["printenv", [name], false, `$${name}`],
        ["/bin/zsh", ["-lc", core.printVarScript(name)], true, `$${name} (zsh -l)`],
        ["/bin/zsh", ["-lic", core.printVarScript(name)], true, `$${name} (zsh -li)`],
      ];
      for (const [cmd, args, marked, source] of tries) {
        try {
          const r = await exec(cmd, args, { timeout: TOKEN_TIMEOUT_MS });
          const value = r.code === 0 ? core.extractValue(r.stdout, marked) : null;
          const got = pick(value, source);
          if (got) return got;
        } catch {}
      }
    }
    if (window()?.platform === "macos") {
      try {
        const r = await exec("security", ["find-generic-password", "-s", KEYCHAIN_SERVICE, "-a", config.email, "-w"], { timeout: TOKEN_TIMEOUT_MS });
        const value = r.code === 0 ? core.extractValue(r.stdout, false) : null;
        const got = pick(value, `the Keychain item "${KEYCHAIN_SERVICE}"`);
        if (got) return got;
      } catch {}
    }
    return fallback;
  }

  // ---- requests ----

  // fetch has no timeout: race it with a timer; a late answer is dropped.
  withTimeout(cx, promise) {
    return new Promise((resolve, reject) => {
      let done = false;
      const timer = cx.timer.after(TIMEOUT_MS, () => {
        if (done) return;
        done = true;
        reject(new JiraError("timeout", `Jira didn't answer within ${TIMEOUT_MS / 1000} s`));
      });
      promise.then(
        (v) => { if (!done) { done = true; timer.cancel(); resolve(v); } },
        (e) => { if (!done) { done = true; timer.cancel(); reject(e); } },
      );
    });
  }

  // One Jira call: JSON in and out. 401 (and 403 where `authOn403`) means the token is wrong.
  async api(cx, method, path, { body, authOn403 = true } = {}) {
    const config = this.config;
    if (!config) throw new JiraError("bad", "Jira isn't set up");
    const token = await this.ensureToken();
    const headers = { Authorization: core.basicAuth(config.email, token.value), Accept: "application/json" };
    const options = { method, headers };
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
      options.body = JSON.stringify(body);
    }
    let res;
    try {
      res = await this.withTimeout(cx, (async () => {
        const r = await fetch(config.site + path, options);
        return { status: r.status, ok: r.ok, text: await r.text() };
      })());
    } catch (e) {
      if (e instanceof JiraError) throw e;
      throw new JiraError("network", `Can't reach ${config.site}: ${msg(e)}`);
    }
    if (res.status === 401 || (res.status === 403 && authOn403)) {
      const err = new JiraError("auth", core.errorText(res.status, res.text), res.status);
      err.used = token; // which lookup Jira refused (never shown)
      throw err;
    }
    if (!res.ok) throw new JiraError("http", core.errorText(res.status, res.text), res.status);
    if (!res.text) return null;
    try {
      return JSON.parse(res.text);
    } catch {
      throw new JiraError("bad", "Jira's answer wasn't JSON");
    }
  }

  // Auth trouble shows once, in the panel, until Retry; other errors stay with what failed.
  handleError(e) {
    const config = this.config;
    if (e?.kind === "auth") {
      // A late answer for a token already replaced (Retry found another) says nothing about this one.
      if (e.used && this.token && e.used !== this.token) return "The token changed meanwhile; try again";
      this.auth = { email: config?.email, source: e.used?.source ?? this.token?.source, detail: e.status === 403 ? `HTTP 403: ${e.message}` : null };
      if (e.used && e.status === 401) this.rejected.add(e.used.value); // Retry tries other sources first
      this.token = null; // look again on Retry: the shell profile may have changed
      return null;
    }
    if (e?.kind === "missing-token") {
      this.auth = { missing: true, email: config?.email, tokenEnv: config?.tokenEnv };
      return null;
    }
    return msg(e);
  }

  async myAccountId(cx) {
    const key = `me:${core.configSig(this.config)}`;
    const cached = store.get(key);
    if (typeof cached === "string" && cached) return cached;
    const id = core.parseMyself(await this.api(cx, "GET", "/rest/api/3/myself"));
    if (!id) throw new JiraError("bad", "Couldn't read your Jira account id");
    store.set(key, id);
    return id;
  }

  // The Sprint custom field's id, from the field list, cached per site. Null if not found.
  async sprintField(cx) {
    const key = `sprintField:${this.config.site}`;
    const cached = store.get(key);
    if (typeof cached === "string" && cached) return cached;
    try {
      const id = core.pickSprintField(await this.api(cx, "GET", "/rest/api/3/field"));
      if (id) store.set(key, id);
      return id;
    } catch (e) {
      if (e?.kind === "auth" || e?.kind === "missing-token") throw e;
      return null;
    }
  }

  // ---- lists ----

  jqlFor(tab) {
    const c = this.config;
    if (tab === "sprint") return core.JQL.sprint(c.project);
    if (tab === "mine") return core.JQL.mine();
    if (tab === "watching") return core.JQL.watching();
    const q = core.parseQuery(this.lists.search.query, c.project);
    return q.kind === "jql" || q.kind === "text" ? q.jql : null;
  }

  // One request per tab at a time; `force` starts a new one and the older answer is dropped.
  refreshList(tab, cx, force = false) {
    const l = this.lists[tab];
    if (!this.config || this.auth || (l.loading && !force)) return;
    const jql = this.jqlFor(tab);
    if (!jql) return;
    const seq = ++l.seq;
    l.loading = true;
    cx.spawn(async (cx) => {
      try {
        const started = Date.now();
        let items = [], page = null, pages = 0;
        do {
          pages++;
          const json = await this.api(cx, "POST", "/rest/api/3/search/jql", { body: core.searchBody(jql, page) });
          if (l !== this.lists[tab] || l.seq !== seq) return;
          const got = core.parseSearch(json);
          if (!got) throw new JiraError("bad", "Jira's answer wasn't a search result");
          items = items.concat(got);
          page = got.length ? core.nextPageToken(json) : null; // an empty page ends it whatever the token says
        } while (page && items.length < core.MAX_ITEMS && pages < core.MAX_PAGES);
        items = items.slice(0, core.MAX_ITEMS);
        const selKey = this.ordered(tab)[l.sel]?.key;
        l.items = items;
        l.error = null;
        l.loaded = true;
        const i = this.ordered(tab).findIndex((it) => it.key === selKey);
        l.sel = i >= 0 ? i : Math.min(l.sel, Math.max(0, items.length - 1));
        l.at = (l.dirtyAt ?? 0) > started ? 0 : Date.now(); // changed while loading (watch): due again
        this.save(tab);
      } catch (e) {
        if (l !== this.lists[tab] || l.seq !== seq) return;
        l.error = this.handleError(e);
        l.at = Date.now(); // wait a period before trying again on its own; r and Retry go now
      } finally {
        if (l === this.lists[tab] && l.seq === seq) l.loading = false;
        cx.notify();
      }
    });
  }

  ordered(tab) {
    return core.listRows(this.lists[tab].items, tab === "sprint").order;
  }

  // Refresh what's on screen when it's older than refreshSeconds, only while the window is on
  // screen and the panel is open on this list.
  due(now = Date.now()) {
    if (!this.config || this.auth || this.detail || checking()) return false;
    if (!window()?.visible || !panelShown()) return false;
    const l = this.lists[this.tab];
    if (l.loading) return false;
    if (this.tab === "search" && !l.query) return false;
    return now - l.at >= this.config.refreshSeconds * 1000;
  }

  tick(cx) {
    if (!window()?.visible || !panelShown()) return;
    cx.spawn(async (cx) => {
      const before = this.sig;
      await this.loadConfig();
      if (this.sig !== before) cx.notify();
      if (this.due()) { this.refreshList(this.tab, cx); cx.notify(); }
    });
  }

  selectTab(id, cx) {
    if (id === "search") this.input.focus();
    if (this.tab === id) return;
    this.tab = id;
    store.set("tab", id);
    if (this.due()) this.refreshList(id, cx);
    cx.notify();
  }

  submitSearch(cx) {
    if (!this.config) return;
    const q = core.parseQuery(this.query, this.config.project);
    if (q.kind === "key") return this.openIssue(q.key, cx);
    const l = this.lists.search;
    l.query = this.query.trim();
    if (q.kind === "empty") {
      l.items = [];
      l.error = null;
      l.loaded = false;
      l.seq++;
      l.loading = false;
      this.save("search");
      cx.notify();
      return;
    }
    l.sel = 0;
    this.refreshList("search", cx, true);
    cx.notify();
  }

  move(by, cx) {
    const l = this.lists[this.tab];
    const { rows, order } = core.listRows(l.items, this.tab === "sprint");
    if (!order.length) return;
    l.sel = Math.min(order.length - 1, Math.max(0, l.sel + by));
    const child = rows.findIndex((r) => r.kind === "issue" && r.index === l.sel);
    // The list's first child is the error box when there is one.
    if (child >= 0) this.listScroll.scroll_to_item(child + (l.error ? 1 : 0));
    cx.notify();
  }

  // ---- detail ----

  openIssue(key, cx, index) {
    if (!this.config || !core.isKey(key)) return;
    if (index !== undefined) this.lists[this.tab].sel = index;
    this.detail = { key, issue: null, comments: null, commentsError: null, error: null, loading: false, watchBusy: false, seq: 0 };
    this.input.blur();
    this.handle.focus();
    this.loadDetail(cx);
    cx.notify();
  }

  loadDetail(cx) {
    const d = this.detail;
    if (!d || !this.config || this.auth) return;
    const seq = d.seq = ++this.detailSeq;
    const current = () => this.detail === d && d.seq === seq;
    d.loading = true;
    d.error = null;
    const site = this.config.site;
    const key = encodeURIComponent(d.key);
    cx.spawn(async (cx) => {
      try {
        const sprintField = await this.sprintField(cx);
        if (!current()) return;
        const fields = [...core.DETAIL_FIELDS, sprintField].filter(Boolean).join(",");
        // Both at once; comments failing doesn't hide the issue.
        const comments = this.api(cx, "GET", `/rest/api/3/issue/${key}/comment?orderBy=-created&maxResults=50&expand=renderedBody`, { authOn403: false })
          .then((v) => ({ v }), (e) => ({ e }));
        let issue;
        try {
          issue = core.parseIssue(await this.api(cx, "GET", `/rest/api/3/issue/${key}?fields=${encodeURIComponent(fields)}&expand=renderedFields`, { authOn403: false }), sprintField, site);
        } catch (e) {
          if (e?.kind === "http" && (e.status === 404 || e.status === 403)) throw new JiraError("http", `No issue ${d.key}, or you can't see it`, e.status);
          throw e;
        }
        if (!current()) return;
        if (!issue) throw new JiraError("bad", "Jira's answer wasn't an issue");
        d.issue = issue;
        cx.notify();
        const c = await comments;
        if (!current()) return;
        if (c.e) {
          d.commentsError = this.handleError(c.e);
        } else {
          const list = core.parseComments(c.v, site);
          d.comments = list ?? [];
          d.commentsMore = Number(c.v?.total) > (list?.length ?? 0);
          d.commentsError = list ? null : "Jira's answer wasn't a comment list";
        }
      } catch (e) {
        if (!current()) return;
        d.error = this.handleError(e);
      } finally {
        if (current()) d.loading = false;
        cx.notify();
      }
    });
  }

  back(cx) {
    this.detail = null;
    this.handle.focus();
    if (this.due()) this.refreshList(this.tab, cx);
    cx.notify();
  }

  browse(cx) {
    const key = this.detail?.issue?.key ?? this.detail?.key;
    if (key && this.config) cx.open_url(`${this.config.site}/browse/${key}`);
  }

  copy(cx) {
    const key = this.detail?.issue?.key ?? this.detail?.key;
    if (!key) return;
    cx.write_to_clipboard(key);
    const flash = this.flash = "Copied";
    cx.timer.after(1500, (cx) => { if (this.flash === flash) { this.flash = null; cx.notify(); } });
    cx.notify();
  }

  // Jira's own watching: optimistic, rolled back with a toast if Jira says no.
  toggleWatch(cx) {
    const d = this.detail, it = d?.issue;
    if (!it || d.watchBusy || it.watching === null || !this.config) return;
    const want = !it.watching;
    it.watching = want;
    if (it.watchers !== null) it.watchers += want ? 1 : -1;
    d.watchBusy = true;
    cx.notify();
    const key = encodeURIComponent(it.key);
    cx.spawn(async (cx) => {
      try {
        const me = await this.myAccountId(cx);
        if (want) await this.api(cx, "POST", `/rest/api/3/issue/${key}/watchers`, { body: me, authOn403: false });
        else await this.api(cx, "DELETE", `/rest/api/3/issue/${key}/watchers?accountId=${encodeURIComponent(me)}`, { authOn403: false });
        this.lists.watching.at = 0; // the Watching list is out of date,
        this.lists.watching.dirtyAt = Date.now(); // and so is a load already under way
      } catch (e) {
        if (d.issue === it) {
          it.watching = !want;
          if (it.watchers !== null) it.watchers += want ? -1 : 1;
        }
        const text = this.handleError(e);
        if (text) notify({ title: `Couldn't ${want ? "watch" : "stop watching"} ${it.key}`, body: text, level: "error" });
      } finally {
        d.watchBusy = false;
        cx.notify();
      }
    });
  }

  // r, Refresh and Retry: settings read again, and after a token problem the token looked up again.
  refresh(cx) {
    if (this.detail?.watchBusy) return; // the toggle's answer would land on a reloaded issue
    if (this.auth) {
      this.auth = null;
      this.token = null;
    }
    cx.spawn(async (cx) => {
      await this.loadConfig(true);
      if (this.detail) this.loadDetail(cx);
      else this.refreshList(this.tab, cx, true);
      cx.notify();
    });
    cx.notify();
  }

  // ---- keys ----

  key(e, cx) {
    const k = e.key, m = e.modifiers ?? {};
    if (m.platform || m.control || m.alt) return;
    if (this.typing) {
      if (k === "escape") { this.input.blur(); this.handle.focus(); }
      else if (k === "down" || k === "up") this.move(k === "down" ? 1 : -1, cx);
      else return;
      cx.stop_propagation();
      cx.notify();
      return;
    }
    const ch = e.key_char ?? k;
    if (this.detail) {
      if (k === "escape" || k === "backspace") this.back(cx);
      else if (ch === "o") this.browse(cx);
      else if (ch === "c") this.copy(cx);
      else if (ch === "w") this.toggleWatch(cx);
      else if (ch === "r") this.refresh(cx);
      else return;
      cx.stop_propagation();
      return;
    }
    if (!this.config) return;
    const l = this.lists[this.tab];
    if (k === "down" || k === "up") this.move(k === "down" ? 1 : -1, cx);
    else if (k === "enter") {
      const it = this.ordered(this.tab)[l.sel];
      if (it) this.openIssue(it.key, cx);
    } else if (ch === "/") this.selectTab("search", cx);
    else if (ch === "r") this.refresh(cx);
    else if (/^[1-4]$/.test(ch)) this.selectTab(TABS[Number(ch) - 1].id, cx);
    else return;
    cx.stop_propagation();
    cx.notify();
  }

  // ---- drawing ----

  render(cx) {
    if (!checking() && window()?.visible && this.due()) this.refreshList(this.tab, cx);
    const t = theme();
    const bare = props()?.bare === true;
    const now = Date.now();
    const vm = {
      bare,
      handle: this.handle,
      listScroll: this.listScroll,
      detailScroll: this.detailScroll,
      input: this.input,
      typing: this.typing,
      mono: settings()?.font_family ?? "JetBrains Mono",
      now,
      auth: this.auth,
      flash: this.flash,
      tab: this.tab,
    };
    const on = {
      tab: (id, cx) => this.selectTab(id, cx),
      open: (key, index, cx) => this.openIssue(key, cx, index),
      back: (cx) => this.back(cx),
      browse: (cx) => this.browse(cx),
      copy: (cx) => this.copy(cx),
      watch: (cx) => this.toggleWatch(cx),
      refresh: (cx) => this.refresh(cx),
      retry: (cx) => this.refresh(cx),
      link: (url, cx) => { if (/^https?:\/\//i.test(url)) cx.open_url(url); },
      key: (e, cx) => this.key(e, cx),
      focus: () => { if (!this.typing) this.handle.focus(); },
    };
    if (!this.config) {
      vm.view = "setup";
      vm.setup = { loaded: this.configLoaded, path: `${appHome()}/settings.json`, problems: this.problems, defaults: this._defaults ?? core.DEFAULTS };
      vm.headerRight = "";
      return panel(vm, t, on);
    }
    if (this.detail) {
      vm.view = "detail";
      vm.detail = this.detail;
      vm.headerRight = this.detail.key;
      vm.busy = this.detail.loading;
      return panel(vm, t, on);
    }
    const l = this.lists[this.tab];
    const { rows } = core.listRows(l.items, this.tab === "sprint");
    vm.view = "list";
    vm.tabs = TABS.map((tab) => ({ ...tab, count: this.lists[tab.id].loaded ? this.lists[tab.id].items.length : null }));
    vm.busy = l.loading;
    vm.headerRight = this.config.project;
    const empty = {
      sprint: `No issues in ${this.config.project}'s open sprints`,
      mine: "Nothing open assigned to you",
      watching: "You aren't watching anything open",
      search: l.query ? "No matches" : `Type a key (${this.config.project}-123), words to search ${this.config.project}, or jql: …, then Enter`,
    }[this.tab];
    vm.list = { rows, sel: l.sel, error: l.error, empty: l.loading && !l.loaded ? "Loading…" : empty };
    return panel(vm, t, on);
  }
}
