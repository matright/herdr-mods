// claude-resume: remembers which Claude Code session runs in each Herdr terminal
// and, after herdr-core recovers that terminal as a plain shell (reboot, logout,
// core crash), types `claude --resume <id>` into it.
//
// The layout's copy (a status bar or sidebar item) keeps the labels in sync and resumes;
// clicking it opens this same mod as a popup with props { popup: true }, which
// lists the tracked terminals. See core.js for the labels, ui.js for the look.

import { View } from "gpui-kit";
import { terminals, theme, props, layout, openOverlay, closeOverlay, run, notify, checking, home, watchFolder, nextCommand } from "herdr";
import {
  ours, claudeInFront, keptFlags, readSession, processTree, heldUnder, stateOf, blocker, tracked,
  resume, forget, setLabels, sentAt, pruneSent, autoResume, setAutoResume, errText, LABELS,
  loadBoot, rootId, rootKey, keyAddress, isRoot,
} from "./core.js";
import { ICON, POPUP_W, popupHeight, popupView, statusItem, counts } from "./ui.js";

const TICK_MS = 3000;
const SETTLE_MS = 2500; // a recovered shell is resumed once it has been seen this long
const GONE_MS = 10000; // claude must be gone this long, over 2 passes, before its labels go
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const actionable = (s) => s === "waiting" || s === "failed";

// Resumes a list (core.resume re-checks each one just before sending), one toast for
// the batch. `retry`/`explicit`: a person asked (Resume, Resume all, the palette).
// `auto`: the sync loop's own resume; `tried` gets the rootKey of each one sent or
// whose hc send failed, and an error before any send (hc label failing) is only logged:
// the next pass tries again, and nobody gets a toast every few seconds.
async function resumeMany(list, { retry = false, explicit = false, auto = false, tried = null } = {}) {
  await loadBoot(); // claude.sent is written as pid@boot (at once after the first time)
  let ok = 0;
  const failed = [];
  for (const t of list) {
    try {
      if ((await resume(t, { retry, auto })) === "sent") {
        ok++;
        tried?.add(rootKey(t));
      }
    } catch (e) {
      if (e?.attempted) tried?.add(rootKey(t));
      if (auto && !e?.attempted) console.log(`claude-resume: ${errText(e)}`);
      else failed.push(errText(e));
    }
  }
  if (ok) notify({ title: `Resumed ${plural(ok, "Claude session", "Claude sessions")}`, level: "success", icon: ICON });
  if (failed.length) notify({ title: `Couldn't resume ${plural(failed.length, "Claude session", "Claude sessions")}`, body: failed.join("\n"), level: "error", icon: ICON });
  if (explicit && !ok && !failed.length) notify({ title: "Nothing to resume", body: "Already sent, or the terminal changed.", level: "info", icon: ICON });
}

// ---- the sync loop (the layout block's copy only) ----

class Sync {
  constructor() {
    this.running = false;
    this.last = 0;
    // Keyed by rootKey(t) ("<address>:<root identity>"):
    this.firstSeen = {}; // -> ms, recovered shells waiting to settle
    this.absent = {}; // -> { since, passes }: claude not seen in front
    this.tried = new Set(); // resumed automatically (sent, or hc send failed): never again on its own
    this.written = {}; // address -> { sig, at }: labels just written, until terminals() shows them
    this.ready = false; // the boot id is read: no pass before (labels name pid@boot)
    this.resuming = false; // a row showed "resume sent" at the last pass
  }

  start(cx) {
    cx.timer.every(TICK_MS, (cx) => this.tick(cx));
    cx.spawn(async (cx) => {
      await loadBoot();
      this.ready = true;
      this.tick(cx);
    });
    cx.spawn(async (cx) => {
      // Claude Code rewrites its sessions file on /clear and /resume: catch those at once.
      for (;;) {
        try {
          await watchFolder(`${home()}/.claude/sessions`);
        } catch {
          return; // no folder yet or no watch slot: the timer still covers it
        }
        this.tick(cx, true);
      }
    });
  }

  tick(cx, watched = false) {
    // Claude rewrites its sessions file on every status change: at most one watched pass a second.
    if (!this.ready || this.running || (watched && Date.now() - this.last < 1000)) return;
    this.running = true;
    this.last = Date.now();
    cx.spawn(async (cx) => {
      try {
        await this.pass(cx);
      } catch (e) {
        console.log(`claude-resume: ${errText(e)}`);
      } finally {
        this.running = false;
      }
    });
  }

