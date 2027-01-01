// Inputs (every assumption in one place), Tax Plan (the full-year tax engine) and Valuation (cap-rate calculator
// with a live market search). Shared assumptions live in /api/inputs; building values and mortgages in
// /api/properties; loans and Fed Funds spreads in /api/loans; Plaid connections in /api/plaid.
(function () {
  if (!document.querySelector('link[href="/inputs.css"]')) document.head.append(Object.assign(document.createElement("link"), { rel: "stylesheet", href: "/inputs.css" }));
  const usd = (n, d = 0) => n == null || !isFinite(n) ? "—" : (n < 0 ? "−" : "") + "$" + Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
  const pct = (n, d = 1) => n == null || !isFinite(n) ? "—" : (n < 0 ? "−" : "") + Math.abs(n).toFixed(d) + "%";
  const fmtDate = (iso) => { if (!iso) return "—"; const [y, m, d] = String(iso).slice(0, 10).split("-"); return `${+m}/${+d}/${y}`; };
  const fmtWhen = (iso) => iso ? new Date(iso).toLocaleString("en-US", { month: "numeric", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }) : "";
  const who = (e) => String(e || "").replace(/@.*/, "").replace(/^mrice$/, "Matt").replace(/^jen$/, "Jen");
  const sum = (a, f = (x) => x) => a.reduce((s, x) => s + (f(x) || 0), 0);
  const num = (v) => (v === "" || v == null ? null : Number.isFinite(Number(v)) ? Number(v) : null);

  const h = (tag, attrs = {}, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === "class") n.className = v;
      else if (k === "value") n.value = v;
      else if (k === "checked") n.checked = !!v;
      else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v === true ? "" : v);
    }
    for (const k of kids.flat(Infinity)) if (k != null && k !== false) n.append(k.nodeType ? k : document.createTextNode(String(k)));
    return n;
  };
  const sheet = (title, lede) => h("article", { class: "sheet dash ws inp" }, h("h2", {}, title), lede ? h("p", { class: "lede" }, lede) : null);
  const section = (title, note) => h("div", { class: "dash-sec" }, h("h3", {}, title), note ? h("p", { class: "note" }, note) : null);
  const kpis = (items) => h("div", { class: "kpis" }, items.map((k) => h("div", { class: "kpi" + (k.lead ? " kpi--lead" : "") },
    h("div", { class: "kpi-label" }, k.label), h("div", { class: "kpi-value" + (String(k.value).startsWith("−") ? " neg" : "") }, k.value), k.sub ? h("div", { class: "kpi-sub" }, k.sub) : null)));
  function table(cols, rows, foot) {
    const t = h("table", { class: "grid dgrid" });
    t.append(h("thead", {}, h("tr", {}, cols.map((c) => h("th", { class: c.num ? "num" : null }, c.label)))));
    t.append(h("tbody", {}, rows.map((r) => h("tr", { class: r._class || null }, cols.map((c) => { const v = c.get(r), raw = c.raw ? c.raw(r) : null; return h("td", { class: [c.num ? "num" : "", raw != null && raw < 0 ? "neg" : ""].filter(Boolean).join(" ") || null }, v); })))));
    if (foot) t.append(h("tfoot", {}, h("tr", {}, cols.map((c) => h("td", { class: c.num ? "num" : null }, foot[c.key] ?? "")))));
    return h("div", { class: "sheet-scroll", tabindex: "0" }, t);
  }
  const toast = (el, msg, kind = "ok") => { const t = h("div", { class: `ws-toast ${kind}`, role: "status" }, msg); el.prepend(t); setTimeout(() => t.remove(), kind === "err" ? 7000 : 2500); };
  async function api(url, body) {
    const r = await fetch(url, body ? { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : { credentials: "same-origin" });
    if (r.status === 401) { location.replace("/"); throw new Error("signed out"); }
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(d.error || "Something went wrong. Try again."); e.data = d.data; throw e; }
    return d;
  }
  // form helpers
  const field = (label, input, hint) => h("label", { class: "tax-field" }, h("span", {}, label), input, hint ? h("small", {}, hint) : null);
  const numIn = (v, step = "any", attrs = {}) => h("input", { type: "number", step, value: v ?? "", ...attrs });
  const txtIn = (v, attrs = {}) => h("input", { type: "text", value: v ?? "", ...attrs });
  const dateIn = (v) => h("input", { type: "date", value: v ?? "" });
  const check = (label, v) => { const i = h("input", { type: "checkbox", checked: !!v }); return { el: h("label", { class: "tax-field tax-check" }, i, h("span", {}, label)), i }; };
  const sel = (opts, v) => h("select", { class: "ws-select" }, opts.map(([k, l]) => { const o = h("option", { value: k }, l); if (String(k) === String(v ?? "")) o.selected = true; return o; }));

  /* ---------- state ---------- */
  let S = null; // { inputs, params, baseParams }
  let loadP = null;
  function load(force) {
    if (!loadP || force) loadP = api("/api/inputs").then((d) => { S = d; pushDashTax(); return d; });
    return loadP;
  }
  const save = (op, extra) => api("/api/inputs", { version: S.inputs.version, op, ...extra }).then((d) => { S = d; pushDashTax(); window.dispatchEvent(new CustomEvent("bs:data-changed", { detail: ["inputs"] })); return d; });
  // Quick marginal rates shared with the Schwab Accounts and Income tabs.
  function pushDashTax() {
    const t = S && S.inputs.tax; if (!t || !window.BSDash || !window.BSDash.setTax) return;
    window.BSDash.setTax({ ord: t.marginalOrdinary, qual: t.marginalQualified, state: t.stateRate, roc: t.rocPct, niit: t.niit, dedInt: t.deductMarginInterest });
  }
  let dashSaveTimer = null;
  function saveDashTax(ta) {
    if (!S) return;
    clearTimeout(dashSaveTimer);
    dashSaveTimer = setTimeout(() => save("tax", { tax: { marginalOrdinary: ta.ord, marginalQualified: ta.qual, stateRate: ta.state, rocPct: ta.roc, niit: ta.niit, deductMarginInterest: ta.dedInt } }).catch(() => {}), 1200);
  }
  load().catch(() => {}); // the Overview waits for this, so its accounts and tax rates are in the first drawing

  const propsData = () => (window.BSProps ? window.BSProps.load(true) : api("/api/properties"));

  /* ======================= INPUTS ======================= */
  let propSel = null, inpSeq = 0;
  const NAV = ["Still needed", "Accounts", "Properties", "Loans & rates", "Taxes", "Tax law", "Forecast", "Change log"];
  const onInputs = () => /^#inputs\b/.test(location.hash || "");
  const link = (label, onclick, cls = "link-button dark") => h("button", { type: "button", class: cls, onclick }, label);
  const goTo = (label, hash) => h("a", { href: hash, class: "dark-link" }, label);
  // What the site is using right now, worked out the same way every other tab does it: the balance sheet, each building's
  // year, every loan and the Tax Plan. Nothing here is stored; a figure is always changed where it lives.
  async function siteNow() {
    const { M, Y1, ctx } = await window.BSWealthModel.snapshot(true);
    if (!ctx.balance || !ctx.props) throw new Error("The balance sheet or the buildings didn't load.");
    const T = window.BSBalance.compute(M), figures = await window.BSWealthModel.yearFigures(S.inputs.tax.year || S.params.year).catch(() => ({}));
    const X = await api(`/api/inputs?view=tax&annualize=1&buildings=${encodeURIComponent(JSON.stringify(figures))}`).catch(() => null);
    return { M, Y1, T, X, B: ctx.balance, D: ctx.props, L: ctx.loans };
  }
  async function renderInputs(root) {
    const mine = ++inpSeq, redraw = root.firstChild && root.firstChild.dataset && root.firstChild.dataset.page === "inputs";
    if (!redraw) root.replaceChildren(sheet("Inputs", "Loading…")); // after a save the page stays put until the new one is ready
    let D, L, N = null;
    try {
      [, N] = await Promise.all([load(true), siteNow().catch((e) => { if (e.message === "signed out") throw e; console.error("inputs", e); return null; })]);
      if (N) ({ D, L } = N); else [D, L] = await Promise.all([propsData(), api("/api/loans").catch(() => null)]);
    } catch (e) { if (mine === inpSeq) root.replaceChildren(sheet("Inputs", e.message)); return; }
    if (mine !== inpSeq || !onInputs()) return;
    const I = S.inputs, log = changeLog(I, N);
    const s = sheet("Inputs", "Every assumption the site uses, in one place: accounts, property values and loans, rents and expenses, depreciation, interest rates and tax rules. Changes save for both of you and show up on every tab. * means estimated or assumed: nobody has confirmed it.");
    s.dataset.page = "inputs";
    s.append(h("p", { class: "note" }, log.length ? `Last change by ${who(log[0].by)}, ${fmtWhen(log[0].at)}.` : ""));
    if (!N) s.append(h("p", { class: "ov-warn", style: "padding:0.6rem 1rem" }, "Some of the site's live figures didn't load, so this page shows only what was typed here. Refresh to try again."));
    const jump = (t) => { const el = s.querySelector(`[data-sec="${t}"]`); if (el) { if (el.tagName === "DETAILS") el.open = true; el.scrollIntoView({ behavior: "smooth" }); } };
    s.append(h("div", { class: "periodbar inp-nav" }, NAV.filter((t) => N || (t !== "Still needed" && t !== "Forecast")).map((t) => h("a", { class: "pb", href: `#inputs`, onclick: (e) => { e.preventDefault(); jump(t); } }, t))));
    const parts = [N && neededSection(root, I, N, jump), accountsSection(root, I, N), await propertiesSection(root, D, I, L, N), loansSection(root, L, D, N), taxSection(root, I, N), paramsSection(root), N && forecastSection(N)];
    if (mine !== inpSeq || !onInputs()) return;
    parts.forEach((x) => x && s.append(x));
    s.append(h("details", { class: "lots", "data-sec": "Change log" }, h("summary", {}, `Change log (${log.length})`),
      table([{ label: "When", get: (r) => fmtWhen(r.at) }, { label: "Who", get: (r) => who(r.by) }, { label: "Where", get: (r) => r.where }, { label: "Change", get: (r) => r.change }], log)));
    const said = redraw && root.querySelector(".ws-toast.ok"); // keep "Saved." on screen through the redraw
    if (said) s.prepend(said);
    root.replaceChildren(s);
  }
  // Changes saved here, on the balance sheet and on each building, newest first.
  function changeLog(I, N) {
    const out = (I.log || []).map((r) => ({ ...r, where: "Inputs" }));
    if (N) {
      out.push(...(N.B.balance.log || []).map((r) => ({ ...r, where: "Balance sheet" })));
      for (const p of Object.values(N.D.properties)) out.push(...(p.log || []).filter((r) => !/Inputs page|Inputs seed|Valuation tab|Tax details from a file|on the Overview|balance sheet/.test(r.change || "")).map((r) => ({ ...r, where: p.name })));
    }
    return out.filter((r) => r.at).sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, 200);
  }
  // Saves one change to the balance sheet, where accounts and loans live.
  async function saveBalance(root, body, msg) {
    try {
      await api("/api/balance", { ...body, version: window.BSBalance.data.balance.version });
      window.dispatchEvent(new CustomEvent("bs:data-changed", { detail: ["inputs"] }));
      toast(root.firstChild, msg); renderInputs(root);
    } catch (e) { if (e.data) window.BSBalance.load(true).catch(() => {}); toast(root.firstChild, e.message, "err"); }
  }
  const noRate = (r) => !(r.rate > 0) && r.value > 0 && r.type !== "cc"; // a card paid off each month costs no interest

  /* ----- still needed ----- */
  function neededSection(root, I, N, jump) {
    const { M, T, B, D, X } = N, out = [], add = (text, label, go) => out.push(h("li", {}, text, " ", typeof go === "string" ? goTo(label, go) : link(label, go)));
    B.items.filter((i) => i.needsLogin).forEach((i) => add(`${i.institution}'s bank sign-in has expired, so its figures have stopped updating.`, "Fix it", () => jump("Accounts")));
    T.liabs.filter(noRate).forEach((r) => add(`${r.name} (${usd(r.value)}) has no interest rate, so it counts as 0%* everywhere.`, "Enter the rate", () => jump("Loans & rates")));
    const ready = B.plaid.filter((a) => !a.row && !a.dismissed).length;
    if (ready) add(`${ready} connected account${ready === 1 ? " isn't" : "s aren't"} on the balance sheet, so net worth leaves ${ready === 1 ? "it" : "them"} out.`, "Add or dismiss", () => jump("Accounts"));
    if (!I.taxConfirmedAt) add(`Nobody has confirmed the tax profile. The Tax Plan uses ${I.tax.filingStatus === "mfj" ? "married filing jointly" : "single"}*, and Jen ${I.tax.reps ? "qualifying" : "not qualifying"} as a real estate professional*.`, "Check and save it", () => jump("Taxes"));
    const open = (pid) => () => { propSel = pid; renderInputs(root).then(() => { const el = root.querySelector('[data-sec="Properties"]'); if (el) el.scrollIntoView({ behavior: "smooth" }); }); };
    for (const pv of M.props) {
      const dep = depOf(I, D, pv.id), miss = [];
      if (!pv.value) miss.push("a value");
      if (!dep.cost) miss.push("a purchase price or cost basis (no depreciation is taken without one)");
      else { if (!dep.from) miss.push("the date it was placed in service"); if (dep.schedule && !dep.landKnown) miss.push("the land cost (it lowers the gain when sold)"); }
      if (miss.length) add(`${pv.name} needs ${miss.join(", ")}.`, "Enter it", open(pv.id));
      const E = window.BSWealthModel.cardFigures(M, pv, N.Y1).E, est = E ? E.notes.filter((n) => !n.own).length : 0;
      if (est) add(`${pv.name} has ${est} estimated figure${est === 1 ? "" : "s"}* in its rent, expenses or loan.`, "See what was assumed", window.BSProps.href(pv.id));
      else if (!E && pv.src === "proforma") add(`${pv.name}'s rent and expenses are the pro forma*, not the last 12 months.`, `Open ${pv.name}`, window.BSProps.href(pv.id));
    }
    for (const x of M.homes) {
      const pi = I.properties[x.id] || {}, miss = [];
      if (!((pi.expenses || {}).propertyTax > 0)) miss.push("its property tax (deductible on the Tax Plan)");
      if (!((pi.depreciation || {}).costBasis > 0 || x.b.purchasePrice > 0)) miss.push("its cost basis");
      if (miss.length) add(`${x.name} needs ${miss.join(" and ")}.`, "Enter it", open(x.id));
    }
    if (X && X.income.cashDiv > 0 && !I.tax.rocPct && !I.tax.cashDivQualifiedPct) add("All of the portfolio's cash dividends are taxed as ordinary income*. The 1099 will say what share is qualified or return of capital.", "Set the shares", () => jump("Taxes"));
    if (!I.tax.birthYear && T.assets.some((a) => a.typeInfo.group === "Retirement")) add("Jen's birth year isn't on file, so the Tax Plan can't say when IRA withdrawals must start.", "Enter it", () => jump("Taxes"));
    const wrap = h("div", { "data-sec": "Still needed" }, section("Still needed", out.length ? "Figures the site is missing or is assuming. Each one drops off this list once it's entered." : null));
    wrap.append(out.length ? h("ul", { class: "ov-warn" }, out) : h("p", { class: "note" }, "Nothing. Every figure below has been entered or comes from a connected account."));
    return wrap;
  }

  /* ----- accounts + Plaid ----- */
  const nextTo = (input, btn) => h("span", { class: "inp-edit" }, input, btn);
  function accountsSection(root, I, N) {
    const wrap = h("div", { "data-sec": "Accounts" });
    if (!N) { wrap.append(section("Accounts", "The accounts on the balance sheet couldn't be loaded.")); wrap.append(plaidPanel(root, I)); return wrap; }
    const { M, T, B, D } = N, today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Chicago" });
    wrap.append(section("Accounts", "Every account on the Overview's balance sheet, with where its value comes from. Connected accounts update by themselves; the ones entered by hand can be changed here. The Tax Plan taxes what an account pays out, not its balance, and IRA withdrawals are entered under Taxes."));
    const feeds = {}; // bank account -> the building whose rent and expenses it supplies
    for (const p of Object.values(D.properties)) if (p.status === "active") (p.accounts || []).forEach((id) => { (feeds[id] = feeds[id] || []).push(p.name); });
    const feedText = (id) => (feeds[id] ? `Feeds ${feeds[id].join(" and ")}'s rent and expenses` : null);
    const income = Object.fromEntries((M.income.accounts || []).concat(M.income.sheltered).map((p) => [p.id, p]));
    const incomeOf = (r) => {
      const mask = String((r.plaidAcct || r.vistaAcct || {}).mask || "");
      if (r.key === "sys:portfolio" || /965$/.test(mask)) return income.portfolio;
      return income[`acct:${r.plaidAccountId}`] || income[`acct:${r.key}`] || Object.values(income).find((p) => p.id !== "portfolio" && p.name === r.name);
    };
    const rows = T.assets.filter((r) => !r.key.startsWith("sys:prop:"));
    const valueCell = (r) => {
      const typed = (r.key.startsWith("m:") || r.key.startsWith("sys:acct:")) && !r.plaidAccountId && !r.vistaAccountId;
      if (!typed) return usd(r.value);
      const v = numIn(r.value, "0.01", { "aria-label": `Value of ${r.name}` });
      return nextTo(v, link("Save", async () => {
        if (num(v.value) == null) return toast(root.firstChild, "Enter a value.", "err");
        if (r.key.startsWith("m:")) return saveBalance(root, { op: "update", key: r.key, patch: { value: v.value, asOf: today } }, "Saved.");
        try { await save("account", { account: { ...I.accounts.find((a) => `sys:acct:${a.id}` === r.key), value: v.value, asOf: today } }); toast(root.firstChild, "Saved."); renderInputs(root); } catch (e) { toast(root.firstChild, e.message, "err"); }
      }));
    };
    if (rows.length) wrap.append(table([
      { key: "n", label: "Account", get: (r) => h("strong", {}, r.name) }, { label: "Type", get: (r) => r.typeInfo.label },
      { key: "v", label: "Value", num: 1, get: valueCell },
      { label: "Pays a year", num: 1, get: (r) => { const p = incomeOf(r); return p && p.amount ? h("span", { title: `From ${p.basis}` }, usd(p.amount) + (p.est ? "*" : "")) : "—"; } },
      { label: "Where the value comes from", get: (r) => h("span", { class: "muted small" }, [r.basis, feedText(r.plaidAccountId)].filter(Boolean).join(". ")) },
    ], rows, { n: "Total", v: usd(sum(rows, (r) => r.value)) }));
    else wrap.append(h("p", { class: "note" }, "No accounts are on the balance sheet yet."));
    const notes = [`Buildings are listed under Properties. Names, types and links are changed on the `, goTo("Overview", "#overview"), "."];
    if (rows.some((r) => (incomeOf(r) || {}).est)) notes.push(` * Where the site has no yield on file, it assumes ${M.asm.otherYield}% (set on the `, goTo("Cash Flow tab", "#cashflow"), ").");
    wrap.append(h("p", { class: "note" }, notes));

    // connected, but not on the balance sheet
    const ready = B.plaid.filter((a) => !a.row && !a.dismissed), label = (id) => { for (const g of B.groups) for (const [t, l] of g.t) if (t === id) return l; return ""; };
    if (ready.length) wrap.append(h("h4", { class: "inc-head" }, `Connected, but not counted yet (${ready.length})`), table([
      { label: "Account", get: (a) => h("strong", {}, `${a.institution} ${a.shortName || a.name} …${a.mask || ""}`) },
      { label: "Would be added as", get: (a) => `${a.suggestedSide === "liability" ? "Liability" : "Asset"}, ${label(a.suggestedType)}` },
      { label: "Balance", num: 1, get: (a) => usd(a.current) },
      { label: "", get: (a) => { const twin = ((B.pairReady || {}).plaid || {})[a.id], t = twin && T.assets.find((x) => x.key === twin); return h("span", { class: "muted small" }, [t ? `Already on the balance sheet as ${t.name}` : null, feedText(a.id)].filter(Boolean).join(". ")); } },
      { label: "", get: (a) => {
        const twin = ((B.pairReady || {}).plaid || {})[a.id], t = twin && T.assets.find((x) => x.key === twin);
        return h("span", { class: "inp-edit" }, t ? link("Link the two", () => saveBalance(root, { op: "tag", key: twin, plaidAccountId: a.id }, "Linked."))
          : link("Add", () => saveBalance(root, { op: "add", row: { side: a.suggestedSide, type: a.suggestedType, plaidAccountId: a.id } }, "Added to the balance sheet.")),
        link("Leave out", () => saveBalance(root, { op: "dismiss", plaidAccountId: a.id }, "Left off the balance sheet."))); } },
    ], ready));

    // add by hand: goes on the balance sheet, the one list of accounts
    const type = h("select", { class: "ws-select" }, B.groups.filter((g) => g.side === "asset").map((g) => [g, g.t.filter(([t]) => !B.propertyTypes.includes(t))]).filter(([, t]) => t.length).map(([g, t]) => h("optgroup", { label: g.g }, t.map(([id, l]) => h("option", { value: id }, l)))));
    const nm = txtIn("", { placeholder: "e.g. Fidelity 401(k)" }), v = numIn(null, "0.01"), d = dateIn(today);
    wrap.append(h("details", { class: "ws-add" }, h("summary", {}, "Add an account by hand"), h("div", { class: "tax-form" }, field("Name", nm), field("Type", type), field("Value $", v), field("As of", d)),
      h("div", { class: "toolbar" }, h("button", { class: "btn-small", type: "button", onclick: () => saveBalance(root, { op: "add", row: { side: "asset", type: type.value, name: nm.value, value: v.value, asOf: d.value } }, "Added to the balance sheet.") }, "Add"),
        h("span", { class: "note inline" }, "For an account a bank can share, connect it below instead so it stays current."))));
    wrap.append(plaidPanel(root, I));
    return wrap;
  }
  function plaidPanel(root, I) {
    const title = "Connections (Plaid)";
    const box = h("div", { class: "ws-add" }, h("h3", {}, title), h("p", { class: "note" }, "Loading…"));
    api("/api/plaid").then((P) => {
      const kids = [h("h3", {}, title)];
      if (!P.configured) {
        kids.push(h("p", { class: "note" }, "Plaid is built in but not switched on: add PLAID_SECRET (the same value vistarandall uses) to this site's Vercel project. For Schwab and other banks that sign in through their own site, also set PLAID_REDIRECT_URI to https://bluesky.website/home and add that address to the allowed redirect URIs in the Plaid dashboard."));
        box.replaceChildren(...kids); return;
      }
      kids.push(h("p", { class: "note" }, `One button connects any bank, card, brokerage, retirement account or loan. The first sync brings in 24 months of transactions, which stay on the Transactions tab for good. Tag accounts to rows on the Overview's balance sheet and to properties on the Properties tab. Everything refreshes every morning.${P.env === "sandbox" ? " (Sandbox mode.)" : ""}`));
      if (P.archive) kids.push(h("p", { class: "note" }, `${P.archive.count.toLocaleString()} transactions stored${P.archive.syncedAt ? `, last sync ${fmtWhen(P.archive.syncedAt)}` : ""}. `, h("a", { href: "#transactions", class: "dark-link" }, "Open the Transactions tab")));
      P.items.forEach((it) => {
        const pill = it.needsLogin ? h("span", { class: "warn-text small" }, " · sign-in expired") : it.needsUpgrade ? h("span", { class: "warn-text small" }, " · connected before the single button: 90 days of history, one product") : it.error ? h("span", { class: "warn-text small" }, ` · ${it.error}`) : null;
        kids.push(h("h4", { class: "inc-head" }, `${it.institution}`,
          h("span", { class: "muted small" }, ` · ${(it.products || []).join(", ")} · ${it.transactions.toLocaleString()} transactions · refreshed ${fmtWhen(it.refreshedAt)}`), pill));
        if ((it.missing || []).length) kids.push(h("p", { class: "note" }, `Not shared by this connection: ${it.missing.join(", ")}. Reconnect to add ${it.missing.length === 1 ? "it" : "them"}.`));
        if ((it.notes || []).length) kids.push(h("p", { class: "note" }, `Last sync: ${it.notes.join("; ")}.`));
        kids.push(table([
          { label: "Account", get: (a) => `${a.name} …${a.mask || ""}` }, { label: "Type", get: (a) => `${a.type}${a.subtype ? " / " + a.subtype : ""}` },
          { label: "Balance", num: 1, get: (a) => usd(a.current, 2) }, { label: "Holdings", num: 1, get: (a) => (a.holdings ? a.holdings.length : "") },
          { label: "Loan detail", get: (a) => (a.liability ? `${a.liability.rate != null ? a.liability.rate + "%" : ""}${a.liability.nextDue ? ` · next due ${a.liability.nextDue}` : ""}` : "") },
        ], it.accounts || []));
        if (P.canManage) kids.push(h("div", { class: "toolbar" },
          it.needsLogin ? h("button", { class: "btn-small", type: "button", onclick: () => plaidLink(root, { itemId: it.itemId, mode: "update" }) }, "Fix the sign-in") : null,
          it.needsUpgrade || (it.missing || []).length ? h("button", { class: "btn-small", type: "button", onclick: () => plaidLink(root, { itemId: it.itemId }) }, "Reconnect for full access") : null,
          h("button", { class: "link-button danger", type: "button", onclick: async () => { if (!confirm(`Disconnect ${it.institution}? Its stored transactions stay on the Transactions tab.`)) return; try { await api("/api/plaid", { op: "remove", itemId: it.itemId }); renderInputs(root); } catch (e) { toast(root.firstChild, e.message, "err"); } } }, "Disconnect")));
      });
      const bar = h("div", { class: "toolbar" });
      if (P.canManage) bar.append(h("button", { class: "btn-small", type: "button", onclick: () => plaidLink(root, {}) }, "Connect an account"));
      const refresh = (live) => async (e) => {
        e.target.disabled = true; const t0 = e.target.textContent; e.target.textContent = "Refreshing…";
        try { const r = await api("/api/plaid", { op: "refresh", live }); toast(root.firstChild, live ? "Live balances and transactions refreshed." : "Transactions synced."); window.dispatchEvent(new CustomEvent("bs:data-changed", { detail: ["balance", "properties", "portfolio", "inputs"] })); renderInputs(root); }
        catch (err) { toast(root.firstChild, err.message, "err"); e.target.disabled = false; e.target.textContent = t0; }
      };
      if (P.items.length) bar.append(h("button", { class: "btn-small ghost", type: "button", onclick: refresh(false) }, "Sync transactions"), h("button", { class: "btn-small ghost", type: "button", title: "Asks each bank for this minute's balance (Plaid bills each live check)", onclick: refresh(true) }, "Refresh live balances"));
      if (!P.canManage) bar.append(h("span", { class: "note inline" }, "Matt and Jen connect and disconnect accounts."));
      kids.push(bar);
      box.replaceChildren(...kids);
    }).catch((e) => box.replaceChildren(h("h3", {}, title), h("p", { class: "note" }, e.message)));
    return box;
  }
  function loadPlaidScript() {
    return window.Plaid ? Promise.resolve() : new Promise((res, rej) => { const sc = h("script", { src: "https://cdn.plaid.com/link/v2/stable/link-initialize.js" }); sc.onload = res; sc.onerror = () => rej(new Error("Plaid Link didn't load.")); document.head.append(sc); });
  }
  // opts: {} new connection · { itemId } reconnect that institution for full access · { itemId, mode: "update" } fix its sign-in
  async function plaidLink(root, opts, oauth) {
    const say = (m, k) => toast((root && root.firstChild) || document.body, m, k);
    try {
      await loadPlaidScript();
      const tok = oauth ? JSON.parse(sessionStorage.getItem("bs-plaid-link") || "null") : await api("/api/plaid", { op: "linkToken", itemId: opts.itemId || null, mode: opts.mode || null });
      if (!tok) return;
      try { sessionStorage.setItem("bs-plaid-link", JSON.stringify(tok)); } catch {}
      const handler = window.Plaid.create({ token: tok.linkToken, receivedRedirectUri: oauth ? location.href : undefined,
        onSuccess: async (publicToken, meta) => {
          try {
            if (oauth) history.replaceState(null, "", "/home#inputs");
            say(tok.mode === "update" ? "Sign-in fixed. Syncing…" : "Connected. Bringing in up to 24 months of transactions; this can take a minute…");
            if (tok.mode === "update") await api("/api/plaid", { op: "refresh" });
            else {
              const r = await api("/api/plaid", { op: "exchange", publicToken, institution: meta.institution && meta.institution.name, institutionId: meta.institution && meta.institution.institution_id, replaceItemId: tok.replaceItemId });
              if (r.summary) say(r.summary.replaced ? `${r.summary.connected} reconnected; its history and tags carried over.` : `${r.summary.connected} connected: ${r.summary.accounts} account${r.summary.accounts === 1 ? "" : "s"}. Add them on the Overview's balance sheet.`);
            }
            try { sessionStorage.removeItem("bs-plaid-link"); } catch {}
            window.dispatchEvent(new CustomEvent("bs:data-changed", { detail: ["balance", "properties", "portfolio", "inputs"] }));
            // The first sync can take a while; only redraw if they're still on the Inputs tab.
            if (/^#inputs\b/.test(location.hash || "")) renderInputs(root && root.isConnected ? root : document.getElementById("report"));
          } catch (e) { say(e.message, "err"); }
        },
        onExit: (err) => { if (err) say(err.display_message || err.error_message || "Plaid closed.", "err"); } });
      handler.open();
    } catch (e) { say(e.message, "err"); }
  }
  // Returning from an OAuth bank (Schwab): resume Link.
  if (/[?&]oauth_state_id=/.test(location.search)) { location.hash = "#inputs"; setTimeout(() => plaidLink(document.getElementById("report"), {}, true), 1200); }

  /* ----- properties ----- */
  // A building's tax basis as the Tax Plan reads it: typed here, else from the building's own record.
  function depOf(I, D, pid) {
    const b = D.properties[pid].building || {}, d = (I.properties[pid] || {}).depreciation || {}, all = d.schedule || [], sch = all.some((a) => !a.improvement) ? all.filter((a) => !a.improvement || a.placedInService) : []; // improvements alone sit on top of the cost basis
    const costBasis = d.costBasis || (b.purchasePrice > 0 ? b.purchasePrice + (b.improvements || 0) : 0), dates = sch.map((a) => a.placedInService);
    const landTyped = d.land != null || (sch.length > 0 && costBasis > 0);
    return sch.length ? { schedule: true, lines: sch.length, est: sch.some((a) => a.estimated), cost: sum(sch, (a) => a.cost) + (d.land ?? costBasis * (d.landPct ?? 20) / 100), from: dates.every(Boolean) ? dates.slice().sort()[0] : null, landKnown: landTyped, landPct: d.landPct ?? 20 }
      : { schedule: false, cost: costBasis, from: d.placedInService || b.placedInService || b.purchaseDate || null, landKnown: ![null, 20].includes(d.landPct ?? b.landPct ?? null), landPct: d.landPct ?? b.landPct ?? 20 };
  }
  // The year of expenses behind a building's figures, by category, with what was estimated marked.
  function expenseLines(pv, E) {
    const by = {};
    if (pv.src === "proforma" && !E) return by;
    for (const x of ((pv.bank && pv.bank.rows) || []).concat(E ? E.rows : [])) if (!x.income && !x.capital) { const o = (by[x.category] = by[x.category] || { amount: 0, est: false }); o.amount += x.amount; o.est = o.est || !!x.est; }
    return by;
  }
  // What every tab is using for this building today, and where each figure comes from.
  function inUse(I, N, pid) {
    const { M, Y1, X, D } = N, p = D.properties[pid], home = M.homes.find((x) => x.id === pid), pv = M.props.find((x) => x.id === pid);
    const rows = [], add = (l, v, from, sub) => rows.push({ l, v, from, _class: sub ? "inp-sub" : null });
    const debts = M.debts.filter((d) => d.secures === pid);
    const loans = () => debts.forEach((d) => { add(d.name, usd(d.balance), d.source); add("Interest rate", d.rate > 0 ? pct(d.rate, 2) : "0%*", d.rate > 0 ? (d.kind === "amortizing" ? "Principal and interest" : d.estYears ? `No payment terms on file: assumed to pay off over ${d.estYears} years*` : "No payment terms on file: assumed interest only*") : "Not on file. Enter it under Loans & rates", true); });
    if (home) {
      const pi = I.properties[pid] || {}, hx = X && X.homes.find((x) => x.id === pid), cost = (pi.depreciation || {}).costBasis || home.b.purchasePrice;
      add("Value", usd(home.value), home.valueBasis); loans();
      add("Property tax", (pi.expenses || {}).propertyTax > 0 ? usd(pi.expenses.propertyTax) : "not on file", "Entered below");
      add("Cost basis", cost ? usd(cost) : "not on file", "Entered below; used only if it's sold");
      if (hx) add("Interest deducted this year", usd(hx.interest), hx.loanSrc === "none" ? "Tax Plan: none, because no mortgage with a rate is tied to the home" : `Tax Plan, from ${hx.loanSrc}`);
      return { rows, by: {} };
    }
    if (!pv) return null;
    const F = window.BSWealthModel.cardFigures(M, pv, Y1), E = F.E, by = expenseLines(pv, E), dep = depOf(I, D, pid), tx = X && X.rentals.find((x) => x.id === pid);
    const from = E ? (E.current ? "Current annual rent and last 12 months of costs, from the building's tab" : "Last 12 months from the bank, with gaps filled") : pv.src === "proforma" ? "Pro forma*" : pv.unconfirmed ? "Last 12 months from the bank, not confirmed*" : "Last 12 months in the ledger";
    add("Value", pv.value ? usd(pv.value) : "not on file", pv.value ? pv.valueBasis : "Enter one below");
    add(pv.src === "proforma" && !E ? "Rent, after vacancy" : "Rent collected", usd(F.pv2.gross) + F.S.rent, from);
    add("Operating expenses", usd(F.pv2.opex) + F.S.opex, from);
    Object.entries(by).sort((a, b) => b[1].amount - a[1].amount).forEach(([c, o]) => add(c, usd(o.amount) + (o.est ? "*" : ""), o.est ? "Includes an estimate" : "Bank and ledger", true));
    add("Net operating income", usd(F.pv2.noi) + F.S.noi, "Rent less operating expenses");
    if (pv.value && F.pv2.noi > 0) add("Cap rate", pct((F.pv2.noi / pv.value) * 100, 2) + F.S.noi, pv.valueBasis.startsWith("NOI") ? "Market rate, entered below" : "Net operating income ÷ the value above");
    loans();
    const share = (I.properties[pid] || {}).interestInvestmentPct || 0;
    if (debts.length) add("Interest traced to investments", pct(share), share ? "Counts as investment interest (Form 4952)" : "All of it is a rental expense", true);
    add("Cost basis", dep.cost ? usd(dep.cost) + (dep.est || !dep.landKnown ? "*" : "") : "not on file", dep.schedule ? `${dep.lines}-line depreciation schedule${dep.landKnown ? "" : "; land cost not on file"}` : dep.cost ? `Purchase price; land taken as ${dep.landPct}%${dep.landKnown ? "" : "*"}` : "Enter it below");
    add("In service since", dep.from ? fmtDate(dep.from) : "not on file", dep.from ? "" : "Enter it below");
    if (tx) { add("Depreciation this year", usd(tx.dep.federal) + (dep.est ? "*" : ""), "Tax Plan"); if (tx.src === "rent roll") add("Rent on the Tax Plan", usd(tx.rent), "The rent roll below, which it uses in place of the bank's year"); }
    return { rows, by, pv, F };
  }
  // Rent roll rows from the tenants and leases on the building's own tab.
  function tenantRows(p) {
    const ls = p.leases || [], d = new Date().toLocaleDateString("en-CA", { timeZone: "America/Chicago" });
    return (p.tenants || []).filter((t) => t.status === "active").map((t) => { const l = window.BSPropX.tenantLease({ leases: ls }, t, d), r = l && window.BSPropX.leaseRentOn(l, d); return { tenant: t.name, unit: t.suite || (l && l.suite) || "", rent: r != null ? r : t.expected || 0, sqft: l && l.sf, leaseEnd: l && l.expiration }; }).filter((x) => x.rent > 0);
  }
  async function propertiesSection(root, D, I, L, N) {
    const wrap = h("div", { "data-sec": "Properties" });
    wrap.append(section("Properties", "Pick a building. First comes what every tab uses for it today and where each figure comes from; below that, the boxes to change it."));
    const ids = (D.order || Object.keys(D.properties)).filter((id) => D.properties[id].status === "active");
    if (!ids.length) { wrap.append(h("p", { class: "note" }, "No active properties.")); return wrap; }
    if (!propSel || !ids.includes(propSel)) propSel = ids[0];
    wrap.append(h("div", { class: "periodbar" }, ids.map((id) => h("button", { type: "button", class: "pb" + (id === propSel ? " on" : ""), onclick: () => { propSel = id; renderInputs(root); } }, D.properties[id].name))));
    const now = N ? inUse(I, N, propSel) : null, by = (now && now.by) || {};
    if (now) wrap.append(h("h4", { class: "inc-head" }, `In use today: ${D.properties[propSel].name}`), table([{ label: "Figure", get: (x) => x.l }, { label: "Amount", num: 1, get: (x) => x.v }, { label: "Where it comes from", get: (x) => h("span", { class: "muted small" }, x.from || "") }], now.rows),
      now.pv ? h("p", { class: "note" }, "Months, tenants and each estimate are on ", goTo(`${D.properties[propSel].name}'s own page`, window.BSProps.href(propSel)), ". Boxes left blank below keep using the figures above.") : null);
    const pid = propSel, p = D.properties[pid], b = p.building || {}, pi = JSON.parse(JSON.stringify(I.properties[pid] || {}));
    pi.rentRoll = pi.rentRoll || []; pi.expenses = pi.expenses || {}; pi.vacancyPct = pi.vacancyPct ?? b.vacancyPct;
    // Not entered here yet: start from the building's own record.
    pi.depreciation = pi.depreciation || { costBasis: b.purchasePrice > 0 ? b.purchasePrice + (b.improvements || 0) : null, landPct: b.landPct, placedInService: b.placedInService || b.purchaseDate, life: b.propertyType === "commercial" || b.propertyType === "mixed" ? 39 : 27.5, costSeg: {} }; pi.depreciation.costSeg = pi.depreciation.costSeg || {}; pi.sale = pi.sale || {};
    const adminLoan = L && L.loans.find((l) => (l.status || "open") === "open" && l.secures === pid && l.kind !== "margin");

    // value
    const vMethod = sel([["entered", "Entered value"], ["cap", "NOI ÷ cap rate"]], b.valuationMethod || "entered");
    const vVal = numIn(b.currentValue, "1000"), vCap = numIn(b.capRate, "0.05", now && now.pv && now.pv.value && now.F.pv2.noi > 0 ? { placeholder: `${((now.F.pv2.noi / now.pv.value) * 100).toFixed(2)} on today's value` } : {}), vAddr = txtIn(b.address, { placeholder: "Street, city" }), vUnits = numIn(b.units, "1"), vSf = numIn(b.squareFeet, "1");
    wrap.append(h("h4", { class: "inc-head" }, "Value"), h("div", { class: "tax-form" },
      field("Valuation method", vMethod), field("Current value $", vVal, b.valueAsOf ? `as of ${fmtDate(b.valueAsOf)}` : ""), field("Cap rate %", vCap, "Used when the method is NOI ÷ cap rate; see the Valuation tab"),
      field("Address", vAddr), field("Units", vUnits), field("Square feet", vSf)));

    // loan
    const m = p.mortgage || {};
    wrap.append(h("h4", { class: "inc-head" }, "Mortgage", m.placeholder ? h("span", { class: "ws-pill s-assigned" }, " Placeholder ") : null));
    if (adminLoan) wrap.append(h("p", { class: "note" }, `This building's loan is set up on the Admin tab ("${adminLoan.name}"); edit it under Loans & rates below. The Admin loan is used everywhere.`));
    else {
      const held = N ? N.M.debts.filter((d) => d.secures === pid && d.kind !== "margin" && !String(d.id).startsWith("pm-")) : [];
      if (held.length) wrap.append(h("p", { class: "note" }, `In use: ${held.map((d) => `${d.name}, ${usd(d.balance)}${d.rate > 0 ? ` at ${pct(d.rate, 2)}` : " with no rate"}`).join("; ")}. Its rate is changed under Loans & rates. Enter the original terms here only to add its payment schedule: when they describe the same loan, the two are treated as one.`));
      const mA = numIn(m.amount, "1000"), mR = numIn(m.rate, "0.01"), mY = numIn(m.amortYears ?? 30, "1"), mT = numIn(m.termYears, "1"), mD = dateIn(m.loanDate), mF = dateIn(m.firstPaymentDate), mL = txtIn(m.lender);
      wrap.append(h("div", { class: "tax-form" }, field("Loan amount $", mA), field("Rate %", mR), field("Amortization (years)", mY), field("Balloon / term (years)", mT, "Blank if fully amortizing"), field("Loan date", mD), field("First payment", mF), field("Lender", mL)),
        h("div", { class: "toolbar" }, h("button", { class: "btn-small ghost", type: "button", onclick: async () => {
          try { await api("/api/properties", { version: D.version, property: pid, op: "setMortgage", mortgage: { amount: mA.value, rate: mR.value, amortYears: mY.value, termYears: mT.value, loanDate: mD.value, firstPaymentDate: mF.value, lender: mL.value, notes: m.notes || "", paymentOverride: m.paymentOverride ?? null } }); toast(root.firstChild, "Mortgage saved."); if (window.BSProps) window.BSProps.load(true); renderInputs(root); }
          catch (e) { toast(root.firstChild, e.message, "err"); } } }, "Save mortgage")));
    }
    // A primary home has none of these; its own fields follow.
    const isHome = (p.profile || {}).useType === "home", rentOnly = h("div", { hidden: isHome });
    wrap.append(rentOnly);
    const invPct = numIn(pi.interestInvestmentPct, "0.1");
    rentOnly.append(h("div", { class: "tax-form" }, field("Share of mortgage interest traced to investments %", invPct, "Refinance cash-out that went into the portfolio: that interest is investment interest (Form 4952), not a rental expense.")));

    // rent roll
    rentOnly.append(h("h4", { class: "inc-head" }, "Rent roll"));
    const rr = h("tbody");
    const rrRow = (u) => {
      const tr = h("tr", {});
      const f = { unit: txtIn(u.unit), tenant: txtIn(u.tenant), rent: numIn(u.rent, "1"), sqft: numIn(u.sqft, "1"), leaseEnd: dateIn(u.leaseEnd), increasePct: numIn(u.increasePct, "0.1") };
      const vac = h("input", { type: "checkbox", checked: !!u.vacant });
      tr._get = () => ({ id: u.id, unit: f.unit.value, tenant: f.tenant.value, rent: f.rent.value, sqft: f.sqft.value, leaseEnd: f.leaseEnd.value, increasePct: f.increasePct.value, vacant: vac.checked });
      tr.append(...Object.values(f).map((i) => h("td", {}, i)), h("td", { style: "text-align:center" }, vac), h("td", {}, h("button", { class: "link-button danger", type: "button", onclick: () => { tr.remove(); paintNoi(); } }, "×")));
      tr.addEventListener("input", paintNoi);
      return tr;
    };
    pi.rentRoll.forEach((u) => rr.append(rrRow(u)));
    const onFile = window.BSPropX ? tenantRows(p) : [];
    const rrT = h("table", { class: "grid dgrid inp-rr" }, h("thead", {}, h("tr", {}, ["Unit", "Tenant", "Monthly rent $", "Sq ft", "Lease ends", "Annual increase %", "Vacant", ""].map((c) => h("th", {}, c)))), rr);
    rentOnly.append(h("div", { class: "sheet-scroll", tabindex: "0" }, rrT), h("div", { class: "toolbar" }, h("button", { class: "link-button dark", type: "button", onclick: () => { rr.append(rrRow({})); } }, "+ Add unit"),
      onFile.length && !pi.rentRoll.length ? h("button", { class: "link-button dark", type: "button", onclick: (ev) => { onFile.forEach((u) => rr.append(rrRow(u))); ev.target.remove(); paintNoi(); } }, `Fill in the ${onFile.length} tenant${onFile.length === 1 ? "" : "s"} on file`) : null,
      h("span", { class: "note inline" }, "Optional. Once saved, the Tax Plan uses the rent roll and the expenses below in place of the bank's year.")));

    // expenses
    const e = pi.expenses;
    // A zero is shown as a blank box: nothing was typed, and the gray figure is what the bank shows.
    const exIn = (k, step, cat) => numIn(e[k] || "", step, by[cat] ? { placeholder: `${Math.round(by[cat].amount).toLocaleString("en-US")}${by[cat].est ? "*" : ""} in use` } : {});
    const ex = { propertyTax: exIn("propertyTax", "1", "Property tax"), insurance: exIn("insurance", "1", "Insurance"), repairs: exIn("repairs", "1", "Repairs & maintenance"), utilities: exIn("utilities", "1", "Utilities"), managementPct: exIn("managementPct", "0.1"), reserves: exIn("reserves", "1"), other: exIn("other", "1", "Other") };
    const vac = numIn(pi.vacancyPct ?? 5, "0.5"), rg = numIn(pi.rentGrowthPct ?? 3, "0.1"), eg = numIn(pi.expenseGrowthPct ?? 3, "0.1"), tg = numIn(pi.propertyTaxGrowthPct ?? 3, "0.1");
    rentOnly.append(h("h4", { class: "inc-head" }, "Operating expenses and growth (annual)"), h("div", { class: "tax-form" },
      field("Property tax $", ex.propertyTax), field("Insurance $", ex.insurance), field("Repairs & maintenance $", ex.repairs), field("Utilities $", ex.utilities),
      field("Management % of collected rent", ex.managementPct), field("Reserves $", ex.reserves), field("Other $", ex.other),
      field("Vacancy & credit loss %", vac), field("Rent growth % / yr", rg), field("Expense growth % / yr", eg), field("Property tax growth % / yr", tg)));
    const noiBox = h("div");
    rentOnly.append(noiBox);
    function collect() {
      return { ...pi, rentRoll: [...rr.children].map((tr) => tr._get()), vacancyPct: vac.value, rentGrowthPct: rg.value, expenseGrowthPct: eg.value, propertyTaxGrowthPct: tg.value,
        expenses: Object.fromEntries(Object.entries(ex).map(([k, i]) => [k, i.value])),
        depreciation: { costBasis: dep.basis.value, landPct: dep.land.value, placedInService: dep.pis.value, life: dep.life.value, priorDepreciation: dep.prior.value,
          costSeg: { done: dep.csDone.i.checked, year: dep.csYear.value, pct5: dep.p5.value, pct7: dep.p7.value, pct15: dep.p15.value, bonusPct: dep.bonus.value },
          schedule: [...schRows.children, ...tiRows.children].map((tr) => tr._get()), land: schLand.value },
        home: { deductFrom: homeFrom.value },
        interestInvestmentPct: invPct.value, sale: { price: sale.price.value, sellingCostPct: sale.cost.value, exchange1031: sale.x.i.checked } };
    }
    function paintNoi() {
      const c = collect();
      if (!c.rentRoll.length && !Object.values(c.expenses).some((x) => num(x) > 0)) { noiBox.replaceChildren(); return; } // nothing typed: a row of zeros would look like the building's figures
      const gross = sum(c.rentRoll, (u) => (u.vacant ? 0 : (num(u.rent) || 0) * 12));
      const egi = gross * (1 - (num(c.vacancyPct) || 0) / 100);
      const ee = c.expenses, opex = ["propertyTax", "insurance", "repairs", "utilities", "reserves", "other"].reduce((a, k) => a + (num(ee[k]) || 0), 0) + egi * (num(ee.managementPct) || 0) / 100;
      const noi = egi - opex, cap = num(vCap.value);
      noiBox.replaceChildren(kpis([
        { label: "Gross potential rent", value: usd(gross), sub: `${c.rentRoll.length} unit${c.rentRoll.length === 1 ? "" : "s"}` },
        { label: "Effective gross income", value: usd(egi), sub: `after ${num(c.vacancyPct) || 0}% vacancy` },
        { label: "Operating expenses", value: usd(opex), sub: egi ? `${pct((opex / egi) * 100)} of income` : "" },
        { label: "NOI", value: usd(noi), lead: true, sub: cap ? `${usd(noi / (cap / 100))} at a ${cap}% cap rate` : "" },
      ]));
    }
    Object.values(ex).concat([vac, vCap]).forEach((i) => i.addEventListener("input", paintNoi));

    // depreciation
    const d0 = pi.depreciation, cs = d0.costSeg || {};
    const dep = { basis: numIn(d0.costBasis, "1000"), land: numIn(d0.landPct ?? 20, "1"), pis: dateIn(d0.placedInService), life: sel([[27.5, "27.5 years (residential)"], [39, "39 years (commercial)"]], d0.life || 27.5), prior: numIn(d0.priorDepreciation, "1"),
      csDone: check("A cost segregation study has been done (or is planned)", cs.done), csYear: numIn(cs.year, "1"), p5: numIn(cs.pct5, "0.1"), p7: numIn(cs.pct7, "0.1"), p15: numIn(cs.pct15, "0.1"), bonus: numIn(cs.bonusPct ?? 100, "1") };
    rentOnly.append(h("h4", { class: "inc-head" }, "Depreciation and cost segregation"), h("div", { class: "tax-form" },
      field("Cost basis $", dep.basis, "Purchase price plus capital improvements"), field("Land share %", dep.land, "Land doesn't depreciate"),
      field("Placed in service", dep.pis), field("Recovery period", dep.life), field("Depreciation taken before this year $", dep.prior, "Used for the sale estimate when the in-service date is blank"),
      dep.csDone.el, field("Study year", dep.csYear), field("5-year property % of building", dep.p5, "Carpet, appliances, fixtures"), field("7-year property %", dep.p7), field("15-year land improvements %", dep.p15, "Paving, landscaping, site lighting"),
      field("Bonus depreciation %", dep.bonus, "100% for property acquired after 1/19/2025 (P.L. 119-21); Illinois adds it back")));
    const schRows = h("tbody"), schLand = numIn(d0.land, "1000");
    const schRow = (a) => {
      const f = { label: txtIn(a.label), cost: numIn(a.cost, "1"), life: sel([[5, "5 years"], [7, "7 years"], [15, "15 years"], [27.5, "27.5 years"], [39, "39 years"]], a.life || 39), placedInService: dateIn(a.placedInService), bonusPct: numIn(a.bonusPct ?? 0, "1"),
        method: sel([["", "Half-year table"], ["mq", "Mid-quarter"], ["mqsl", "Mid-quarter, straight-line"], ["hysl", "Half-year, straight-line"], ["amort", "Monthly (loan or closing costs)"], ["full", "Expensed in year one"]], a.method || "") }, est = h("input", { type: "checkbox", checked: !!a.estimated });
      const tr = h("tr", {}, Object.values(f).map((i) => h("td", {}, i)), h("td", { style: "text-align:center" }, est), h("td", {}, h("button", { class: "link-button danger", type: "button", onclick: () => tr.remove() }, "×")));
      tr._get = () => ({ ...Object.fromEntries(Object.entries(f).map(([k, i]) => [k, i.value])), estimated: est.checked });
      return tr;
    };
    (d0.schedule || []).filter((a) => !a.improvement).forEach((a) => schRows.append(schRow(a)));
    const tiRows = h("tbody");
    const tiRow = (a) => {
      const f = { label: txtIn(a.label), cost: numIn(a.cost, "1000"), placedInService: dateIn(a.placedInService), bonusPct: numIn(a.bonusPct ?? 100, "1") }, est = h("input", { type: "checkbox", checked: !!a.estimated });
      const tr = h("tr", {}, Object.values(f).map((i) => h("td", {}, i)), h("td", { style: "text-align:center" }, est), h("td", {}, h("button", { class: "link-button danger", type: "button", onclick: () => tr.remove() }, "×")));
      tr._get = () => ({ ...Object.fromEntries(Object.entries(f).map(([k, i]) => [k, i.value])), estimated: est.checked, improvement: true });
      return tr;
    };
    (d0.schedule || []).filter((a) => a.improvement).forEach((a) => tiRows.append(tiRow(a)));
    rentOnly.append(h("h4", { class: "inc-head" }, "Tenant improvements"),
      h("p", { class: "note" }, "Interior work the owner paid for, one row per project. It's written off starting the year the space is ready to use, not when it's paid for. The first-year write-off is 100% for work that qualifies; Illinois spreads it over 15 years. Leave the date blank until the space is ready and the row won't count. Don't also enter it in the schedule below or in the cost basis."),
      h("div", { class: "sheet-scroll", tabindex: "0" }, h("table", { class: "grid dgrid" }, h("thead", {}, h("tr", {}, ["Tenant or project", "Cost $", "Ready to use", "First-year write-off %", "Estimate*", ""].map((c) => h("th", {}, c)))), tiRows)),
      h("div", { class: "toolbar" }, h("button", { class: "link-button dark", type: "button", onclick: () => tiRows.append(tiRow({})) }, "+ Add improvements")));
    rentOnly.append(h("h4", { class: "inc-head" }, "Depreciation schedule from the tax return (optional)"),
      h("p", { class: "note" }, "One row per line of the filed schedule, each with its own date. When there are rows here they replace the land share, study percentages and dates above, so bonus depreciation taken in an earlier year isn't taken again. The method applies to 5, 7 and 15-year lines; 27.5 and 39 years are always straight-line, mid-month."),
      h("div", { class: "sheet-scroll", tabindex: "0" }, h("table", { class: "grid dgrid" }, h("thead", {}, h("tr", {}, ["What", "Cost $", "Life", "Placed in service", "Bonus %", "Method", "Estimate*", ""].map((c) => h("th", {}, c)))), schRows)),
      h("div", { class: "toolbar" }, h("button", { class: "link-button dark", type: "button", onclick: () => schRows.append(schRow({})) }, "+ Add a line")),
      h("div", { class: "tax-form" }, field("Land $", schLand, "Not depreciated; counts in the basis when the building is sold")));
    const homeFrom = dateIn((pi.home || {}).deductFrom);

    // sale
    const sale = { price: numIn(pi.sale.price, "1000"), cost: numIn(pi.sale.sellingCostPct ?? 5, "0.1"), x: check("Sell through a 1031 exchange (defers the tax)", pi.sale.exchange1031) };
    if (isHome) wrap.append(h("h4", { class: "inc-head" }, "Primary home"), h("p", { class: "note" }, "No rent, operating expenses or depreciation. Mortgage interest (on up to $750,000 of the loan) and property tax are itemized deductions on the Tax Plan. To make it a rental, change its type on the Overview."),
      h("div", { class: "tax-form" }, field("Property tax $ / yr", ex.propertyTax), field("Insurance $ / yr", ex.insurance, "Counts in Cash Flow; not deductible"), field("Cost basis $", dep.basis, "Purchase price plus improvements; used only for the gain on a sale"), field("Deduct interest and tax from", homeFrom, "Blank = the whole year")));
    if (isHome) sale.x.el.hidden = true;
    wrap.append(h("h4", { class: "inc-head" }, "Hypothetical sale (Tax Plan tab)"), h("div", { class: "tax-form" }, field("Sale price $", sale.price, "Blank = current value"), field("Selling costs %", sale.cost), sale.x.el));

    wrap.append(h("div", { class: "toolbar" }, h("button", { class: "btn-small", type: "button", onclick: async () => {
      try {
        await save("property", { property: pid, data: collect(), value: { method: vMethod.value, currentValue: vVal.value, capRate: vCap.value, address: vAddr.value, units: vUnits.value, squareFeet: vSf.value } });
        if (window.BSProps) window.BSProps.load(true);
        toast(root.firstChild, `${p.name} saved.`); renderInputs(root);
      } catch (err) { toast(root.firstChild, err.message, "err"); } } }, `Save ${p.name}`)));
    paintNoi();
    return wrap;
  }

  /* ----- loans & rates ----- */
  // Every loan on the balance sheet, with its rate editable where it lives.
  function loansInUse(root, N) {
    const { T, B } = N, name = (k) => (T.assets.find((a) => a.key === k) || {}).name || "Not linked", rateOf = (r) => (r.debt ? r.debt.baseRate : r.rate);
    const rateCell = (r) => {
      const stored = (B.balance.rows[r.key] || {}).rate;
      if (!(r.key.startsWith("m:") || r.key === "sys:margin")) return rateOf(r) != null ? pct(rateOf(r), 2) : "—";
      const i = numIn(stored, "0.01", { min: "0", max: "30", placeholder: rateOf(r) > 0 ? `${rateOf(r).toFixed(2)}${r.key === "sys:margin" ? "*" : ""}` : r.type === "cc" ? "" : "missing", "aria-label": `Rate for ${r.name}` });
      return nextTo(i, link("Save", () => saveBalance(root, { op: "update", key: r.key, patch: { rate: i.value } }, "Rate saved.")));
    };
    const yearly = (r) => (r.value * (rateOf(r) || 0)) / 100 * (r.key === "sys:margin" ? 365 / 360 : 1);
    return [table([
      { key: "n", label: "Loan", get: (r) => h("strong", {}, r.name) }, { label: "Type", get: (r) => r.typeInfo.label }, { key: "b", label: "Balance", num: 1, get: (r) => usd(r.value) }, { label: "Rate %", num: 1, get: rateCell },
      { key: "i", label: "Interest a year", num: 1, get: (r) => (yearly(r) ? usd(yearly(r)) : noRate(r) ? h("span", { class: "warn-text" }, "$0*") : "—") },
      { label: "Against", get: (r) => (r.link ? name(r.link) : r.type === "cc" ? "—" : "Not linked") }, { label: "Where it comes from", get: (r) => h("span", { class: "muted small" }, r.basis || "") },
    ], T.liabs, { n: "Total", b: usd(sum(T.liabs, (r) => r.value)), i: usd(sum(T.liabs, yearly)) }),
    h("p", { class: "note" }, `Interest is today's balance times the rate.${T.liabs.some(noRate) ? " * No rate is on file, so none is counted." : ""}${T.liabs.some((r) => r.key === "sys:margin" && (B.balance.rows[r.key] || {}).rate == null) ? " The margin rate is assumed* from Fed Funds until one is typed." : ""} Link a loan to a different asset on the `, goTo("Overview", "#overview"), ".")];
  }
  function loansSection(root, L, D, N) {
    const wrap = h("div", { "data-sec": "Loans & rates" });
    wrap.append(section("Loans & rates", L ? `Fed Funds target ${L.fed && L.fed.upper != null ? `${L.fed.lower}–${L.fed.upper}%` : "unavailable"}${L.fed && L.fed.overridden ? " (overridden on the Admin tab)" : ` (live from ${(L.feed && L.feed.feed) || "the Fed"})`}. Floating loans, including the Schwab margin loan, are priced as the Fed Funds upper bound plus the spread.` : "Loans couldn't be loaded."));
    if (N && N.T.liabs.length) wrap.append(...loansInUse(root, N));
    if (!L) return wrap;
    const secOpts = [["", "—"], ["portfolio", "Portfolio"], ["other", "Other"]].concat((D.order || []).filter((id) => D.properties[id].status !== "archived" || L.loans.some((l) => l.secures === id)).map((id) => [id, D.properties[id].name]));
    const kinds = [["amortizing", "Amortizing"], ["interest-only", "Interest-only"], ["margin", "Margin"], ["line", "Line of credit"]];
    const rowsEl = h("tbody");
    const row = (l) => {
      const c = (L.rows || []).find((r) => r.id === l.id) || {};
      const f = { name: txtIn(l.name), kind: sel(kinds, l.kind || "amortizing"), rateType: sel([["fixed", "Fixed"], ["floating", "Fed + spread"]], l.rateType || "fixed"), fixedRate: numIn(l.fixedRate, "0.01"), spread: numIn(l.spread, "0.01"),
        originalPrincipal: numIn(l.originalPrincipal, "1000"), amortMonths: numIn(l.amortMonths, "1"), firstPaymentDate: dateIn(l.firstPaymentDate), secures: sel(secOpts, l.secures || "") };
      const btn = h("button", { class: "btn-small", type: "button", onclick: async () => {
        const loan = Object.fromEntries(Object.entries(f).map(([k, i]) => [k, i.value]));
        try { await api("/api/loans", l.id ? { op: "update", id: l.id, loan } : { op: "add", loan }); toast(root.firstChild, "Loan saved."); renderInputs(root); } catch (e) { toast(root.firstChild, e.message, "err"); }
      } }, l.id ? "Save" : "Add");
      return h("tr", {}, ...Object.values(f).map((i) => h("td", {}, i)), h("td", { class: "num" }, c.rate != null ? pct(c.rate, 2) : ""), h("td", { class: "num" }, c.balance != null ? usd(c.balance) : ""), h("td", {}, btn));
    };
    L.loans.filter((l) => (l.status || "open") === "open").forEach((l) => rowsEl.append(row(l)));
    rowsEl.append(row({ kind: "margin", rateType: "floating", spread: 0.75, secures: "portfolio", name: "" }));
    const some = L.loans.some((l) => (l.status || "open") === "open"), box = h("details", { class: "ws-add", open: some || !N ? true : null }, h("summary", {}, some ? "Loans set up with their own terms" : "Set up a loan with its own terms"));
    wrap.append(box);
    if (N && N.T.liabs.length) box.append(h("p", { class: "note" }, "Only for a loan that isn't listed above. Entering one that is would count it twice."));
    box.append(h("div", { class: "sheet-scroll", tabindex: "0" }, h("table", { class: "grid dgrid inp-loans" },
      h("thead", {}, h("tr", {}, ["Name", "Kind", "Rate", "Fixed %", "Spread %", "Original amount", "Amort. months", "First payment", "Secured by", "Rate now", "Balance", ""].map((x) => h("th", {}, x)))), rowsEl)));
    const placeholders = (D.order || []).filter((id) => D.properties[id].status === "active" && D.properties[id].mortgage && D.properties[id].mortgage.placeholder);
    box.append(h("p", { class: "note" }, `The last row adds a loan (it starts as a margin loan at Fed + 0.75%; change as needed). Property mortgages entered under Properties are used when no loan here is secured by that building.${placeholders.length ? ` Placeholder mortgages in use: ${placeholders.map((id) => D.properties[id].name).join(", ")}.` : ""} Balances, closing and history are on the Admin tab.`));
    return wrap;
  }

  /* ----- tax profile ----- */
  function taxSection(root, I, N) {
    const X = N && N.X, homes = (N && N.M.homes) || [], sure = !!I.taxConfirmedAt, unsure = sure ? null : "Starting value*, not confirmed";
    const t = I.tax, wrap = h("div", { "data-sec": "Taxes" });
    wrap.append(section("Taxes", "Jen's tax profile. The quick marginal rates drive the estimates on the Schwab Accounts and Income tabs; the Tax Plan and Cash Flow tabs run the full calculation with the brackets and rules under Tax law."));
    const F = {};
    const n = (k, label, step, hint) => { F[k] = numIn(t[k], step); return field(label, F[k], hint); };
    const c = (k, label) => { const x = check(label, t[k]); F[k] = x.i; return x.el; };
    if (X) wrap.append(h("h4", { class: "inc-head" }, `What the Tax Plan makes of it, ${X.year}*`), kpis([
      { label: "Estimated total tax", value: usd(X.total), sub: `federal ${usd(X.federal.total + X.niit.tax)} · Illinois ${usd(X.illinois.tax)}`, lead: true },
      { label: "Adjusted gross income", value: usd(X.agi), sub: `taxable ${usd(X.taxable)}` },
      { label: "Deductions", value: usd(X.deductions.used), sub: X.deductions.itemizing ? "itemized" : "standard deduction" },
      { label: "Marginal federal rates", value: `${X.marginal.ordinary}% / ${X.marginal.preferential}%`, sub: "ordinary / long-term, before the 3.8% tax" },
    ]), h("p", { class: "note" }, `* A full-year estimate from the profile below and the site's own income, gains and buildings.${X.carryforwards.stLoss + X.carryforwards.ltLoss > 0 ? ` It carries ${usd(X.carryforwards.stLoss + X.carryforwards.ltLoss)} of capital losses into ${X.year + 1}.` : ""}`));
    F.filingStatus = sel([["single", "Single"], ["mfj", "Married filing jointly"]], t.filingStatus);
    wrap.append(h("h4", { class: "inc-head" }, "Profile"), h("div", { class: "tax-form" },
      field("Filing status", F.filingStatus, unsure), n("year", "Tax year", "1"), n("birthYear", "Birth year", "1", "For IRA required distributions"),
      n("otherOrdinaryIncome", "Other ordinary income $", "100", "Wages, business income, interest elsewhere"), n("otherQualifiedDividends", "Other qualified dividends $", "100"),
      n("otherNetCapitalGain", "Other net capital gains $", "100", "Outside these accounts; losses negative"), n("iraDistributions", "IRA withdrawals this year $", "100"),
      n("otherItemized", "Other itemized deductions $", "100", homes.length ? `Charity and the like. ${homes[0].name}'s mortgage interest is already counted` : "Charity, home mortgage interest"), n("otherStateLocalTax", "Other state & local taxes $", "100", homes.length ? `Not ${homes[0].name}'s property tax: that goes under Properties, and entering it here too would count it twice` : "Home property tax (rental property tax is on Schedule E)")));
    wrap.append(h("h4", { class: "inc-head" }, "Portfolio income character"), h("div", { class: "tax-form" },
      n("cashDivQualifiedPct", "Qualified share of cash dividends %", "1", `Covered-call and income funds are mostly non-qualified.${X && X.income.cashDiv ? ` Applies to ${usd(X.income.cashDiv)} this year` : ""}`), n("rocPct", "Return-of-capital share of cash dividends %", "1", "Reduces basis instead of being taxed now"),
      c("deductMarginInterest", "Deduct margin interest (Form 4952)"), c("niit", "Apply the 3.8% net investment income tax")));
    wrap.append(h("h4", { class: "inc-head" }, "Rentals"), h("div", { class: "tax-form" },
      c("reps", "Jen qualifies as a real estate professional (750+ hours, material participation)"), c("activeParticipation", "Active participation (for the $25,000 allowance)"),
      c("rentalQbi", "Rentals qualify for the 20% QBI deduction (trade or business / 250-hour safe harbor)")));
    wrap.append(h("h4", { class: "inc-head" }, "Carryforwards from last year"), h("div", { class: "tax-form" },
      n("stLossCarryforward", "Short-term capital loss $", "1"), n("ltLossCarryforward", "Long-term capital loss $", "1"), n("passiveLossCarryforward", "Suspended passive losses $", "1"), n("investmentInterestCarryforward", "Investment interest $", "1"), n("qbiLossCarryforward", "QBI loss $", "1", "Only reduces the 20% QBI deduction, not income"), n("nolCarryforward", "Net operating loss $", "1", "Offsets up to 80% of federal taxable income")));
    wrap.append(h("h4", { class: "inc-head" }, "Quick marginal rates (other tabs)"), h("div", { class: "tax-form" },
      n("marginalOrdinary", "Federal ordinary %", "0.1", X ? `The Tax Plan works out ${X.marginal.ordinary}%` : null), n("marginalQualified", "Federal qualified / long-term %", "0.1", X ? `The Tax Plan works out ${X.marginal.preferential}%` : null), n("stateRate", "Illinois %", "0.01")));
    if (X && (X.marginal.ordinary !== t.marginalOrdinary || X.marginal.preferential !== t.marginalQualified)) wrap.append(h("div", { class: "toolbar" }, link("Fill in the Tax Plan's rates", (e) => { F.marginalOrdinary.value = X.marginal.ordinary; F.marginalQualified.value = X.marginal.preferential; e.target.replaceWith(h("span", { class: "note inline" }, "Filled in. Press Save taxes to keep them.")); }), h("span", { class: "note inline" }, "The other tabs use the quick rates above, which differ from the Tax Plan's.")));
    wrap.append(h("div", { class: "toolbar" }, h("button", { class: "btn-small", type: "button", onclick: async () => {
      const tax = Object.fromEntries(Object.entries(F).map(([k, i]) => [k, i.type === "checkbox" ? i.checked : i.value]));
      try { await save("tax", { tax }); toast(root.firstChild, "Tax profile saved."); renderInputs(root); } catch (e) { toast(root.firstChild, e.message, "err"); }
    } }, "Save taxes"), h("a", { href: "#taxplan", class: "link-button dark" }, "See the Tax Plan →")));
    return wrap;
  }

  /* ----- tax-law parameters ----- */
  function paramsSection(root) {
    const P = S.params, B = S.baseParams, wrap = h("div", { "data-sec": "Tax law" });
    const fs = S.inputs.tax.filingStatus === "mfj" ? "mfj" : "single";
    wrap.append(section(`Tax law, ${P.year}`, `Federal (IRS) and Illinois rules the Tax Plan uses, preloaded as of ${fmtDate(B.asOf)} and editable. Showing ${fs === "mfj" ? "married filing jointly" : "single"} thresholds (change filing status above).`));
    const inputs = [];
    const nf = (path, label, hint) => { const v = path.reduce((o, k) => o && o[k], P); const i = numIn(v, "any"), was = path.reduce((o, k) => o && o[k], B); inputs.push([path, i]); return field(label, i, v !== was ? `Changed here; the published figure is ${Number(was).toLocaleString("en-US")}` : hint); };
    const br = P.federal.brackets[fs];
    const brIns = br.map(([lo, rate]) => [numIn(lo, "1"), numIn(rate, "0.1")]);
    wrap.append(h("h4", { class: "inc-head" }, "Federal ordinary brackets"), table([{ label: "Taxable income over", get: (r) => r[0] }, { label: "Rate %", get: (r) => r[1] }], brIns));
    wrap.append(h("h4", { class: "inc-head" }, "Federal"), h("div", { class: "tax-form" },
      nf(["federal", "standardDeduction", fs], "Standard deduction $"), nf(["federal", "ltcg", fs, 0], "0% long-term rate up to $"), nf(["federal", "ltcg", fs, 1], "15% long-term rate up to $", "20% above"),
      nf(["federal", "niit", "threshold", fs], "NIIT threshold (MAGI) $"), nf(["federal", "capitalLossLimit"], "Capital loss vs ordinary income $ / yr"), nf(["federal", "unrecaptured1250Rate"], "Unrecaptured §1250 rate %"),
      nf(["federal", "saltCap", "cap"], "SALT cap $"), nf(["federal", "saltCap", "phaseStart"], "SALT phase-down starts (MAGI) $"),
      nf(["federal", "passive", "allowance"], "Rental loss allowance $"), nf(["federal", "passive", "phaseStart"], "Allowance phase-out starts (MAGI) $"),
      nf(["federal", "qbi", "rate"], "QBI deduction %"), nf(["federal", "qbi", "threshold", fs], "QBI limit threshold $"), nf(["federal", "qbi", "phaseIn", fs], "QBI phase-in range $"),
      nf(["federal", "bonusDepreciation"], "Bonus depreciation %"), nf(["federal", "residentialLife"], "Residential life (years)"), nf(["federal", "commercialLife"], "Commercial life (years)")));
    wrap.append(h("h4", { class: "inc-head" }, "Illinois"), h("div", { class: "tax-form" },
      nf(["illinois", "rate"], "Income tax rate %"), nf(["illinois", "exemption"], "Personal exemption $"), nf(["illinois", "exemptionIncomeLimit", fs], "No exemption above AGI $")));
    wrap.append(h("p", { class: "note" }, "Illinois adds back federal bonus depreciation and allows the regular depreciation instead (Form IL-4562). Illinois has no capital gains preference and doesn't allow itemized investment interest."));
    wrap.append(h("ul", { class: "jason" }, B.sources.map((x) => h("li", {}, h("a", { href: x.url, target: "_blank", rel: "noopener" }, x.label)))));
    wrap.append(h("div", { class: "toolbar" },
      h("button", { class: "btn-small", type: "button", onclick: async () => {
        const over = JSON.parse(JSON.stringify(S.inputs.params || {}));
        const setP = (o, path, v) => { let c = o; path.slice(0, -1).forEach((k) => { c[k] = c[k] && typeof c[k] === "object" ? c[k] : (typeof path[path.indexOf(k) + 1] === "number" ? [] : {}); c = c[k]; }); c[path[path.length - 1]] = v; };
        // The published figure typed back (or a box cleared) takes the change off again.
        const dropP = (o, path) => { const c = path.slice(0, -1).reduce((x, k) => x && x[k], o); if (c && typeof c === "object") delete c[path[path.length - 1]]; };
        const at = (o, path) => path.reduce((x, k) => x && x[k], o), same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
        inputs.forEach(([path, i]) => {
          const base = at(B, path), v = num(i.value) ?? base;
          if (typeof path[path.length - 1] !== "number") { if (v !== base) setP(over, path, v); else dropP(over, path); return; }
          const arrPath = path.slice(0, -1), arr = (at(over, arrPath) || at(B, arrPath)).slice(); arr[path[path.length - 1]] = v;
          if (same(arr, at(B, arrPath))) dropP(over, arrPath); else setP(over, arrPath, arr);
        });
        const nb = brIns.map(([a, b2]) => [num(a.value), num(b2.value)]);
        if (JSON.stringify(nb) !== JSON.stringify(B.federal.brackets[fs])) setP(over, ["federal", "brackets", fs], nb); else dropP(over, ["federal", "brackets", fs]);
        try { await save("params", { params: over }); toast(root.firstChild, "Tax law saved."); renderInputs(root); } catch (e) { toast(root.firstChild, e.message, "err"); }
      } }, "Save tax law"),
      h("button", { class: "link-button dark", type: "button", onclick: async () => { if (!confirm("Reset every tax-law value to the preloaded defaults?")) return; try { await save("resetParams"); renderInputs(root); } catch (e) { toast(root.firstChild, e.message, "err"); } } }, "Reset to defaults")));
    // bracket table inputs are elements; the table helper renders them via get()
    return wrap;
  }

  /* ----- forecast settings and planned deals: shown here, changed on their own tabs ----- */
  function forecastSection(N) {
    const a = N.M.asm, d = window.BSWealthModel.DEFAULTS, yr = (k) => `${a[k]}% a year`, deals = ((window.BSDeals && window.BSDeals.data && window.BSDeals.data.deals) || []).filter((x) => x.status !== "closed");
    const rows = [["incomeGrowth", "Growth in distributions", yr], ["priceGrowth", "Growth in the portfolio's value", yr], ["rentGrowth", "Rent growth", yr], ["expenseGrowth", "Expense growth", yr], ["valueGrowth", "Growth in building values", yr],
      ["otherYield", "Yield where none is on file", yr], ["fedShift", "Change in Fed Funds", (k) => (a[k] ? `${a[k] > 0 ? "+" : ""}${a[k]} points` : "none")], ["marginMode", "Spare cash", (k) => (a[k] === "paydown" ? "repays the margin loan" : "is kept")],
      ["refiBalloons", "Loans that come due", (k) => (a[k] ? "refinanced on the same terms" : "paid in full")],
      ["taxTiming", "Taxes set aside", (k) => (a[k] === "quarterly" ? "each quarter" : "monthly")], ["startCash", "Cash on hand at the start", (k) => usd(a[k])], ["dealCashTo", "Cash left from planned deals", (k) => (a[k] === "cash" ? "kept as cash" : "goes to Schwab")]];
    return h("div", { "data-sec": "Forecast" }, section("Forecast", "What the Cash Flow forecast assumes about the future. These don't change today's figures."),
      table([{ label: "Assumption", get: (r) => r[1] }, { label: "Set to", get: (r) => r[2](r[0]) + (a[r[0]] === d[r[0]] ? "*" : "") }], rows),
      h("p", { class: "note" }, "* The site's starting value. Change any of these on the ", goTo("Cash Flow tab", "#cashflow"), "."),
      deals.length ? [h("h4", { class: "inc-head" }, "Planned deals"), table([{ label: "Deal", get: (x) => h("strong", {}, x.name) }, { label: "Closes", get: (x) => fmtDate(x.closeDate) }, { label: "Amount", num: 1, get: (x) => usd(x.amount || x.price || x.cost) }, { label: "Rate", num: 1, get: (x) => (x.rate != null ? pct(x.rate, 2) : "—") }, { label: "In the forecast", get: (x) => (x.on === false ? "No" : "Yes") }], deals)]
        : null, h("p", { class: "note" }, deals.length ? "Terms are changed on the " : "No planned deals are on file. Add or import them on the ", goTo("Planned Deals tab", "#deals"), "."));
  }

  /* ======================= TAX PLAN ======================= */
  let annualize = (() => { try { return sessionStorage.getItem("bs-tax-ann") !== "0"; } catch { return true; } })();
  // Tax lots rebuilt from the Schwab history (and Plaid trades after the last Schwab export).
  function lotsSection() {
    const L = window.BSAnalytics && window.BSAnalytics.lots;
    const wrap = h("div");
    if (!L || L.error) { wrap.append(section("Tax lots", L && L.error ? `The lots couldn't be rebuilt: ${L.error}` : "No Schwab transactions are on file yet.")); return wrap; }
    const pos = (window.BSAnalytics.positions && window.BSAnalytics.positions.holdings) || [];
    const price = Object.fromEntries(pos.map((x) => [x.symbol, x.price || (x.quantity ? x.marketValue / x.quantity : 0)]));
    const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Chicago" });
    wrap.append(section("Tax lots", L.lotFile ? `Open lots are Schwab's own, read from the ${L.lotFile.asOf} lots export; trades after that date come from Plaid or a newer Schwab export and are applied to them. Past sales use Schwab's Realized Gain/Loss export where it covers them; any other sale closes lots the way Schwab's Tax Lot Optimizer does.` : `Rebuilt from every Schwab transaction since ${L.firstDate}. Sales Schwab reported in its Realized Gain/Loss export use Schwab's lots; any other sale closes lots the way Schwab's Tax Lot Optimizer does (short-term losses first, then long-term losses, then gains, highest cost first). Checked against the ${L.asOf} holdings${window.BSAnalytics.positions && window.BSAnalytics.positions.source === "plaid" ? " (from Plaid)" : " (Schwab positions export)"}.`));
    const symbolsChecked = new Set(pos.map((x) => x.symbol));
    wrap.append(h("p", { class: "note" }, L.checks.length || L.lotFile ? "" : `All ${symbolsChecked.size} holdings match the share counts and cost basis on file.`,
      (L.aligned || []).length ? ` Wash-sale adjustments Schwab added to replacement shares (${usd(sum(L.aligned, (a) => a.amount))} across ${L.aligned.length} holdings) are carried on the lots bought around those sales.` : "",
      (L.estimatedSymbols || []).length ? ` Estimated cost on ${L.estimatedSymbols.join(", ")} (shares that came in without a purchase record).` : ""));
    if (L.checks.length) {
      const sale = L.checks.filter((c) => c.kind === "sale"), shares = L.checks.filter((c) => c.kind !== "cost" && c.kind !== "sale"), cost = L.checks.filter((c) => c.kind === "cost");
      wrap.append(h("div", { class: "ov-warn", style: "padding:0.7rem 1rem" },
        h("p", { style: "margin:0 0 0.4rem" }, `${((n) => `${n} fund${n === 1 ? " doesn't" : "s don't"}`)(new Set(L.checks.map((c) => c.symbol)).size)} match ${L.lotFile ? "Schwab's records" : `the ${L.asOf} holdings`}. The history on file runs ${L.firstDate} to ${L.lastTx}${L.lastFileTo ? `, with Schwab's own gains through ${L.lastFileTo}` : ""}. ${sale.length ? "Some funds left the account with no sale on file, so their gains or losses aren't counted: upload Schwab's Transactions and Realized Gain/Loss exports for the year to date. " : ""}${shares.length ? "Share counts are off when trades are missing: upload a Schwab transactions export that covers the whole period. " : ""}${cost.length ? "Cost alone is off when a sale used other lots: upload a newer Realized Gain/Loss export." : ""}`),
        [["Left the account, no sale on file", sale], ["Share count doesn't match", shares], ["Only the cost doesn't match", cost]].filter(([, l]) => l.length).map(([t, l]) => h("details", {}, h("summary", {}, `${t} (${l.length})`), h("ul", {}, l.map((c) => h("li", {}, `${c.symbol}: ${c.issue}`)))))));
    }
    if ((L.afterFile || []).length) {
      wrap.append(h("h4", { class: "inc-head" }, `Sales after Schwab's ${L.lastFileTo ? `${L.lastFileTo} ` : ""}realized export`), h("p", { class: "note" }, "Counted in this estimate until a newer Schwab Realized Gain/Loss export covers them; then Schwab's figures replace these."),
        table([{ label: "Symbol", get: (c) => c.symbol }, { label: "Opened", get: (c) => c.opened || "—" }, { label: "Sold", get: (c) => c.closed }, { label: "Shares", num: 1, get: (c) => c.qty.toFixed(4).replace(/\.?0+$/, "") },
          { label: "Proceeds", num: 1, get: (c) => usd(c.proceeds) }, { label: "Cost", num: 1, get: (c) => usd(c.cost) }, { label: "Gain", num: 1, get: (c) => usd(c.gain), raw: (c) => c.gain }, { label: "Term", get: (c) => c.term },
          { label: "Wash sale?", get: (c) => (c.wash ? h("span", { class: "warn-text" }, c.washNote || "possible") : "") }], L.afterFile));
    }
    const lots = L.openLots.map((l) => { const v = price[l.symbol] ? l.qty * price[l.symbol] : null; return { ...l, value: v, gain: v != null ? v - l.cost : null, lt: l.longTermFrom && l.longTermFrom <= today }; });
    const g = (f) => sum(lots.filter(f), (l) => l.gain || 0);
    const d = h("details", { class: "ws-add" }, h("summary", {}, `${lots.length} open lots · unrealized short-term ${usd(g((l) => !l.lt))}, long-term ${usd(g((l) => l.lt))} · losses available to harvest ${usd(g((l) => (l.gain || 0) < 0))}`));
    d.append(table([{ label: "Symbol", get: (l) => l.symbol }, { label: "Opened", get: (l) => l.opened || "—" }, { label: "Shares", num: 1, get: (l) => l.qty.toLocaleString("en-US", { maximumFractionDigits: 4 }) },
      { label: "Cost / share", num: 1, get: (l) => usd(l.perShare, 2) }, { label: "Cost", num: 1, get: (l) => usd(l.cost) }, { label: "Value", num: 1, get: (l) => usd(l.value) },
      { label: "Gain", num: 1, get: (l) => usd(l.gain), raw: (l) => l.gain }, { label: "Term", get: (l) => (l.lt ? "Long" : `Short (long from ${l.longTermFrom})`) },
      { label: "", get: (l) => h("span", { class: "muted small" }, [l.estimated ? "estimated cost" : "", l.basisAdj ? `incl. ${usd(l.basisAdj, 2)} wash adj.` : ""].filter(Boolean).join(" · ")) }], lots));
    wrap.append(d);
    return wrap;
  }

  async function renderTaxPlan(root) {
    root.replaceChildren(sheet("Tax Plan", "Loading…"));
    let X;
    try {
      // Each building's year as its own tab shows it, so the plan and the building agree.
      const figures = await window.BSWealthModel.yearFigures(S.inputs.tax.year || S.params.year).catch(() => ({}));
      X = await api(`/api/inputs?view=tax${annualize ? "&annualize=1" : ""}&buildings=${encodeURIComponent(JSON.stringify(figures))}`);
    } catch (e) { root.replaceChildren(sheet("Tax Plan", e.message)); return; }
    const s = sheet(`Tax Plan, ${X.year}`, "A full-year estimate of federal and Illinois tax on everything this site tracks: portfolio distributions and realized gains, margin interest, the buildings (rent, expenses, mortgage interest, depreciation and cost segregation), passive-loss limits, QBI and the 3.8% net investment income tax. Change any assumption on the Inputs page. A planning estimate to review with Jason, not tax advice.");
    const tog = h("div", { class: "periodbar" }, [["1", "Full-year estimate"], ["0", "Year to date only"]].map(([v, l]) => h("button", { type: "button", class: "pb" + ((annualize ? "1" : "0") === v ? " on" : ""), onclick: () => { annualize = v === "1"; try { sessionStorage.setItem("bs-tax-ann", v); } catch {} renderTaxPlan(root); } }, l)));
    s.append(tog);
    s.append(kpis([
      { label: "Estimated total tax", value: usd(X.total), sub: `federal ${usd(X.federal.total)} · NIIT ${usd(X.niit.tax)} · Illinois ${usd(X.illinois.tax)}`, lead: true },
      { label: "Adjusted gross income", value: usd(X.agi), sub: `taxable ${usd(X.taxable)}` },
      { label: "Effective rate", value: X.effective == null ? "—" : pct(X.effective * 100), sub: "total tax ÷ AGI" },
      { label: "Marginal rate, ordinary", value: pct(X.marginal.combinedOrdinary), sub: `${X.marginal.ordinary}% fed${X.marginal.niit ? " + 3.8% NIIT" : ""} + ${X.marginal.illinois}% IL` },
      { label: "Marginal rate, long-term gains", value: pct(X.marginal.combinedLtcg), sub: `${X.marginal.preferential}% fed${X.marginal.niit ? " + 3.8%" : ""} + ${X.marginal.illinois}% IL` },
    ]));
    if (X.notes.length) s.append(h("ul", { class: "jason" }, X.notes.map((n) => h("li", {}, n))));
    const line = (l, v, cls, hint) => ({ l, v, cls, hint });
    const lines = (title, rows, note) => { s.append(section(title, note)); s.append(table([{ label: "", get: (r) => (r.hint ? h("span", {}, r.l, h("span", { class: "muted small" }, ` ${r.hint}`)) : r.l) }, { label: "Amount", num: 1, get: (r) => (typeof r.v === "number" ? usd(r.v) : r.v), raw: (r) => (typeof r.v === "number" ? r.v : null) }], rows.map((r) => ({ ...r, _class: r.cls || null })))); };
    const I = X.income, Cp = X.capital;
    lines("Portfolio income (Schedule B)", [
      line("Cash dividends", I.cashDiv, null, "(character set on the 1099)"), line("  less return of capital", -I.roc), line("Non-qualified dividends", I.nonQual), line("Qualified dividends", I.qualDiv),
      line("Substitute payments in lieu", I.subst), line("Interest", I.interest), line("Capital gain distributions", I.capGainDist), line("Other ordinary income", I.otherOrdinary), line("IRA withdrawals", I.ira),
      line("Margin interest paid", -I.marginInterest, null, "(deducted below as investment interest)")]);
    lines("Capital gains and losses (Schedule D)", [
      line("Short-term realized", Cp.st), line("Long-term realized", Cp.lt), line("Capital gain distributions and other gains", Cp.netLT - Cp.lt + Cp.ltCF), line("Short-term loss carried in", -Cp.stCF), line("Long-term loss carried in", -Cp.ltCF),
      line("Net capital gain / (loss)", Cp.net, "sum"), line("Taxed at long-term rates", Cp.prefGain), line("Loss deducted against ordinary income", -Cp.lossDeduction), line("Loss carried to next year", -(Cp.carryST + Cp.carryLT), "total")]);
    s.append(lotsSection());
    s.append(section("Rentals (Schedule E)", "Rent and expenses from the rent roll and expense inputs, or from the building's own tab when there is no rent roll; mortgage interest from each loan's schedule, split between rental and investment use; depreciation straight-line plus any cost segregation and bonus."));
    s.append(table([
      { label: "", get: (r) => h("strong", {}, r.name) }, { label: "Rent (after vacancy)", num: 1, get: (r) => usd(r.rent) }, { label: "Operating expenses", num: 1, get: (r) => usd(-r.opex), raw: (r) => -r.opex },
      { label: "Mortgage interest (rental)", num: 1, get: (r) => usd(-r.rentalInterest), raw: () => -1 }, { label: "Depreciation", num: 1, get: (r) => usd(-r.dep.federal), raw: () => -1 },
      { label: "Net", num: 1, get: (r) => h("strong", {}, usd(r.net)), raw: (r) => r.net }, { label: "Interest to Form 4952", num: 1, get: (r) => (r.investInterest ? usd(r.investInterest) : "—") }, { label: "Rent from", get: (r) => r.src }, { label: "Loan used", get: (r) => r.loanSrc },
    ], X.rentals));
    X.rentals.forEach((r) => { if (r.dep.bonus || r.dep.costSeg || Math.abs(r.dep.illinois - r.dep.federal) > 1 || r.depNotes.length) s.append(h("p", { class: "note" }, `${r.name}: straight-line ${usd(r.dep.straightLine)}, cost-segregated MACRS ${usd(r.dep.costSeg)}, bonus ${usd(r.dep.bonus)}${r.dep.amort ? `, loan and closing costs ${usd(r.dep.amort)}` : ""}. Illinois allows ${usd(r.dep.illinois)}.${r.depNotes.length ? " " + r.depNotes.join(" ") : ""}`)); });
    const PA = X.passive;
    lines("Passive activity limits (Form 8582)", PA.nonpassive ? [line("Net rental result", PA.net), line("Rentals treated as non-passive (real estate professional)", PA.allowed), PA.excessLoss ? line("Over the yearly business loss limit, carried forward", PA.excessLoss, "total", "(becomes a net operating loss)") : null].filter(Boolean) : [
      line("Net rental result", PA.net), line("Suspended losses carried in", -PA.priorCF), PA.allowance != null ? line("Rental loss allowance after phase-out", PA.allowance, null, "($25,000 less half of MAGI over $100,000)") : null,
      line("Allowed this year", PA.allowed, "sum"), line("Suspended, carried forward", PA.suspended, "total", "(released when the building is sold)")].filter(Boolean),
      PA.nonpassive ? null : "Without real estate professional status, rental losses (including depreciation and cost segregation) only offset passive income. Above $150,000 of MAGI the $25,000 allowance is gone.");
    const Dd = X.deductions;
    lines("Deductions", [
      line("State and local taxes", Dd.salt, null, `(${Dd.homeTax ? `Illinois ${usd(Dd.ilTax)} and home property tax ${usd(Dd.homeTax)}, ` : ""}capped at ${usd(Dd.saltCap)})`), ...X.homes.map((x) => line(`Home mortgage interest, ${x.name}`, x.interest, null, `(${usd(x.interestPaid)} paid${x.from && x.from.slice(0, 4) >= String(X.year) ? ` from ${fmtDate(x.from)}` : ""}${x.averageDebt > 750000 ? `, limited to $750,000 of a ${usd(x.averageDebt)} loan` : ""})`)), line("Investment interest (Form 4952)", Dd.investmentInterest, null, `(${usd(Dd.investmentInterestTotal)} paid, limited to ${usd(Dd.nii4952)} net investment income)`),
      line("Other itemized", Dd.other), line("Itemized total", Dd.itemized, "sum"), line("Standard deduction", Dd.standard), line(Dd.itemizing ? "Itemizing" : "Taking the standard deduction", Dd.used, "total"),
      PA.nolUsed ? line("Net operating loss from earlier years", -PA.nolUsed) : null, line("QBI deduction (Form 8995)", -X.qbi)].filter(Boolean));
    const Fd = X.federal;
    lines("Federal tax", [line("Adjusted gross income", X.agi), line("Taxable income", X.taxable, "sum"), line("  taxed at ordinary rates", X.ordinaryTaxable), line("  taxed at long-term rates", X.preferential, null, `(0%: ${usd(Fd.at0)}, 15%: ${usd(Fd.at15)}, 20%: ${usd(Fd.at20)})`),
      line("Tax on ordinary income", Fd.ordinary), line("Tax on long-term gains / qualified dividends", Fd.preferential), line("Federal income tax", Fd.total, "sum"),
      line("Net investment income tax (Form 8960)", X.niit.tax, null, `(3.8% × ${usd(X.niit.base)})`), line("Federal total", Fd.total + X.niit.tax, "total")]);
    lines("Illinois (IL-1040)", [line("Federal AGI", X.agi), line("Bonus depreciation addback, net", X.illinois.addback), line("Exemption", -X.illinois.exemption), line("Illinois base income", X.illinois.base - X.illinois.exemption, "sum"), line(`Illinois tax at ${X.marginal.illinois}%`, X.illinois.tax, "total")]);
    const Cf = X.carryforwards;
    lines(`Carried into ${X.year + 1}`, [line("Short-term capital loss", Cf.stLoss), line("Long-term capital loss", Cf.ltLoss), line("Suspended passive losses", Cf.passive), line("Investment interest", Cf.investmentInterest), Cf.qbiLoss ? line("QBI loss", Cf.qbiLoss) : null, Cf.nol ? line("Net operating loss", Cf.nol) : null].filter(Boolean),
      "Enter these as next year's carryforwards on the Inputs page once the return is filed.");
    if (X.sales.length) {
      s.append(section("If a building were sold this year", "Gain = sale price − selling costs − adjusted basis. Cost-segregated property is recaptured at ordinary rates (§1245), straight-line depreciation at up to 25% (unrecaptured §1250), the rest at long-term rates (§1231); plus 3.8% NIIT and 4.95% Illinois. A sale also frees that building's suspended passive losses. A 1031 exchange defers all of it."));
      s.append(table([
        { label: "", get: (r) => h("strong", {}, r.name) }, { label: "Price", num: 1, get: (r) => usd(r.price) }, { label: "Adjusted basis", num: 1, get: (r) => usd(r.adjBasis) }, { label: "Gain", num: 1, get: (r) => usd(r.gain), raw: (r) => r.gain },
        { label: "§1245 recapture", num: 1, get: (r) => usd(r.rec1245) }, { label: "Unrecaptured §1250", num: 1, get: (r) => usd(r.unrec1250) }, { label: "§1231 gain", num: 1, get: (r) => usd(r.g1231) },
        { label: "Tax", num: 1, get: (r) => (r.exchange ? h("span", {}, usd(0), h("span", { class: "muted small" }, ` (${usd(r.deferred)} deferred)`)) : usd(r.tax)) },
        { label: "Mortgage payoff", num: 1, get: (r) => usd(r.mortgagePayoff) }, { label: "Net cash", num: 1, get: (r) => h("strong", {}, usd(r.netCash)) },
      ], X.sales));
    }
    if (X.homeSales.length) {
      s.append(section("If the home were sold", `Gain = sale price − selling costs − cost basis. Up to ${usd(X.filingStatus === "mfj" ? 500000 : 250000)} of gain on a primary home is tax-free (§121) when it has been owned and lived in for two of the five years before the sale. This assumes that test is met; confirm it with Jason. A loss on a home isn't deductible.`));
      s.append(table([{ label: "", get: (r) => h("strong", {}, r.name) }, { label: "Price", num: 1, get: (r) => usd(r.price) }, { label: "Selling costs", num: 1, get: (r) => usd(r.costs) }, { label: "Cost basis", num: 1, get: (r) => (r.basis ? usd(r.basis) : "add it on Inputs") },
        { label: "Gain", num: 1, get: (r) => usd(r.gain), raw: (r) => r.gain }, { label: "Tax-free", num: 1, get: (r) => usd(r.excluded) }, { label: "Taxed", num: 1, get: (r) => usd(r.taxed) }, { label: "Tax", num: 1, get: (r) => usd(r.tax) }], X.homeSales));
    }
    if (X.rmd) s.append(h("p", { class: "note" }, `IRA: Jen is ${X.rmd.age} in ${X.year}; required minimum distributions start at ${X.rmd.startAge}.`));
    s.append(h("ul", { class: "jason" }, X.params.sources.map((x) => h("li", {}, h("a", { href: x.url, target: "_blank", rel: "noopener" }, x.label)))));
    root.replaceChildren(s);
  }

  /* ======================= VALUATION ======================= */
  let valSel = null;
  async function renderValuation(root) {
    root.replaceChildren(sheet("Valuation", "Loading…"));
    let D;
    try { [, D] = await Promise.all([load(true), propsData()]); } catch (e) { root.replaceChildren(sheet("Valuation", e.message)); return; }
    const ids = (D.order || Object.keys(D.properties)).filter((id) => D.properties[id].status === "active" && (D.properties[id].profile || {}).useType !== "home");
    const s = sheet("Valuation", "Cap-rate valuation: NOI from the rent roll and expenses, divided by a market cap rate. Search current cap rates for similar buildings nearby (broker surveys and sales, with sources), then apply one to set the building's value.");
    if (!ids.length) { s.append(h("p", { class: "note" }, "No active properties.")); root.replaceChildren(s); return; }
    if (!valSel || !ids.includes(valSel)) valSel = ids[0];
    s.append(h("div", { class: "periodbar" }, ids.map((id) => h("button", { type: "button", class: "pb" + (id === valSel ? " on" : ""), onclick: () => { valSel = id; renderValuation(root); } }, D.properties[id].name))));
    const pid = valSel, p = D.properties[pid], b = p.building || {}, pi = S.inputs.properties[pid] || { rentRoll: [], expenses: {} };
    const e = pi.expenses || {}, roll = sum(pi.rentRoll || [], (u) => (u.vacant ? 0 : (u.rent || 0) * 12)), typed = Object.values(e).some((v) => v > 0);
    // Without a rent roll, start from the year the building's own tab shows; those figures aren't saved from here.
    const seen = !roll ? (await window.BSWealthModel.yearFigures().catch(() => ({})))[pid] || null : null, fromTab = seen && seen.rent > 0;
    const gross0 = roll || (fromTab ? seen.rent : b.grossRent) || 0;
    const F = { gross: numIn(Math.round(gross0), "1000"), vac: numIn(fromTab ? 0 : pi.vacancyPct ?? b.vacancyPct ?? 5, "0.5"), other: numIn(0, "100"),
      tax: numIn(e.propertyTax || 0, "100"), ins: numIn(e.insurance || 0, "100"), rep: numIn(e.repairs || 0, "100"), util: numIn(e.utilities || 0, "100"), mgmt: numIn(e.managementPct || 0, "0.1"), res: numIn(e.reserves || 0, "100"), oth: numIn(e.other || (!typed ? Math.round(fromTab ? seen.opex : b.opexAnnual || 0) : 0), "100"),
      cap: numIn(b.capRate || 6.5, "0.05") };
    s.append(h("div", { class: "tax-form" },
      field("Gross potential rent $ / yr", F.gross, roll ? "From the rent roll on the Inputs page" : fromTab ? "From the building's tab" : "From the pro forma"), field("Vacancy & credit loss %", F.vac), field("Other income $ / yr", F.other, "Parking, laundry, fees"),
      field("Property tax $", F.tax), field("Insurance $", F.ins), field("Repairs & maintenance $", F.rep), field("Utilities $", F.util), field("Management % of collected", F.mgmt), field("Reserves $", F.res), field("Other expenses $", F.oth),
      field("Cap rate %", F.cap)));
    const out = h("div");
    s.append(out);
    let touched = false; // figures typed on this page are saved as the building's expenses; the starting ones aren't
    ["vac", "tax", "ins", "rep", "util", "mgmt", "res", "oth"].forEach((k) => F[k].addEventListener("input", () => { touched = true; }));
    const calc = () => {
      const g = num(F.gross.value) || 0, egi = g * (1 - (num(F.vac.value) || 0) / 100) + (num(F.other.value) || 0);
      const opex = ["tax", "ins", "rep", "util", "res", "oth"].reduce((a, k) => a + (num(F[k].value) || 0), 0) + egi * (num(F.mgmt.value) || 0) / 100;
      const noi = egi - opex, cap = num(F.cap.value) || 0;
      const loan = (seen && seen.debt) || (p.mortgage ? p.mortgage.amount : null);
      const grid = [-1, -0.5, -0.25, 0, 0.25, 0.5, 1].map((d) => cap + d).filter((c) => c > 0);
      out.replaceChildren(kpis([
        { label: "Effective gross income", value: usd(egi) }, { label: "Operating expenses", value: usd(opex), sub: egi ? `${pct((opex / egi) * 100)} expense ratio` : "" },
        { label: "NOI", value: usd(noi), lead: true }, { label: `Value at ${cap}%`, value: cap ? usd(noi / (cap / 100)) : "—", lead: true, sub: b.currentValue ? `entered value ${usd(b.currentValue)}` : "" },
        { label: "Loan to value", value: cap && loan ? pct((loan / (noi / (cap / 100))) * 100) : "—", sub: loan ? `${usd(loan)} loan${p.mortgage && p.mortgage.placeholder ? " (placeholder)" : ""}` : "" },
      ]), table([{ label: "Cap rate", get: (r) => (r.c === cap ? h("strong", {}, pct(r.c, 2)) : pct(r.c, 2)) }, { label: "Value", num: 1, get: (r) => usd(r.v) }, { label: "Per unit", num: 1, get: (r) => (b.units ? usd(r.v / b.units) : "—") }, { label: "Per sq ft", num: 1, get: (r) => (b.squareFeet ? usd(r.v / b.squareFeet) : "—") }],
        grid.map((c) => ({ c, v: noi / (c / 100), _class: c === cap ? "sum" : null }))));
      return { noi, cap };
    };
    Object.values(F).forEach((i) => i.addEventListener("input", calc));
    calc();
    s.append(h("div", { class: "toolbar" }, h("button", { class: "btn-small", type: "button", onclick: async () => {
      const { cap } = calc();
      try { await save("property", { property: pid, data: !touched ? undefined : { ...pi, vacancyPct: F.vac.value, expenses: { propertyTax: F.tax.value, insurance: F.ins.value, repairs: F.rep.value, utilities: F.util.value, managementPct: F.mgmt.value, reserves: F.res.value, other: F.oth.value } }, value: { method: "cap", capRate: cap } });
        if (window.BSProps) window.BSProps.load(true); toast(root.firstChild, `${p.name} now valued at NOI ÷ ${cap}% everywhere.`); }
      catch (err) { toast(root.firstChild, err.message, "err"); }
    } }, "Use this cap rate for the building's value"), h("span", { class: "note inline" }, "Switches the building's value to its net operating income ÷ this cap rate, and saves any expenses you changed here. The rent roll stays on the Inputs page.")));

    // market search
    s.append(section("Market cap rates", "Searches the web for current cap rates on similar buildings in the area (broker surveys, market reports and comparable sales) and lists every source. Takes about a minute."));
    const loc = txtIn(b.address, { placeholder: "Address or town, e.g. Hinsdale, IL" }), typ = sel([["multifamily", "Multifamily"], ["mixed-use", "Mixed-use"], ["retail", "Retail"], ["office", "Office"], ["industrial", "Industrial"], ["medical office", "Medical office"]], b.propertyType === "commercial" ? "retail" : "multifamily");
    const units = numIn(b.units, "1"), notes = txtIn("", { placeholder: "Class, age, condition (optional)" });
    const res = h("div");
    const go = h("button", { class: "btn-small", type: "button", onclick: async () => {
      go.disabled = true; res.replaceChildren(h("p", { class: "note" }, "Searching… this can take a minute."));
      try { const r = await api("/api/caprates", { property: pid, location: loc.value, propertyType: typ.value, units: units.value, notes: notes.value }); paintRes(r); }
      catch (err) { res.replaceChildren(h("p", { class: "note warn-text" }, err.message)); }
      go.disabled = false;
    } }, "Search current cap rates");
    s.append(h("div", { class: "tax-form" }, field("Location", loc), field("Property type", typ), field("Units", units), field("Notes", notes)), h("div", { class: "toolbar" }, go), res);
    function paintRes(r) {
      if (!r || r.none) { res.replaceChildren(h("p", { class: "note" }, "No search yet for this building.")); return; }
      const use = (c) => h("button", { class: "link-button dark", type: "button", onclick: () => { F.cap.value = c; calc(); F.cap.scrollIntoView({ behavior: "smooth", block: "center" }); } }, `use ${c}%`);
      res.replaceChildren(
        kpis([{ label: "Low", value: pct(r.low, 2) }, { label: "Mid", value: pct(r.mid, 2), lead: true }, { label: "High", value: pct(r.high, 2) }]),
        h("div", { class: "toolbar" }, h("span", { class: "muted" }, "Apply:"), r.low ? use(r.low) : null, r.mid ? use(r.mid) : null, r.high ? use(r.high) : null),
        h("p", {}, r.summary),
        table([{ label: "Source", get: (x) => (x.url ? h("a", { href: x.url, target: "_blank", rel: "noopener" }, x.title || x.publisher) : x.title) }, { label: "Publisher", get: (x) => x.publisher }, { label: "Date", get: (x) => x.date }, { label: "Cap rate", get: (x) => x.capRate }, { label: "Covers", get: (x) => x.scope }], r.sources || []),
        (r.comps || []).length ? h("div", {}, h("h4", { class: "inc-head" }, "Comparable sales"), table([{ label: "Property", get: (x) => (x.url ? h("a", { href: x.url, target: "_blank", rel: "noopener" }, x.property) : x.property) }, { label: "Location", get: (x) => x.location }, { label: "Date", get: (x) => x.date }, { label: "Price", get: (x) => x.price }, { label: "Cap rate", num: 1, get: (x) => pct(x.capRate, 2) }], r.comps)) : null,
        h("p", { class: "note" }, `Searched ${fmtWhen(r.searchedAt)} by ${who(r.searchedBy)} for ${r.query.location || "the Chicago suburbs"} (${r.query.propertyType || "multifamily"}). Figures come from published sources found by AI web search; confirm before relying on them.`));
    }
    api(`/api/caprates?property=${pid}`).then(paintRes).catch(() => {});
    root.replaceChildren(s);
  }

  /* ---------- for the Overview: accounts outside …965 ---------- */
  function accountsForOverview() { return S ? S.inputs.accounts.filter((a) => a.value) : []; }

  window.BSInputs = {
    tabs: [{ slug: "inputs", name: "Inputs" }, { slug: "taxplan", name: "Tax Plan" }, { slug: "valuation", name: "Valuation" }],
    render(slug, root) { ({ inputs: renderInputs, taxplan: renderTaxPlan, valuation: renderValuation })[slug](root); },
    load, accountsForOverview, saveDashTax, get data() { return S; },
  };
})();
