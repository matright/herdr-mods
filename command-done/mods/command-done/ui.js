// How command-done looks: the sidebar item and the popup, drawn from plain data.

import { div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { duration } from "./core.js";

export const ICON = "icons/shell.svg"; // Herdr's own terminal glyph, tinted by svg()

export const POPUP_W = 380;
const ROW_H = 44;
const MAX_ROWS = 8;
// 6 padding + 28 title + 2 gap, the list (1 to 8 rows), 2 gap + 36 footer + 6 padding.
const listHeight = (n) => Math.min(Math.max(n, 1), MAX_ROWS) * ROW_H;
export const popupHeight = (n) => 80 + listHeight(n);

const failed = (e) => e.code !== 0;

function ago(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return "just now";
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h ago` : `${Math.floor(h / 24)}d ago`;
}

// The item's text, color and tooltip for the pending entries.
export function itemText(list, t) {
  const bad = list.filter(failed).length, good = list.length - bad;
  const parts = [];
  if (good) parts.push(`${good} finished`);
  if (bad) parts.push(`${bad} failed`);
  if (!parts.length) return { text: "No finished commands", color: t.dim, tip: "No finished commands waiting for you" };
  return {
    text: parts.join(" · "),
    color: bad ? t.blocked : t.done,
    tip: `Long commands that finished while you weren't looking: ${parts.join(", ")}`,
  };
}

// The sidebar row, in sheet-side's footer style (left-aligned, a hairline above); on the
// folded rail ({ narrow: true }) only the glyph, centred. on: { mouseDown(e), click() }
export function item(list, t, on = {}, place = {}) {
  const s = itemText(list, t);
  const narrow = Boolean(place.narrow);
  const row = h_flex().id("command-done").h(28).min_w(0).rounded(7).items_center().text_size(12.5)
    .text_color(s.color).cursor_pointer().hover((st) => st.bg(t.hover))
    .when(!narrow, (el) => el.px(8).gap(9))
    .when(narrow, (el) => el.w(26).justify_center())
    .tooltip(s.tip)
    .on_mouse_down("left", (e) => on.mouseDown?.(e))
    .on_click(() => on.click?.())
    .child(svg(ICON).size(15).flex_none().text_color(s.color))
    .when(!narrow, (el) => el.child(div().min_w(0).truncate().whitespace_nowrap().child(s.text)));
  return h_flex().id("root").size_full().items_center().overflow_hidden()
    .when(narrow, (el) => el.justify_center())
    .when(!narrow, (el) => el.px(8).border_t(1).border_color(t.border))
    .child(row);
}

// One entry: { id, name, cmd, code, sig, secs, at, where }. on: { show(entry) }
function row(e, th, now, on) {
  const bad = failed(e);
  const verdict = bad ? (e.sig ? `SIG${e.sig}` : `exit ${e.code}`) : "done";
  return h_flex().id(`row-${e.id}`).h(ROW_H).flex_none().px(10).gap(9).items_center().rounded(6).cursor_pointer()
    .hover((s) => s.bg(th.hover)).on_click(() => on.show?.(e))
    .child(div().w(12).flex_none().text_color(bad ? th.blocked : th.done).child(bad ? "✗" : "✓"))
    .child(
      v_flex().flex_1().min_w(0).gap(1)
        .child(h_flex().gap(6).items_center().min_w(0)
          .child(div().flex_none().text_color(th.foreground).font_semibold().child(e.name))
          .child(div().flex_none().text_size(11).text_color(bad ? th.blocked : th.dim).child(verdict))
          .child(div().flex_1())
          .child(div().flex_none().text_size(11).text_color(th.dim).child(`${duration(e.secs)} · ${ago(now - e.at)}`)))
        .child(h_flex().gap(4).min_w(0).text_size(11).text_color(th.dim)
          .child(div().flex_1().min_w(0).truncate().child(e.cmd))
          .when(Boolean(e.where), (el) => el.child(div().flex_none().max_w(140).truncate().child(e.where)))),
    );
}

// The popup: { list, fit, now }. on: { show(entry), clearAll() }
// A popup is only as tall as its content's minimum, so the list asks for room for `fit`
// rows (the count the overlay was opened for, up to 8); later rows scroll.
export function popupView(d, th, on = {}) {
  return v_flex().id("command-done-popup").size_full().min_h(0).bg(th.popover).text_size(12.5).p(6).gap(2)
    .child(h_flex().h(28).flex_none().px(8).gap(8).items_center()
      .child(svg(ICON).size(13).text_color(th.muted))
      .child(div().flex_1().font_semibold().text_color(th.foreground).child("Finished commands"))
      .child(div().text_size(11).text_color(th.dim).child("Esc")))
    .child(v_flex().id("rows").flex_1().min_h(listHeight(d.fit ?? d.list.length)).overflow_y_scrollbar().children(
      d.list.length ? d.list.map((e) => row(e, th, d.now, on))
        : [div().h(ROW_H).flex_none().px(10).flex().items_center().text_color(th.dim).child("Nothing waiting: you've seen them all")],
    ))
    .child(h_flex().h(36).flex_none().px(8).gap(8).items_center().border_t(1).border_color(th.border).text_size(12)
      .child(div().flex_1().min_w(0).truncate().text_color(th.dim).child("Click one to go to its terminal"))
      .when(d.list.length > 0, (el) => el.child(
        h_flex().id("clear-all").h(22).px(8).flex_none().items_center().rounded(6).border_1()
          .border_color(th.input).bg(th.raised).text_color(th.foreground)
          .cursor_pointer().hover((s) => s.opacity(0.88)).on_click((_e, cx) => on.clearAll?.(cx)).child("Clear all"))));
}
