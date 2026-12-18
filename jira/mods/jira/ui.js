// How the Jira panel looks: drawn from plain state (main.js's view model), in the Files
// panel's style: the same header (42 px, or 32 px with props { bare: true }), 28 px rows,
// 7 px row rounding, 13 px text.

import { div, svg } from "gpui-kit";
import { h_flex, v_flex, Input, TextView } from "gpui-base";
import { relTime, REQUIRED } from "./core.js";

const ICON = (name) => `mods/jira/${name}.svg`;

// statusCategory -> color: To Do grey, In Progress blue, Done green (Jira's own scheme).
export function statusColor(cat, t) {
  if (cat === "indeterminate") return t.ansi4 ?? t.accent;
  if (cat === "done") return t.ansi2 ?? t.done;
  return t.muted;
}

export function priorityColor(p, t) {
  if (p?.level === "high") return t.ansi1 ?? t.blocked;
  if (p?.level === "raised") return t.ansi3 ?? t.blocked;
  return t.dim;
}

const stop = (_e, cx) => cx.stop_propagation();

function button(id, label, tip, onClick, t, { on = false, busy = false } = {}) {
  return h_flex().id(id).h(24).px(8).gap(5).flex_none().items_center().rounded(6).border_1().border_color(on ? t.selected : t.border)
    .text_size(11.5).text_color(on ? t.foreground : t.muted).when(on, (el) => el.bg(t.selected))
    .cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
    .tooltip(tip).on_mouse_down("left", stop).on_click((_e, cx) => onClick(cx))
    .when(busy, (el) => el.opacity(0.6))
    .child(label);
}

function spinner(t) {
  return svg(ICON("spinner")).size(12).flex_none().text_color(t.dim).spin(900);
}

function header(vm, t, on) {
  const bare = vm.bare;
  return h_flex().h(bare ? 32 : 42).flex_none().px(14).gap(8).items_center()
    .when(bare, (el) => el.text_size(12.5))
    .when(!bare, (el) => el.border_b(1).border_color(t.border))
    .when(vm.view === "detail", (el) => el.child(div().id("jira-back").w(20).cursor_pointer().text_color(t.muted)
      .tooltip("Back (Esc)").on_mouse_down("left", stop).on_click((_e, cx) => on.back(cx)).child("←")))
    .child((bare ? div().font_medium() : div().font_semibold()).child("Jira"))
    .child(div().flex_1())
    .when(vm.busy, (el) => el.child(spinner(t)))
    .child(div().min_w(0).truncate().text_size(bare ? 12.5 : 12).text_color(t.dim).child(vm.headerRight ?? ""));
}

// Sprint | Mine | Watching | Search, with the count of what each list last held.
function tabs(vm, t, on) {
  return h_flex().h(30).flex_none().px(8).gap(2).items_center().children(vm.tabs.map((tab, i) => {
    const sel = tab.id === vm.tab;
    return h_flex().id(`jira-tab-${tab.id}`).h(24).px(8).gap(5).items_center().rounded(6).text_size(12)
      .when(sel, (el) => el.bg(t.selected)).text_color(sel ? t.foreground : t.muted)
      .cursor_pointer().hover((s) => s.bg(t.hover)).tooltip(`${tab.label} (${i + 1})`)
      .on_mouse_down("left", stop).on_click((_e, cx) => on.tab(tab.id, cx))
      .child(tab.label)
      .when(tab.count !== null, (el) => el.child(div().text_size(11).text_color(t.dim).child(String(tab.count))));
  }));
}

function searchBox(vm, t) {
  return h_flex().id("jira-search").h(30).flex_none().mx(10).mb(4).px(8).gap(6).items_center().rounded(7)
    .border_1().border_color(vm.typing ? t.accent : t.border).cursor_text().on_mouse_down("left", stop)
    .child(svg(ICON("search")).size(13).flex_none().text_color(t.dim))
    .child(Input.new(vm.input).flex_1().h_full().text_size(12).text_color(t.foreground));
}

function issueRow(row, vm, t, on) {
  const it = row.item, sel = row.index === vm.list.sel;
  const tip = [`${it.key}  ${it.summary}`, `${it.status.name}${it.priority ? ` · ${it.priority.name}` : ""}${it.type ? ` · ${it.type}` : ""}`, it.assignee ? `Assignee: ${it.assignee}` : "Unassigned"].join("\n");
  return h_flex().id(`jira-issue-${it.key}`).h(28).flex_none().px(8).gap(8).items_center().rounded(7).cursor_pointer()
    .when(sel, (el) => el.bg(t.selected)).hover((s) => s.bg(t.hover)).tooltip(tip)
    .on_click((_e, cx) => on.open(it.key, row.index, cx))
    .child(div().w(12).flex_none().text_size(11).text_color(priorityColor(it.priority, t)).child(it.priority?.glyph ?? ""))
    .child(div().flex_none().text_size(11.5).text_color(t.dim).child(it.key))
    .child(div().flex_1().min_w(0).truncate().child(it.summary))
    .child(div().flex_none().max_w(96).truncate().text_size(11).text_color(statusColor(it.status.cat, t)).child(it.status.name));
}