  async pass(cx) {
    const now = Date.now();
    const list = terminals();
    const due = [];
    let auto = null;
    let tree; // one ps per pass, only if needed; null if it failed
    const live = new Set();
    const absentSeen = new Set();
    for (const t of list) {
      if (!ours(t)) continue;
      const L = t.labels, key = rootKey(t);
      live.add(t.address);

      // 1. Claude runs in front: record its session.
      if (claudeInFront(t)) {
        const flags = keptFlags(t.foreground.argv);
        if (flags === null) continue; // claude -p
        const s = await readSession(t.foreground.pid);
        if (!s) continue; // starting, or not interactive: leave the labels as they are
        // claude.root in the current form (pid@boot): this also upgrades a plain pid.
        const want = { "claude.session": s.session, "claude.argv": JSON.stringify(flags), "claude.root": rootId(t) };
        const cwd = s.cwd ?? t.foreground.cwd;
        if (cwd) want["claude.cwd"] = cwd;
        const pairs = Object.entries(want).filter(([k, v]) => L[k] !== v).map(([k, v]) => `${k}=${v}`);
        if ("claude.sent" in L) pairs.push("claude.sent=");
        await this.write(t.address, pairs, now);
        continue;
      }
      if (!L["claude.session"]) continue;

      // 2a. Same root shell as when recorded, claude not in front: it ended, unless a claude
      // under this shell still holds the session (ctrl-z, a nested shell). Only after it has
      // been gone ≥ 10 s over two passes: at shutdown claude exits before Herdr does.
      if (isRoot(L["claude.root"], t)) {
        absentSeen.add(key);
        const a = (this.absent[key] ??= { since: now, passes: 0 });
        a.passes++;
        if (a.passes < 2 || now - a.since < GONE_MS) continue;
        if (tree === undefined) {
          try {
            tree = await processTree();
          } catch (e) {
            tree = null;
            console.log(`claude-resume: ps: ${errText(e)}`);
          }
        }
        if (await heldUnder(tree, t.pid, L["claude.session"])) continue;
        await this.write(t.address, LABELS.map((k) => `${k}=`), now);
        continue;
      }

      // 2b. Another root (new pid, or the same pid in a later boot): the core recovered
      // the terminal. Resume once per recovery, once nothing is in the way.
      if (isRoot(L["claude.sent"], t) || sentAt(t) !== null || this.tried.has(key) || blocker(t)) {
        delete this.firstSeen[key];
        continue;
      }
      if (auto === null) auto = await autoResume();
      if (!auto) continue;
      if (!this.firstSeen[key]) this.firstSeen[key] = now;
      else if (now - this.firstSeen[key] >= SETTLE_MS) due.push(t);
    }
    for (const a of Object.keys(this.written)) if (!live.has(a)) delete this.written[a];
    for (const k of Object.keys(this.firstSeen)) if (!live.has(keyAddress(k))) delete this.firstSeen[k];
    for (const k of Object.keys(this.absent)) if (!absentSeen.has(k)) delete this.absent[k];
    for (const k of this.tried) if (!live.has(keyAddress(k))) this.tried.delete(k);
    pruneSent(list);

    // Settled again from scratch if nothing is sent (blocked by then, or a label error).
    for (const t of due) delete this.firstSeen[rootKey(t)];
    if (due.length) await resumeMany(due, { auto: true, tried: this.tried });
    // "resume sent" turns into "not running" with time alone: redraw while one shows,
    // and once more after the last one turned.
    const resuming = tracked(terminals()).some((t) => stateOf(t) === "resuming");
    if (resuming || this.resuming) cx.notify();
    this.resuming = resuming;
  }

  // One `hc label` per terminal, and only when something differs from what we last wrote
  // (terminals() can lag a moment behind a write).
  async write(address, pairs, now) {
    if (!pairs.length) return;
    const sig = pairs.join("\n");
    const last = this.written[address];
    if (last && last.sig === sig && now - last.at < 15000) return;
    this.written[address] = { sig, at: now };
    try {
      await setLabels(address, pairs);
    } catch (e) {
      console.log(`claude-resume: label ${address}: ${errText(e)}`);
    }
  }
}

// ---- the popup ----

// A tracked terminal as a popup row (ui.js draws plain data).
function rowOf(t) {
  const L = t.labels, state = stateOf(t);
  const reason = actionable(state) ? blocker(t) : null;
  const cwd = String(L["claude.cwd"] ?? "");
  return {
    key: t.address,
    t,
    where: String(L.where ?? t.address),
    session: String(L["claude.session"]),
    folder: cwd ? (cwd.split("/").filter(Boolean).pop() ?? "/") : "~",
    state,
    reason,
    canResume: actionable(state) && !reason,
  };
}

