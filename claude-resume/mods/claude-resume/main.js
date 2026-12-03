// claude-resume: remembers which Claude Code session runs in each Herdr terminal
// and, after herdr-core recovers that terminal as a plain shell (reboot, logout,
// core crash), types `claude --resume <id>` into it.
//
// The layout's copy (a status bar item) keeps the labels in sync and resumes;
// clicking it opens this same mod as a popup with props { popup: true }, which
// lists the tracked terminals. See core.js for the labels.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { terminals, theme, props, openOverlay, closeOverlay, run, notify, checking, home, watchFolder, nextCommand } from "herdr";
import {
  ours, atRootShell, claudeInFront, keptFlags, readSession, heldByChild, stateOf, tracked,
  resume, forget, setLabels, autoResume, setAutoResume,
} from "./core.js";

const ICON = "icons/claude.svg"; // Herdr's own Claude Code glyph, tinted by svg()
const CHECK = "mods/claude-resume/check.svg";
const TICK_MS = 3000;
const SETTLE_MS = 2500; // a recovered shell is resumed once it has been seen this long
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const errText = (e) => String(e?.message ?? e);

// ---- the sync loop (status bar copy only) ----

class Sync {
  constructor() {
    this.running = false;
    this.last = 0;
    this.sending = false;
    this.firstSeen = {}; // "<address>:<pid>" -> ms, recovered shells waiting to settle
    this.written = {}; // address -> { sig, at }: labels just written, until terminals() shows them
    this.sent = new Set(); // "<address>:<pid>" resumed here, in case terminals() lags behind claude.sent
    this.inflight = new Set(); // addresses being resumed now
  }

  start(cx) {
    cx.timer.every(TICK_MS, (cx) => this.tick(cx));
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
    this.tick(cx);
  }

  tick(cx, watched = false) {
    // Claude rewrites its sessions file on every status change: at most one watched pass a second.
    if (this.running || (watched && Date.now() - this.last < 1000)) return;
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
    const due = [];
    let auto = null;
    const live = new Set();
    for (const t of terminals()) {
      if (!ours(t)) continue;
      const L = t.labels, pid = String(t.pid);
      live.add(t.address);

      // 1. Claude runs in front: record its session.
      if (claudeInFront(t)) {
        const flags = keptFlags(t.foreground.argv);
        if (flags === null) continue; // claude -p
        const s = await readSession(t.foreground.pid);
        if (!s) continue; // starting, or not interactive: leave the labels as they are
        const want = { "claude.session": s.session, "claude.cwd": s.cwd ?? t.foreground.cwd ?? "", "claude.argv": JSON.stringify(flags), "claude.root": pid };
        const pairs = Object.entries(want).filter(([k, v]) => L[k] !== v).map(([k, v]) => `${k}=${v}`);
        if ("claude.sent" in L) pairs.push("claude.sent=");
        await this.write(t.address, pairs, now);
        continue;
      }
      if (!L["claude.session"]) continue;

      // 2a. Same shell as when recorded: claude ended (unless it's suspended).
      if (L["claude.root"] === pid) {
        if (atRootShell(t) && !(await heldByChild(t.pid, L["claude.session"]))) {
          await this.write(t.address, ["claude.session=", "claude.cwd=", "claude.argv=", "claude.root=", "claude.sent="], now);
        }
        continue;
      }

      // 2b. A new root pid: the core recovered the terminal. Resume once per recovery.
      const key = `${t.address}:${pid}`;
      if (L["claude.sent"] === pid || this.sent.has(key) || this.inflight.has(t.address) || !atRootShell(t)) {
        delete this.firstSeen[key];
        continue;
      }
      if (auto === null) auto = await autoResume();
      if (!auto) continue;
      if (!this.firstSeen[key]) this.firstSeen[key] = now;
      else if (now - this.firstSeen[key] >= SETTLE_MS) due.push(t);
    }
    for (const a of Object.keys(this.written)) if (!live.has(a)) delete this.written[a];
    for (const k of Object.keys(this.firstSeen)) if (!live.has(k.split(":")[0])) delete this.firstSeen[k];
    for (const k of this.sent) if (!live.has(k.split(":")[0])) this.sent.delete(k);

    for (const t of due) delete this.firstSeen[`${t.address}:${t.pid}`];
    await this.resumeAll(cx, due);
  }

