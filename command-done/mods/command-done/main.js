// command-done: a Herdr toast (and the "done" sound) when a long shell command
// finishes in a Herdr terminal, the way Herdr alerts for agents, plus a sidebar
// item and a Dock badge that keep it until you've looked.
//
// The shell hook (command-done.zsh, sourced from ~/.zshrc) times each command and,
// when one took long enough, labels its own terminal with one label per event:
//   hc label "$HC_TERMINAL_ID" 'command-done.event.<pid>-<n>={"id":…,"cmd":…,"run":…,"code":…,"secs":…,"at":…}'
// One copy of this mod, the owner (a lease in data/command-done/owner.json), watches
// terminals() for those labels, posts the toast unless the person is looking at that
// terminal, and removes exactly the labels it read; event ids it has seen are kept
// in shared state (`command-done.handled`), so each command is told once even with
// several copies running. A command it told about stays "pending" (shared state
// `command-done.pending`) until the person looks at that terminal, clicks it in the
// popup, or clears it: the sidebar item says "N finished · M failed" and the Dock
// badge shows N + M. With nothing pending the sidebar block shrinks to 0 px.
//
// Opened with props { popup: true } it is the popup listing them.
// `herdr-app do command-done.test` posts a sample toast; `command-done.open` the popup.

import { View, div } from "gpui-kit";
import {
  terminals, panes, spaces, focused, layout, props, theme, shared, setShared, run, openOverlay, closeOverlay,
  window as appWindow, notify, playSound, setBadge, hc, checking, nextCommand, appHome, readTextFile, writeTextFile,
} from "herdr";
import * as fs from "fs/promises";
import { isEventKey, parseEvent, loadConfig, decide } from "./core.js";
import { POPUP_W, popupHeight, popupView, item } from "./ui.js";

const TICK_MS = 1000;
const RETRY_CLEAR_MS = 30_000; // a label hc couldn't remove is tried again this often
const KEEP_HANDLED_MS = 24 * 3600_000; // event ids remembered this long
const KEEP_PENDING_MS = 24 * 3600_000; // a pending entry nobody looked at goes after this
const LEASE_EVERY_MS = 5_000; // the owner renews its lease this often…
const LEASE_STALE_MS = 15_000; // …and another copy takes over after this
const LOG_LEN = 20; // last decisions kept in localStorage "log", for troubleshooting
const PENDING = "command-done.pending"; // shared: the entries, oldest first
const HANDLED = "command-done.handled"; // shared: event id -> when it was handled (ms)
const ROW_PX = 28; // the item's height when something is pending

// The person is looking at the terminal: it's the focused pane's (or what that pane
// shows), and the window is in front. Herdr treats agents the same way.
function lookingAt(address) {
  const w = appWindow();
  if (!w?.active || !w?.visible) return false;
  const f = focused();
  if (!f) return false;
  return (f.shown ?? f.terminal) === address;
}

function load(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null") ?? fallback;
  } catch {
    return fallback;
  }
}

function addLog(entries) {
  const log = load("log", []);
  log.push(...entries);
  localStorage.setItem("log", JSON.stringify(log.slice(-LOG_LEN)));
}

function pending() {
  const v = shared(PENDING);
  return Array.isArray(v) ? v.filter((e) => e && typeof e.id === "string" && typeof e.terminal === "string") : [];
}
const setPending = (list) => setShared(PENDING, list);

// Go to the entry's terminal (its pane, switching space and tab; peek if it has none).
function show(terminal) {
  const inPane = panes().some((p) => p.terminal === terminal);
  run(inPane ? "pane.focus" : "terminal.peek", { terminal });
}

// This copy's layout block: the command-done block with the same `sidebar` prop.
function ownBlock() {
  const sidebar = props()?.sidebar === true;
  const find = (n) => n?.content?.mod === "command-done" && (n.content.props?.sidebar === true) === sidebar
    ? n : (n?.children ?? []).map(find).find(Boolean);
  return find(layout())?.id ?? null;
}

// Whether the layout's `sidebar` column is folded to the rail: under 160 px, as sheet-side.
function sidebarNarrow() {
  const find = (n) => n?.id === "sidebar" ? n : (n?.children ?? []).map(find).find(Boolean);
  const px = find(layout())?.size?.px;
  return typeof px === "number" && px < 160;
}

// ---- the popup ----

class Popup {
  close() {
    closeOverlay(props()?.overlay);
  }

