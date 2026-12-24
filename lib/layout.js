// The site's layout settings: what the AI Assistant can change about how the pages look, saved as data and applied by
// public/layout.js each time a page is drawn. Nothing here holds or changes a figure, and no code is written or run.
import { newId } from "./docs.js";

export const LAYOUT_PATH = "data/layout.json";
export const KEEP = 30;
export const emptyLayout = () => ({ tabs: {}, menus: [], places: [], pages: {}, labels: [], banner: null, theme: {} });
export const emptyStore = () => ({ version: 0, layout: emptyLayout(), history: [] });

const KEEP_VISIBLE = new Set(["overview", "ai", "canvass"]);
const RESERVED = new Set(["__proto__", "constructor", "prototype"]);
const KINDS = ["heading", "text", "callout", "link", "divider"];
const str = (v, n) => (v == null ? "" : String(v).replace(/\s+/g, " ").slice(0, n).trim());
const para = (v, n) => (v == null ? "" : String(v).replace(/\r/g, "").slice(0, n).trim());
export const norm = (s) => String(s || "").toLowerCase().replace(/\s+/g, " ").trim();
const bad = (m) => { throw Object.assign(new Error(m), { code: 400 }); };

/* ---------------- colors: the site's text is light on dark, so a color that would hide it is refused ---------------- */
function lum(hex) {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const hex = (v, what) => { const s = String(v).trim().toLowerCase(); if (!/^#[0-9a-f]{6}$/.test(s)) bad(`${what} must be a color like #c9a262.`); return s; };
const DEFAULTS = { accent: "#c9a262", top: "#0c1c36", middle: "#183763", bottom: "#2f5e96" };

const href = (v) => {
  const s = String(v || "").trim();
  if (/^#[\w:%.-]{1,120}$/.test(s) || /^https:\/\/[^\s"'<>]{3,500}$/i.test(s) || /^\/(upload|account|home)(#[\w:%.-]*)?$/.test(s)) return s;
  return bad("A link must go to a tab on this site (like #income) or an https:// address.");
};
// Wording can be changed; a figure can't be replaced by typed text.
const label = (v, what) => {
  const s = str(v, 120);
  if (!s) bad(`Say ${what}.`);
  if (/^[\s$−\-+()\d.,%x×/]+$/.test(s) || /\$\s*\d|\d\s*%/.test(s)) bad("Labels can be reworded, but a figure can't be replaced with typed text. Change the figure where it is entered.");
  return s;
};

/* ---------------- names → ids, checked against what the browser says is on the site ---------------- */
// inv: { tabs: [{ id, name, menu }], pages: { id: { title, sections[], labels[] } } }; absent parts are not checked.
function findTab(v, L, inv, { menus = false, all = false } = {}) {
  const want = norm(String(v || "").replace(/^#/, ""));
  if (!want || RESERVED.has(want)) bad("Say which tab.");
  if (all && want === "all") return "all";
  if (menus) { const m = findMenu(v, L); if (m) return `menu:${m.id}`; }
  const tabs = (inv && inv.tabs) || [];
  if (!tabs.length) return String(v).replace(/^#/, "").trim().slice(0, 80);
  const named = (t) => [t.name, (L.tabs[t.id] || {}).name].map(norm);
  const t = tabs.find((x) => norm(x.id) === want) || tabs.find((x) => named(x).includes(want));
  if (!t) bad(`There is no tab called "${v}". The tabs are: ${tabs.map((x) => `${x.name} [${x.id}]`).join(", ")}.`);
  return t.id;
}
function findMenu(v, L) { const w = norm(String(v || "").replace(/^menu:/, "")); return L.menus.find((m) => m.id === w || norm(m.name) === w) || null; }
function findSection(v, page, L, inv) {
  const s = str(v, 160);
  if (!s) bad("Say which section.");
  const p = inv && inv.pages && inv.pages[page];
  if (!p || !Array.isArray(p.sections) || !p.sections.length) return s; // that page hasn't been opened in this browser yet
  const w = norm(s), ren = Object.entries((L.pages[page] || {}).rename || {}).find(([, to]) => norm(to) === w);
  if (ren) return ren[0];
  const hit = p.sections.find((x) => norm(x) === w) || p.sections.find((x) => norm(x).startsWith(w)) || p.sections.find((x) => norm(x).includes(w));
  if (!hit) bad(`The ${p.title || page} page has no section called "${s}". Its sections are: ${p.sections.join("; ")}.`);
  // Keep the words given when they match only part of a heading, since the rest (a date, a period) can change.
  return norm(hit) === w ? hit : s;
}
const pageOf = (L, id) => (L.pages[id] = { title: null, blocks: [], rename: {}, hidden: [], moves: [], ...(L.pages[id] || {}) });
const same = (a, b) => norm(a) === norm(b);
const findBlock = (L, id) => { for (const [page, p] of Object.entries(L.pages)) { const b = (p.blocks || []).find((x) => x.id === id); if (b) return { page, p, b }; } return bad("That added item is no longer on the site. Read the layout again."); };

function place(L, tab, to) { L.places = L.places.filter((x) => x.tab !== tab).concat([{ tab, ...to }]).slice(-200); }
function spot(c, page, L, inv, dflt) {
  const at = ["top", "bottom", "before", "after"].includes(c.position) ? c.position : c.section || c.target ? "before" : dflt;
  const name = c.target || c.section;
  if ((at === "before" || at === "after") && !name) bad("Say which section it goes next to.");
  return at === "top" || at === "bottom" ? { at, section: null } : { at, section: findSection(name, page, L, inv) };
}

const OPS = {
  rename_tab(L, c, inv) { const t = findTab(c.tab, L, inv, { menus: true }); if (t.startsWith("menu:")) return OPS.rename_menu(L, { menu: t, name: c.name }); L.tabs[t] = { ...L.tabs[t], name: str(c.name, 48) || null }; },
  hide_tab(L, c, inv) { const t = findTab(c.tab, L, inv); if (KEEP_VISIBLE.has(t)) bad("Overview, AI Assistant and Canvass always stay in the menu, so there is a way back."); L.tabs[t] = { ...L.tabs[t], hidden: true }; },
  show_tab(L, c, inv) { const t = findTab(c.tab, L, inv); L.tabs[t] = { ...L.tabs[t], hidden: false }; },
  move_tab(L, c, inv) {
    const t = findTab(c.tab, L, inv, { menus: true });
    const beside = c.before || c.after, to = {};
    if (beside) { to[c.before ? "before" : "after"] = findTab(beside, L, inv, { menus: true }); if ((to.before || to.after) === t) bad("A tab can't be placed next to itself."); }
    const m = norm(c.menu);
    if (m === "top" || (!m && !beside)) to.menu = "top";
    else if (m === "other") to.menu = "other";
    else if (m) { const f = findMenu(c.menu, L); if (!f) bad(`There is no menu called "${c.menu}". Add it first.`); to.menu = f.id; }
    if (t.startsWith("menu:") && to.menu && to.menu !== "top") bad("A menu can only sit in the top bar.");
    if (["first", "last"].includes(c.position)) to.end = c.position;
    place(L, t, to);
  },
  add_menu(L, c, inv) {
    const name = label(c.name, "what to call the menu");
    if (norm(name) === "other" || findMenu(name, L)) bad(`There is already a menu called "${name}".`);
    if (L.menus.length >= 12) bad("There can be up to 12 menus.");
    const tabs = (c.tabs || []).slice(0, 40).map((t) => findTab(t, L, inv));
    if (!tabs.length) bad("Say which tabs go in the menu.");
    const id = newId(); L.menus.push({ id, name });
    const beside = c.before || c.after;
    // By default the menu takes the place of the first tab moved into it.
    place(L, `menu:${id}`, beside ? { menu: "top", [c.before ? "before" : "after"]: findTab(beside, L, inv, { menus: true }) } : { menu: "top", before: tabs[0] });
    tabs.forEach((t) => place(L, t, { menu: id }));
  },
  rename_menu(L, c) { const m = findMenu(c.menu, L); if (!m) bad(`There is no added menu called "${c.menu}".`); m.name = label(c.name, "the new name"); },
  remove_menu(L, c) { const m = findMenu(c.menu, L); if (!m) bad(`There is no added menu called "${c.menu}".`); L.menus = L.menus.filter((x) => x !== m); L.places = L.places.filter((x) => x.menu !== m.id && x.tab !== `menu:${m.id}`); },
  rename_page(L, c, inv) { pageOf(L, findTab(c.page, L, inv)).title = str(c.name, 90) || null; },
  add_block(L, c, inv) {
    const page = findTab(c.page, L, inv, { all: true }), p = pageOf(L, page);
    const kind = KINDS.includes(c.kind) ? c.kind : "heading";
    if (p.blocks.length >= 40) bad("That page already has 40 added items. Remove some first.");
    const b = { id: newId(), kind, text: para(c.text, kind === "heading" ? 160 : 3000), body: kind === "heading" ? para(c.body, 600) || null : null, href: kind === "link" || c.href ? href(c.href) : null, ...(page === "all" ? { at: c.position === "bottom" ? "bottom" : "top", section: null } : spot(c, page, L, inv, "top")) };
    if (kind !== "divider" && !b.text) bad("Say what the added text should be.");
    p.blocks.push(b);
  },
  update_block(L, c, inv) {
    const { page, b } = findBlock(L, c.id);
    if (c.text != null) b.text = para(c.text, 3000) || bad("Say what the text should be.");
    if (c.body != null) b.body = para(c.body, 600) || null;
    if (c.kind && KINDS.includes(c.kind)) b.kind = c.kind;
    if (c.href != null) b.href = c.href === "" ? null : href(c.href);
    if (b.kind === "link" && !b.href) bad("Say where the link goes.");
    if (c.position || c.section || c.target) Object.assign(b, page === "all" ? { at: c.position === "bottom" ? "bottom" : "top" } : spot(c, page, L, inv, "top"));
  },
  remove_block(L, c) { const { p, b } = findBlock(L, c.id); p.blocks = p.blocks.filter((x) => x !== b); },
  rename_section(L, c, inv) {
    const id = findTab(c.page, L, inv), s = findSection(c.section, id, L, inv), p = pageOf(L, id);
    if (RESERVED.has(s)) bad("Say which section.");
    for (const k of Object.keys(p.rename)) if (same(k, s)) delete p.rename[k];
    if (str(c.name, 120)) p.rename[s] = label(c.name, "the new heading");
    if (Object.keys(p.rename).length > 80) bad("Too many renamed sections on that page.");
  },
  hide_section(L, c, inv) { const id = findTab(c.page, L, inv); if (id === "ai") bad("Sections of the AI Assistant page can't be hidden."); const s = findSection(c.section, id, L, inv), p = pageOf(L, id); if (!p.hidden.some((x) => same(x, s))) p.hidden = p.hidden.concat([s]).slice(-80); },
  show_section(L, c, inv) { const id = findTab(c.page, L, inv), s = findSection(c.section, id, L, inv), p = pageOf(L, id); p.hidden = p.hidden.filter((x) => !same(x, s)); },
  move_section(L, c, inv) {
    const id = findTab(c.page, L, inv), s = findSection(c.section, id, L, inv), p = pageOf(L, id);
    const to = spot({ position: c.position, target: c.target }, id, L, inv, "top");
    if (to.section && same(to.section, s)) bad("A section can't be placed next to itself.");
    p.moves = p.moves.filter((x) => !same(x.section, s)).concat([{ section: s, at: to.at, target: to.section }]).slice(-80);
  },
  relabel(L, c, inv) {
    const page = findTab(c.page || "all", L, inv, { all: true }), from = label(c.from, "which label to change");
    // Changing an already reworded label again edits the same entry.
    const prev = L.labels.find((x) => x.page === page && same(x.to, from));
    const key = prev ? prev.from : from;
    L.labels = L.labels.filter((x) => !(x.page === page && same(x.from, key)));
    if (str(c.to, 120) && !same(c.to, key)) L.labels.push({ page, from: key, to: label(c.to, "the new wording") });
    if (L.labels.length > 200) bad("Up to 200 labels can be reworded.");
  },
  set_banner(L, c) {
    const text = para(c.text, 400);
    L.banner = text ? { text, tone: ["info", "warn", "good"].includes(c.tone) ? c.tone : "info", href: c.href ? href(c.href) : null } : null;
  },
  set_theme(L, c) {
    const t = { ...L.theme };
    for (const k of ["accent", "top", "middle", "bottom"]) if (c[k] != null) { if (c[k] === "") delete t[k]; else t[k] = hex(c[k], k === "accent" ? "The accent color" : "The background color"); }
    if (c.text_size != null) { const n = Number(c.text_size); if (!(n >= 85 && n <= 130)) bad("Text size can be from 85 to 130 percent."); if (n === 100) delete t.size; else t.size = Math.round(n); }
    const v = { ...DEFAULTS, ...t };
    if (["top", "middle"].some((k) => contrast(v[k], "#eef3f8") < 4.5)) bad("That background is too light: the site's text on it is near white and would be hard to read. Use a darker shade.");
    if (contrast(v.accent, v.top) < 3 || contrast(v.accent, "#0c1c36") < 3) bad("That accent color is too dark to stand out in the header or behind button text. Use a lighter shade.");
    L.theme = t;
  },
  reset(L) { Object.assign(L, emptyLayout()); },
};
export const OP_NAMES = Object.keys(OPS);

// Returns a new layout with every change made, or throws and changes nothing.
export function applyChanges(layout, changes, inv) {
  const L = { ...emptyLayout(), ...structuredClone(layout || {}) };
  if (!Array.isArray(changes) || !changes.length) bad("No layout change was given.");
  if (changes.length > 60) bad("Make at most 60 layout changes at a time.");
  for (const c of changes) {
    if (!c || !Object.hasOwn(OPS, c.do)) bad(`Unknown layout change "${c && c.do}".`);
    OPS[c.do](L, c, inv);
  }
  return L;
}

// One readable line per change, for the approval card.
export function describe(c) {
  const at = c.position === "top" || c.position === "bottom" ? ` at the ${c.position}` : c.section || c.target ? ` ${c.position === "after" ? "after" : "before"} "${c.target || c.section}"` : "";
  const beside = c.before ? ` before ${c.before}` : c.after ? ` after ${c.after}` : "";
  switch (c.do) {
    case "rename_tab": return ["Rename tab", c.name ? `${c.tab} → ${c.name}` : `${c.tab}: back to its own name`];
    case "hide_tab": return ["Hide tab", c.tab];
    case "show_tab": return ["Show tab", c.tab];
    case "move_tab": return ["Move tab", `${c.tab}${c.menu ? ` to ${norm(c.menu) === "top" ? "the top bar" : `the ${c.menu} menu`}` : ""}${beside}${c.position ? `, ${c.position}` : ""}`];
    case "add_menu": return ["New menu", `${c.name}: ${(c.tabs || []).join(", ")}${beside ? ` (${beside.trim()})` : ""}`];
    case "rename_menu": return ["Rename menu", `${c.menu} → ${c.name}`];
    case "remove_menu": return ["Remove menu", `${c.menu} (its tabs go back where they were)`];
    case "rename_page": return ["Page title", `${c.page} → ${c.name || "back to its own title"}`];
    case "add_block": return [`Add ${c.kind || "heading"}`, `${c.page}${at || " at the top"}: ${c.text || ""}${c.body ? ` / ${c.body}` : ""}${c.href ? ` (${c.href})` : ""}`];
    case "update_block": return ["Change added item", [c.text, c.body, c.href].filter(Boolean).join(" / ") + at];
    case "remove_block": return ["Remove added item", c.text || c.id];
    case "rename_section": return ["Section heading", `${c.page}: ${c.section} → ${c.name || "back to its own heading"}`];
    case "hide_section": return ["Hide section", `${c.page}: ${c.section}`];
    case "show_section": return ["Show section", `${c.page}: ${c.section}`];
    case "move_section": return ["Move section", `${c.page}: ${c.section}${c.position === "top" || c.position === "bottom" ? ` to the ${c.position}` : ` ${c.position || "before"} ${c.target}`}`];
    case "relabel": return ["Reword label", `${c.page && c.page !== "all" ? `${c.page}: ` : ""}${c.from} → ${c.to || "back to the original"}`];
    case "set_banner": return ["Banner", c.text || "Removed"];
    case "set_theme": return ["Look", [c.accent != null && `accent ${c.accent || "default"}`, c.top != null && `background top ${c.top || "default"}`, c.middle != null && `middle ${c.middle || "default"}`, c.bottom != null && `bottom ${c.bottom || "default"}`, c.text_size != null && `text size ${c.text_size}%`].filter(Boolean).join(", ")];
    case "reset": return ["Reset", "Everything back to the site's own layout"];
    default: return ["Change", JSON.stringify(c)];
  }
}