function groupHead(row, t) {
  return h_flex().h(26).flex_none().px(8).pt(6).gap(6).items_center().text_size(11).font_medium().text_color(t.dim)
    .child(div().size(6).rounded(3).flex_none().bg(statusColor(row.cat, t)))
    .child(row.status).child(div().text_color(t.dim).child(String(row.count)));
}

function note(text, t) {
  return div().p(8).text_size(12).text_color(t.dim).child(text);
}

// An error in the panel, with a retry: never a toast storm.
function problem(id, title, lines, t, on, retryLabel = "Retry") {
  return v_flex().m(8).p(10).gap(6).rounded(8).border_1().border_color(t.border).flex_none()
    .child(div().text_size(12.5).font_medium().text_color(t.ansi1 ?? t.blocked).child(title))
    .children(lines.filter(Boolean).map((l) => div().text_size(12).text_color(t.muted).child(l)))
    .when(Boolean(on?.retry), (el) => el.child(h_flex().pt(2).child(button(`${id}-retry`, retryLabel, "Try again (r)", on.retry, t))));
}

function code(lines, t, font) {
  return v_flex().p(8).rounded(6).bg(t.raised).text_size(11.5).font_family(font).text_color(t.foreground).flex_none()
    .children(lines.map((l) => div().whitespace_nowrap().child(l || " ")));
}

function setup(vm, t) {
  const s = vm.setup;
  return v_flex().id("jira-setup").flex_1().min_h(0).overflow_y_scrollbar().p(14).gap(10).text_size(12.5)
    .child(div().font_medium().child(s.loaded ? "Set up the Jira panel" : "Reading settings…"))
    .when(s.loaded, (el) => el
      .child(div().text_color(t.muted).child(`Add a "jira" object to ${s.path} with your Jira site, Atlassian email and project:`))
      .child(code(['"jira": {', `  "site": "https://example.atlassian.net",`, `  "email": "you@example.com",`, `  "project": "ABC",`, `  "tokenEnv": "${s.defaults.tokenEnv}",`, `  "refreshSeconds": ${s.defaults.refreshSeconds}`, "}"], t, vm.mono))
      .child(div().text_color(t.muted).child(`The API token is read from $${s.defaults.tokenEnv} (your login shell's environment), else from the Keychain item "herdr-jira" for that email.`))
      .when(s.problems.length > 0, (el) => el.child(v_flex().gap(2).children(s.problems.map((p) => div().text_size(12).text_color(t.ansi1 ?? t.blocked).child(REQUIRED.includes(p) ? `${p}: missing${p === "email" ? " or not an address" : ""}` : p))))));
}

function authBox(vm, t, on) {
  const a = vm.auth;
  if (a.missing) {
    return problem("jira-auth", "No Jira API token", [
      `Nothing in $${a.tokenEnv} (Herdr's environment, then zsh -l and -li), and no Keychain item.`,
      `Export ${a.tokenEnv} in ~/.zprofile or ~/.zshrc, or store it in the Keychain:`,
      `security add-generic-password -s herdr-jira -a ${a.email} -w`,
      "(it asks for the token; nothing lands in your shell history)",
    ], t, on);
  }
  return problem("jira-auth", `Jira rejected the token for ${a.email}`, [
    a.source ? `Token from ${a.source}.` : null,
    a.detail,
    "Check the email in settings.json and that the token is a current Atlassian API token for that account.",
  ], t, on);
}

function listBody(vm, t, on) {
  const l = vm.list;
  const body = v_flex().id("jira-list").flex_1().min_h(0).overflow_y_scrollbar().track_scroll(vm.listScroll).p(6);
  if (vm.auth) return body.child(authBox(vm, t, on));
  const children = [];
  if (l.error) children.push(problem("jira-list-error", "Couldn't load the list", [l.error], t, on));
  for (const row of l.rows) children.push(row.kind === "head" ? groupHead(row, t) : issueRow(row, vm, t, on));
  if (!l.rows.length && !l.error) children.push(note(l.empty, t));
  return body.children(children);
}

function field(label, value, t, color) {
  return h_flex().gap(8).items_start().min_h(20)
    .child(div().w(68).flex_none().text_size(12).text_color(t.dim).child(label))
    .child(div().flex_1().min_w(0).text_size(12.5).when(Boolean(color), (el) => el.text_color(color)).child(value));
}

function section(title, t) {
  return div().pt(6).text_size(11.5).font_medium().text_color(t.dim).child(title);
}