  render() {
    const list = pending().slice().reverse(); // newest first
    // "space / tab" of each terminal's pane, for the rows.
    const tabs = new Map();
    for (const sp of spaces()) for (const tb of sp.tabs ?? []) tabs.set(tb.id, `${sp.name} / ${tb.name}`);
    const where = new Map(panes().filter((p) => p.terminal).map((p) => [p.terminal, tabs.get(p.tab)]));
    return popupView({ list: list.map((e) => ({ ...e, where: where.get(e.terminal) ?? "" })), fit: props()?.fit, now: Date.now() }, theme(), {
      show: (e) => {
        setPending(pending().filter((x) => x.id !== e.id));
        this.close();
        show(e.terminal);
      },
      clearAll: () => {
        setPending([]);
        this.close();
      },
    });
  }
}

// ---- the mod ----

export default class CommandDone extends View {
  init(_props, cx) {
    // Herdr's props come from props(), not init's first argument.
    if (props()?.popup) {
      this.popup = new Popup();
      return;
    }
    this.uid = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    this.owner = false; // holds the lease: the one copy that tells, keeps the list and the badge
    this.leaseText = null; // what this copy last wrote to the lease file
    this.busy = false;
    this.clearing = {}; // "<terminal> <key>" -> { value, at }: a removal asked of hc
    this.badge = undefined; // last text given to setBadge
    this.px = undefined; // last height asked of layout.resize
    if (checking()) return;
    cx.spawn(async () => this.claim());
    cx.timer.every(LEASE_EVERY_MS, (cx) => cx.spawn(async () => this.claim()));
    cx.timer.every(TICK_MS, (cx) => this.tick(cx));
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        // Every shown copy gets the command; only the owner answers.
        if (!this.owner) continue;
        if (c === "test") {
          notify({ title: "command-done is on", body: "Long commands in Herdr terminals will show up here.", level: "info" });
        } else if (c === "open") this.open(null);
        cx.notify();
      }
    });
  }

  // The lease: a small file every copy can compare-and-swap (writeTextFile with the
  // text it read). The owner renews it; a lease not renewed for 15 s is free.
  async claim() {
    const dir = `${appHome()}/data/command-done`;
    const file = `${dir}/owner.json`;
    try {
      const raw = await readTextFile(file);
      let cur = null;
      try { cur = JSON.parse(raw ?? "null"); } catch { cur = null; }
      const now = Date.now();
      if (cur?.id && cur.id !== this.uid && now - (cur.at ?? 0) < LEASE_STALE_MS) {
        this.owner = false;
        return;
      }
      if (raw === null) await fs.mkdir(dir, { recursive: true }).catch(() => {});
      const text = JSON.stringify({ id: this.uid, at: now });
      await writeTextFile(file, text, raw);
      this.leaseText = text;
      this.owner = true;
    } catch {
      this.owner = false; // another copy wrote first
    }
  }

  async close() {
    if (!this.owner) return;
    this.owner = false;
    setBadge(null); // the next owner sets it again
    if (this.leaseText) await writeTextFile(`${appHome()}/data/command-done/owner.json`, JSON.stringify({ id: null, at: 0 }), this.leaseText).catch(() => {});
  }

  tick(cx) {
    this.tidy();
    if (!this.owner || this.busy) return;
    const now = Date.now();
    const due = [];
    for (const t of terminals()) {
      const keys = [];
      for (const [key, value] of Object.entries(t.labels ?? {})) {
        if (!isEventKey(key) || !value) continue;
        const c = this.clearing[`${t.address} ${key}`];
        // terminals() can lag behind the removal: don't take the same value again at once.
        if (c && c.value === value && now - c.at < RETRY_CLEAR_MS) continue;
        keys.push({ key, value });
      }
      if (keys.length) due.push({ address: t.address, keys });
    }
    if (!due.length) return;
    this.busy = true;
    cx.spawn(async () => {
      try {
        const cfg = await loadConfig();
        for (const d of due) await this.handle(d, cfg);
      } catch (e) {
        console.log(`command-done: ${e?.message ?? e}`);
      } finally {
        this.busy = false;
        this.tidy();
      }
    });
  }

  // Pending entries (owner): drop the ones looked at, too old, or whose terminal is
  // gone; the badge follows the count. Every sidebar copy sizes its own block.
  tidy() {
    let keep = pending();
    if (this.owner) {
      const list = keep;
      const all = terminals();
      const live = new Set(all.map((t) => t.address));
      const now = Date.now();
      // An empty terminals() is "not loaded yet", not "every terminal closed".
      const why = (e) => now - e.at >= KEEP_PENDING_MS ? "expired"
        : all.length && !live.has(e.terminal) ? "terminal gone"
        : lookingAt(e.terminal) ? "looked at" : null;
      keep = list.filter((e) => !why(e));
      if (keep.length !== list.length) {
        addLog(list.filter(why).map((e) => ({ at: new Date(now).toISOString(), terminal: e.terminal, id: e.id, outcome: `cleared: ${why(e)}` })));
        setPending(keep);
      }
      const badge = keep.length ? String(keep.length) : null;
      if (badge !== this.badge) {
        this.badge = badge;
        setBadge(badge);
      }
    }
    if (props()?.sidebar === true) {
      const px = props()?.collapse === false || keep.length ? ROW_PX : 0;
      if (px !== this.px) {
        const id = ownBlock();
        if (id) {
          this.px = px;
          run("layout.resize", { id, px });
        }
      }
    }
  }

  // One terminal's event labels: tell each new one, then remove exactly those labels.
  async handle({ address, keys }, cfg) {
    const now = Date.now();
    const log = [];
    for (const { value } of keys) {
      const e = parseEvent(value);
      const id = e?.id ?? value;
      // Claim it in shared state before any await, so no copy tells it twice.
      const handled = { ...(shared(HANDLED) ?? {}) };
      if (handled[id]) continue;
      for (const k of Object.keys(handled)) if (now - handled[k] > KEEP_HANDLED_MS) delete handled[k];
      handled[id] = now;
      setShared(HANDLED, handled);
      let outcome;
      if (!e) outcome = "unreadable";
      else {
        const d = decide(e, cfg, now / 1000);
        if (d.skip) outcome = `skipped: ${d.skip}`;
        else if (lookingAt(address)) outcome = "skipped: looking";
        else {
          // Click: go to its pane (another space or tab too), as the sidebar does; a
          // terminal without a pane (a helper) is peeked at instead.
          const inPane = panes().some((p) => p.terminal === address);
          notify({ ...d.toast, action: { name: inPane ? "pane.focus" : "terminal.peek", args: { terminal: address } } });
          if (cfg.sound) playSound("done");
          const list = pending();
          if (!list.some((x) => x.id === id)) {
            setPending([...list, {
              id, terminal: address, name: d.name, cmd: e.cmd.replace(/\s*\n\s*/g, " ⏎ ").slice(0, 300),
              code: e.code, sig: e.sig ?? null, secs: e.secs, at: now,
            }]);
          }
          outcome = `posted: ${d.toast.title}`;
        }
      }
      const w = appWindow(), f = focused();
      log.push({
        at: new Date(now).toISOString(), terminal: address, id, outcome,
        // what "looking" was judged on
        window: w ? `${w.active ? "active" : "inactive"}${w.visible ? "" : ", hidden"}` : "none",
        focus: f?.shown ?? f?.terminal ?? null,
      });
    }
    if (log.length) addLog(log);
    // Remove exactly the labels read: one the hook sets meanwhile has another key.
    for (const { key, value } of keys) this.clearing[`${address} ${key}`] = { value, at: Date.now() };
    const r = await hc(["label", address, ...keys.map(({ key }) => `${key}=`)]);
    if (r.code !== 0) console.log(`command-done: hc label ${address}: ${r.stderr.trim()}`);
  }

  // From a click: just above the item, from its left edge. From the palette: at the pointer.
  open(anchor) {
    const n = pending().length;
    const height = popupHeight(n);
    const at = anchor ? { x: Math.max(4, anchor.x), y: Math.max(4, anchor.y - height - 6) } : "pointer";
    openOverlay({ mod: "command-done", kind: "popup", at, width: POPUP_W, height, props: { popup: true, fit: n } });
  }

  render(cx) {
    if (this.popup) return this.popup.render(cx);
    if (props()?.sidebar !== true) return div(); // no item: toasts and badge only
    return item(pending(), theme(), {
      mouseDown: (e) => { this.anchor = e.bounds ?? { x: e.position.x - 60, y: e.position.y - 10, width: 120, height: 20 }; },
      click: () => { this.open(this.anchor); this.anchor = null; },
    }, { narrow: sidebarNarrow() });
  }
}