class Popup {
  constructor(cx) {
    this.auto = null;
    this.busy = false;
    this.handle = cx.focus_handle();
    this.handle.focus();
    cx.spawn(async (cx) => {
      this.auto = checking() ? true : await autoResume();
      cx.notify();
    });
    // The boot id, if the bar's copy hasn't shared it yet (rows compare labels with it).
    if (!checking()) cx.spawn(async (cx) => { await loadBoot(); cx.notify(); });
    // "resume sent" turns into "not running" after a while even if nothing else changes:
    // redraw while a row shows it, and once more after the last one turned.
    this.resuming = false;
    cx.timer.every(2000, (cx) => {
      const resuming = tracked(terminals()).some((t) => stateOf(t) === "resuming");
      if (resuming || this.resuming) cx.notify();
      this.resuming = resuming;
    });
  }

  close() {
    closeOverlay(props()?.overlay);
  }

  show(t) {
    this.close();
    run("space.select", { id: t.labels["herdr.space"] });
    if (t.labels["herdr.tab"]) run("tab.select", { id: t.labels["herdr.tab"] });
    run("pane.focus", { terminal: t.address });
  }

  act(cx, fn) {
    if (this.busy || checking()) return;
    this.busy = true;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        await fn();
      } finally {
        this.busy = false;
        cx.notify();
      }
    });
  }

  toggleAuto(cx) {
    if (this.auto === null || checking()) return;
    const next = !this.auto;
    this.auto = next;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        await setAutoResume(next);
      } catch (e) {
        this.auto = !next;
        notify({ title: "Couldn't save the setting", body: errText(e), level: "error" });
        cx.notify();
      }
    });
  }

  render(cx) {
    const rows = tracked(terminals()).map(rowOf);
    const todo = rows.filter((r) => r.canResume);
    return popupView({ rows, auto: this.auto, resumeAll: todo.length > 0, fit: props()?.fit }, theme(), {
      show: (r) => this.show(r.t),
      resume: (r, cx) => this.act(cx, () => resumeMany([r.t], { retry: true, explicit: true })),
      forget: (r, cx) => this.act(cx, async () => {
        try {
          await forget(r.t);
        } catch (e) {
          notify({ title: "Couldn't forget a Claude session", body: errText(e), level: "error", icon: ICON });
        }
      }),
      resumeAll: (cx) => this.act(cx, () => resumeMany(todo.map((r) => r.t), { retry: true, explicit: true })),
      toggleAuto: (cx) => this.toggleAuto(cx),
    }).track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.key !== "escape") return;
        this.close();
        cx.stop_propagation();
      });
  }
}

// ---- the mod ----

// With { sidebar: true } in props: whether the layout's `sidebar` column is folded to
// the rail. Same rule as Herdr's sheet-side: under 160 px is the rail.
function sidebarNarrow() {
  const find = (n) => n?.id === "sidebar" ? n : (n?.children ?? []).map(find).find(Boolean);
  const px = find(layout())?.size?.px;
  return typeof px === "number" && px < 160;
}

export default class ClaudeResume extends View {
  init(_props, cx) {
    // Herdr's props come from props(), not init's first argument.
    if (props()?.popup) {
      this.popup = new Popup(cx);
      return;
    }
    this.sync = new Sync();
    if (!checking()) this.sync.start(cx);
    // The palette's entries (mod.json): `claude-resume.open` shows the popup,
    // `claude-resume.resume` resumes every terminal waiting at its shell prompt.
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        if (c === "open") this.open(null);
        else if (c === "resume" && !checking()) {
          const due = tracked(terminals()).filter((t) => actionable(stateOf(t)) && !blocker(t));
          if (due.length) await resumeMany(due, { retry: true, explicit: true });
          else notify({ title: "No Claude sessions to resume", level: "info", icon: ICON });
          cx.notify();
        }
      }
    });
  }

  // From a click: just above the item, right-aligned with it in a status bar, left-aligned
  // in the sidebar or with { align: "left" }. From the palette: at the pointer.
  open(anchor) {
    const n = tracked(terminals()).length;
    const height = popupHeight(n);
    // In the sidebar or left-aligned the popup opens from the item's left edge; in a status bar, from its right.
    const x = anchor && (this.sidebar || this.left ? anchor.x : anchor.x + anchor.width - POPUP_W);
    const at = anchor ? { x: Math.max(4, x), y: Math.max(4, anchor.y - height - 6) } : "pointer";
    openOverlay({ mod: "claude-resume", kind: "popup", at, width: POPUP_W, height, props: { popup: true, fit: n } });
  }

  render(cx) {
    if (this.popup) return this.popup.render(cx);
    this.sidebar = props()?.sidebar === true;
    this.left = !this.sidebar && props()?.align === "left";
    return statusItem(counts(tracked(terminals()).map(stateOf)), theme(), {
      mouseDown: (e) => { this.anchor = e.bounds ?? { x: e.position.x - 60, y: e.position.y - 10, width: 120, height: 20 }; },
      click: () => { this.open(this.anchor); this.anchor = null; },
    }, { sidebar: this.sidebar, narrow: this.sidebar && sidebarNarrow(), left: this.left });
  }
}
