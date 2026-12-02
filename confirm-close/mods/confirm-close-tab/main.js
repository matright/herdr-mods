// Asks before closing the shown tab. keys.json binds cmd-w (macOS) to
// `mod.open:confirm-close-tab`, which opens this mod as the dialog its mod.json
// describes. Enter, Close tab or cmd-w again runs tab.close; Esc, Cancel or a
// click beside it leaves the tab as it was. "Don't ask again" sets
// settings.json's confirm_close.tab to false when you close.

import { View, div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { run, props, closeOverlay, nextCommand, notify, theme, focused, spaces, panes, checking } from "herdr";
import { asks, stopAsking, button, checkbox } from "./dialog.js";

const BUSY = ["blocked", "working", "done"];

// What the dialog says about the tab: its name, its space, what runs in it.
function describe(target) {
  const space = spaces().find((s) => s.id === target.space);
  const tab = space?.tabs.find((t) => t.id === target.tab);
  if (!space || !tab) return null;
  const inTab = panes().filter((p) => p.tab === tab.id);
  const terminals = inTab.filter((p) => p.terminal).length;
  const agents = inTab.filter((p) => p.status);
  const busy = BUSY
    .map((s) => [s, agents.filter((a) => a.status === s).length])
    .filter(([, n]) => n > 0)
    .map(([s, n]) => `${n} ${s}`);
  const lines = [];
  // Agents are terminals too: count them inside the terminals, not beside them.
  const agentsPart = agents.length
    ? `, including ${agents.length} agent${agents.length === 1 ? "" : "s"}${busy.length ? ` (${busy.join(", ")})` : ""}`
    : "";
  lines.push(terminals ? `Ends ${terminals} terminal${terminals === 1 ? "" : "s"}${agentsPart}.` : "No terminals run in it.");
  if (space.tabs.length === 1) lines.push(`It is the last tab, so the space "${space.name}" closes too.`);
  // An unnamed tab shows its first pane's name or title in the tab bar, so use that too.
  const first = inTab[0];
  const label = tab.named ? tab.name : first?.name || first?.title || "";
  return {
    title: label ? `Close "${label}"?` : `Close tab ${tab.index}?`,
    detail: lines.join(" "),
    warn: busy.some((b) => /working|blocked/.test(b)),
  };
}

export default class ConfirmCloseTab extends View {
  init(_props, cx) {
    // The tab is fixed when the dialog opens, so a change behind it can't redirect the close.
    const f = focused();
    this.target = f?.tab ? { space: f.space, tab: f.tab } : null;
    this.handle = cx.focus_handle();
    this.handle.focus();
    this.done = false;
    this.ready = false;
    this.dontAsk = false;
    // Off in settings.json: act at once, as the plain key would. Never during `herdr-app check`.
    cx.spawn(async (cx) => {
      if (checking() || (await asks("tab"))) {
        this.ready = true;
        cx.notify();
      } else this.skip();
    });
    // keys.json's "mod:confirm-close-tab" section sends cmd-w here as "confirm"
    // while the dialog has the keyboard: the second press closes the tab.
    cx.spawn(async (cx) => {
      for (;;) {
        if ((await nextCommand()) === "confirm") this.yes(cx);
      }
    });
  }

  close() {
    closeOverlay(props()?.overlay);
  }

  // Closes the dialog, then the tab. confirmed: this dialog already asked, so
  // the last-tab "Close space?" doesn't ask again; without it, Herdr's own rules.
  act(confirmed) {
    this.done = true;
    this.close();
    if (this.target) run("tab.close", { id: this.target.tab, confirmed });
  }

  // Off in settings: Herdr's own behavior (it still asks for a space's last tab).
  skip() {
    this.act(false);
  }

  yes(cx) {
    if (this.done || !this.target) return;
    if (!this.dontAsk || checking()) return this.act(true);
    // Save first: closing the dialog ends this copy and its tasks.
    this.done = true;
    cx.spawn(async () => {
      try {
        await stopAsking("tab");
      } catch (e) {
        notify({ title: "Couldn't save \"Don't ask again\"", body: String(e?.message ?? e), level: "error" });
      }
      this.act(true);
    });
  }

  render(cx) {
    const t = theme();
    if (!this.ready) return v_flex().id("tab-loading").track_focus(this.handle).size_full().bg(t.popover);
    const info = this.target ? describe(this.target) : null;
    return v_flex()
      .id("confirm-close-tab")
      .track_focus(this.handle)
      .on_key_down((e, cx) => {
        // cmd-w here too, in case the key reaches the dialog instead of the keys.json section.
        if (e.key === "enter" || e.keystroke === "cmd-w") info ? this.yes(cx) : this.close();
        else if (e.key === "escape") this.close();
        else return;
        cx.stop_propagation();
      })
      .size_full()
      .min_h(0)
      .p(18)
      .gap(12)
      .rounded(8)
      .bg(t.popover)
      .text_size(13)
      .child(
        h_flex().items_center()
          .child(div().flex_1().text_size(15).font_semibold().text_color(t.foreground).child(info?.title ?? "No tab to close").truncate()).child(div().w(12))
          .child(div().text_size(11).text_color(t.dim).child("Esc")),
      )
      .child(
        div().flex_1().min_h(0).overflow_y_scrollbar().text_color(info?.warn ? t.blocked : t.muted)
          .child(info?.detail ?? "The focused place isn't a tab."),
      )
      .child(
        h_flex().items_center().gap(8).text_size(12)
          .child(div().flex_1().children(info ? [checkbox("dont-ask", "Don't ask again", this.dontAsk, t, "mods/confirm-close-tab/check.svg", (_, cx) => { this.dontAsk = !this.dontAsk; cx.notify(); })] : []))
          .child(button("no", "Cancel", t.raised, t.foreground, t.input, () => this.close()))
          .children(info ? [button("yes", "Close tab", t.solid, t.solid_foreground, t.solid, (_, cx) => this.yes(cx))] : []),
      );
  }
}
