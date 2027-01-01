// Applies the saved layout settings (/api/layout) to the pages: tab names, order and menus, added headers and notes,
// section names, order and visibility, reworded labels, the banner and the colors. The AI Assistant makes the changes.
// Settings are applied on top of whatever a page draws, so the pages themselves don't know about them.
// /home?layout=default opens the site without them.
(function () {
  const report = document.getElementById("report"), tabsEl = document.getElementById("tabs");
  const EMPTY = { tabs: {}, menus: [], places: [], pages: {}, labels: [], banner: null, theme: {} };
  const off = new URLSearchParams(location.search).get("layout") === "default";
  let L = EMPTY, slug = "", tabName = "";
  const norm = (s) => String(s || "").toLowerCase().replace(/\s+/g, " ").trim();
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };

  document.head.append(Object.assign(document.createElement("style"), { textContent: `
.bsl-hidden { display: none !important; }
.bsl-block { margin: 1.25rem 0 0.75rem; }
.bsl-block h3 { font-weight: 500; font-size: 1.3rem; color: #0c1c36; margin: 0; padding-bottom: 0.35rem; border-bottom: 2px solid var(--gold); }
.bsl-block p { margin: 0.4rem 0 0; color: #384a68; max-width: 90ch; white-space: pre-line; }
.bsl-callout { background: #fffaf0; border: 1px solid #e3c98f; border-left: 4px solid var(--gold); border-radius: 6px; padding: 0.75rem 1rem; }
.bsl-callout p { margin: 0; color: #263753; }
.bsl-block a { color: #183763; }
.bsl-divider { border: 0; border-top: 1px solid #c9d4e3; margin: 1.75rem 0; }
.bsl-banner { position: relative; z-index: 1; text-align: center; padding: 0.6rem 1.25rem; font-size: 0.95rem; white-space: pre-line; background: rgba(238, 243, 248, 0.12); color: var(--mist); }
.bsl-banner.warn { background: #fff5cc; color: #5c4400; }
.bsl-banner.good { background: #e3f3e9; color: #1f5f3a; }
.bsl-banner a { color: inherit; }
` }));

  /* ---------------- settings ---------------- */
  async function load() {
    if (off) return L;
    try {
      const r = await fetch("/api/layout", { credentials: "same-origin" });
      if (r.ok) { const d = await r.json(); L = { ...EMPTY, ...(d.layout || {}) }; }
    } catch (e) { console.error("layout", e); }
    frameParts();
    return L;
  }
  const themed = el("style"); document.head.append(themed);
  const banner = el("div", "bsl-banner"); banner.setAttribute("role", "note");
  function frameParts() {
    const t = L.theme || {}, vars = [["--gold", t.accent], ["--night", t.top], ["--dusk", t.middle], ["--horizon", t.bottom]].filter(([, v]) => /^#[0-9a-f]{6}$/i.test(v || ""));
    themed.textContent = (vars.length ? `:root { ${vars.map(([k, v]) => `${k}: ${v};`).join(" ")} }\n` : "")
      + (t.top ? ".tabs, .tab-menu { background: var(--night); }\n" : "") + (t.accent ? ".btn-small:not(.ghost) { background: var(--gold); }\n" : "")
      + (t.size >= 85 && t.size <= 130 ? `html { font-size: ${t.size}%; }` : "");
    banner.remove();
    if (L.banner && L.banner.text) {
      banner.className = `bsl-banner ${L.banner.tone || ""}`;
      banner.replaceChildren(L.banner.href ? link(L.banner.href, L.banner.text) : document.createTextNode(L.banner.text));
      tabsEl.after(banner);
    }
  }
  function link(href, text) { const a = el("a", null, text); a.setAttribute("href", href); if (/^https:/i.test(href)) { a.target = "_blank"; a.rel = "noopener"; } return a; }

  /* ---------------- the tab bar ---------------- */
  const nameOf = (id, own) => ((L.tabs[id] || {}).name) || own;
  // top and other: the site's own arrangement, [{ slug, name }] ({ sep: true } is the divider before workbook tabs).
  function arrange(top, other, extra = []) {
    top = top.map((x) => ({ ...x })); other = other.map((x) => ({ ...x }));
    const lists = { top: top.slice(), other: other.slice() }, items = new Map();
    for (const m of L.menus) lists[m.id] = [];
    for (const x of [...top, ...other, ...extra]) if (x.slug) items.set(x.slug, x);
    for (const m of L.menus) { const x = { slug: `menu:${m.id}`, name: m.name, menu: m.id }; items.set(x.slug, x); lists.top.push(x); }
    const where = (id) => { for (const [k, l] of Object.entries(lists)) { const i = l.findIndex((x) => x.slug === id); if (i >= 0) return [k, i]; } return null; };
    for (const p of L.places) {
      const x = items.get(p.tab); if (!x) continue;
      const from = where(p.tab), beside = p.before || p.after;
      if (beside === p.tab || (beside && !where(beside) && !p.menu)) continue;
      if (from) lists[from[0]].splice(from[1], 1);
      let at = beside ? where(beside) : null;
      if (at && x.menu && at[0] !== "top") at = null;
      const list = at && (!p.menu || p.menu === at[0]) ? lists[at[0]] : lists[p.menu] || lists[from ? from[0] : "top"];
      const inOther = list === lists.other;
      if (inOther && !(from && from[0] === "other")) x.group = (at && list === lists[at[0]] && list[at[1]].group) || "Added";
      if (at && list === lists[at[0]]) list.splice(at[1] + (p.after ? 1 : 0), 0, x);
      else if (p.end === "first") list.unshift(x);
      else { const sep = list.findIndex((y) => y.sep); if (sep >= 0 && p.end !== "last") list.splice(sep, 0, x); else list.push(x); }
    }
    const tidy = (l) => l.filter((x) => x.sep || !(L.tabs[x.slug] || {}).hidden).map((x) => (x.sep || x.menu ? x : { ...x, own: x.name, name: nameOf(x.slug, x.name) }));
    const out = { top: tidy(lists.top).map((x) => (x.menu ? { ...x, items: tidy(lists[x.menu]).map((y) => ({ ...y, group: null })) } : x)).filter((x) => !x.menu || x.items.length), other: tidy(lists.other) };
    out.top = out.top.filter((x, i, a) => !x.sep || (i > 0 && i < a.length - 1));
    known = [];
    const note = (x, menu) => x.slug && !x.sep && known.push({ id: x.slug, name: x.name, menu, hidden: !!(L.tabs[x.slug] || {}).hidden || undefined });
    lists.top.forEach((x) => (x.menu ? lists[x.menu].forEach((y) => note({ ...y, name: nameOf(y.slug, y.name) }, x.name)) : note({ ...x, name: nameOf(x.slug, x.name) }, "top bar")));
    lists.other.forEach((x) => note({ ...x, name: nameOf(x.slug, x.name) }, "Other"));
    extra.forEach((x) => { if (!known.some((k) => k.id === x.slug)) note(x, "inside Canvass"); });
    return out;
  }
  let known = [];

  /* ---------------- sections of a page ---------------- */
  const SKIP = ".ai-log, .ai-card, .bsl-block, .tab-menu, .cv-inputs";
  const level = (n) => {
    if (!n || n.nodeType !== 1 || n.classList.contains("bsl-block") || n.classList.contains("bsl-divider")) return 9;
    if (n.tagName === "H2") return 1;
    if (n.classList.contains("dash-sec") || n.tagName === "H3") return 2;
    if (n.tagName === "H4") return 3;
    const f = n.firstElementChild;
    return f && !["TABLE", "UL", "FORM", "DETAILS"].includes(n.tagName) && (f.tagName === "H3" || f.classList.contains("dash-sec")) ? 2 : 9;
  };
  const firstText = (hd) => [...hd.childNodes].find((n) => n.nodeType === 3 && n.textContent.trim());
  const ownText = (hd) => hd.dataset.bslOwn || (firstText(hd) ? firstText(hd).textContent.trim() : "");
  const headings = () => [...report.querySelectorAll("h2, h3, h4")].filter((x) => !x.closest(SKIP) && ownText(x)).slice(1); // the first is the page title
  const titleEl = () => report.querySelector("h2");
  function findHead(name) {
    const w = norm(name), hs = headings();
    const was = (x) => norm(ownText(x));
    return hs.find((x) => was(x) === w) || hs.find((x) => was(x).startsWith(w)) || hs.find((x) => was(x).includes(w))
      || hs.find((x) => was(x).split(/, | · /)[0] === w.split(/, | · /)[0]) || null; // the rest of a heading can be a period or a date
  }
  // Every element that makes up a section: from its heading to the next heading of the same or higher rank.
  function unit(hd) {
    let start = hd.closest(".dash-sec") || hd;
    const box = start.parentElement;
    if (box && box !== report && !box.classList.contains("sheet") && box.firstElementChild === start && level(box) === 2) return [box];
    const lv = level(start), out = [start];
    for (let n = start.nextElementSibling; n && level(n) > lv && !n.classList.contains("sheet-meta"); n = n.nextElementSibling) out.push(n);
    return out;
  }

  /* ---------------- applying the settings to the page on screen ---------------- */
  const moved = new WeakMap(), reworded = new WeakMap();
  // A section moved out of a part of the page that redraws by itself leaves a marker there. Once that part is redrawn
  // (with a fresh copy of the section) the marker is gone, and so is the use of the copy that was moved.
  let away = [];
  function leave(els, home) { const mark = document.createComment(""); home.insertBefore(mark, els[0]); away.push({ mark, els }); }
  function blockEl(b) {
    if (b.kind === "divider") { const hr = el("hr", "bsl-block bsl-divider"); return hr; }
    const d = el("div", `bsl-block bsl-${b.kind}`);
    const body = b.href ? link(b.href, b.text) : null;
    if (b.kind === "heading") { const h3 = el("h3", null, body ? null : b.text); if (body) h3.append(body); d.append(h3); if (b.body) d.append(el("p", null, b.body)); }
    else { const p = el("p", null, body ? null : b.text); if (body) p.append(body); d.append(p); }
    return d;
  }
  const topSpot = (sheet) => {
    const t = titleEl(); if (!t || !sheet.contains(t)) return null;
    let n = t; while (n.parentElement !== sheet) n = n.parentElement;
    while (n.nextElementSibling && n.nextElementSibling.matches(".lede, .bsl-block")) n = n.nextElementSibling;
    return n;
  };
  let drawnAt = 0;
  function apply() {
    const sheet = report.querySelector(".sheet");
    if (!sheet) return;
    away = away.filter((x) => { if (x.mark.isConnected) return true; x.els.forEach((n) => n.remove()); return false; });
    const P = L.pages[slug] || {}, A = L.pages.all || {};
    report.querySelectorAll(".bsl-block").forEach((n) => n.remove());
    report.querySelectorAll(".bsl-hidden").forEach((n) => n.classList.remove("bsl-hidden"));
    // names
    const t = titleEl();
    if (t) {
      const want = P.title || (tabName && norm(ownText(t)) === norm(tabName) ? (L.tabs[slug] || {}).name : null);
      setHead(t, want);
    }
    for (const hd of headings()) if (hd.dataset.bslOwn) setHead(hd, null);
    for (const [from, to] of Object.entries(P.rename || {})) { const hd = findHead(from); if (hd) setHead(hd, to); }
    // order: each drawn section is moved once per setting, so a page that keeps adding to itself settles
    for (const m of P.moves || []) {
      const hd = findHead(m.section); if (!hd) continue;
      const done = moved.get(hd) || new Set(), key = JSON.stringify(m); if (done.has(key)) continue;
      const u = unit(hd), home = u[0].parentElement;
      if (m.at === "top" || m.at === "bottom") {
        if (home !== sheet) leave(u, home);
        const a = topSpot(sheet), meta = sheet.querySelector(":scope > .sheet-meta");
        if (m.at === "bottom") { if (meta) meta.before(...u); else sheet.append(...u); }
        else if (!a) sheet.prepend(...u);
        else if (!u.includes(a)) a.after(...u);
      } else {
        const to = findHead(m.target); if (!to) continue;
        const v = unit(to); if (v.some((x) => u.some((y) => y.contains(x)) || u.some((y) => x.contains(y)))) continue;
        if (v[0].parentElement !== home) leave(u, home);
        if (m.at === "after") v[v.length - 1].after(...u); else v[0].before(...u);
      }
      done.add(key); moved.set(hd, done);
    }
    // added headers, notes and links
    const put = (b) => {
      const n = blockEl(b);
      if (b.at === "bottom") { sheet.append(n); return; }
      if (b.section) {
        const hd = findHead(b.section);
        if (hd) { const u = unit(hd); if (b.at === "after") u[u.length - 1].after(n); else u[0].before(n); return; }
        // Not drawn yet: wait for it, then fall back to the top of the page rather than losing it.
        if (Date.now() - drawnAt < 4000) { clearTimeout(put.t); put.t = setTimeout(run, 4100 - (Date.now() - drawnAt)); return; }
      }
      const a = topSpot(sheet); if (a) a.after(n); else sheet.prepend(n);
    };
    for (const b of (A.blocks || []).concat(P.blocks || [])) put(b);
    // hidden sections
    if (slug !== "ai") for (const s of P.hidden || []) { const hd = findHead(s); if (hd) unit(hd).forEach((n) => { if (!n.classList.contains("bsl-block")) n.classList.add("bsl-hidden"); }); }
    // reworded labels
    const words = new Map(L.labels.filter((x) => x.page === "all" || x.page === slug).sort((a, b) => (b.page === "all") - (a.page === "all")).map((x) => [norm(x.from), x.to]));
    if (words.size) {
      for (const hd of headings()) { const to = words.get(norm(ownText(hd))); if (to && !hd.dataset.bslOwn) setHead(hd, to); }
      const w = document.createTreeWalker(report, NodeFilter.SHOW_TEXT);
      for (let n = w.nextNode(); n; n = w.nextNode()) {
        const v = n.textContent, to = words.get(norm(v));
        if (to == null || reworded.get(n) === v) continue;
        const p = n.parentElement; if (!p || p.closest(`${SKIP}, h2, h3, h4, script, style, textarea, select, option`)) continue;
        n.textContent = v.replace(v.trim(), () => to); reworded.set(n, n.textContent);
      }
    }
  }
  function setHead(hd, to) {
    const n = firstText(hd); if (!n) return;
    if (to) {
      if (!hd.dataset.bslOwn) hd.dataset.bslOwn = n.textContent.trim();
      const v = n.textContent.replace(n.textContent.trim(), () => to); if (n.textContent !== v) n.textContent = v;
    } else if (hd.dataset.bslOwn) { n.textContent = hd.dataset.bslOwn; delete hd.dataset.bslOwn; }
  }

  const watching = { childList: true, subtree: true };
  const obs = new MutationObserver(() => run());
  function run() {
    obs.disconnect();
    try { if (!off) apply(); } catch (e) { console.error("layout", e); }
    obs.takeRecords(); obs.observe(report, watching);
    clearTimeout(run.t); run.t = setTimeout(remember, 900);
  }
  // report.js calls this as it opens a page; drawing is synchronous or later, and either way is seen by the observer.
  function opened(id, own) { if (id !== slug) drawnAt = Date.now(); slug = id; tabName = own || ""; run(); }

  /* ---------------- what the assistant is told about the pages ---------------- */
  const KEY = "bs-page-outlines";
  let outlines = {}; try { outlines = JSON.parse(localStorage.getItem(KEY)) || {}; } catch {}
  function remember() {
    if (!slug || slug === "ai" || !report.querySelector(".sheet")) return;
    const uniq = (a, n) => [...new Set(a.map((x) => x.replace(/\s+/g, " ").trim()).filter((x) => x && x.length <= 120))].slice(0, n);
    const t = titleEl();
    const labels = uniq([...report.querySelectorAll("th, .kpi-label, .tax-field > span, button, dt")].filter((x) => !x.closest(SKIP) && !x.closest(".tab-more")).map((x) => x.textContent), 400).filter((x) => /[a-z]/i.test(x) && !/\d/.test(x)).slice(0, 80);
    outlines[slug] = { title: t ? ownText(t) : "", sections: uniq(headings().map(ownText), 60), labels };
    try { localStorage.setItem(KEY, JSON.stringify(outlines)); } catch {}
  }
  const inventory = () => {
    // Tabs built a moment ago in Canvass count too.
    const more = window.BSCanvass ? window.BSCanvass.list().filter((x) => !known.some((k) => k.id === x.slug)).map((x) => ({ id: x.slug, name: x.name, menu: "inside Canvass" })) : [];
    return { tabs: known.concat(more), pages: Object.fromEntries(Object.entries(outlines).filter(([k]) => known.some((t) => t.id === k))) };
  };

  run();
  window.BSLayout = { load, arrange, opened, nameOf, inventory, pinned: () => L.places.map((p) => p.tab).filter((t) => /^canvass:/.test(t)) };
})();
