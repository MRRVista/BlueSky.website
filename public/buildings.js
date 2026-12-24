// One tab per building: Chestnut, Main and Chicago. Each gathers everything the site holds about that building in one
// place: value and returns, planned deals, facts, documents, then the full property page (tenants, leases, loans, ledger).
// Nothing is stored here; a building is found by its name, so the tab follows it from planned to owned.
(function () {
  const h = (tag, attrs = {}, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) { if (v == null || v === false) continue; if (k === "class") n.className = v; else if (k.startsWith("on")) n.addEventListener(k.slice(2), v); else n.setAttribute(k, v === true ? "" : v); }
    for (const k of kids.flat(Infinity)) if (k != null && k !== false) n.append(k.nodeType ? k : document.createTextNode(String(k)));
    return n;
  };
  const section = (title, note) => h("div", { class: "dash-sec" }, h("h3", {}, title), note ? h("p", { class: "note" }, note) : null);
  const fmtDate = (iso) => { if (!iso) return ""; const [y, m, d] = String(iso).slice(0, 10).split("-"); return `${+m}/${+d}/${y}`; };
  const getJson = (u) => fetch(u, { credentials: "same-origin" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  document.head.append(Object.assign(document.createElement("style"), { textContent: ".bd-full > .sheet { padding: 0; margin: 0; border: 0; box-shadow: none; background: none; max-width: none; }" }));
  const TABS = [
    { slug: "chestnut", name: "Chestnut", re: /chestnut/i, words: /chestnut|hinsdale medical/i },
    { slug: "main", name: "Main", re: /\bmain\b/i, words: /5100 main|main st/i },
    { slug: "chicago", name: "Chicago (planned)", owned: "Chicago", re: /\bchicago\b/i, words: /211 w|chicago ave/i, planned: true },
  ];
  const ownedId = (t, P) => ((P && (P.order || Object.keys(P.properties))) || []).find((id) => P.properties[id] && P.properties[id].status === "active" && t.re.test(P.properties[id].name));
  function relabel(t, owned) {
    if (!t.owned) return;
    t.name = owned ? t.owned : `${t.owned} (planned)`;
    const a = document.querySelector(`#tabs a[data-slug="${t.slug}"]`); if (a) a.textContent = window.BSLayout ? window.BSLayout.nameOf(t.slug, t.name) : t.name;
  }

  let seq = 0;
  async function render(slug, root, keep) {
    const t = TABS.find((x) => x.slug === slug), mine = ++seq, y = window.scrollY;
    const page = (...kids) => h("article", { class: "sheet dash ws" }, h("h2", {}, t.name), ...kids);
    if (!keep) root.replaceChildren(page(h("p", { class: "lede" }, "Loading…")));
    const after = () => (location.hash === `#${slug}` ? render(slug, root, true) : null);
    try {
      const [{ M, Y1, ctx }, docs, notes] = await Promise.all([window.BSWealthModel.snapshot(true), getJson("/api/docs"), getJson("/api/notes")]);
      if (!ctx.props) throw new Error("Couldn't load the property data. Refresh the page to try again.");
      if (mine !== seq || location.hash !== `#${slug}`) return; // another tab was opened meanwhile
      const T = window.BSBalance.compute(M), id = ownedId(t, ctx.props), pv = id && M.props.find((p) => p.id === id);
      relabel(t, !!id);
      const b = id ? ctx.props.properties[id].building || {} : {};
      const s = page(h("p", { class: "lede" }, id ? [...[ctx.props.properties[id].name, b.address].filter((x) => x && x !== t.name), "Everything on file for this building."].join(". ") : "Not owned yet. Everything here is a plan and isn't counted in today's net worth."));
      root.replaceChildren(s);
      if (pv && !pv.gross && !pv.opex && !(pv.bank && pv.bank.any)) s.append(h("ul", { class: "ov-warn" }, h("li", {}, "No rent or expenses are on file for this building, so its income, coverage and returns show as zero. Enter them (or pro forma figures) under Building, below.")));
      const E = pv && window.BSWealthModel.estimateFor(M, pv, Y1);
      if (pv && !E && pv.src === "actual" && pv.bank && pv.bank.open.n) s.append(h("ul", { class: "ov-warn" }, h("li", {}, window.BSPropX.openText(pv.bank))));
      if (pv) s.append(window.BSWealthModel.propertyCard(M, pv, Y1));
      if (pv && pv.bank && pv.bank.any) s.append(window.BSPropX.bankSection(ctx.props.properties[id], pv, window.BSProps.catType, E, id, after));
      const key = id && `sys:prop:${id}`;
      const plan = window.BSDeals.embed({ root, M, T, after, full: !id, pick: (d) => (id ? d.assetKey === key : d.kind === "purchase" && t.re.test(d.name)) });
      if (plan) s.append(plan);
      else if (!id) { window.BSDeals.useContext(root, M, T, after); s.append(h("p", {}, "No planned purchase is on file for this building. Import a prepared file, or add the purchase on the ", h("a", { href: "#deals", class: "dark-link" }, "Planned Deals"), " tab with Chicago in its name."), window.BSDeals.importButton()); }
      if (id) s.append(window.BSDeals.pageFacts(id, root, after));

      const watch = ((notes && notes.watch) || []).filter((x) => t.words.test(`${x.title} ${x.body || ""}`));
      if (watch.length) s.append(section("Watch items"), h("ul", { class: "jason" }, watch.map((x) => h("li", {}, h("strong", {}, x.title), x.body ? ` ${x.body}` : ""))));
      const files = ((docs && docs.docs) || []).filter((d) => t.words.test(`${d.label} ${d.filename} ${d.notes || ""}`));
      s.append(section("Documents", "Files in Documents that name this building."), files.length ? h("ul", { class: "jason" }, files.map((d) => h("li", {}, h("a", { href: `/api/docs?dl=${encodeURIComponent(d.id)}`, class: "dark-link", target: "_blank", rel: "noopener" }, d.label), ` ${d.category}${d.docDate ? `, ${fmtDate(d.docDate)}` : ""}`))) : h("p", { class: "note" }, "None yet. ", h("a", { href: "#documents", class: "dark-link" }, "Add one"), "."));
      if (id) { const box = h("div", { class: "bd-full" }); s.append(section("Tenants, leases, loans and ledger"), box); window.BSProps.drawOne(box, id, after); }
      if (keep) window.scrollTo({ top: y });
    } catch (e) { if (e.message !== "signed out" && mine === seq) { console.error(e); root.replaceChildren(page(h("p", { class: "lede" }, e.message))); } }
  }

  // The building's own tab, or null for one that is only on the Properties tab.
  const slugFor = (id, P) => (TABS.find((t) => ownedId(t, P) === id) || {}).slug || null;
  window.BSBuildings = { tabs: TABS, render, slugFor };
  // The planned label drops off by itself once the building is owned.
  const wait = setInterval(() => { if (!document.querySelector("#tabs a")) return; clearInterval(wait); if (window.BSProps) window.BSProps.load().then((P) => TABS.forEach((t) => relabel(t, !!ownedId(t, P)))).catch(() => {}); }, 400);
})();
