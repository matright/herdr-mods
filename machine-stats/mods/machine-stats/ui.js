// How machine-stats looks: a status-bar strip drawn from plain data (core.js's view()),
// in usage-limits' style: per metric a dim label, a 4 px bar and the number.

import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";

const BAR_W = 30;
const ICON = "mods/machine-stats/cpu.svg"; // a chip, tinted by svg() with the text color
const RANK = { high: 2, warn: 1 };

// The worst level of the metrics, for the glyph: trouble shows at a glance.
export const worst = (metrics) => metrics.reduce((w, m) => ((RANK[m.level] ?? 0) > (RANK[w] ?? 0) ? m.level : w), "ok");

// ok: muted, like the rest of the bar's text; warn / high: yellow / red, as usage-limits'
// levelColor (ansi3 / ansi1; the theme's blocked color if those are missing).
export function levelColor(level, t) {
  if (level === "high") return t.ansi1 ?? t.blocked;
  if (level === "warn") return t.ansi3 ?? t.blocked;
  if (level === "none") return t.dim;
  return t.muted;
}

// usage-limits' usageBar (ui/kit.js), without the tick: a mod can't import another's files.
function usageBar(width, fill, color, t) {
  return div().relative().w(width).h(4).rounded(2).bg(t.border).flex_none()
    .child(div().absolute().left(0).top(0).h(4).rounded(2).w(Math.round(width * fill)).bg(color));
}

function metric(m, t) {
  const color = levelColor(m.level, t);
  return h_flex().gap(5).items_center().flex_none()
    .child(div().text_size(10.5).text_color(t.dim).child(m.label))
    .child(usageBar(BAR_W, m.fill, color, t))
    .child(div().whitespace_nowrap().text_color(color).child(m.text));
}

// The strip: the chip glyph (in the worst metric's color), then the metrics.
// d is view()'s { metrics, tip } or null (nothing to show: no data yet,
// a failed read, an unsupported platform). on.click: present only where clicking does
// something (macOS: Activity Monitor). place.border: a hairline on top, as Herdr's own
// status bar has (false: none, as usage-limits' { border: false }).
export function statusItem(d, t, on = {}, place = {}) {
  const root = h_flex().id("root").size_full().px(6).items_center().justify_start().overflow_hidden()
    .bg(t.chrome).when(place.border !== false, (el) => el.border_t(1).border_color(t.border))
    .text_size(11.8).text_color(t.muted);
  if (!d) return root;
  // claude-resume's status item: a 13 px glyph 6 px before the text.
  const item = h_flex().id("machine-stats").h(20).px(8).gap(6).items_center().flex_none().rounded(5)
    .tooltip(on.click ? `${d.tip}\nClick for Activity Monitor` : d.tip)
    .when(Boolean(on.click), (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => on.click(cx)))
    .child(svg(ICON).size(13).flex_none().text_color(levelColor(worst(d.metrics), t)))
    .child(h_flex().gap(10).items_center().flex_none().children(d.metrics.map((m) => metric(m, t))));
  return root.child(item);
}
