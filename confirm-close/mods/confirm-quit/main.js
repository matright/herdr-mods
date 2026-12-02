// Asks before quitting Herdr. keys.json binds cmd-q (macOS) to
// `mod.open:confirm-quit`, which opens this mod as the dialog its mod.json
// describes. Enter, Quit or cmd-q again runs app.quit; Esc, Cancel or a click
// beside it leaves Herdr open. "Don't ask again" sets settings.json's
// confirm_close.quit to false when you quit.

import { View, div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { run, props, closeOverlay, nextCommand, notify, theme, agents, checking } from "herdr";
import { asks, stopAsking, button, checkbox } from "./dialog.js";

// Quitting closes only the window: herdr-core keeps every terminal and agent running.
function describe() {
  const list = agents();
  const working = list.filter((a) => a.status === "working").length;
  const blocked = list.filter((a) => a.status === "blocked").length;
  const busy = [working && `${working} working`, blocked && `${blocked} waiting for you`].filter(Boolean);
  return {
    detail: (busy.length ? `Agents: ${busy.join(", ")}. ` : "") +
      "Terminals and agents keep running; they are back when you open Herdr again.",
    warn: blocked > 0,
  };
}

export default class ConfirmQuit extends View {
  init(_props, cx) {
    this.handle = cx.focus_handle();
    this.handle.focus();
    this.done = false;
    this.ready = false;
    this.dontAsk = false;
    // Off in settings.json: quit at once, as Herdr's own cmd-q does. Never during `herdr-app check`.
    cx.spawn(async (cx) => {
      if (checking() || (await asks("quit"))) {
        this.ready = true;
        cx.notify();
      } else this.act();
    });
    // keys.json's "mod:confirm-quit" section sends cmd-q here as "confirm"
    // while the dialog has the keyboard: the second press quits.
    cx.spawn(async (cx) => {
      for (;;) {
        if ((await nextCommand()) === "confirm") this.yes(cx);
      }
    });
  }

  close() {
    closeOverlay(props()?.overlay);
  }

  act() {
    this.done = true;
    this.close();
    run("app.quit");
  }

  yes(cx) {
    if (this.done) return;
    if (!this.dontAsk || checking()) return this.act();
    // Save first: closing the dialog ends this copy and its tasks.
    this.done = true;
    cx.spawn(async () => {
      try {
        await stopAsking("quit");
      } catch (e) {
        notify({ title: "Couldn't save \"Don't ask again\"", body: String(e?.message ?? e), level: "error" });
      }
      this.act();
    });
  }

  render(cx) {
    const t = theme();
    if (!this.ready) return v_flex().id("quit-loading").track_focus(this.handle).size_full().bg(t.popover);
    const info = describe();
    return v_flex()
      .id("confirm-quit")
      .track_focus(this.handle)
      .on_key_down((e, cx) => {
        // cmd-q here too, in case the key reaches the dialog instead of the keys.json section.
        if (e.key === "enter" || e.keystroke === "cmd-q") this.yes(cx);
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
          .child(div().flex_1().text_size(15).font_semibold().text_color(t.foreground).child("Quit Herdr?"))
          .child(div().text_size(11).text_color(t.dim).child("Esc")),
      )
      .child(div().flex_1().min_h(0).overflow_y_scrollbar().text_color(info.warn ? t.blocked : t.muted).child(info.detail))
      .child(
        h_flex().items_center().gap(8).text_size(12)
          .child(div().flex_1().child(checkbox("dont-ask", "Don't ask again", this.dontAsk, t, "mods/confirm-quit/check.svg", (_, cx) => { this.dontAsk = !this.dontAsk; cx.notify(); })))
          .child(button("no", "Cancel", t.raised, t.foreground, t.input, () => this.close()))
          .child(button("yes", "Quit", t.solid, t.solid_foreground, t.solid, (_, cx) => this.yes(cx))),
      );
  }
}