function rich(id, html, t, on) {
  return TextView.html(id, html).selectable(true).w_full().text_size(12.5).text_color(t.foreground)
    .on_link_click((url, cx) => on.link(url, cx));
}

function detailBody(vm, t, on) {
  const d = vm.detail;
  const body = v_flex().id("jira-detail").flex_1().min_h(0).overflow_y_scrollbar().track_scroll(vm.detailScroll).px(14).pb(14).gap(8);
  if (vm.auth) return body.child(authBox(vm, t, on));
  if (!d.issue) {
    if (d.error) return body.child(problem("jira-detail-error", `Couldn't open ${d.key}`, [d.error], t, on));
    return body.child(note(`Loading ${d.key}…`, t));
  }
  const it = d.issue;
  const sprint = it.sprint ? `${it.sprint.name}${it.sprint.state && it.sprint.state !== "active" ? ` (${it.sprint.state})` : ""}` : "—";
  const watchLabel = it.watching === null ? "Watch" : it.watching ? "Watching" : "Watch";
  const watchTip = it.watching === null ? "Watch state unknown" : `${it.watching ? "Stop watching" : "Watch"} (w)${it.watchers !== null ? ` · ${it.watchers} watching` : ""}`;
  return body
    .when(Boolean(d.error), (el) => el.child(problem("jira-detail-error", "Couldn't refresh", [d.error], t, null)))
    .child(h_flex().pt(2).gap(6).items_center().text_size(11.5)
      .child(div().id("jira-key").text_color(t.accent).cursor_pointer().hover((s) => s.text_color(t.foreground))
        .tooltip("Open in the browser (o)").on_click((_e, cx) => on.browse(cx)).child(it.key))
      .when(Boolean(it.type), (el) => el.child(div().text_color(t.dim).child(`· ${it.type}`))))
    .child(div().text_size(15).font_semibold().child(it.summary || "(no summary)"))
    .child(h_flex().gap(6).flex_wrap()
      .child(button("jira-open", "Open ↗", "Open in the browser (o)", on.browse, t))
      .child(button("jira-copy", vm.flash ?? "Copy key", "Copy the key (c)", on.copy, t))
      .child(button("jira-watch", watchLabel, watchTip, on.watch, t, { on: it.watching === true, busy: d.watchBusy }))
      .child(button("jira-refresh", "Refresh", "Refresh (r)", on.refresh, t)))
    .child(v_flex().pt(4).gap(3)
      .child(field("Status", it.status.name, t, statusColor(it.status.cat, t)))
      .child(field("Priority", it.priority ? `${it.priority.glyph} ${it.priority.name}` : "—", t, it.priority ? priorityColor(it.priority, t) : t.dim))
      .child(field("Type", it.type ?? "—", t))
      .child(field("Reporter", it.reporter ?? "—", t, it.reporter ? null : t.dim))
      .child(field("Assignee", it.assignee ?? "Unassigned", t, it.assignee ? null : t.dim))
      .child(field("Sprint", sprint, t, it.sprint ? null : t.dim)))
    .child(section("Description", t))
    .child(it.description ? rich(`jira-desc-${it.key}`, it.description, t, on) : note("No description", t))
    .child(section(d.comments ? `Comments · ${d.comments.length}${d.commentsMore ? "+" : ""}` : "Comments", t))
    .children(d.commentsError ? [note(`Couldn't load comments: ${d.commentsError}`, t)]
      : !d.comments ? [note("Loading comments…", t)]
      : !d.comments.length ? [note("No comments", t)]
      : d.comments.map((c) => v_flex().gap(4).pt(4).pb(6).border_t(1).border_color(t.border)
        .child(h_flex().gap(6).items_center().text_size(12)
          .child(div().font_medium().child(c.author))
          .child(div().text_size(11).text_color(t.dim).tooltip(c.created ?? "").child(`${relTime(c.created, vm.now)}${c.edited ? " · edited" : ""}`)))
        .child(rich(`jira-comment-${it.key}-${c.id}`, c.html, t, on))));
}

// The whole panel. on: event handlers from main.js.
export function panel(vm, t, on) {
  const root = v_flex().id("jira").size_full().min_h(0).overflow_hidden().text_color(t.foreground).text_size(13)
    .when(!vm.bare, (el) => el.rounded(10).bg(t.background).border_1().border_color(t.border))
    .track_focus(vm.handle).on_key_down((e, cx) => on.key(e, cx)).on_mouse_down("left", (_e, cx) => on.focus(cx))
    .child(header(vm, t, on));
  if (vm.view === "setup") return root.child(setup(vm, t));
  if (vm.view === "detail") return root.child(detailBody(vm, t, on));
  return root.child(tabs(vm, t, on))
    .when(vm.tab === "search", (el) => el.child(searchBox(vm, t)))
    .child(listBody(vm, t, on));
}
