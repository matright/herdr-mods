// Shared by confirm-close-tab and confirm-quit (each mod has its own copy:
// a mod can't import another's files). `which` is "tab" or "quit".

import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { readTextFile, writeTextFile, appHome } from "herdr";

const file = () => `${appHome()}/settings.json`;

// settings.json's "confirm_close": { "<which>": false } turns a dialog off;
// absent or true, it asks. settings() passes only Herdr's own keys, so read the file.
export async function asks(which) {
  try {
    const s = JSON.parse((await readTextFile(file())) ?? "{}");
    return s?.confirm_close?.[which] !== false;
  } catch {
    return true;
  }
}

// "Don't ask again": sets confirm_close.<which> to false, the way Herdr's
// Settings changes the file (read, edit, write only if nobody changed it since).
export async function stopAsking(which) {
  for (let attempt = 0; ; attempt++) {
    const raw = await readTextFile(file());
    const s = raw ? JSON.parse(raw) : {};
    if (!s || typeof s !== "object" || Array.isArray(s)) throw new Error("settings.json isn't a JSON object");
    s.confirm_close = { ...(s.confirm_close ?? {}), [which]: false };
    try {
      await writeTextFile(file(), JSON.stringify(s, null, 2) + "\n", raw);
      return;
    } catch (e) {
      if (attempt >= 2) throw e;
    }
  }
}

export function button(id, label, bg, fg, border, onClick) {
  return h_flex().id(id).h(32).px(14).items_center().rounded(8).border_1().border_color(border).bg(bg).text_color(fg)
    .cursor_pointer().hover((s) => s.opacity(0.88)).on_click(onClick).child(label);
}

// A 14px box with a check mark, then its label; the whole row toggles.
export function checkbox(id, label, checked, t, icon, onClick) {
  const box = h_flex().size(14).items_center().justify_center().rounded(4).border_1()
    .border_color(checked ? t.solid : t.input).bg(checked ? t.solid : t.popover)
    .children(checked ? [svg(icon).size(11).text_color(t.solid_foreground)] : []);
  return h_flex().id(id).gap(7).items_center().cursor_pointer().text_color(t.muted).hover((s) => s.text_color(t.foreground))
    .on_click(onClick).child(box).child(div().child(label));
}
