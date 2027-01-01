// Blue Sky wealth view: Overview (net worth, balance sheet, property valuations) and Cash Flow
// (a monthly forecaster with debt service and estimated taxes). Pulls together the Schwab portfolio,
// both properties and every loan on the Admin tab; assumptions are shared through /api/plan.
(function () {
  /* ---------- helpers ---------- */
  const usd = (n, d = 0) => n == null || !isFinite(n) ? "—" : (n < 0 ? "−" : "") + "$" + Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
  const usdK = (n) => n == null || !isFinite(n) ? "—" : Math.abs(n) >= 1e6 ? `${n < 0 ? "−" : ""}$${(Math.abs(n) / 1e6).toFixed(2)}M` : usd(n);
  const pct = (n, d = 1) => n == null || !isFinite(n) ? "—" : (n < 0 ? "−" : "") + Math.abs(n * 100).toFixed(d) + "%";
  const mult = (n) => n == null || !isFinite(n) ? "—" : n.toFixed(2) + "×";
  const fmtDate = (iso) => { if (!iso) return "—"; const [y, m, d] = String(iso).slice(0, 10).split("-"); return `${+m}/${+d}/${y}`; };
  const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const ymLabel = (ym) => `${MON[+ym.slice(5, 7) - 1]} ${ym.slice(0, 4)}`;
  const sum = (a, f = (x) => x) => a.reduce((s, x) => s + f(x), 0);
  const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Chicago" });
  const addMonths = (d, n) => {
    const y = +d.slice(0, 4), m = +d.slice(5, 7) - 1, day = +(d.slice(8, 10) || 1);
    const last = new Date(Date.UTC(y, m + n + 1, 0)).getUTCDate();
    return new Date(Date.UTC(y, m + n, Math.min(day, last))).toISOString().slice(0, 10);
  };
  const ymAdd = (ym, n) => addMonths(ym + "-01", n).slice(0, 7);

  const h = (tag, attrs = {}, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === "class") n.className = v;
      else if (k === "value") n.value = v;
      else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v === true ? "" : v);
    }
    for (const k of kids.flat()) if (k != null && k !== false) n.append(k.nodeType ? k : document.createTextNode(String(k)));
    return n;
  };
  const sheet = (title, lede) => h("article", { class: "sheet dash ws" }, h("h2", {}, title), lede ? h("p", { class: "lede" }, lede) : null);
  const section = (title, note) => h("div", { class: "dash-sec" }, h("h3", {}, title), note ? h("p", { class: "note" }, note) : null);
  const kpis = (items) => h("div", { class: "kpis" }, items.map((k) => h("div", { class: "kpi" + (k.lead ? " kpi--lead" : "") },
    h("div", { class: "kpi-label" }, k.label),
    h("div", { class: "kpi-value" + (String(k.value).startsWith("−") ? " neg" : "") }, k.value),
    k.sub ? h("div", { class: "kpi-sub" }, k.sub) : null)));
  function table(cols, rows, opts = {}) {
    const t = h("table", { class: "grid dgrid" + (opts.cls ? " " + opts.cls : "") });
    t.append(h("thead", {}, h("tr", {}, cols.map((c) => h("th", { class: c.num ? "num" : null }, c.label)))));
    const tb = h("tbody");
    rows.forEach((r) => tb.append(h("tr", { class: r._class || null }, cols.map((c) => {
      const v = c.get(r), raw = c.raw ? c.raw(r) : null;
      return h("td", { class: [c.num ? "num" : "", raw != null && raw < -0.004 ? "neg" : ""].filter(Boolean).join(" ") || null }, v);
    }))));
    t.append(tb);
    return h("div", { class: "sheet-scroll", tabindex: "0" }, t);
  }
  const field = (label, input, hint) => h("label", { class: "tax-field" }, h("span", {}, label), input, hint ? h("small", {}, hint) : null);
  const C = { gold: "#c9a262", navy: "#183763", sky: "#2f5e96", haze: "#8fb3d9", red: "#b42318", green: "#2e7d4f", grey: "#9aa7bb", bronze: "#a76b2d", plum: "#7d6aa8", slate: "#5b6b85" };
  const moneyTick = (v) => (Math.abs(v) >= 1e6 ? `$${(v / 1e6).toFixed(1)}M` : Math.abs(v) >= 1e3 ? `$${Math.round(v / 1e3)}K` : `$${v}`);
  function chartBox(height = 300) { const canvas = h("canvas"); return { box: h("div", { class: "chart", style: `height:${height}px` }, canvas), canvas }; }
  function draw(canvas, config) {
    if (!window.Chart) { canvas.parentElement.replaceChildren(h("p", { class: "note" }, "Chart library didn't load. Refresh to try again.")); return null; }
    Chart.defaults.font.family = '"Jost", system-ui, sans-serif';
    Chart.defaults.color = "#4a5b78";
    return new Chart(canvas, config);
  }
  const api = async (url, body) => {
    const r = await fetch(url, body ? { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : { credentials: "same-origin" });
    if (r.status === 401) { location.replace("/"); throw new Error("signed out"); }
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(d.error || "Something went wrong. Try again."); e.data = d.data; e.status = r.status; throw e; }
    return d;
  };

  document.head.append(Object.assign(document.createElement("style"), { textContent: `
.ov-warn { margin: 0.25rem 0 0.5rem; padding: 0.7rem 1rem 0.7rem 2rem; background: #fff8e6; border: 1px solid #f0dca8; border-radius: 8px; color: #5c4400; font-size: 0.875rem; }
.ov-warn li { margin: 0.2rem 0; }
.dash a.dark-link { color: #183763; font-weight: 500; }
.cf-count label { color: #0b1a33; font-size: 0.875rem; display: inline-flex; align-items: center; gap: 0.4rem; margin-right: 0.6rem; color-scheme: light; cursor: pointer; }
.cf-count .link-button { color: #183763; font-size: 0.875rem; }
` }));

  /* ---------- assumptions ---------- */
  const DEFAULTS = {
    horizon: 1,              // years; a view, never saved: the Cash Flow tab opens on one year
    incomeGrowth: 0,         // % a year, portfolio distributions
    priceGrowth: 0,          // % a year, portfolio market value
    marginMode: "hold",      // hold | paydown (surplus cash repays margin)
    fedShift: 0,             // percentage points added to floating rates
    rentGrowth: 3, expenseGrowth: 3, valueGrowth: 2, // % a year, real estate
    refiBalloons: true,      // assume balloon payments are refinanced at the same terms
    rentalTax: "passive",    // passive (losses carried) | offset: follows "real estate professional" on the Inputs page, never saved here
    taxTiming: "monthly",    // monthly set-aside | quarterly estimates
    startCash: 0,            // cash on hand at the start ($)
    otherYield: 1.5,         // % a year paid by a brokerage account with no holdings or income on file
    dealCashTo: "schwab",    // schwab | cash: where what's left of the planned deals' money goes once the purchase closes
    includeDeals: true,      // Planned Deals tab: include what is switched on (Cash Flow tab only)
  };
  let saved = null;     // last plan loaded from the server
  let draft = null;     // unsaved edits in this browser
  let years = DEFAULTS.horizon; // picked on the Cash Flow tab, for this visit only
  const A = () => ({ ...DEFAULTS, ...(saved && saved.assumptions), ...(draft && draft.assumptions), horizon: years, rentalTax: taxInputs() && taxInputs().inputs.tax.reps ? "offset" : "passive" });
  // The tax profile, tax-law figures and building tax details from the Inputs page, as last loaded or saved.
  const taxInputs = () => (window.BSInputs && window.BSInputs.data) || null;
  const items = () => (draft && draft.items) || (saved && saved.items) || [];
  function setDraft(patch) {
    draft = { assumptions: { ...(draft && draft.assumptions), ...(patch.assumptions || {}) }, items: patch.items || (draft && draft.items) || null };
    if (!draft.items) delete draft.items;
  }

  /* ---------- data ---------- */
  let cache = null, taxcore = null;
  async function loadAll(force) {
    if (cache && !force) return cache;
    const [loans, plan] = await Promise.all([api("/api/loans").catch(() => null), api("/api/plan").catch(() => ({ version: 0, assumptions: {}, items: [] })), window.BSProps ? window.BSProps.load(force).catch(() => null) : null,
      window.BSBalance ? window.BSBalance.load(force).catch(() => null) : null,
      window.BSDeals ? window.BSDeals.load(force).catch(() => null) : null,
      window.BSInputs ? window.BSInputs.load().catch(() => null) : null, // accounts outside …965 and the tax profile
      import("/taxcore.js").then((m) => { taxcore = m; }).catch((e) => console.error("tax rules", e))]);
    saved = plan;
    cache = { taxcore, loans, props: window.BSProps && window.BSProps.data, analytics: window.BSAnalytics || null, balance: window.BSBalance && window.BSBalance.data };
    return cache;
  }
  window.addEventListener("bs:data-changed", () => { cache = null; });

  /* ---------- properties ---------- */
  // The type picked on the Overview decides it. A primary home has a value and a mortgage, but no rent, operating expenses or depreciation.
  const isHome = (p) => !!(p && p.profile && p.profile.useType === "home");
  function homeView(id, D) {
    const p = D.properties[id], b = p.building || {};
    const value = b.currentValue > 0 ? b.currentValue : b.purchasePrice > 0 ? b.purchasePrice : null;
    return { id, name: p.name, p, b, home: true, value, valueBasis: b.currentValue > 0 ? `primary home, entered${b.valueAsOf ? ` ${fmtDate(b.valueAsOf)}` : ""}` : value ? "primary home, at its cost" : "", costs: b.homeCosts || 0 };
  }
  function propertyView(id, D) {
    const B = window.BSProps, p = D.properties[id], b = p.building || {};
    const t = today(), from = addMonths(t, -12);
    const T12 = B.between(id, from, t);
    const rentMonths = new Set(p.entries.filter((e) => e.date > from && e.date <= t && B.catType(e.category) === "income").map((e) => e.date.slice(0, 7))).size;
    const hasPF = b.grossRent > 0;
    const src = b.noiSource === "actual" ? "actual" : b.noiSource === "proforma" ? (hasPF ? "proforma" : "actual") : (rentMonths >= 10 || !hasPF ? "actual" : "proforma");
    // Bank transactions the feed recognized but nobody has confirmed yet count here, labeled as such.
    const bank = window.BSPropX && window.BSPropX.bank ? window.BSPropX.bank(p, B.catType) : null;
    const wait = bank && bank.waiting.n ? bank.waiting : { rent: 0, costs: 0, n: 0 };
    const gross = src === "proforma" ? b.grossRent * (1 - (b.vacancyPct || 0) / 100) : T12.rent + wait.rent;
    const potential = src === "proforma" ? b.grossRent : T12.rent + wait.rent;
    const opex = src === "proforma" ? (b.opexAnnual || 0) : T12.costs - (bank ? bank.ledgerCapital : 0) + wait.costs;
    const unconfirmed = src === "actual" && wait.n > 0;
    const noi = gross - opex;
    const cap = b.capRate > 0 ? b.capRate / 100 : null;
    let value = null, valueBasis = "";
    if ((b.valuationMethod || "cap") === "cap" && cap && noi > 0) { value = noi / cap; valueBasis = `NOI ÷ ${b.capRate}% cap rate`; }
    else if (b.currentValue > 0) { value = b.currentValue; valueBasis = `entered${b.valueAsOf ? ` ${fmtDate(b.valueAsOf)}` : ""}`; }
    else if (b.purchasePrice > 0) { value = b.purchasePrice; valueBasis = "purchase price (no value or cap rate entered)"; }
    // depreciation
    const life = b.propertyType === "commercial" || b.propertyType === "mixed" ? 39 : 27.5;
    // The filed depreciation schedule (Inputs page) when there is one: only what is still being written off counts.
    // Tenant improvements with no ready date don't count yet; on a building with no filed schedule they add to its cost basis.
    const base0 = b.purchasePrice > 0 ? b.purchasePrice * (1 - (b.landPct ?? 20) / 100) + (b.improvements || 0) : 0;
    const Sch = (b.depSchedule || []).filter((a) => !a.improvement || a.placedInService), onTop = Sch.length > 0 && Sch.every((a) => a.improvement);
    const left = Sch.filter((a) => a.life >= 27.5 || (a.placedInService && +t.slice(0, 4) < +a.placedInService.slice(0, 4) + a.life)).map((a) => ({ ...a, open: a.method === "full" ? 0 : a.cost * (1 - (a.bonusPct || 0) / 100) }));
    const basis = Sch.length ? sum(left.filter((a) => a.method !== "amort"), (a) => a.open) + (onTop ? base0 : 0) : base0;
    const pis = (Sch.length && Sch.filter((a) => a.life >= 27.5).map((a) => a.placedInService).filter(Boolean).sort()[0]) || b.placedInService || b.purchaseDate || null;
    const depAnnual = Sch.length ? sum(left, (a) => a.open / a.life) + (onTop ? base0 / life : 0) : basis ? basis / life : 0;
    const depEnd = pis ? addMonths(pis, Math.round(life * 12)) : null;
    return { id, name: p.name, p, b, src, bank, unconfirmed, rentMonths, potential, gross, opex, noi, cap, value, valueBasis, life, depBasis: basis, depAnnual, depStart: pis, depEnd,
      landAssumed: (!Sch.length || onTop) && b.landPct == null && basis > 0, scheduled: Sch.length > 0, t12: { ...T12, rent: T12.rent + wait.rent, costs: T12.costs - (bank ? bank.ledgerCapital : 0) + wait.costs } };
  }

  /* ---------- debts ---------- */
  // One record per open debt with what's needed to project it month by month.
  function inferSecures(l, D) {
    if (l.secures) return l.secures;
    if (l.kind === "margin") return "portfolio";
    const n = `${l.name || ""} ${l.notes || ""}`.toLowerCase();
    if (D) for (const id of D.order || Object.keys(D.properties)) { const nm = D.properties[id].name.toLowerCase(); if (n.includes(nm) || n.includes(nm.split(" ")[0])) return id; }
    return "other";
  }
  function debtList(L, D, an, asm) {
    const out = [];
    const fedUpper = L && L.fed && L.fed.upper;
    if (L) L.loans.filter((l) => (l.status || "open") === "open").forEach((l) => {
      const c = L.rows.find((r) => r.id === l.id) || {};
      if (c.balance == null) return;
      const floating = l.rateType === "floating";
      const rate = (c.rate ?? 0) + (floating ? asm.fedShift : 0);
      const secures = inferSecures(l, D);
      const d = { id: l.id, name: l.name, lender: l.lender, kind: l.kind, floating, rate, baseRate: c.rate, secures, guessed: !l.secures, balance: c.balance, source: "Admin tab", maturity: l.maturityDate || null, escrow: c.escrow || 0 };
      if (l.kind === "amortizing") {
        Object.assign(d, { payment: c.payment, next: c.nextPayment, left: l.maturityDate ? c.paymentsToMaturity : Math.max(0, Number(l.amortMonths || 0) - (c.paymentsMade || 0)), balloon: c.balloon || 0 });
      }
      if (l.kind === "margin") d.dayBasis = 360;
      out.push(d);
    });
    // Property mortgages entered on the Properties tab, unless an Admin loan already covers that property.
    if (D) (D.order || Object.keys(D.properties)).forEach((id) => {
      const p = D.properties[id];
      if (p.status !== "active" || !p.mortgage) return;
      if (out.some((d) => d.secures === id && d.kind !== "margin")) return;
      const B = window.BSProps, s = B.schedule(p.mortgage); if (!s) return;
      const t = today(), rest = s.rows.filter((r) => r.date > t);
      const bal = B.balanceOn(p.mortgage, t);
      if (!(bal > 0)) return;
      out.push({ id: `pm-${id}`, name: `${p.name} mortgage`, lender: p.mortgage.lender, kind: "amortizing", floating: false, rate: p.mortgage.rate, baseRate: p.mortgage.rate, secures: id, guessed: false, balance: bal, source: "building's page",
        payment: s.payment, next: rest.length ? rest[0].date : null, left: rest.length, balloon: rest.length ? rest[rest.length - 1].balloon : 0, maturity: rest.length ? rest[rest.length - 1].date : null, escrow: 0 });
    });
    // Margin implied by the positions export when no margin loan is set up on the Admin tab.
    const pos = an && an.positions;
    if (pos && pos.margin > 0 && !out.some((d) => d.kind === "margin")) {
      const rate = (fedUpper != null ? fedUpper + 0.75 : 6) + asm.fedShift;
      out.push({ id: "margin-implied", name: "Schwab margin loan", lender: "Schwab", kind: "margin", floating: true, rate, baseRate: rate - asm.fedShift, secures: "portfolio", guessed: false, balance: pos.margin, source: `positions ${fmtDate(pos.asOf)}; rate assumed Fed upper + 0.75%`, dayBasis: 360, escrow: 0 });
    }
    return out;
  }

  /* ---------- investment income ---------- */
  const NOT_SPENDABLE = new Set(["Retirement"]), SHELTERED = new Set(["hsa", "edu529"]);
  // A year of income from every account on the balance sheet: the Schwab …965 account (`main`), then each other
  // investment account from its holdings, from what it received, or as an assumed yield (est). Income inside
  // retirement accounts is listed but isn't cash to spend.
  function investmentIncome(ctx, asm, partial, main) {
    const an = ctx.analytics || {}, rec = an.accountIncome || {}, parts = [], sheltered = [];
    if (main.amount) parts.push({ id: "portfolio", name: "Schwab account …965", ...main });
    let rows = [];
    if (window.BSBalance && ctx.balance) { try { rows = window.BSBalance.compute(partial).assets; } catch (e) { console.error("investment income", e); } }
    const ids = Object.keys(rec);
    let mainDone = !!main.basis;
    for (const r of rows) {
      const inv = r.typeInfo.group === "Retirement" || SHELTERED.has(r.type) || r.type === "brokerage" || r.key === "sys:portfolio";
      if (!inv || !(r.value > 0)) continue;
      const mask = String((r.plaidAcct || r.vistaAcct || {}).mask || ""), byMask = mask.length >= 3 ? ids.filter((id) => rec[id].mask && (rec[id].mask.endsWith(mask) || mask.endsWith(rec[id].mask))) : [];
      const id = r.plaidAccountId && rec[r.plaidAccountId] ? r.plaidAccountId : byMask.length === 1 ? byMask[0] : null, k = id ? rec[id] : null;
      // The …965 account can also sit on the sheet as a Vista or Plaid row; it's counted once.
      const isMain = r.key === "sys:portfolio" || (id && id === an.portfolioAccountId) || /965$/.test(mask);
      if (isMain) { if (mainDone) continue; mainDone = true; }
      const known = k ? k.forward || (isMain ? 0 : k.received) : 0; // …965 was rebuilt in November 2026: what it used to pay says nothing about what it pays now
      const pid = isMain ? "portfolio" : `acct:${id || r.key}`;
      const p = known > 0 ? { id: pid, name: r.name, amount: known, basis: k.forward ? "current yields on its holdings" : "income received over the last 12 months", est: false }
        : { id: pid, name: r.name, amount: (r.value * (asm.otherYield || 0)) / 100, basis: `an assumed ${asm.otherYield}% yield on ${usd(r.value)}, because the site has no yields on file for it`, est: true };
      (NOT_SPENDABLE.has(r.typeInfo.group) || SHELTERED.has(r.type) ? sheltered : parts).push(p);
    }
    return { parts: parts.filter((p) => p.amount > 0), sheltered: sheltered.filter((p) => p.amount > 0) };
  }

  // A building's figures for the forecast: its bank year with gaps filled (propx.js) when there is one, else what's on file.
  const balanceRate = (debts) => { const b = sum(debts, (d) => d.balance); return { balance: b, rate: b ? sum(debts, (d) => d.balance * (d.rate || 0)) / b : 0 }; };
  function withEstimates(pv, debts) {
    const own = debts.filter((d) => d.secures === pv.id), dr = balanceRate(own);
    const E = window.BSPropX && window.BSPropX.estimate ? window.BSPropX.estimate(pv.p, { ...pv, estDebt: dr }, { interest: (dr.balance * dr.rate) / 100, principal: own.some((d) => d.kind === "amortizing") ? 1 : 0 }) : null;
    if (!E) return pv;
    if (E.amortYears) own.filter((d) => d.kind !== "amortizing" && d.kind !== "margin" && d.rate > 0).forEach((d) => { const i = d.rate / 1200; d.estPayment = (d.balance * i) / (1 - Math.pow(1 + i, -12 * E.amortYears)); d.estYears = E.amortYears; });
    return { ...pv, gross: E.gross, potential: E.gross, opex: E.opex, noi: E.noi, unconfirmed: false, est: E };
  }

  // The …965 account's holdings at their current distribution yields. A fund whose yield was never read gets the assumed
  // yield (est); a single stock with none on file is taken to pay nothing. All zeros means the yields never arrived.
  function holdingYields(pos, asm) {
    if (!pos || !pos.holdings.length) return null;
    const none = pos.holdings.every((x) => !x.yield);
    const rows = pos.holdings.map((x) => {
      const missing = none || !!x.yieldUnknown, est = missing && !/^Equit/.test(x.assetType || ""), y = est ? (asm.otherYield || 0) / 100 : x.yield || 0;
      return { symbol: x.symbol, name: x.description, value: x.marketValue, yield: y, amount: x.marketValue * y, est, missing };
    }).sort((a, b) => b.amount - a.amount || b.value - a.value);
    return { rows, assumed: rows.filter((x) => x.est), total: sum(rows, (x) => x.amount), value: sum(rows, (x) => x.value) };
  }

  /* ---------- what counts ---------- */
  // Every building and the after-tax Schwab account count unless switched off; other accounts count once switched on.
  // The Income page shares the choices (include.js). The Overview and building tabs always use the defaults.
  const onByDefault = (id) => !String(id).startsWith("acct:");
  const picked = (id) => (window.BSInclude ? window.BSInclude.isOn(id, onByDefault(id)) : onByDefault(id));

  /* ---------- the model ---------- */
  function buildModel(ctx, asm, on = onByDefault) {
    const an = ctx.analytics, D = ctx.props, L = ctx.loans;
    const t0 = today(), startYM = ymAdd(t0.slice(0, 7), 1);
    const N = Math.round(Math.min(Math.max(asm.horizon, 1), 10) * 12);
    const months = Array.from({ length: N }, (_, k) => ymAdd(startYM, k));

    // portfolio
    const pos = an && an.positions;
    const mv0 = pos ? sum(pos.holdings, (x) => x.marketValue) : 0;
    const held = holdingYields(pos, asm);
    let inc0 = held ? held.total : 0;
    const incBasis = held ? `the current distribution yield of each holding, ${fmtDate(pos.asOf)}${held.assumed.length ? `, with ${asm.otherYield}% assumed for ${held.assumed.map((x) => x.symbol).join(", ")}` : ""}` : "";

    // properties
    const dealOn = (d) => on(d.kind === "refi" ? String(d.assetKey || "").replace("sys:prop:", "").replace("sys:portfolio", "portfolio") || "other" : d.status === "closed" ? (d.final && d.final.propertyId) || "other" : `deal:${d.id}`);
    const activeIds = D ? (D.order || Object.keys(D.properties)).filter((id) => D.properties[id].status === "active") : [];
    const props = activeIds.filter((id) => !isHome(D.properties[id])).map((id) => propertyView(id, D));
    const homes = activeIds.filter((id) => isHome(D.properties[id])).map((id) => homeView(id, D)); // on the balance sheet; costs are personal
    const soon = D ? (D.order || Object.keys(D.properties)).filter((id) => D.properties[id].status === "coming-soon").map((id) => D.properties[id].name) : []; // archived buildings were removed on purpose

    // debts (the balance sheet drops removed loans, applies Plaid balances and adds liabilities entered on the Overview)
    const debts = window.BSBalance && ctx.balance ? window.BSBalance.adjustDebts(debtList(L, D, an, asm)) : debtList(L, D, an, asm);

    const allFlow = props.map((pv) => withEstimates(pv, debts)), flow = allFlow.filter((p) => on(p.id));
    const income = investmentIncome(ctx, asm, { asm, pos, mv0, props, debts }, { amount: inc0, basis: incBasis, est: !!(held && held.assumed.length) });
    const accounts = income.parts; // every account that pays into the forecast, counted or not
    income.parts = accounts.filter((p) => on(p.id)); income.accounts = accounts;
    inc0 = sum(income.parts, (p) => p.amount);

    // Planned deals: a refinance, purchase or project that starts in its own month. They never touch today's figures.
    const deals = asm.includeDeals !== false && window.BSDeals ? window.BSDeals.forModel({ startYM, debts, props: allFlow }, ((window.BSDeals.data && window.BSDeals.data.deals) || []).filter(dealOn)) : null;
    const plannedProps = deals ? deals.props : [];
    const flowProps = flow.concat(plannedProps);
    // What can be switched on and off: the after-tax Schwab account, each building, each planned purchase, then the other accounts.
    const planned = asm.includeDeals !== false && window.BSDeals && window.BSDeals.data ? (window.BSDeals.data.deals || []).filter((d) => d.on !== false && d.status !== "closed" && d.kind !== "refi") : [];
    const choices = [{ id: "portfolio", name: "Schwab account …965 (after-tax)" }, ...props.concat(homes).map((p) => ({ id: p.id, name: p.name })), ...planned.map((d) => ({ id: `deal:${d.id}`, name: d.name })),
      ...accounts.filter((p) => p.id !== "portfolio").map((p) => ({ id: p.id, name: p.name }))].map((c) => ({ ...c, on: on(c.id) }));
    const partial = choices.some((c) => !c.on && onByDefault(c.id));
    const counted = debts.filter((d) => on(d.secures || "other")); // a building or account left out takes its loans with it

    // Money left once the planned purchase closes goes into Schwab. It earns what the …965 account yields, or the assumed
    // yield; later deal costs (the fix-up) are paid from it first, then from cash.
    const settleYM = deals && asm.dealCashTo !== "cash" ? deals.settleYM : null;
    const mainPart = accounts.find((p) => p.id === "portfolio");
    const leftYield = !on("portfolio") ? 0 : mainPart && mv0 > 0 ? (mainPart.amount / mv0) * 100 : asm.otherYield || 0;

    // custom cash flows
    const custom = items().filter((i) => i.on !== false && on(i.entity || "other"));
    const customAt = (i, ym) => {
      const s = i.start.slice(0, 7), e = i.end ? i.end.slice(0, 7) : null;
      if (ym < s || (e && ym > e)) return 0;
      const k = (+ym.slice(0, 4) - +s.slice(0, 4)) * 12 + (+ym.slice(5, 7) - +s.slice(5, 7));
      const hit = i.freq === "once" ? k === 0 : i.freq === "monthly" ? true : i.freq === "quarterly" ? k % 3 === 0 : k % 12 === 0;
      return hit ? i.amount * Math.pow(1 + (i.growth || 0) / 100, Math.floor(k / 12)) : 0;
    };

    // one pass of the monthly projection; `taxByMonth` comes from the previous pass
    function run(taxByMonth) {
      const st = counted.map((d) => ({ d, bal: d.balance, paid: 0 }));
      let cash = asm.startCash || 0, dealSum = 0, left = 0; // left: deal money sitting in Schwab
      const rows = [];
      months.forEach((ym, k) => {
        const yr = Math.floor(k / 12);
        const r = { ym, k, year: ym.slice(0, 4), ent: {} };
        const E = (id) => (r.ent[id] = r.ent[id] || { inc: 0, opex: 0, interest: 0, principal: 0, balloon: 0, other: 0, tax: 0, dep: 0 });
        // portfolio income and value
        r.portIncome = (inc0 / 12 + (left * leftYield) / 1200) * Math.pow(1 + asm.incomeGrowth / 100, k / 12);
        r.portValue = mv0 * Math.pow(1 + asm.priceGrowth / 100, (k + 1) / 12) + Math.max((pos && pos.cash) || 0, 0); // cash in the account doesn't grow
        E("portfolio").inc += r.portIncome;
        // properties
        r.rent = 0; r.opex = 0;
        flowProps.forEach((pv) => {
          const plan = deals && deals.schedule[pv.id]; // a planned building, or one just bought whose fix-up plan still runs
          const sc = plan && plan(ym);
          const rent = sc ? sc.rent : (pv.gross / 12) * Math.pow(1 + asm.rentGrowth / 100, yr);
          const opex = sc ? sc.opex : (pv.opex / 12) * Math.pow(1 + asm.expenseGrowth / 100, yr);
          const e = E(pv.id); e.inc += rent; e.opex += opex;
          const ymFirst = ym + "-15";
          e.dep += sc && sc.dep != null ? sc.dep : pv.depAnnual && pv.depStart && ymFirst >= pv.depStart && (!pv.depEnd || ymFirst <= pv.depEnd) ? pv.depAnnual / 12 : 0;
          r.rent += rent; r.opex += opex;
        });
        // debts
        r.interest = 0; r.principal = 0; r.balloon = 0; r.marginInterest = 0; r.homeInterest = 0;
        r.dealCash = deals ? deals.step(ym, st) : 0; // pays off old loans, opens new ones, buys, draws and spends
        st.forEach((s) => {
          const d = s.d, e = E(d.secures === "portfolio" || flowProps.some((p) => p.id === d.secures) ? d.secures : "other");
          if (s.bal <= 0.005) return;
          const before = r.interest, owed = s.bal;
          if (d.estPayment) { // no terms on file, but the bank shows principal being paid: a level payment is assumed
            const int = (s.bal * d.rate) / 1200, prin = Math.min(Math.max(d.estPayment - int, 0), s.bal);
            s.bal -= prin; e.interest += int; e.principal += prin; r.interest += int; r.principal += prin;
          } else if (d.kind === "amortizing") {
            const nextYM = d.next ? d.next.slice(0, 7) : null;
            const due = nextYM && ym >= nextYM && (asm.refiBalloons || s.paid < d.left);
            if (!due) return;
            const int = (s.bal * d.rate) / 1200;
            const prin = Math.min(Math.max(d.payment - int, 0), s.bal);
            s.bal -= prin; s.paid++;
            e.interest += int; e.principal += prin; r.interest += int; r.principal += prin;
            if (!asm.refiBalloons && s.paid === d.left && d.maturity && s.bal > 0.5) { e.balloon += s.bal; r.balloon += s.bal; s.bal = 0; }
          } else {
            const int = (s.bal * d.rate) / 100 / 12 * (d.dayBasis === 360 ? 365 / 360 : 1);
            e.interest += int; r.interest += int;
            if (d.kind === "margin") r.marginInterest += int;
          }
          if (homes.some((x) => x.id === d.secures)) r.homeInterest += (r.interest - before) * Math.min(1, ctx.taxcore ? ctx.taxcore.HOME_DEBT_LIMIT / Math.max(owed, 1) : 1);
        });
        // custom
        r.custom = 0; r.customTaxable = 0;
        custom.forEach((i) => {
          const a = customAt(i, ym); if (!a) return;
          const e = E(i.entity && (i.entity === "portfolio" || flowProps.some((p) => p.id === i.entity)) ? i.entity : "other");
          e.other += a; r.custom += a;
          if (i.tax === "ordinary" || i.tax === "deductible") r.customTaxable += a;
        });
        homes.filter((x) => on(x.id)).forEach((x) => { const a = (x.costs / 12) * Math.pow(1 + asm.expenseGrowth / 100, yr); if (a) { E("other").other -= a; r.custom -= a; } });
        r.tax = taxByMonth ? taxByMonth[k] || 0 : 0;
        r.preTax = r.portIncome + r.rent - r.opex - r.interest - r.principal - r.balloon + r.custom;
        r.net = r.preTax - r.tax;
        // surplus cash repays margin when chosen
        r.paydown = 0;
        if (asm.marginMode === "paydown" && r.net > 0) {
          const m = st.find((s) => s.d.kind === "margin" && s.bal > 0);
          if (m) { r.paydown = Math.min(m.bal, r.net); m.bal -= r.paydown; }
        }
        cash += r.net - r.paydown + r.dealCash;
        dealSum += r.dealCash; r.toSchwab = 0; r.dealDraw = 0;
        left *= Math.pow(1 + asm.priceGrowth / 100, 1 / 12);
        if (settleYM && ym === settleYM) { const d = deals.drawAt(ym); r.toSchwab = Math.max(dealSum + d, 0); r.dealDraw = Math.min(r.toSchwab, d); }
        else if (settleYM && ym > settleYM) { if (r.dealCash > 0) r.toSchwab = r.dealCash; else r.dealDraw = Math.min(left, -r.dealCash); }
        left += r.toSchwab - r.dealDraw; cash += r.dealDraw - r.toSchwab;
        r.leftover = left; r.portValue += left;
        r.cash = cash;
        r.debtBal = sum(st, (s) => Math.max(s.bal, 0));
        r.debtBy = Object.fromEntries(st.map((s) => [s.d.id, Math.max(s.bal, 0)]));
        r.propValue = sum(props.concat(homes), (pv) => (pv.value || 0) * Math.pow(1 + asm.valueGrowth / 100, (k + 1) / 12)) + (deals ? deals.valueAt(ym) : 0);
        r.netWorth = r.portValue + r.propValue + cash - r.debtBal;
        rows.push(r);
      });
      return rows;
    }

    // Taxes by calendar year, then spread into months: the Tax Plan's own method (taxcore.js) on the forecast's income, with
    // the tax profile and the traced interest share from the Inputs page. A part year is taxed at the rates its full year would
    // reach. Only the tax these sources add is counted: other income in the profile sets the bracket, not the bill.
    const TX = ctx.taxcore && taxInputs(), F = TX && TX.params.federal;
    const invShare = (id) => (((TX && TX.inputs.properties[id]) || {}).interestInvestmentPct || 0) / 100;
    function taxes(rows) {
      const years = [...new Set(rows.map((r) => r.year))];
      const byYear = {};
      let carriedIn = null;
      const P0 = TX ? TX.inputs.tax : {};
      let cf = { passive: P0.passiveLossCarryforward || 0, inv: P0.investmentInterestCarryforward || 0, qbi: P0.qbiLossCarryforward || 0, nol: P0.nolCarryforward || 0, ilPassive: P0.passiveLossCarryforward || 0, cap: (P0.stLossCarryforward || 0) + (P0.ltLossCarryforward || 0) };
      // The carryforwards on the Inputs page go into the profile's year. A forecast that starts the year after first works out what
      // that year leaves behind (a large write-off's unused loss), on its own depreciation and the first forecast year's rent.
      const before = TX && String(+years[0] - 1) === String(P0.year || TX.params.year) ? String(+years[0] - 1) : null;
      (before ? [before, ...years] : years).forEach((y) => {
        const rs = rows.filter((r) => r.year === (y === before ? years[0] : y)), up = 12 / rs.length;
        const cu = y === before ? 1 : up; // the year before counts as a whole year, so its carryforwards aren't scaled to a part of one
        const port = sum(rs, (r) => r.portIncome), mInt = sum(rs, (r) => r.marginInterest), cust = sum(rs, (r) => r.customTaxable);
        const perProp = flowProps.map((pv) => {
          const e = rs.map((r) => r.ent[pv.id] || {}), own = (((TX && TX.inputs.properties[pv.id]) || {}).depreciation) || {};
          const filed = ctx.taxcore && TX && (own.schedule || []).length ? ctx.taxcore.depreciation(own, +y, TX.params) : null;
          const dep = filed ? filed.federal / up : sum(e, (x) => x.dep || 0), interest = sum(e, (x) => x.interest || 0), traced = interest * invShare(pv.id);
          const net = sum(e, (x) => (x.inc || 0) - (x.opex || 0)) - (interest - traced) - dep;
          return { id: pv.id, net, dep, traced, ilAdjust: filed ? (filed.federal - filed.illinois) / up : 0, ubia: filed ? ctx.taxcore.basisOf(own).depreciable : pv.depBasis || 0 };
        });
        const rentalNet = sum(perProp, (x) => x.net), traced = sum(perProp, (x) => x.traced), dep = sum(perProp, (x) => x.dep);
        const Y = { year: y, months: rs.length, port, mInt, cust, perProp, rentalNet, traced, dep, total: 0, ent: {} };
        byYear[y] = Y;
        if (!TX) return;
        const roc = port * (P0.rocPct || 0) / 100, qual = (port - roc) * (P0.cashDivQualifiedPct || 0) / 100, nonQual = port - roc - qual;
        const homeTax = sum(homes.filter((x) => on(x.id)), (x) => ((((TX.inputs.properties[x.id] || {}).expenses) || {}).propertyTax || 0)), capLoss = Math.min(F.capitalLossLimit, cf.cap);
        const T = { ...P0, passiveLossCarryforward: cf.passive * cu, investmentInterestCarryforward: cf.inv * cu, qbiLossCarryforward: cf.qbi * cu, nolCarryforward: cf.nol * cu, passiveLossCarryforwardIL: cf.ilPassive * cu };
        const X = ctx.taxcore.householdTax(TX.params, { ...T, otherOrdinaryIncome: (P0.otherOrdinaryIncome || 0) + cust * up }, { nonQual: nonQual * up, qualDiv: qual * up + (P0.otherQualifiedDividends || 0), capLossDeduction: capLoss, marginInterest: mInt * up,
          rentalNet: rentalNet * up, ilAdjust: sum(perProp, (x) => x.ilAdjust) * up, ubia: sum(perProp, (x) => x.ubia), rentalInvestInterest: traced * up, homeTax, homeInterest: sum(rs, (r) => r.homeInterest) * up });
        const base = ctx.taxcore.householdTax(TX.params, { ...P0, passiveLossCarryforward: 0, investmentInterestCarryforward: 0, qbiLossCarryforward: 0, nolCarryforward: 0 }, { qualDiv: P0.otherQualifiedDividends || 0 });
        // In a part year a loss that grows is the whole year's (one write-off), while one being used up shrinks by this part only.
        const left = (had, now) => (now > had * cu ? had + now - had * cu : now / cu);
        cf = { passive: left(cf.passive, X.suspended), inv: X.invInterestCF / cu, qbi: left(cf.qbi, X.qbiLossCF), nol: left(cf.nol, X.nolCF), ilPassive: left(cf.ilPassive, X.suspendedIL), cap: y === before ? cf.cap : cf.cap - capLoss };
        if (y === before) { delete byYear[y]; carriedIn = { year: y, loss: cf.passive + cf.nol }; return; }
        const part = (k) => (X[k] - base[k]) / up;
        Object.assign(Y, { taxable: X.taxable / up, deduction: X.deduction / up, itemizing: X.itemizing, qbi: X.qbi / up, invDed: X.invInterestDed / up, fed: part("fedIncomeTax"), niit: part("niit"), il: part("ilTax"), total: Math.max(part("total"), 0),
          agi: X.agi / up, marg: X.margOrd, passiveCF: cf.passive, invCF: cf.inv, qbiCF: cf.qbi, nonpassive: X.nonpassive });
        // Each column's share of the year's tax follows what it adds to taxable income.
        const ord = X.margOrd / 100, share = { portfolio: Math.max(nonQual * ord + qual * X.margPref / 100 - (X.itemizing ? Math.min(mInt, Y.invDed) * ord : 0), 0), other: Math.max(cust, 0) * ord };
        perProp.forEach((x) => { share[x.id] = Math.max(x.net, 0) * ord; });
        const all = sum(Object.values(share));
        Object.entries(share).forEach(([id, v]) => { Y.ent[id] = all ? (Y.total * v) / all : id === "other" ? Y.total : 0; });
      });
      const byMonth = rows.map(() => 0);
      if (asm.taxTiming === "quarterly") {
        years.forEach((y) => {
          const due = [`${y}-04`, `${y}-06`, `${y}-09`, `${+y + 1}-01`].filter((m) => m >= months[0] && m <= months[months.length - 1]);
          const T = byYear[y].total;
          if (!due.length) return;
          due.forEach((m) => { byMonth[months.indexOf(m)] += T / due.length; });
        });
      } else rows.forEach((r, k) => { byMonth[k] = byYear[r.year].total / byYear[r.year].months; });
      return { byYear, byMonth, carriedIn };
    }

    let rows = run(null);
    let tx = taxes(rows);
    rows = run(tx.byMonth);
    tx = taxes(rows); // margin paydown changes interest slightly; settle once more
    rows = run(tx.byMonth);
    // per-entity tax in each month (for the statements), proportional to the year's attribution
    rows.forEach((r, k) => {
      const Y = tx.byYear[r.year];
      Object.entries(Y.ent).forEach(([id, v]) => { if (r.ent[id] || v) { r.ent[id] = r.ent[id] || { inc: 0, opex: 0, interest: 0, principal: 0, balloon: 0, other: 0, tax: 0, dep: 0 }; r.ent[id].tax = Y.total ? (tx.byMonth[k] * v) / Y.total : 0; } });
    });

    // today's balance sheet
    const debtToday = debts.map((d) => ({ ...d }));
    const assets = [];
    if (pos) assets.push({ id: "portfolio", name: "Schwab account …965", value: mv0, basis: `${pos.holdings.length} holdings, ${fmtDate(pos.asOf)} positions` });
    if (pos && pos.cash > 0) assets.push({ id: "portfolio-cash", name: "Schwab cash", value: pos.cash, basis: fmtDate(pos.asOf), group: "portfolio" });
    props.concat(homes).forEach((pv) => assets.push({ id: pv.id, name: pv.name, value: pv.value || 0, basis: pv.value ? pv.valueBasis : "no value yet: add a cap rate or value on the building's tab", missing: !pv.value }));
    if (asm.startCash) assets.push({ id: "cash", name: "Other cash", value: asm.startCash, basis: "Cash Flow assumptions" });
    // Accounts outside …965 (IRA and others) from the Inputs page.
    const extra = window.BSInputs && window.BSInputs.accountsForOverview ? window.BSInputs.accountsForOverview() : [];
    extra.forEach((a) => assets.push({ id: `acct-${a.id}`, name: a.name, value: a.value, basis: `${a.type === "ira" ? "IRA, " : ""}${a.source === "plaid" ? "Plaid" : "entered"} ${fmtDate(a.asOf)}`, group: "accounts" }));
    const totalAssets = sum(assets, (a) => a.value), totalDebt = sum(debtToday, (d) => d.balance);

    const moved = rows.find((r) => r.toSchwab > 0) || null;
    // Which figures rest on an assumption nobody has confirmed: shown with an asterisk.
    const star = { portfolio: { inc: income.parts.some((p) => p.est) || (!!moved && leftYield > 0) } };
    flow.forEach((pv) => { if (pv.est && !(deals && deals.schedule[pv.id])) star[pv.id] = { inc: !!pv.est.star.rent, opex: !!pv.est.star.opex }; });
    counted.forEach((d) => { if (d.estPayment) (star[d.secures] = star[d.secures] || {}).principal = true; });
    const M = { portfolioOn: on("portfolio") || income.parts.length > 0, star, income, moved, leftYield, held, choices, partial, counted, usedUp: moved ? rows.find((r) => r.ym > moved.ym && r.dealDraw > 0 && r.leftover < 0.5) || null : null, flow, asm, months, rows, tax: tx, props, homes, plannedProps, deals, soon, debts: debtToday, assets, totalAssets, totalDebt, netWorth: totalAssets - totalDebt,
      mv0, inc0, incBasis, pos, taxed: !!TX, invShare, custom, startYM };
    // Today's totals follow the balance sheet (rows removed there, Plaid accounts and manual entries added there).
    if (window.BSBalance && ctx.balance) {
      try { const T = window.BSBalance.compute(M); M.totalAssets = T.totalAssets; M.totalDebt = T.totalLiab; M.netWorth = T.netWorth; M.otherAssets = T.totalAssets - (mv0 + (pos && pos.cash > 0 ? pos.cash : 0)) - sum(props.concat(homes), (p) => p.value || 0) - (asm.startCash || 0);
        // Accounts outside the forecast (IRAs, bank accounts, anything added by hand) are carried at today's value.
        rows.forEach((r) => { r.otherAssets = M.otherAssets; r.netWorth += M.otherAssets; }); }
      catch (e) { console.error("balance sheet totals", e); }
    }
    return M;
  }

  // Sum a window of model rows into a statement by entity.
  function statement(M, from, to) {
    const rs = M.rows.slice(from, to);
    const ids = [...(M.portfolioOn ? ["portfolio"] : []), ...M.flow.concat(M.plannedProps || []).map((p) => p.id), "other"];
    const col = (id) => {
      const e = rs.map((r) => r.ent[id] || {});
      const s = (k) => sum(e, (x) => x[k] || 0);
      const o = { inc: s("inc"), opex: s("opex"), interest: s("interest"), principal: s("principal"), balloon: s("balloon"), other: s("other"), tax: s("tax"), dep: s("dep") };
      o.noi = o.inc - o.opex; o.pre = o.inc - o.opex - o.interest - o.principal - o.balloon + o.other; o.net = o.pre - o.tax;
      return o;
    };
    const cols = Object.fromEntries(ids.map((id) => [id, col(id)]));
    const tot = {}; ["inc", "opex", "interest", "principal", "balloon", "other", "tax", "dep", "noi", "pre", "net"].forEach((k) => { tot[k] = sum(ids, (id) => cols[id][k]); });
    return { ids, cols, tot, months: rs.length };
  }

  // Today's model and the next 12 months, for the building pages (same numbers as the Overview).
  async function snapshot(force) { const ctx = await loadAll(force); const M = buildModel(ctx, { ...A(), includeDeals: false }); return { M, Y1: statement(M, 0, 12), ctx }; }
  // A year of each owned building as its own tab shows it (Tax Plan and Valuation). Rent is 0 when the tab itself uses the pro forma.
  // For a tax year, a building whose rent has stepped up counts what came in this year plus the current rent for the days left.
  // A tax year that's over uses what came in and went out during it.
  async function yearFigures(taxYear) {
    const { M, Y1 } = await snapshot(), forTax = !!taxYear;
    return Object.fromEntries(M.props.map((pv) => { const f = cardFigures(M, pv, Y1), n = (v) => Math.round(v || 0);
      const t = today(), year = t.slice(0, 4), left = Math.round((Date.parse(`${year}-12-31`) - Date.parse(t)) / 864e5), rent = forTax && f.E && f.E.current ? sum(pv.bank.rows.concat(f.E.rows).filter((r) => r.income && r.date.slice(0, 4) === year), (r) => r.amount) + (f.E.gross * left) / 365 : f.pv2.gross;
      const past = forTax && String(taxYear) < year && window.BSPropX && window.BSPropX.yearActual ? window.BSPropX.yearActual(pv.p, window.BSProps.catType, String(taxYear), f.E, (pv.b || {}).opexAnnual || 0) : null;
      if (past) return [pv.id, { rent: n(past.rent), opex: n(past.opex), interest: n(f.c.interest), debt: n(f.debt), value: n(f.V) }];
      return [pv.id, { rent: f.E || pv.src === "actual" ? n(rent) : 0, opex: n(f.pv2.opex), interest: n(f.c.interest), debt: n(f.debt), value: n(f.V) }]; }).concat(M.homes.map((x) => { const d = M.debts.filter((y) => y.secures === x.id); return [x.id, { rent: 0, opex: 0, interest: Math.round(sum(d, (y) => (y.balance * (y.rate || 0)) / 100)), debt: Math.round(sum(d, (y) => y.balance)), value: Math.round(x.value || 0) }]; })));
  }
  window.BSWealthModel = { isHome, estimateFor, cardFigures, yearFigures, buildModel, statement, DEFAULTS, snapshot, propertyCard: (M, pv, Y1) => propertyCard(M, pv, Y1) }; // also for testing

  /* ======================= OVERVIEW ======================= */
  const entName = (M, id) => (id === "portfolio" ? (M.income.parts.some((p) => p.id !== "portfolio") ? "Accounts" : "Schwab …965") : id === "other" ? (M.homes.length ? "Home and other" : "Other") : (M.props.concat(M.plannedProps || []).find((p) => p.id === id) || {}).name || id);
  const securedName = (M, id) => (id === "portfolio" ? "Schwab portfolio" : id === "other" ? "Other / unsecured" : (M.props.concat(M.homes, M.plannedProps || []).find((p) => p.id === id) || {}).name || id);

  async function renderOverview(root) {
    root.replaceChildren(sheet("Overview", "Loading…"));
    let ctx;
    try { ctx = await loadAll(true); } catch (e) { if (e.message !== "signed out") root.replaceChildren(sheet("Overview", e.message)); return; }
    const M = buildModel(ctx, { ...A(), includeDeals: false }); // today only; planned deals have their own section
    const s = sheet("Overview", "Everything Jen owns and owes in one place: the Schwab account, the properties, every loan and any account added from Plaid, with the next 12 months of cash flow after estimated taxes.");
    const Y1 = statement(M, 0, 12);
    const toast = (msg, kind = "ok") => { const t = h("div", { class: `ws-toast ${kind}`, role: "status" }, msg); s.prepend(t); setTimeout(() => t.remove(), kind === "err" ? 7000 : 2500); };
    const BS = window.BSBalance && ctx.balance ? window.BSBalance.render(M, () => renderOverview(root), toast) : null;
    const T = BS ? BS.totals : { totalAssets: M.totalAssets, totalLiab: M.totalDebt, netWorth: M.netWorth };
    const realEstate = BS ? sum(T.assets.filter((a) => a.key.startsWith("sys:prop:") || ["home", "reresi", "reoffice", "remedical", "reretail", "remixed", "strental", "realestate2"].includes(a.type)), (a) => a.value) : sum(M.props.concat(M.homes), (p) => p.value || 0);

    s.append(kpis([
      { label: "Net worth", value: usdK(T.netWorth), sub: `${usdK(T.totalAssets)} assets − ${usdK(T.totalLiab)} liabilities`, lead: true },
      { label: "Total assets", value: usdK(T.totalAssets), sub: `real estate ${usdK(realEstate)}, everything else ${usdK(T.totalAssets - realEstate)}` },
      { label: "Total liabilities", value: usdK(T.totalLiab), sub: M.totalDebt ? `${pct(sum(M.debts, (d) => d.balance * d.rate / 100) / M.totalDebt, 2)} weighted rate` : "" },
      { label: "Debt to assets", value: pct(T.totalAssets ? T.totalLiab / T.totalAssets : null), sub: "leverage across everything" },
      { label: "Cash flow, next 12 months", value: usd(Y1.tot.net) + (starred(M) ? "*" : ""), sub: `after ${usd(Y1.tot.tax)} estimated taxes; ${usd(Y1.tot.net / 12)} a month`, lead: true },
    ]));
    if (window.BSAttention) s.append(window.BSAttention.box(M, ctx, BS && BS.totals));
    const warn = [];
    if (M.soon.length) warn.push(`${M.soon.join(" and ")} ${M.soon.length > 1 ? "aren't" : "isn't"} switched on yet, so ${M.soon.length > 1 ? "they're" : "it's"} not included. Switch it on from the Properties tab.`);
    if (!M.pos) warn.push("No Schwab positions are on file, so the portfolio isn't included. Upload a positions export on the Upload page, or tag the Schwab account to Plaid.");
    if (warn.length) s.append(h("ul", { class: "ov-warn" }, warn.map((w) => h("li", {}, w))));

    // Balance sheet
    s.append(section("Balance sheet", "Today's values. Assets on top, liabilities below. Drag rows (or use the arrows) to reorder; link each liability to the asset it's against. Real estate is valued from net operating income and the cap rate on the building's own tab, or the value entered there."));
    if (BS) s.append(BS.el);
    const rows = BS ? T.assets.map((a) => ({ name: a.name, equity: a.equity, debt: a.debt })) : [];
    if (rows.length) {
      const { box, canvas } = chartBox(Math.max(160, rows.length * 48 + 60));
      s.append(box);
      draw(canvas, { type: "bar", data: { labels: rows.map((r) => r.name), datasets: [
        { label: "Equity", data: rows.map((r) => Math.max(r.equity, 0)), backgroundColor: C.gold, stack: "a" },
        { label: "Debt", data: rows.map((r) => r.debt), backgroundColor: C.slate, stack: "a" },
      ] }, options: { indexAxis: "y", responsive: true, maintainAspectRatio: false, plugins: { tooltip: { callbacks: { label: (c) => `${c.dataset.label}: ${usd(c.raw)}` } } }, scales: { x: { stacked: true, ticks: { callback: moneyTick } }, y: { stacked: true } } } });
    }

    // Planned deals: today beside each closing
    if (window.BSDeals && BS) { const pd = window.BSDeals.overview(M, T); if (pd) s.append(pd); }

    // Next 12 months by entity
    s.append(section(`Cash flow, ${ymLabel(M.months[0])} – ${ymLabel(M.months[Math.min(11, M.months.length - 1)])}`, "Projected from today's holdings, the property ledgers or pro forma, and each loan's schedule. Taxes follow the Tax Plan's method and the profile on the Inputs page."));
    s.append(stmtTable(M, Y1));
    if (starred(M)) s.append(h("p", { class: "note" }, "* Rests on an estimate. Each one is listed at the bottom of the Cash Flow tab."));
    s.append(h("p", { class: "note" }, h("a", { href: "#cashflow", class: "dark-link" }, "Open the Cash Flow tab"), " to change the assumptions and see every year of the forecast."));

    // Properties: one line each. The full figures are on each building's own tab.
    if (M.props.length) {
      s.append(section("Properties", "One line per building. Open a building for how its figures were worked out, its tenants, leases and ledger."));
      const lines = M.props.map((pv) => ({ pv, ...cardFigures(M, pv, Y1) }));
      s.append(table([
        { label: "Building", get: (r) => h("a", { href: window.BSProps.href(r.pv.id), class: "dark-link", onclick: () => { window.BSProps.current = r.pv.id; } }, r.pv.name) },
        { label: "Value", num: 1, get: (r) => usd(r.V) },
        { label: "Net operating income", num: 1, get: (r) => usd(r.pv2.noi) + r.S.noi, raw: (r) => r.pv2.noi },
        { label: "Cap rate", num: 1, get: (r) => (r.V ? pct(r.pv2.noi / r.V, 2) + r.S.noi : "—") },
        { label: "Debt", num: 1, get: (r) => (r.debt ? usd(r.debt) : "—") },
        { label: "Loan to value", num: 1, get: (r) => (r.V && r.debt ? pct(r.debt / r.V) : "—") },
        { label: "Debt coverage", num: 1, get: (r) => (r.ds ? mult(r.pv2.noi / r.ds) + r.any : "—") },
        { label: "Cash flow after debt", num: 1, get: (r) => usd(r.pv2.noi - r.ds) + r.any, raw: (r) => r.pv2.noi - r.ds },
      ], lines));
      if (lines.some((r) => r.any)) s.append(h("p", { class: "note" }, "* Rests on an estimate. Each one is listed on the building's own tab, under Last 12 months."));
    }

    // Debt
    s.append(section("Loan payments", "What each open loan costs a month and when it comes due. Payments are principal and interest; escrow is left out because taxes and insurance are counted as property expenses."));
    s.append(table([
      { label: "Loan", get: (r) => (r.total ? h("strong", {}, "Total") : h("span", {}, h("strong", {}, r.name), r.lender ? h("span", { class: "muted" }, ` ${r.lender}`) : null)) },
      { label: "Balance", num: 1, get: (r) => usd(r.balance) },
      { label: "Rate", num: 1, get: (r) => (r.total ? pct(r.rate / 100, 2) : `${pct(r.rate / 100, 2)}${r.floating ? " float" : ""}`) },
      { label: "Payment / month", num: 1, get: (r) => (r.payment ? usd(r.payment) : r.estPayment ? usd(r.estPayment) + "*" : r.total ? "" : usd((r.balance * r.rate) / 1200 * (r.dayBasis === 360 ? 365 / 360 : 1)) + " int.") },
      { label: "Maturity", num: 1, get: (r) => (r.maturity ? fmtDate(r.maturity) : r.payoff ? `paid off ${ymLabel(r.payoff.slice(0, 7))}` : "—") },
      { label: "Balloon", num: 1, get: (r) => (r.balloon ? usd(r.balloon) : "—") },
    ], M.debts.concat(M.debts.length ? [{ total: true, _class: "sum", balance: M.totalDebt, rate: M.totalDebt ? sum(M.debts, (d) => d.balance * d.rate) / M.totalDebt : 0 }] : [])));
    if (!M.debts.length) s.append(h("p", { class: "note" }, "No open loans are on file. Add one under Liabilities, above, or on the Admin tab."));
    s.append(h("p", { class: "note" }, `Values as of ${fmtDate(today())}. Portfolio from the ${M.pos ? fmtDate(M.pos.asOf) : "latest"} positions export; refresh it on the Upload page. Estimates for planning, not tax advice.`));
    root.replaceChildren(s);
  }

  const starred = (M) => Object.values(M.star || {}).some((x) => Object.values(x).some(Boolean));
  function stmtTable(M, S) {
    const ids = S.ids.filter((id) => id !== "other" || Object.values(S.cols.other).some((v) => Math.abs(v) > 0.5));
    const marks = M.star || {}, on = (id, keys) => keys.some((k) => (marks[id] || {})[k]);
    const line = (label, get, cls, sign = 1, keys = ["inc", "opex", "principal"]) => ({ label, cls, vals: ids.map((id) => sign * get(S.cols[id])), tot: sign * get(S.tot), stars: ids.map((id) => on(id, keys)) });
    const L = [
      line("Income: distributions and rent", (c) => c.inc, null, 1, ["inc"]),
      line("Operating expenses", (c) => c.opex, null, -1, ["opex"]),
      line("Net operating income", (c) => c.noi, "sum", 1, ["inc", "opex"]),
      line("Interest", (c) => c.interest, null, -1, ["principal"]),
      line("Principal", (c) => c.principal, null, -1, ["principal"]),
      ...(Math.abs(S.tot.balloon) > 0.5 ? [line("Balloon payments", (c) => c.balloon, null, -1, [])] : []),
      ...(Math.abs(S.tot.other) > 0.5 ? [line("Other cash flows", (c) => c.other, null, 1, [])] : []),
      line("Cash flow before taxes", (c) => c.pre, "sum"),
      line("Estimated taxes", (c) => c.tax, null, -1, []),
      line("Cash flow after taxes", (c) => c.net, "total"),
    ];
    return table([{ label: "", get: (r) => r.label }, ...ids.map((id, i) => ({ label: entName(M, id), num: 1, get: (r) => usd(r.vals[i]) + (r.stars[i] ? "*" : ""), raw: (r) => r.vals[i] })), { label: "Total", num: 1, get: (r) => h("strong", {}, usd(r.tot) + (r.stars.some(Boolean) ? "*" : "")), raw: (r) => r.tot }],
      L.map((l) => ({ ...l, _class: l.cls })));
  }

  // The building pages' figures with gaps filled (propx.js); the forecast uses the same ones. Values stay on what's on file.
  function estimateFor(M, pv, Y1) {
    if (!window.BSPropX || !window.BSPropX.estimate) return null;
    const debts = M.debts.filter((d) => d.secures === pv.id), dr = balanceRate(debts), c = Y1.cols[pv.id];
    // An assumed payoff is worked out inside the estimate, so it isn't passed in as if it were on file.
    return window.BSPropX.estimate(pv.p, { ...pv, estDebt: dr }, debts.some((d) => d.estPayment) ? { interest: (dr.balance * dr.rate) / 100, principal: 0 } : c);
  }
  // One building's headline figures, for its own page and its line on the Overview.
  function cardFigures(M, onFile, Y1) {
    const E = estimateFor(M, onFile, Y1), S = E ? E.star : { rent: "", opex: "", noi: "", ds: "" };
    const debts = M.debts.filter((d) => d.secures === onFile.id), c = Y1.cols[onFile.id];
    return { E, S, any: S.noi || S.ds, pv2: E ? { ...onFile, gross: E.gross, potential: E.gross, opex: E.opex, noi: E.noi } : onFile, V: onFile.value,
      debts, debt: sum(debts, (d) => d.balance), c, ds: E ? E.ds : c.interest + c.principal }; // ds: next 12 months' debt service
  }
  function propertyCard(M, onFile, Y1) {
    const { E, S, any, pv2: pv, debts, debt, c, ds } = cardFigures(M, onFile, Y1), wrap = h("div");
    const dsWhat = E ? E.debtWhat : ds && !c.principal ? "interest only" : "debt service"; // no payment terms on file: principal isn't in it
    const b = pv.b;
    wrap.append(section(`${pv.name}: value and returns`, E ? `From ${pv.name}'s bank transactions, ${fmtDate(addMonths(today(), -12))} – ${fmtDate(today())}.${any ? " * means estimated: the bank doesn't show it or nobody has confirmed it. Each assumption is listed under Last 12 months, below." : ""} The cash-flow forecast uses the same figures.`
      : pv.src === "proforma" ? `Net operating income from the pro forma (${usd(b.grossRent)} rent, ${b.vacancyPct || 0}% vacancy, ${usd(b.opexAnnual || 0)} expenses). Switches to actual once a year of rent is in the ledger.`
      : pv.unconfirmed ? `Estimated from ${pv.name}'s bank transactions, ${fmtDate(addMonths(today(), -12))} – ${fmtDate(today())}, before anyone has confirmed the categories.`
      : `Net operating income from the ledger, ${fmtDate(addMonths(today(), -12))} – ${fmtDate(today())} (${pv.rentMonths} month${pv.rentMonths === 1 ? "" : "s"} of rent on file).`));
    if (!(pv.noi > 0) && !pv.value) {
      wrap.append(h("p", { class: "note" }, `Add rent and expenses (or pro forma figures) and a market cap rate under Building, below, to value ${pv.name}.`));
      return wrap;
    }
    const V = pv.value, eq = V != null ? V - debt : null;
    wrap.append(kpis([
      { label: "Value", value: usd(V), sub: pv.valueBasis, lead: true },
      { label: "Net operating income", value: usd(pv.noi) + S.noi, sub: E ? "a year, before debt" : pv.unconfirmed ? "estimate from the bank, before debt" : "a year, before debt" },
      { label: "Cap rate", value: pct(V ? pv.noi / V : null, 2) + (V ? S.noi : ""), sub: pv.cap ? `market rate ${b.capRate}%` : "on the value shown" },
      { label: "Equity", value: usd(eq), sub: debt ? `${usd(debt)} debt, ${pct(V ? debt / V : null)} loan to value` : "no debt" },
      { label: "Debt coverage (DSCR)", value: ds ? mult(pv.noi / ds) + any : "—", sub: ds ? `${usd(ds)}${S.ds} ${dsWhat}, next 12 months` : "no debt service" },
    ]));
    const cf = pv.noi - ds;
    const metrics = [
      ...(pv.potential === pv.gross ? [] : [["Gross rent (potential)", usd(pv.potential) + S.rent, "pro forma"]]),
      ["Effective gross income", usd(pv.gross) + S.rent, E ? (E.current ? `current annual rent; ${usd(E.collected)} collected in the last 12 months` : "collected, with gaps filled") : pv.src === "proforma" ? `after ${b.vacancyPct || 0}% vacancy` : pv.unconfirmed ? "bank deposits, last 12 months, not confirmed" : "collected, last 12 months"],
      ["Operating expenses", usd(pv.opex) + S.opex, pv.gross ? `${pct(pv.opex / pv.gross)} of income` : ""],
      ["Net operating income", usd(pv.noi) + S.noi, ""],
      ["Cap rate on purchase price", pct(b.purchasePrice ? pv.noi / b.purchasePrice : null, 2) + (b.purchasePrice ? S.noi : ""), b.purchasePrice ? `${usd(b.purchasePrice)}${b.purchaseDate ? `, ${fmtDate(b.purchaseDate)}` : ""}` : "add the purchase price"],
      ["Cap rate on entered value", pct(b.currentValue ? pv.noi / b.currentValue : null, 2) + (b.currentValue ? S.noi : ""), b.currentValue ? usd(b.currentValue) : "no value entered"],
      ["Gross rent multiplier", pv.potential && V ? (V / pv.potential).toFixed(1) + "×" + S.rent : "—", "value ÷ gross rent"],
      ["Debt service, next 12 months", usd(ds) + S.ds, (debts.map((d) => d.name).join(", ") || "none") + (!E && ds && !c.principal ? "; interest only, add the loan's payment terms to include principal" : "")],
      ["Debt yield", pct(debt ? pv.noi / debt : null, 2) + (debt ? S.noi : ""), "NOI ÷ loan balance; lenders look for 8–10%+"],
      ["Cash flow after debt service", usd(cf) + any, dsWhat === "debt service" ? "NOI − principal and interest" : "NOI − interest"],
      ["Cash-on-equity return", pct(eq > 0 ? cf / eq : null) + (eq > 0 ? any : ""), "cash flow ÷ equity at today's value"],
      ["Break-even occupancy", pct(pv.potential ? (pv.opex + ds) / pv.potential : null) + (pv.potential ? any : ""), "share of rent needed to cover expenses and debt"],
      ...(b.squareFeet ? [["Value per square foot", usd(V && V / b.squareFeet), `${Number(b.squareFeet).toLocaleString()} sq ft`]] : []),
      ...(b.units ? [["Value per unit", usd(V && V / b.units), `${b.units} units`]] : []),
      ["Depreciation", pv.depAnnual ? `${usd(pv.depAnnual)} / yr` : "—", pv.depAnnual ? `${pv.scheduled ? "from the depreciation schedule" : `${pv.life}-year`}, basis ${usd(pv.depBasis)}${pv.landAssumed ? " (land assumed 20%)" : ""}` : "add the purchase price and date"],
    ];
    wrap.append(table([{ label: "Measure", get: (r) => r[0] }, { label: "Value", num: 1, get: (r) => r[1] }, { label: "", get: (r) => h("span", { class: "muted small" }, r[2]) }], metrics));
    if (pv.noi > 0) {
      const base = pv.cap || (V ? pv.noi / V : null);
      if (base) {
        const steps = [-0.01, -0.005, 0, 0.005, 0.01].map((d) => base + d).filter((x) => x > 0.005);
        wrap.append(h("h4", { class: "inc-head" }, "If cap rates move"));
        wrap.append(table([
          { label: "Cap rate", get: (r) => h(r.base ? "strong" : "span", {}, pct(r.cap, 2)) },
          { label: "Value", num: 1, get: (r) => usd(r.v) },
          { label: "Change", num: 1, get: (r) => (r.base ? "—" : (r.v - V >= 0 ? "+" : "") + usd(r.v - V)), raw: (r) => r.v - V },
          { label: "Equity", num: 1, get: (r) => usd(r.v - debt), raw: (r) => r.v - debt },
          { label: "Loan to value", num: 1, get: (r) => (debt ? pct(debt / r.v) : "—") },
        ], steps.map((cp) => ({ cap: cp, v: pv.noi / cp, base: Math.abs(cp - base) < 1e-9, _class: Math.abs(cp - base) < 1e-9 ? "sum" : null }))));
      }
    }
    return wrap;
  }

  /* ======================= CASH FLOW ======================= */
  async function renderCashflow(root) {
    root.replaceChildren(sheet("Cash Flow", "Loading…"));
    let ctx;
    try { ctx = await loadAll(true); } catch (e) { if (e.message !== "signed out") root.replaceChildren(sheet("Cash Flow", e.message)); return; }
    paintCashflow(root, ctx);
  }

  function paintCashflow(root, ctx) {
    const asm = A();
    const M = buildModel(ctx, asm, picked);
    // Inputs commit on "change"; removing a focused input fires another change/blur, so repaint once, after the event.
    let queued = false;
    const rerender = () => { if (queued) return; queued = true; setTimeout(() => paintCashflow(root, ctx), 0); };
    const keepY = window.scrollY;
    const s = sheet("Cash Flow forecast", "Month by month, everything you count added together: Schwab distributions, rent and expenses, loan payments, planned deals, other cash flows you add, and estimated taxes. Change what counts, or any assumption, and everything recalculates.");

    // horizon
    const hz = h("div", { class: "periodbar", role: "group", "aria-label": "Forecast length" }, h("span", { class: "pb-label" }, "Years"),
      [1, 2, 3, 5, 7, 10].map((y) => { const on = asm.horizon === y; return h("button", { type: "button", class: "pb" + (on ? " on" : ""), "aria-pressed": on ? "true" : "false", onclick: () => { years = y; rerender(); } }, String(y)); }));
    s.append(h("div", { class: "periodpick" }, hz, h("p", { class: "pb-showing" }, h("strong", {}, `${ymLabel(M.months[0])} – ${ymLabel(M.months[M.months.length - 1])}`), ` · ${M.months.length} months`)));

    if (window.BSDeals) {
      const bar = window.BSDeals.cashflowBar(asm.includeDeals !== false, (on) => { setDraft({ assumptions: { includeDeals: on } }); rerender(); });
      if (bar) s.append(bar);
    }
    if (window.BSInclude) s.append(h("div", { class: "periodpick" },
      h("div", { class: "periodbar cf-count", role: "group", "aria-label": "What counts in the forecast" }, h("span", { class: "pb-label" }, "Count"), M.choices.map((c) => window.BSInclude.box(c.id, c.name, onByDefault(c.id), rerender)),
        window.BSInclude.changed() ? h("button", { type: "button", class: "link-button", onclick: () => { window.BSInclude.reset(); rerender(); } }, "Back to the default") : null),
      h("p", { class: "note" }, "Every total, chart and tax figure on this page follows these choices, and so does the Income page. A building left out takes its loans and any planned refinance with it.")));
    const gaps = [];
    if (!M.taxed) gaps.push("Taxes: the tax profile didn't load, so no tax is counted. Reload the page.");
    if (M.portfolioOn && !M.inc0) gaps.push("No investment income is counted: the balance sheet has no brokerage account with a value.");
    M.flow.filter((p) => !p.gross && !p.opex && !(M.deals && M.deals.schedule[p.id])).forEach((p) => gaps.push(`${p.name} has no rent or expenses on file, so it adds nothing to income or costs. Add them on the building's tab.`));
    M.homes.filter((x) => M.choices.some((c) => c.id === x.id && c.on)).forEach((x) => { const e = ((((taxInputs() || {}).inputs || {}).properties || {})[x.id] || {}).expenses || {}, miss = [!(e.propertyTax > 0) && "property tax", !(e.insurance > 0) && "insurance"].filter(Boolean); if (miss.length) gaps.push(`${x.name}: no ${miss.join(" or ")} on file, so none is counted. Enter ${miss.length > 1 ? "them" : "it"} under Properties on the Inputs page.`); });
    M.counted.filter((d) => !(d.rate > 0) && !d.payment && d.balance > 0).forEach((d) => gaps.push(`${d.name} (${usd(d.balance)}) has no interest rate, so its payments aren't counted. Enter the rate on the Overview's balance sheet.`));
    if (window.BSDeals && window.BSDeals.data && !(window.BSDeals.data.deals || []).length) gaps.push(h("span", {}, "No planned deals are entered yet, so no refinance or purchase is counted. Import or add them on the ", h("a", { href: "#deals", class: "dark-link" }, "Planned Deals"), " tab."));
    if (gaps.length) s.append(h("ul", { class: "ov-warn" }, h("li", {}, h("strong", {}, "Not in the total yet")), gaps.map((g) => h("li", {}, g))));
    s.append(assumptionsPanel(M, rerender));

    const Y1 = statement(M, 0, 12), ALL = statement(M, 0, M.rows.length);
    const last = M.rows[M.rows.length - 1], one = asm.horizon === 1, mark = starred(M) ? "*" : "";
    const low = M.rows.reduce((a, r) => (r.net < a.net ? r : a), M.rows[0]);
    s.append(kpis([
      { label: "After-tax cash flow, next 12 months", value: usd(Y1.tot.net) + mark, sub: `${usd(Y1.tot.net / Math.min(12, M.rows.length))} a month`, lead: true },
      one ? { label: "Before taxes", value: usd(Y1.tot.pre) + mark, sub: `${usd(Y1.tot.tax)} estimated taxes` }
        : { label: `After-tax cash flow, ${asm.horizon} years`, value: usdK(ALL.tot.net) + mark, sub: `${usdK(ALL.tot.tax)} estimated taxes` },
      { label: "Cash at the end", value: usdK(last.cash), sub: asm.marginMode === "paydown" ? `after ${usdK(sum(M.rows, (r) => r.paydown))} of margin repaid` : M.moved ? `plus ${usdK(last.leftover)} of deal money in Schwab` : "if nothing is spent or reinvested" },
      M.partial ? { label: "Loans at the end", value: usdK(last.debtBal), sub: "on what's counted" } : { label: "Net worth", value: usdK(last.netWorth), sub: `from ${usdK(M.netWorth)} today`, lead: true },
      { label: "Weakest month", value: usd(low.net), sub: `${ymLabel(low.ym)}${low.balloon ? " (balloon)" : low.tax > Y1.tot.tax / 6 ? " (tax payment)" : ""}` },
    ]));

    // Every source side by side, adding up to the total
    s.append(section(one ? "Everything together, next 12 months" : `Everything together, ${asm.horizon} years`, "Each account, building and planned deal in its own column, adding up to the total on the right."));
    s.append(stmtTable(M, ALL));
    if (mark) s.append(h("p", { class: "note" }, "* Rests on an estimate. Each one is listed under What's in the forecast, below."));

    // Where the Schwab figure comes from, holding by holding
    if (M.held && M.income.parts.some((p) => p.id === "portfolio")) {
      const H = M.held, noPay = H.rows.filter((x) => !x.amount), miss = H.rows.filter((x) => x.missing && !x.est);
      s.append(section("Schwab distributions, holding by holding", `What the ${H.rows.length} holdings in …965 pay in a year at their current distribution yields, ${fmtDate(M.pos.asOf)}. Funds the account no longer holds aren't counted.${noPay.length ? ` ${pct(sum(noPay, (x) => x.value) / H.value, 0)} of the account is in holdings with no distributions (${noPay.map((x) => x.symbol).join(", ")}).` : ""}`));
      const D0 = h("details", { class: "lots" }, h("summary", {}, `${usd(H.total)}${H.assumed.length ? "*" : ""} a year, a ${pct(H.value ? H.total / H.value : 0, 2)} yield on ${usd(H.value)}`));
      D0.append(table([
        { label: "Holding", get: (r) => (r.total ? "Total" : h("span", {}, h("strong", {}, r.symbol), ` ${r.name || ""}`)), raw: (r) => r.symbol },
        { label: "Value", num: 1, get: (r) => usd(r.value) }, { label: "Yield", num: 1, get: (r) => pct(r.yield, 2) + (r.est ? "*" : "") }, { label: "A year", num: 1, get: (r) => usd(r.amount) + (r.est ? "*" : "") },
      ], H.rows.concat([{ total: true, _class: "sum", value: H.value, yield: H.value ? H.total / H.value : 0, amount: H.total }])));
      if (H.assumed.length) D0.append(h("p", { class: "note" }, `* No yield on file, so ${asm.otherYield}% is assumed. Change it under Assumptions.`));
      if (miss.length) D0.append(h("p", { class: "note" }, `No distributions on file for ${miss.map((x) => x.symbol).join(", ")}, so none are counted.`));
      s.append(D0);
    }

    // Stacked chart: one bar a month for a single year, one bar a year for longer
    const taxYears = [...new Set(M.rows.map((r) => r.year))];
    const periods = one ? M.rows.map((r) => r.ym) : taxYears;
    const yr = periods.map((y) => {
      const rs = M.rows.filter((r) => (one ? r.ym : r.year) === y);
      const f = (k) => sum(rs, (r) => r[k]);
      return { y: one ? ymLabel(y) : y, n: one ? 12 : rs.length, port: f("portIncome"), rent: f("rent"), opex: f("opex"), interest: f("interest"), principal: f("principal"), balloon: f("balloon"), custom: f("custom"), deal: f("dealCash"), tax: f("tax"), net: f("net"), end: rs[rs.length - 1] };
    });
    s.append(section(one ? "Money in and out, month by month" : "Year by year", "Bars above zero bring cash in; bars below take it out. The line is what's left after taxes."));
    const { box: b1, canvas: c1 } = chartBox(320);
    s.append(b1);
    const posCustom = yr.map((x) => Math.max(x.custom, 0)), negCustom = yr.map((x) => Math.min(x.custom, 0));
    draw(c1, { type: "bar", data: { labels: yr.map((x) => (x.n < 12 ? `${x.y} (${x.n} mo)` : x.y)), datasets: [
      { label: "Portfolio distributions", data: yr.map((x) => x.port), backgroundColor: C.green, stack: "c" },
      { label: "Rent", data: yr.map((x) => x.rent), backgroundColor: C.gold, stack: "c" },
      ...(posCustom.some((v) => v) ? [{ label: "Other inflows", data: posCustom, backgroundColor: C.haze, stack: "c" }] : []),
      { label: "Operating expenses", data: yr.map((x) => -x.opex), backgroundColor: C.plum, stack: "c" },
      { label: "Interest", data: yr.map((x) => -x.interest), backgroundColor: C.bronze, stack: "c" },
      { label: "Principal", data: yr.map((x) => -x.principal), backgroundColor: C.slate, stack: "c" },
      ...(yr.some((x) => x.balloon) ? [{ label: "Balloons", data: yr.map((x) => -x.balloon), backgroundColor: "#3b2f5c", stack: "c" }] : []),
      ...(negCustom.some((v) => v) ? [{ label: "Other outflows", data: negCustom, backgroundColor: C.grey, stack: "c" }] : []),
      { label: "Estimated taxes", data: yr.map((x) => -x.tax), backgroundColor: C.red, stack: "c" },
      { type: "line", label: "After-tax cash flow", data: yr.map((x) => x.net), borderColor: C.navy, backgroundColor: C.navy, borderWidth: 2.5, pointRadius: 4, order: -1 },
    ] }, options: { responsive: true, maintainAspectRatio: false, interaction: { mode: "index", intersect: false }, plugins: { tooltip: { filter: (c) => !!c.raw, callbacks: { label: (c) => `${c.dataset.label}: ${usd(c.raw)}` } } }, scales: { x: { stacked: true }, y: { stacked: true, ticks: { callback: moneyTick } } } } });

    // Annual table
    const tl = (label, get, cls, sign = 1) => ({ label, _class: cls, vals: yr.map((x) => sign * get(x)), tot: sign * sum(yr, get) });
    const lines = [
      tl("Portfolio distributions", (x) => x.port), tl("Rent", (x) => x.rent), tl("Operating expenses", (x) => x.opex, null, -1),
      tl("Interest (margin and mortgages)", (x) => x.interest, null, -1), tl("Principal", (x) => x.principal, null, -1),
      ...(yr.some((x) => x.balloon) ? [tl("Balloon payments", (x) => x.balloon, null, -1)] : []),
      ...(yr.some((x) => x.custom) ? [tl("Other cash flows", (x) => x.custom)] : []),
      tl("Cash flow before taxes", (x) => x.net + x.tax, "sum"), tl("Estimated taxes", (x) => x.tax, null, -1), tl("Cash flow after taxes", (x) => x.net, "total"),
      ...(M.rows.some((r) => r.dealCash) ? [tl("Planned deals: loan proceeds, purchase and fix-up", (x) => x.deal)] : []),
    ];
    const dealNet = sum(M.rows, (r) => r.dealCash);
    if (one && M.rows.some((r) => r.dealCash)) s.append(h("p", { class: "note" }, `Planned deals also ${dealNet < 0 ? "use" : "bring in"} ${usd(Math.abs(dealNet))} over the year: loan proceeds, less payoffs, purchases and fix-up. None of it is in after-tax cash flow.${M.moved ? ` ${usd(M.moved.toSchwab)} of it moves into Schwab in ${ymLabel(M.moved.ym)}; ${usd(last.leftover)} is still there at the end, after paying the fix-up.` : " It's in Cash at the end."}`));
    if (!one) s.append(table([{ label: "", get: (r) => r.label }, ...yr.map((x, i) => ({ label: x.n < 12 ? `${x.y}*` : x.y, num: 1, get: (r) => usd(r.vals[i]), raw: (r) => r.vals[i] })), { label: "Total", num: 1, get: (r) => h("strong", {}, usd(r.tot)), raw: (r) => r.tot }], lines));
    if (yr.some((x) => x.n < 12)) s.append(h("p", { class: "note" }, "* Partial year inside the forecast window."));

    // Monthly chart
    s.append(section("Cash building up", "Monthly after-tax cash flow, and the cash it builds up over time."));
    const { box: b2, canvas: c2 } = chartBox(280);
    s.append(b2);
    draw(c2, { type: "bar", data: { labels: M.rows.map((r) => `${MON[+r.ym.slice(5) - 1]} '${r.ym.slice(2, 4)}`), datasets: [
      { label: "After-tax cash flow", data: M.rows.map((r) => r.net), backgroundColor: M.rows.map((r) => (r.net < 0 ? C.red : C.green)), yAxisID: "y" },
      { type: "line", label: "Cumulative cash", data: M.rows.map((r) => r.cash), borderColor: C.navy, backgroundColor: C.navy, borderWidth: 2, pointRadius: 0, yAxisID: "y2" },
    ] }, options: { responsive: true, maintainAspectRatio: false, interaction: { mode: "index", intersect: false }, plugins: { tooltip: { callbacks: { label: (c) => `${c.dataset.label}: ${usd(c.raw)}` } } },
      scales: { y: { position: "left", ticks: { callback: moneyTick } }, y2: { position: "right", grid: { drawOnChartArea: false }, ticks: { callback: moneyTick } } } } });

    // Net worth: only when nothing is left out, since a part of it isn't a net worth
    if (!M.partial) {
    s.append(section("Net worth path", `Portfolio grows ${asm.priceGrowth}% a year, real estate ${asm.valueGrowth}% a year; loans follow their schedules and cash builds from the forecast.`));
    const { box: b3, canvas: c3 } = chartBox(300);
    s.append(b3);
    const pts = [{ label: "Today", port: M.mv0 + (M.pos && M.pos.cash > 0 ? M.pos.cash : 0), prop: sum(M.props.concat(M.homes), (p) => p.value || 0), cash: (asm.startCash || 0) + (M.otherAssets || 0), debt: M.totalDebt, nw: M.netWorth }]
      .concat((one ? yr.slice(-1) : yr).map((x) => ({ label: x.y, port: x.end.portValue, prop: x.end.propValue, cash: x.end.cash + (M.otherAssets || 0), debt: x.end.debtBal, nw: x.end.netWorth })));
    draw(c3, { type: "bar", data: { labels: pts.map((p) => (p.label === "Today" ? "Today" : `End ${p.label}`)), datasets: [
      { label: "Portfolio", data: pts.map((p) => p.port), backgroundColor: C.green, stack: "n" },
      { label: "Real estate", data: pts.map((p) => p.prop), backgroundColor: C.gold, stack: "n" },
      { label: "Cash", data: pts.map((p) => Math.max(p.cash, 0)), backgroundColor: C.haze, stack: "n" },
      { label: "Debt", data: pts.map((p) => -p.debt - Math.min(p.cash, 0)), backgroundColor: C.slate, stack: "n" },
      { type: "line", label: "Net worth", data: pts.map((p) => p.nw), borderColor: C.navy, backgroundColor: C.navy, borderWidth: 2.5, pointRadius: 4, order: -1 },
    ] }, options: { responsive: true, maintainAspectRatio: false, interaction: { mode: "index", intersect: false }, plugins: { tooltip: { callbacks: { label: (c) => `${c.dataset.label}: ${usd(c.raw)}` } } }, scales: { x: { stacked: true }, y: { stacked: true, ticks: { callback: moneyTick } } } } });

    }

    // Taxes
    const law = taxInputs() && taxInputs().params.year;
    s.append(section("Estimated taxes by year", h("span", {}, `Worked out the way the Tax Plan does it: federal brackets and deductions (${law || ""} law, held flat), the 3.8% net investment income tax and Illinois, on what's counted here. Filing status, real estate professional status and the other settings are on the `, h("a", { href: "#inputs", class: "dark-link" }, "Inputs"), " page.")));
    const TY = taxYears.map((y) => M.tax.byYear[y]);
    const tline = (label, get, cls) => ({ label, _class: cls, vals: TY.map(get), tot: sum(TY, get) }), any = (get) => TY.some((t) => Math.abs(get(t) || 0) > 0.5);
    s.append(table([{ label: "", get: (r) => r.label }, ...TY.map((t, i) => ({ label: t.months < 12 ? `${t.year}*` : t.year, num: 1, get: (r) => usd(r.vals[i]), raw: (r) => r.vals[i] })), { label: "Total", num: 1, get: (r) => usd(r.tot), raw: (r) => r.tot }], [
      tline("Portfolio distributions", (t) => t.port),
      tline("Rent after expenses and interest", (t) => t.rentalNet + t.dep), tline("Depreciation", (t) => -t.dep),
      ...(any((t) => t.cust) ? [tline("Other taxable cash flows", (t) => t.cust)] : []),
      tline("Standard or itemized deductions", (t) => -t.deduction), ...(any((t) => t.qbi) ? [tline("20% rental income (QBI) deduction", (t) => -t.qbi)] : []),
      tline("Taxable income", (t) => t.taxable, "sum"),
      tline("Federal income tax", (t) => t.fed), tline("3.8% net investment income tax", (t) => t.niit), tline("Illinois tax", (t) => t.il),
      tline("Estimated taxes", (t) => t.total, "total"),
    ]));
    const T0 = taxInputs() && taxInputs().inputs.tax, tn = [], noDep = M.flow.filter((p) => (p.gross || p.opex) && !TY.some((t) => t.perProp.some((x) => x.id === p.id && x.dep > 0)));
    if (T0) {
      if (noDep.length) tn.push(`${noDep.map((p) => p.name).join(" and ")}: no depreciation is counted, because the building's cost isn't on file. That makes the tax too high. Add it on the Inputs page, or upload the building tax file.`);
      if (!T0.reps) tn.push("Jen isn't marked as a real estate professional on the Inputs page, so rent also pays the 3.8% tax and rental losses only offset rent.");
      if (!T0.rentalQbi) tn.push("The 20% rental income (QBI) deduction is off on the Inputs page.");
      else if (any((t) => t.qbiCF)) tn.push(`No 20% rental income (QBI) deduction until the QBI losses carried in from earlier years are used up.`);
      if (any((t) => t.traced)) tn.push(`${usd(sum(TY, (t) => t.traced))} of mortgage interest is traced to the portfolio, so it comes off investment income instead of rent. ${usd(sum(TY, (t) => t.invDed))} of it can be used against these distributions; ${usd(TY[TY.length - 1].invCF)} carries forward.`);
      if (M.tax.carriedIn && M.tax.carriedIn.loss > 0) tn.push(`${usd(M.tax.carriedIn.loss)}* of unused ${M.tax.carriedIn.year} rental losses is carried in, estimated from ${M.tax.carriedIn.year}'s write-offs and this forecast's rent. Once the ${M.tax.carriedIn.year} return is filed, enter the filed carryforward on the Inputs page and change the tax year there.`);
      if (any((t) => t.passiveCF)) tn.push(`${usd(TY[TY.length - 1].passiveCF)} of rental losses carries forward at the end.`);
      tn.push("Capital gains and losses aren't in this forecast; the Tax Plan has them.");
    }
    if (tn.length) s.append(h("ul", { class: "jason" }, tn.map((t) => h("li", {}, t))));

    // Custom cash flows
    s.append(itemsEditor(M, rerender));

    // Monthly detail
    const det = h("details", { class: "lots" }, h("summary", {}, `Every month (${M.rows.length})`));
    det.append(table([
      { label: "Month", get: (r) => ymLabel(r.ym) },
      { label: "Distributions", num: 1, get: (r) => usd(r.portIncome) }, { label: "Rent", num: 1, get: (r) => usd(r.rent) },
      { label: "Expenses", num: 1, get: (r) => usd(-r.opex), raw: (r) => -r.opex }, { label: "Interest", num: 1, get: (r) => usd(-r.interest), raw: (r) => -r.interest },
      { label: "Principal", num: 1, get: (r) => usd(-r.principal - r.balloon), raw: (r) => -r.principal - r.balloon },
      { label: "Other", num: 1, get: (r) => (r.custom ? usd(r.custom) : "—"), raw: (r) => r.custom },
      { label: "Taxes", num: 1, get: (r) => usd(-r.tax), raw: (r) => -r.tax },
      { label: "After tax", num: 1, get: (r) => h("strong", {}, usd(r.net)), raw: (r) => r.net },
      ...(M.rows.some((r) => r.dealCash) ? [{ label: "Planned deals", num: 1, get: (r) => (r.dealCash ? usd(r.dealCash) : "—"), raw: (r) => r.dealCash }] : []),
      { label: "Cash", num: 1, get: (r) => usd(r.cash), raw: (r) => r.cash },
      ...(M.moved ? [{ label: "Deal money in Schwab", num: 1, get: (r) => (r.leftover ? usd(r.leftover) : "—") }] : []),
      { label: "Debt", num: 1, get: (r) => usd(r.debtBal) },
    ], M.rows));
    s.append(det);

    s.append(section("What's in the forecast"), h("ul", { class: "jason" },
      ...M.income.parts.map((p) => h("li", {}, `${p.name}: ${usd(p.amount)}${p.est ? "*" : ""} a year of distributions, from ${p.basis}.`)),
      ...(M.income.sheltered.length ? [h("li", {}, `Not counted as cash: about ${usd(sum(M.income.sheltered, (p) => p.amount))}${M.income.sheltered.some((p) => p.est) ? "*" : ""} a year earned inside ${M.income.sheltered.map((p) => p.name).join(", ")}, because it stays in the account.`)] : []),
      M.portfolioOn && h("li", {}, `Investment accounts: ${usd(M.inc0)}${M.income.parts.some((p) => p.est) ? "*" : ""} a year of distributions in all, growing ${asm.incomeGrowth}% a year. Holdings aren't traded; distributions are taken as cash${asm.marginMode === "paydown" ? " and any surplus repays margin" : ""}.`),
      ...M.counted.filter((d) => d.own).map((d) => h("li", {}, `${d.name}: ${usd(d.payment)} a month of principal and interest at ${+(+d.rate).toFixed(3)}%, its actual payment, until it's paid off${d.payoff ? ` (about ${ymLabel(d.payoff.slice(0, 7))})` : ""}.`)),
      ...M.counted.filter((d) => d.estPayment).map((d) => h("li", {}, `${d.name}: ${usd(d.estPayment)}* a month of principal and interest, assuming it pays off over ${d.estYears} years. Enter the real terms on the building's tab.`)),
      ...M.flow.filter((p) => !(M.deals && M.deals.schedule[p.id])).map((p) => h("li", {}, p.gross || p.opex ? `${p.name}: ${usd(p.gross)}${p.est ? p.est.star.rent : ""} rent and ${usd(p.opex)}${p.est ? p.est.star.opex : ""} expenses a year (${p.est ? (p.est.current ? "the current annual rent, and the last 12 months of costs from the bank; each assumption is on the building's tab" : "last 12 months from the bank, with gaps estimated; each assumption is on the building's tab") : p.src === "proforma" ? "pro forma" : p.unconfirmed ? "estimated from bank transactions, not confirmed" : "actual, last 12 months"}), stepping up ${asm.rentGrowth}% and ${asm.expenseGrowth}% each year.` : `${p.name}: no rent or expenses yet. Add them, or pro forma figures, on the building's tab.`)),
      ...(M.deals ? M.deals.notes.map((t) => h("li", {}, t)).concat(M.deals.deals.filter((d) => d.status !== "closed").map((d) => h("li", {}, `Planned: ${d.name}, from ${fmtDate(d.closeDate)}. Its loan proceeds, price and fix-up money are in the cash, Schwab and net worth figures, not in after-tax cash flow.`))) : []),
      ...(M.moved ? [h("li", {}, `Left after the planned deals: ${usd(M.moved.toSchwab)} moves into Schwab in ${ymLabel(M.moved.ym)}. It's assumed to earn ${M.leftYield.toFixed(2)}%* a year. Fix-up costs are assumed to be paid from it first*, then from rent and other cash${M.usedUp ? `; it runs out in ${ymLabel(M.usedUp.ym)}` : ""}. Change this under Assumptions, or on the purchase's card on Planned Deals.`)] : []),
      h("li", {}, `Loans: ${M.counted.length} counted. Amortizing loans follow their schedules${asm.refiBalloons ? "; balloons are assumed refinanced on the same terms" : "; balloons are paid in full when due"}. Floating rates ${asm.fedShift ? `move ${asm.fedShift > 0 ? "+" : ""}${asm.fedShift}% from` : "stay at"} today's Fed Funds level.`),
      h("li", {}, `Taxes: the Tax Plan's method, on what's counted here. They're ${asm.taxTiming === "quarterly" ? "paid as quarterly estimates in April, June, September and January" : "set aside evenly each month"}. These are estimates of the tax on these sources only, not a full return.`)));

    root.replaceChildren(s);
    window.scrollTo({ top: keepY });
  }

  function assumptionsPanel(M, rerender) {
    const a = A();
    const dirty = !!(draft && (Object.keys(draft.assumptions || {}).length || draft.items));
    const det = h("details", { class: "bm-details" }, h("summary", {}, `Assumptions${dirty ? " (changed, not saved)" : saved && saved.updatedBy ? `, saved by ${saved.updatedBy.split("@")[0]}` : ""}`));
    if (dirty) det.open = true;
    const numIn = (key, label, step, hint) => {
      const el = h("input", { type: "number", step, value: a[key] });
      el.addEventListener("change", () => { const v = Number(el.value) || 0; if (v === a[key]) return; setDraft({ assumptions: { [key]: v } }); rerender(); });
      return field(label, el, hint);
    };
    const pick = (key, label, opts, hint) => {
      const el = h("select", { class: "ws-select" }, opts.map(([v, l]) => { const o = h("option", { value: String(v) }, l); if (String(a[key]) === String(v)) o.selected = true; return o; }));
      el.addEventListener("change", () => { const v = el.value === "true" ? true : el.value === "false" ? false : el.value; setDraft({ assumptions: { [key]: v } }); rerender(); });
      return field(label, el, hint);
    };
    det.append(
      h("h4", { class: "inc-head" }, "Portfolio"),
      h("div", { class: "tax-form" },
        numIn("incomeGrowth", "Distribution growth % / yr", "0.5", `Starts at ${usd(M.inc0)} a year`),
        numIn("priceGrowth", "Market value growth % / yr", "0.5", "For net worth only"),
        numIn("otherYield", "Assumed yield % on accounts with no income on file", "0.25", "Marked * in the forecast"),
        pick("marginMode", "Surplus cash", [["hold", "Keep as cash"], ["paydown", "Repay the margin loan"]]),
        numIn("fedShift", "Change in floating rates (points)", "0.25", "e.g. −0.5 if the Fed cuts twice")),
      h("h4", { class: "inc-head" }, "Real estate"),
      h("div", { class: "tax-form" },
        numIn("rentGrowth", "Rent growth % / yr", "0.5"), numIn("expenseGrowth", "Expense growth % / yr", "0.5"), numIn("valueGrowth", "Property value growth % / yr", "0.5"),
        pick("refiBalloons", "Balloon payments", [[true, "Refinance on the same terms"], [false, "Pay in full when due"]])),
      h("h4", { class: "inc-head" }, "Taxes and cash"),
      h("div", { class: "tax-form" },
        pick("taxTiming", "Tax timing", [["monthly", "Set aside each month"], ["quarterly", "Quarterly estimates"]]),
        pick("dealCashTo", "Cash left after planned deals", [["schwab", "Goes into Schwab"], ["cash", "Keep as cash"]], "Once the purchase closes"),
        numIn("startCash", "Other cash on hand today $", "1000")),
      h("p", { class: "note" }, "Taxes follow the Tax Plan's rules and the tax profile on the Inputs page. Rent, expenses, cap rates and depreciation inputs are on each building's own tab; loans on the Admin tab."));
    const msg = h("span", { class: "note inline", role: "status" });
    const saveBtn = h("button", { type: "button", class: "btn-small", disabled: !dirty }, "Save as default for both of you");
    saveBtn.addEventListener("click", async () => {
      saveBtn.disabled = true; msg.textContent = "Saving…";
      try { saved = await api("/api/plan", { version: saved ? saved.version : 0, assumptions: { ...A(), horizon: undefined }, items: items() }); draft = null; rerender(); }
      catch (e) { if (e.data) { saved = e.data; } msg.textContent = e.message; saveBtn.disabled = false; }
    });
    const reset = h("button", { type: "button", class: "link-button dark", disabled: !dirty }, "Discard changes");
    reset.addEventListener("click", () => { draft = null; rerender(); });
    det.append(h("div", { class: "toolbar" }, saveBtn, reset, msg));
    return det;
  }

  function itemsEditor(M, rerender) {
    const wrap = section("Other cash flows", "Anything else to plan for: draws, a roof, a property tax appeal refund, a capital call. Positive amounts come in, negative go out. They're included above and saved with the assumptions.");
    const list = items().slice();
    const commit = (next) => { setDraft({ items: next }); rerender(); };
    const ents = [["other", "Other"], ["portfolio", "Portfolio"], ...M.props.map((p) => [p.id, p.name])];
    const FREQ = [["once", "Once"], ["monthly", "Monthly"], ["quarterly", "Quarterly"], ["annually", "Yearly"]];
    const TAXO = [["none", "Not taxable"], ["ordinary", "Taxable income"], ["deductible", "Deductible expense"]];
    if (list.length) wrap.append(table([
      { label: "On", get: (r) => { const c = h("input", { type: "checkbox" }); c.checked = r.on !== false; c.addEventListener("change", () => commit(list.map((x) => (x === r ? { ...x, on: c.checked } : x)))); return c; } },
      { label: "Name", get: (r) => r.name },
      { label: "Amount", num: 1, get: (r) => usd(r.amount), raw: (r) => r.amount },
      { label: "How often", get: (r) => (FREQ.find((f) => f[0] === r.freq) || [0, r.freq])[1] },
      { label: "From", num: 1, get: (r) => fmtDate(r.start) }, { label: "Until", num: 1, get: (r) => (r.end ? fmtDate(r.end) : r.freq === "once" ? "—" : "ongoing") },
      { label: "Growth", num: 1, get: (r) => (r.growth ? `${r.growth}%` : "—") },
      { label: "Tax", get: (r) => (TAXO.find((f) => f[0] === r.tax) || [0, ""])[1] },
      { label: "Belongs to", get: (r) => (ents.find((e) => e[0] === r.entity) || [0, "Other"])[1] },
      { label: "", get: (r) => h("button", { type: "button", class: "link-button danger", onclick: () => commit(list.filter((x) => x !== r)) }, "Remove") },
    ], list));
    const I = {
      name: h("input", { placeholder: "e.g. Roof replacement" }), amount: h("input", { type: "number", step: "100", placeholder: "−25000" }),
      freq: h("select", { class: "ws-select" }, FREQ.map(([v, l]) => h("option", { value: v }, l))),
      start: h("input", { type: "date", value: `${M.startYM}-01` }), end: h("input", { type: "date" }),
      growth: h("input", { type: "number", step: "0.5", value: "0" }),
      tax: h("select", { class: "ws-select" }, TAXO.map(([v, l]) => h("option", { value: v }, l))),
      entity: h("select", { class: "ws-select" }, ents.map(([v, l]) => h("option", { value: v }, l))),
    };
    const add = h("button", { type: "button", class: "btn-small" }, "Add");
    const err = h("span", { class: "note inline warn-text" });
    add.addEventListener("click", () => {
      const amount = Number(I.amount.value);
      if (!I.name.value.trim() || !amount || !I.start.value) { err.textContent = "Enter a name, an amount and a start date."; return; }
      commit(list.concat([{ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 8), name: I.name.value.trim(), amount, freq: I.freq.value, start: I.start.value, end: I.end.value || null, growth: Number(I.growth.value) || 0, tax: I.tax.value, entity: I.entity.value, on: true }]));
    });
    wrap.append(h("details", { class: "ws-add", open: !list.length }, h("summary", {}, "Add a cash flow"),
      h("div", { class: "tax-form" }, field("Name", I.name), field("Amount $", I.amount, "Negative for money out"), field("How often", I.freq), field("Starting", I.start), field("Until (optional)", I.end), field("Growth % / yr", I.growth), field("Tax treatment", I.tax), field("Belongs to", I.entity)),
      h("div", { class: "toolbar" }, add, err)));
    return wrap;
  }

  window.BSWealth = {
    tabs: [{ slug: "overview", name: "Overview" }, { slug: "cashflow", name: "Cash Flow" }],
    render(slug, root) { (slug === "overview" ? renderOverview : renderCashflow)(root); },
    invalidate() { cache = null; },
  };
})();
