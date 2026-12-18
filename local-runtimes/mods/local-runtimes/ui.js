// How local-runtimes looks: a status-bar strip drawn from plain data (core.js's view()):
// per runtime its logo, tinted like text, and the count, each with its own tooltip.
// No gap between items: their own 8 px padding puts 16 px between one count and the next logo.

import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";

const ICON_SIZE = 13;
const icon = (name) => `mods/local-runtimes/icons/${name}.svg`;

// ok: muted, like the rest of the bar's text; warn: yellow, as usage-limits' and
// machine-stats' (ansi3, the theme's blocked color if missing); none (unreachable): dim.
export function levelColor(level, t) {
  if (level === "warn") return t.ansi3 ?? t.blocked;
  if (level === "none") return t.dim;
  return t.muted;
}

function item(it, t) {
  const color = levelColor(it.level, t);
  return h_flex().id(`lr-${it.id}`).h(20).px(8).gap(5).items_center().flex_none().rounded(5)
    .tooltip(it.tip)
    .child(svg(icon(it.icon)).size(ICON_SIZE).flex_none().text_color(color))
    .child(div().whitespace_nowrap().text_color(color).child(it.text));
}

// The strip: d is view()'s { items } or null (nothing to show: no data yet, neither
// runtime here, an unsupported platform). place.border: a hairline on top, as Herdr's own
// status bar has (false: none, as usage-limits' { border: false }).
export function statusItem(d, t, place = {}) {
  const root = h_flex().id("root").size_full().px(6).items_center().justify_start().overflow_hidden()
    .bg(t.chrome).when(place.border !== false, (el) => el.border_t(1).border_color(t.border))
    .text_size(11.8).text_color(t.muted);
  if (!d) return root;
  return root.children(d.items.map((it) => item(it, t)));
}
