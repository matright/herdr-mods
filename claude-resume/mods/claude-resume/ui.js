// How claude-resume looks: the status item and the popup, drawn from plain data
// (no terminals, no labels), so main.js feeds them live state.

import { div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";

export const ICON = "icons/claude.svg"; // Herdr's own Claude Code glyph, tinted by svg()
const CHECK = "mods/claude-resume/check.svg";

export const STATE = {
  running: { word: "running", color: (t) => t.ansi2 },
  waiting: { word: "to resume", color: (t) => t.blocked },
  resuming: { word: "resume sent", color: (t) => t.working },
  failed: { word: "resume sent, not running", color: (t) => t.blocked },
};

export const POPUP_W = 360;
const ROW_H = 44;
const MAX_ROWS = 8;
// 6 padding + 28 title + 2 gap, the list (1 to 8 rows), 2 gap + 36 footer + 6 padding.
const listHeight = (n) => Math.min(Math.max(n, 1), MAX_ROWS) * ROW_H;
export const popupHeight = (n) => 80 + listHeight(n);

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

// The status item's text, color and tooltip for counts {running, waiting, resuming, failed}.
export function statusText(c, t) {
  const todo = c.waiting + c.failed;
  const parts = [];
  if (c.running) parts.push(`${c.running} running`);
  if (c.resuming) parts.push(`${c.resuming} resuming`);
  if (todo) parts.push(`${todo} to resume`);
  const tip = parts.length ? `Claude sessions: ${parts.join(", ")}` : "No Claude sessions in Herdr terminals";
  // To resume wins the text (it needs you); a resume under way pulses the icon.
  if (todo) return { text: `${todo} to resume`, color: t.blocked, pulse: c.resuming > 0, tip };
  if (c.resuming) return { text: "resuming…", color: t.working, pulse: true, tip };
  if (c.running) return { text: `${c.running} synced`, color: t.muted, pulse: false, tip };
  return { text: "no sessions", color: t.dim, pulse: false, tip };
}

// The status item. As a 28 px strip right-aligned like workspace-status (left-aligned
// with { left: true }, for the left end of a status bar), or with
// { sidebar: true } as a sidebar row in sheet-side's footer style (left-aligned, a
// hairline above; on the folded rail, { narrow: true }, only the icon, centred, no hairline).
// on: { mouseDown(e), click() }
export function statusItem(c, t, on = {}, place = {}) {
  const s = statusText(c, t);
  const side = Boolean(place.sidebar), narrow = side && Boolean(place.narrow);
  const icon = svg(ICON).size(side ? 15 : 13).text_color(s.pulse ? t.working : s.color);
  const item = h_flex().id("claude-resume").items_center().text_color(s.color).cursor_pointer()
    .when(side, (el) => el.h(28).min_w(0).rounded(7).text_size(12.5).hover((st) => st.bg(t.hover)))
    .when(side && !narrow, (el) => el.px(8).gap(9))
    .when(narrow, (el) => el.w(26).justify_center())
    .when(!side, (el) => el.h(20).px(8).gap(6).rounded(5).hover((st) => st.bg(t.hover)))
    .tooltip(s.tip)
    .on_mouse_down("left", (e) => on.mouseDown?.(e))
    .on_click(() => on.click?.())
    .child(s.pulse ? div().flex_none().loop("opacity", { from: 0.35, to: 1, period: 1200 }).child(icon) : icon)
    .when(!narrow, (el) => el.child(div().min_w(0).truncate().whitespace_nowrap().child(s.text)));
  if (side) {
    return h_flex().id("root").size_full().items_center()
      .when(narrow, (el) => el.justify_center())
      .when(!narrow, (el) => el.px(8).border_t(1).border_color(t.border))
      .child(item);
  }
  return h_flex().id("root").size_full().px(6).items_center()
    .when(place.left, (el) => el.justify_start()).when(!place.left, (el) => el.justify_end()).bg(t.chrome).border_t(1).border_color(t.border).text_size(11.8)
    .child(item);
}

export const counts = (states) => {
  const c = { running: 0, waiting: 0, resuming: 0, failed: 0 };
  for (const s of states) if (s in c) c[s]++;
  return c;
};

// One row: { key, where, session, folder, state, reason, canResume }.
// on: { show(row), resume(row), forget(row) }
function row(r, th, on) {
  const st = STATE[r.state];
  const actionable = r.state === "waiting" || r.state === "failed";
  return h_flex().id(`row-${r.key}`).h(ROW_H).flex_none().px(10).gap(9).items_center().rounded(6).cursor_pointer()
    .hover((s) => s.bg(th.hover)).on_click(() => on.show?.(r))
    .child(div().size(7).flex_none().rounded(4).bg(st.color(th)))
    .child(
      v_flex().flex_1().min_w(0).gap(1)
        .child(h_flex().gap(6).items_center().min_w(0)
          .child(div().flex_1().min_w(0).truncate().text_color(th.foreground).child(r.where))
          .child(div().flex_none().text_size(11).text_color(th.dim).child(String(r.session).slice(0, 8))))
        .child(h_flex().gap(4).min_w(0).text_size(11).text_color(th.dim)
          .child(div().min_w(0).truncate().child(r.folder)).child("·")
          .child(div().flex_none().text_color(actionable ? th.blocked : th.dim).child(r.reason ? `${st.word} (${r.reason})` : st.word))),
    )
    .when(actionable, (el) => el.child(
      h_flex().gap(4).flex_none()
        .when(r.canResume, (b) => b.child(button(`resume-${r.key}`, "Resume", th, true, (_e, cx) => { cx.stop_propagation(); on.resume?.(r, cx); })))
        .child(button(`forget-${r.key}`, "Forget", th, false, (_e, cx) => { cx.stop_propagation(); on.forget?.(r, cx); })),
    ));
}

// The popup: { rows, auto (true/false/null while loading), resumeAll (bool), fit }.
// on: row handlers plus resumeAll(cx), toggleAuto(cx).
// A popup is only as tall as its content's minimum, so the list asks for room for `fit`
// rows (the count the overlay was opened for, up to 8); rows that come later scroll
// instead of pushing the footer out.
export function popupView(d, th, on = {}) {
  return v_flex().id("claude-resume-popup").size_full().min_h(0).bg(th.popover).text_size(12.5).p(6).gap(2)
    .child(h_flex().h(28).flex_none().px(8).gap(8).items_center()
      .child(svg(ICON).size(13).text_color(th.muted))
      .child(div().flex_1().font_semibold().text_color(th.foreground).child("Claude sessions"))
      .child(div().text_size(11).text_color(th.dim).child("Esc")))
    .child(v_flex().id("rows").flex_1().min_h(listHeight(d.fit ?? d.rows.length)).overflow_y_scrollbar().children(
      d.rows.length ? d.rows.map((r) => row(r, th, on))
        : [div().h(ROW_H).flex_none().px(10).flex().items_center().text_color(th.dim).child("No Claude sessions in Herdr terminals")],
    ))
    .child(h_flex().h(36).flex_none().px(8).gap(8).items_center().border_t(1).border_color(th.border).text_size(12)
      .child(div().flex_1().min_w(0).child(checkbox("auto", "Resume automatically after a restart", d.auto !== false, th, (_e, cx) => on.toggleAuto?.(cx))))
      .when(d.resumeAll, (el) => el.child(button("resume-all", "Resume all", th, true, (_e, cx) => on.resumeAll?.(cx)))));
}