  // Sends the resumes, one toast for the batch.
  async resumeAll(cx, due) {
    due = due.filter((t) => !this.inflight.has(t.address));
    if (!due.length) return;
    this.sending = true;
    cx.notify();
    let ok = 0;
    const failed = [];
    for (const t of due) {
      this.inflight.add(t.address);
      this.sent.add(`${t.address}:${t.pid}`);
      try {
        await resume(t);
        ok++;
      } catch (e) {
        failed.push(`${t.labels.where ?? t.address}: ${errText(e)}`);
      } finally {
        this.inflight.delete(t.address);
      }
    }
    this.sending = false;
    cx.notify();
    if (ok) notify({ title: `Resumed ${plural(ok, "Claude session", "Claude sessions")}`, level: "success", icon: ICON });
    if (failed.length) notify({ title: "Couldn't resume a Claude session", body: failed.join("\n"), level: "error", icon: ICON });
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

// ---- shared bits ----

function counts(list) {
  const c = { running: 0, waiting: 0, resuming: 0, failed: 0 };
  for (const t of list) c[stateOf(t)]++;
  return c;
}

function button(id, label, t, primary, onClick) {
  return h_flex().id(id).h(22).px(8).flex_none().items_center().rounded(6).border_1()
    .border_color(primary ? t.solid : t.input).bg(primary ? t.solid : t.raised).text_color(primary ? t.solid_foreground : t.foreground)
    .cursor_pointer().hover((s) => s.opacity(0.88)).on_click(onClick).child(label);
}

function checkbox(id, label, checked, t, onClick) {
  const box = h_flex().size(14).flex_none().items_center().justify_center().rounded(4).border_1()
    .border_color(checked ? t.solid : t.input).bg(checked ? t.solid : t.popover)
    .children(checked ? [svg(CHECK).size(11).text_color(t.solid_foreground)] : []);
  return h_flex().id(id).gap(7).items_center().cursor_pointer().text_color(t.muted).hover((s) => s.text_color(t.foreground))
    .on_click(onClick).child(box).child(div().truncate().child(label));
}

const STATE = {
  running: { word: "running", color: (t) => t.ansi2 },
  waiting: { word: "to resume", color: (t) => t.blocked },
  resuming: { word: "resume sent", color: (t) => t.working },
  failed: { word: "resume sent, not running", color: (t) => t.blocked },
};

const POPUP_W = 360;
const ROW_H = 44;
const MAX_ROWS = 8;
const listHeight = (n) => Math.min(Math.max(n, 1), MAX_ROWS) * ROW_H;
// 6 padding + 28 title + 2 gap, the list, 2 gap + 36 footer + 6 padding.
const popupHeight = (n) => 80 + listHeight(n);

// ---- the popup ----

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
    // "resume sent" turns into "not running" after a while even if nothing else changes.
    cx.timer.every(2000, (cx) => cx.notify());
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

  act(cx, list, fn, what) {
    if (this.busy || checking()) return;
    this.busy = true;
    cx.notify();
    cx.spawn(async (cx) => {
      const errors = [];
      for (const t of list) {
        try {
          await fn(t);
        } catch (e) {
          errors.push(errText(e));
        }
      }
      if (errors.length) notify({ title: `Couldn't ${what}`, body: errors.join("\n"), level: "error", icon: ICON });
      this.busy = false;
      cx.notify();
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

  row(t, th, cx) {
    const L = t.labels, state = stateOf(t), st = STATE[state];
    const folder = String(L["claude.cwd"] ?? "").split("/").filter(Boolean).pop() ?? "~";
    const actionable = state === "waiting" || state === "failed";
    return h_flex().id(`row-${t.address}`).h(ROW_H).px(10).gap(9).items_center().rounded(6).cursor_pointer()
      .hover((s) => s.bg(th.hover)).on_click(() => this.show(t))
      .child(div().size(7).flex_none().rounded(4).bg(st.color(th)))
      .child(
        v_flex().flex_1().min_w(0).gap(1)
          .child(h_flex().gap(6).items_center().min_w(0)
            .child(div().flex_1().min_w(0).truncate().text_color(th.foreground).child(String(L.where ?? t.address)))
            .child(div().flex_none().text_size(11).text_color(th.dim).child(String(L["claude.session"]).slice(0, 8))))
          .child(h_flex().gap(4).min_w(0).text_size(11).text_color(th.dim)
            .child(div().min_w(0).truncate().child(folder)).child("·")
            .child(div().flex_none().text_color(actionable ? th.blocked : th.dim).child(st.word))),
      )
      .when(actionable, (el) => el.child(
        h_flex().gap(4).flex_none()
          .child(button(`resume-${t.address}`, "Resume", th, true, (_e, cx) => { cx.stop_propagation(); this.act(cx, [t], resume, "resume"); }))
          .child(button(`forget-${t.address}`, "Forget", th, false, (_e, cx) => { cx.stop_propagation(); this.act(cx, [t], forget, "forget"); })),
      ));
  }

  render(cx) {
    const th = theme();
    const list = tracked(terminals());
    const waiting = list.filter((t) => ["waiting", "failed"].includes(stateOf(t)) && atRootShell(t));
    return v_flex().id("claude-resume-popup").track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.key !== "escape") return;
        this.close();
        cx.stop_propagation();
      })
      .size_full().min_h(0).bg(th.popover).text_size(12.5).p(6).gap(2)
      .child(h_flex().h(28).flex_none().px(8).gap(8).items_center()
        .child(svg(ICON).size(13).text_color(th.muted))
        .child(div().flex_1().font_semibold().text_color(th.foreground).child("Claude sessions"))
        .child(div().text_size(11).text_color(th.dim).child("Esc")))
      .child(v_flex().id("rows").h(listHeight(list.length)).flex_none().overflow_y_scrollbar().children(
        list.length ? list.map((t) => this.row(t, th, cx))
          : [div().h(ROW_H).px(10).flex().items_center().text_color(th.dim).child("No Claude sessions in Herdr terminals")],
      ))
      .child(h_flex().h(36).flex_none().px(8).gap(8).items_center().border_t(1).border_color(th.border).text_size(12)
        .child(div().flex_1().min_w(0).child(checkbox("auto", "Resume automatically after a restart", this.auto !== false, th, (_e, cx) => this.toggleAuto(cx))))
        .when(waiting.length > 0, (el) => el.child(button("resume-all", "Resume all", th, true, (_e, cx) => this.act(cx, waiting, resume, "resume")))));
  }
}

// ---- the mod ----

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
          const due = tracked(terminals()).filter((t) => ["waiting", "failed"].includes(stateOf(t)) && atRootShell(t));
          if (due.length) await this.sync.resumeAll(cx, due);
          else notify({ title: "No Claude sessions to resume", level: "info", icon: ICON });
          cx.notify();
        }
      }
    });
  }

  // From a click: right-aligned with the item, just above the status bar. From the
  // palette: at the pointer.
  open(anchor) {
    const height = popupHeight(tracked(terminals()).length);
    const at = anchor ? { x: Math.max(4, anchor.x + anchor.width - POPUP_W), y: Math.max(4, anchor.y - height - 6) } : "pointer";
    openOverlay({ mod: "claude-resume", kind: "popup", at, width: POPUP_W, height, props: { popup: true } });
  }

  render(cx) {
    if (this.popup) return this.popup.render(cx);
    const t = theme();
    const c = counts(tracked(terminals()));
    const todo = c.waiting + c.failed;
    let text, color;
    if (this.sync.sending || c.resuming) [text, color] = ["resuming…", t.working];
    else if (todo) [text, color] = [`${todo} to resume`, t.blocked];
    else if (c.running) [text, color] = [`${c.running} synced`, t.muted];
    else [text, color] = ["no sessions", t.dim];
    return h_flex().id("root").size_full().px(6).items_center().justify_end().bg(t.chrome).border_t(1).border_color(t.border).text_size(11.8)
      .child(
        h_flex().id("claude-resume").h(20).px(8).gap(6).items_center().rounded(5).text_color(color).cursor_pointer()
          .hover((s) => s.bg(t.hover))
          .on_mouse_down("left", (e) => { this.anchor = e.bounds ?? { x: e.position.x - 60, y: e.position.y - 10, width: 120, height: 20 }; })
          .on_click(() => { this.open(this.anchor); this.anchor = null; })
          .child(svg(ICON).size(13))
          .child(div().whitespace_nowrap().child(text)),
      );
  }
}
