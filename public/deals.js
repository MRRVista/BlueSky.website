// Planned Deals: a refinance, a purchase or a project that hasn't happened yet, and what each one does to the balance
// sheet, the cash and the forecast. Every assumption is edited here and saved for both users (/api/deals). Nothing on
// this tab changes today's figures until a deal is marked closed.
(function () {
  const usd = (n, d = 0) => n == null || !isFinite(n) ? "—" : (n < 0 ? "−" : "") + "$" + Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
  const pct = (n, d = 1) => n == null || !isFinite(n) ? "—" : (n < 0 ? "−" : "") + Math.abs(n * 100).toFixed(d) + "%";
  const mult = (n) => n == null || !isFinite(n) ? "—" : n.toFixed(2) + "×";
  const fmtDate = (iso) => { if (!iso) return "—"; const [y, m, d] = String(iso).slice(0, 10).split("-"); return `${+m}/${+d}/${y}`; };
  const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const ymLabel = (ym) => `${MON[+ym.slice(5, 7) - 1]} ${ym.slice(0, 4)}`;
  const sum = (a, f = (x) => x) => (a || []).reduce((s, x) => s + (f(x) || 0), 0);
  const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Chicago" });
  const ymAdd = (ym, n) => { const t = +ym.slice(0, 4) * 12 + (+ym.slice(5, 7) - 1) + n; return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`; };
  const ymDiff = (a, b) => (+b.slice(0, 4) - +a.slice(0, 4)) * 12 + (+b.slice(5, 7) - +a.slice(5, 7));
  const n0 = (v) => Number(v) || 0;

  /* ======================= THE MATH (no page needed) ======================= */
  const pmt = (principal, ratePct, months) => { const r = ratePct / 1200; return !months ? 0 : r === 0 ? principal / months : (r * principal) / (1 - Math.pow(1 + r, -months)); };
  const balAfter = (principal, ratePct, pay, k) => { const r = ratePct / 1200; return r === 0 ? principal - pay * k : principal * Math.pow(1 + r, k) - (pay * (Math.pow(1 + r, k) - 1)) / r; };

  function refi(d, payoffToday) {
    const amount = n0(d.amount), payoff = d.payoff != null && d.payoff !== "" ? n0(d.payoff) : n0(payoffToday);
    const lenderFee = amount * n0(d.lenderFeePct) / 100, brokerFee = amount * n0(d.brokerFeePct) / 100, costs = lenderFee + brokerFee + n0(d.otherCosts);
    const months = Math.round(n0(d.amortYears) * 12), payment = pmt(amount, n0(d.rate), months), term = Math.round(n0(d.termYears || d.amortYears) * 12);
    return { amount, payoff, lenderFee, brokerFee, costs, cashOut: amount - payoff - costs, payment, service: payment * 12, term, balloon: Math.max(balAfter(amount, n0(d.rate), payment, term), 0), dscr: d.noi > 0 && payment ? d.noi / (payment * 12) : null };
  }

  function purchase(d, sfOverride) {
    const sf = sfOverride || n0(d.squareFeet), price = n0(d.price), closing = price * n0(d.closingPct) / 100;
    const rent = sum((d.rentRoll || []).filter((r) => r.status === "paying"), (r) => n0(r.monthly) * 12);
    const vacantAsk = sum((d.rentRoll || []).filter((r) => r.status === "vacant"), (r) => n0(r.monthly) * 12);
    const opex = sum(d.expenses, (e) => n0(e.amount)), back = sum((d.expenses || []).filter((e) => e.paidBack), (e) => n0(e.amount));
    const occ = n0(d.newOccupancyPct) / 100, newRent = n0(d.newRentPsf) * sf * occ, paidBack = back * occ, income = newRent + paidBack, reserves = income * n0(d.reservePct) / 100;
    const noiNow = rent - opex, noiDone = income - opex - reserves, cap = n0(d.capRate) / 100, valueDone = cap ? noiDone / cap : null;
    const suites = n0(d.suitePsf) * sf, fixup = suites + n0(d.exterior) + n0(d.leasing), allIn = price + closing + fixup;
    const maxPrice = valueDone != null ? (valueDone * (1 - n0(d.targetProfitPct) / 100) - fixup) / (1 + n0(d.closingPct) / 100) : null;
    return { sf, price, closing, cashToClose: price + closing, rent, vacantAsk, opex, back, noiNow, newRent, paidBack, reserves, noiDone, valueDone, suites, fixup, allIn, maxPrice, profit: valueDone != null ? valueDone - allIn : null, returnNow: price + closing ? noiNow / (price + closing) : null, returnDone: allIn ? noiDone / allIn : null };
  }

  // The fix-up by year after closing: old leases run until their suite is renovated, a renovated suite earns about a
  // quarter of a year's new rent in the year the work is done, and vacant space is renovated first.
  function purchaseYear(d, y) {
    const P = purchase(d), S = (d.schedule || []).map((x) => n0(x) / 100), occ0 = Math.min(Math.max(n0(d.occupiedPct ?? 100) / 100, 0), 1);
    let vacant = 1 - occ0, old = occ0, done = 0, b = 0, ending = 0;
    for (let i = 0; i <= y; i++) {
      if (i) { done += b; old = Math.max(0, old - ending); }
      b = S[i] || 0; const fromVacant = Math.min(vacant, b); vacant -= fromVacant; ending = b - fromVacant;
    }
    const g = Math.pow(1 + n0(d.rentGrowth) / 100, y), eg = Math.pow(1 + n0(d.expenseGrowth) / 100, y), share = done + 0.25 * b;
    const oldRent = occ0 ? (P.rent / occ0) * Math.max(0, old - 0.5 * ending) : 0, newRent = P.newRent * g * share, paidBack = P.paidBack * eg * share;
    const rent = oldRent + newRent + paidBack, reserves = rent * n0(d.reservePct) / 100, opex = P.opex * eg + reserves;
    const fix = (P.suites + n0(d.leasing)) * b + (y === 0 ? n0(d.exterior) : 0);
    return { y, renovated: b, oldRent, newRent, paidBack, rent, reserves, opex, noi: rent - opex, fix };
  }
  const lastFixYear = (d) => { let k = 0; (d.schedule || []).forEach((x, i) => { if (n0(x) > 0) k = i; }); return k; };

  function project(d) {
    const cost = n0(d.cost) + n0(d.extraCost), down = cost * (d.downPct == null || d.downPct === "" ? 100 : n0(d.downPct)) / 100, loan = cost - down;
    return { cost, down, loan, payment: loan ? pmt(loan, n0(d.rate), Math.round(n0(d.termYears) * 12)) : 0 };
  }
  function projectYear(d, y) {
    const units = n0(d.units), kwh = units * n0(d.usePerDay) * 365 * Math.pow(1 + n0(d.useGrowth) / 100, y), sg = Math.pow(1 + n0(d.serviceGrowth) / 100, y);
    const g = (v) => Math.pow(1 + n0(v) / 100, y), rent = kwh * n0(d.price) * g(d.priceGrowth), opex = kwh * n0(d.energyCost) * g(d.energyGrowth) + serviceCost(d, kwh, units, sg) + n0(d.otherOpex);
    return { y, kwh, rent, opex, noi: rent - opex };
  }
  const serviceCost = (d, kwh, units, sg) => Math.max(kwh * n0(d.serviceFee) * sg, units * n0(d.serviceMin) * 12);

  // A project's own numbers over 15 years. Money in and out before tax; the loan is shown apart from the project's own return.
  const LIFE = 15;
  function projectPlan(d) {
    const J = project(d), rate = n0(d.discountRate == null || d.discountRate === "" ? 10 : d.discountRate) / 100, service = J.payment * 12, term = Math.min(Math.ceil(n0(d.termYears)), LIFE);
    let cum = -J.cost, npv = -J.cost, payback = null;
    const years = Array.from({ length: LIFE }, (_, y) => {
      const f = projectYear(d, y), debt = J.loan && y < term ? service * Math.min(n0(d.termYears) - y, 1) : 0;
      if (payback == null && f.noi > 0 && cum + f.noi >= 0) payback = y - cum / f.noi;
      cum += f.noi; npv += f.noi / Math.pow(1 + rate, y + 1);
      return { ...f, debt, after: f.noi - debt, cum };
    });
    const loanYears = years.slice(0, term);
    return { ...J, rate, service, years, npv, payback, avgRent: sum(years, (x) => x.rent) / LIFE, cover1: service ? years[0].noi / service : null, coverAvg: service && loanYears.length ? sum(loanYears, (x) => x.noi) / sum(loanYears, (x) => x.debt) : null };
  }
  // The use a day, per unit, at which the first year's net income just covers the loan payment (or its costs, with no loan).
  function breakEvenUse(d) {
    const need = project(d).payment * 12, noi = (u) => projectYear({ ...d, usePerDay: u }, 0).noi;
    let lo = 0, hi = 5000; if (!n0(d.units) || noi(hi) < need) return null;
    for (let i = 0; i < 60; i++) { const m = (lo + hi) / 2; if (noi(m) >= need) hi = m; else lo = m; }
    return hi;
  }

  // Month a deal happens in the forecast. A planned date that has already passed moves to the next month.
  const monthOf = (d, startYM) => { const ym = String(d.closeDate).slice(0, 7); return startYM && ym < startYM ? startYM : ym; };
  const ordered = (list) => list.slice().sort((a, b) => (a.closeDate < b.closeDate ? -1 : a.closeDate > b.closeDate ? 1 : a.kind === "refi" ? -1 : b.kind === "refi" ? 1 : 0));
  const entOf = (key) => (String(key || "").startsWith("sys:prop:") ? key.slice(9) : key === "sys:portfolio" ? "portfolio" : "other");

  // Everything the Cash Flow model needs, given the deals that are switched on. step() runs once a month inside each pass.
  function forModel({ startYM, props }, list = (data && data.deals) || []) {
    const on = ordered(list.filter((d) => d.on !== false && (d.status !== "closed" || d.kind === "refi" || (d.kind === "purchase" && d.final && d.final.propertyId && props.some((p) => p.id === d.final.propertyId)))));
    if (!on.length) return null;
    const plannedProps = [], schedule = {}, events = [], values = [], notes = [];
    on.forEach((d) => {
      const closed = d.status === "closed", ym0 = closed ? d.final.closeDate.slice(0, 7) : monthOf(d, startYM), id = `deal:${d.id}`;
      if (d.kind === "refi") {
        if (!closed) events.push({ ym: ym0, d, id, kind: "refi" });
        // A building with no rent or expenses on the site would show the new loan's payments with no income to pay them.
        const pv = props.find((p) => p.id === entOf(d.assetKey));
        if (pv && ((!pv.gross && !pv.opex) || pv.unconfirmed) && d.noi > 0) { schedule[pv.id] = () => ({ rent: d.noi / 12, opex: 0, dep: null }); notes.push(`${pv.name}: ${pv.unconfirmed ? "its bank transactions aren't confirmed yet" : "no rent or expenses are on the site"}, so the forecast uses the lender's net income of ${usd(d.noi)} a year, held flat, until they're ${pv.unconfirmed ? "confirmed on the building's tab" : "entered on the building's tab"}.`); }
        return;
      }
      const ent = closed ? d.final.propertyId : id;
      if (d.kind === "purchase") {
        const P = purchase(d), years = {}, Y = (y) => (years[y] = years[y] || purchaseYear(d, y));
        const fixAt = (ym) => { const k = ymDiff(ym0, ym); return k < 0 ? 0 : Y(Math.floor(k / 12)).fix / 12; };
        const spent = (ym) => { const k = ymDiff(ym0, ym); if (k < 0) return 0; let s = 0; for (let i = 0; i <= k; i++) { const m = ymAdd(ym0, i); if (!closed || m >= startYM) s += Y(Math.floor(i / 12)).fix / 12; } return s; };
        schedule[ent] = (ym) => { const k = ymDiff(ym0, ym); if (k < 0) return { rent: 0, opex: 0, dep: 0 }; const f = Y(Math.floor(k / 12)); return { rent: f.rent / 12, opex: f.opex / 12, dep: closed ? null : (P.price * (1 - n0(d.landPct ?? 20) / 100) + spent(ym)) / 39 / 12 }; };
        // Carried at what it cost plus the fix-up money spent, not at the hoped-for value when done.
        values.push((ym) => (ymDiff(ym0, ym) < 0 ? 0 : (closed ? 0 : P.price) + spent(ym)));
        events.push({ ym: ym0, d, id, ent, kind: "purchase", closed, P, fixAt, lastFix: ymAdd(ym0, lastFixYear(d) * 12 + 11) });
      } else {
        const J = project(d);
        schedule[ent] = (ym) => { const k = ymDiff(ym0, ym); if (k < 0) return { rent: 0, opex: 0, dep: 0 }; const f = projectYear(d, Math.floor(k / 12)); return { rent: f.rent / 12, opex: f.opex / 12, dep: 0 }; };
        values.push((ym) => (ymDiff(ym0, ym) < 0 ? 0 : J.cost));
        events.push({ ym: ym0, d, id, ent, kind: "project", J });
      }
      if (!closed) plannedProps.push({ id, name: d.name, planned: true, gross: 0, opex: 0, value: 0 });
    });
    const loanState = (o) => ({ d: { kind: "amortizing", floating: false, balance: 0, escrow: 0, planned: true, ...o }, bal: 0, paid: 0 });
    function step(ym, st) {
      let cash = 0;
      events.forEach((e) => {
        const d = e.d;
        if (e.kind === "refi" && ym === e.ym) {
          const olds = st.filter((s) => (d.payoffKeys || []).includes(s.d.key || s.d.id)), owed = sum(olds, (s) => s.bal);
          olds.forEach((s) => { s.bal = 0; });
          const R = refi(d, owed), s = loanState({ id: e.id, name: `${d.name} (new loan)`, rate: n0(d.rate), baseRate: n0(d.rate), secures: entOf(d.assetKey), payment: R.payment, next: d.firstPayment && d.firstPayment.slice(0, 7) >= ym ? d.firstPayment : `${ymAdd(ym, 1)}-01`, left: R.term, maturity: `${ymAdd(ym, R.term)}-01` });
          s.bal = R.amount; st.push(s); cash += R.cashOut;
        }
        if (e.kind === "purchase") {
          if (!e.closed && ym === e.ym) cash -= e.P.cashToClose;
          const fix = !e.closed || ymDiff(e.ym, ym) >= 0 ? e.fixAt(ym) : 0;
          if (d.fixupPaidWith === "loan") {
            let s = st.find((x) => x.d.id === `${e.id}:fix`);
            if (!s && fix) { s = loanState({ id: `${e.id}:fix`, kind: "fixup", name: `${d.name} fix-up loan`, rate: n0(d.fixupRate), baseRate: n0(d.fixupRate), secures: e.ent }); st.push(s); }
            if (s) {
              s.bal += fix; // interest only while the money is being drawn, then it pays down
              if (ym > e.lastFix && s.d.kind !== "amortizing") { const n = Math.round(n0(d.fixupAmortYears) * 12); Object.assign(s.d, { kind: "amortizing", payment: pmt(s.bal, n0(d.fixupRate), n), next: `${ym}-01`, left: n, maturity: null }); }
            }
          } else cash -= fix;
        }
        if (e.kind === "project" && ym === e.ym) {
          cash -= e.J.down;
          if (e.J.loan) { const n = Math.round(n0(d.termYears) * 12), s = loanState({ id: `${e.id}:loan`, name: `${d.name} loan`, rate: n0(d.rate), baseRate: n0(d.rate), secures: e.ent, payment: e.J.payment, next: `${ymAdd(ym, 1)}-01`, left: n, maturity: null }); s.bal = e.J.loan; st.push(s); }
        }
      });
      return cash;
    }
    // Once the last planned purchase closes (or the refinance, with no purchase), what's left of the money is free to invest.
    const open = events.filter((e) => !e.closed && e.kind !== "project"), buys = open.filter((e) => e.kind === "purchase");
    const settleYM = open.some((e) => e.kind === "refi") ? (buys.length ? buys : open).map((e) => e.ym).sort().pop() : null;
    return { deals: on, props: plannedProps, schedule, notes, settleYM, step,
      drawAt: (ym) => sum(events.filter((e) => e.kind === "purchase" && e.d.fixupPaidWith !== "loan" && ym >= e.ym), (e) => e.fixAt(ym)), valueAt: (ym) => sum(values, (f) => f(ym)) };
  }

  // The refinance money: in from the refinance, out for purchases, fix-ups and projects, helped by what those earn.
  function moneyPath(list, payoffOf, months = 72) {
    const on = ordered(list.filter((d) => d.on !== false && d.status !== "closed"));
    if (!on.length) return null;
    const start = on[0].closeDate.slice(0, 7), M = forModel({ startYM: start, props: [] }, on), st = [];
    // The old loan is needed only for its payoff amount here.
    on.filter((d) => d.kind === "refi").forEach((d) => (d.payoffKeys || []).slice(0, 1).forEach((k) => st.push({ d: { key: k, id: k, kind: "old" }, bal: payoffOf(d), paid: 0 })));
    let cash = 0; const rows = [];
    for (let k = 0; k < months; k++) {
      const ym = ymAdd(start, k); cash += M.step(ym, st);
      M.props.forEach((p) => { const f = M.schedule[p.id](ym); cash += f.rent - f.opex; });
      st.forEach((s) => { // loans that belong to a purchase or project; the refinanced building pays its own loan from its rent
        if (!String(s.d.secures || "").startsWith("deal:") || s.bal <= 0.005) return;
        const int = (s.bal * s.d.rate) / 1200;
        if (s.d.kind === "amortizing") { if (ym < s.d.next.slice(0, 7)) return; const pr = Math.min(Math.max(s.d.payment - int, 0), s.bal); s.bal -= pr; cash -= int + pr; } else cash -= int;
      });
      rows.push({ ym, cash });
    }
    const firstUse = on.find((d) => d.kind !== "refi"), from = firstUse ? firstUse.closeDate.slice(0, 7) : start;
    const after = rows.filter((r) => r.ym >= from), low = after.reduce((a, r) => (r.cash < a.cash - 0.005 ? r : a), after[0] || rows[0]);
    return { rows, low };
  }

  // Today, then the balance sheet after each closing in date order.
  function stages(list, T, payoffOf, toSchwab = true) {
    const cols = [{ label: "Today", date: null, realEstate: T.realEstate, other: T.other, cash: 0, debt: T.debt }];
    ordered(list.filter((d) => d.on !== false && d.status !== "closed")).forEach((d) => {
      const p = cols[cols.length - 1], c = { ...p, label: `After ${d.name}`, date: d.closeDate };
      if (d.kind === "refi") { const R = refi(d, payoffOf(d)); c.debt += R.amount - R.payoff; c.cash += R.cashOut; }
      else if (d.kind === "purchase") { const P = purchase(d); c.realEstate += P.price; c.cash -= P.cashToClose; }
      else { const J = project(d); c.other += J.cost; c.cash -= J.down; c.debt += J.loan; }
      cols.push(c);
    });
    // What's left when the last purchase closes goes into Schwab, unless the Cash Flow assumption says to keep it as cash.
    const live = list.filter((d) => d.on !== false && d.status !== "closed"), buys = live.filter((d) => d.kind === "purchase"), refis = live.filter((d) => d.kind === "refi");
    const settle = toSchwab && refis.length ? (buys.length ? buys : refis).map((d) => d.closeDate).sort().pop() : null;
    cols.forEach((c) => { c.schwab = settle && c.date && c.date >= settle ? Math.max(c.cash, 0) : 0; c.assets = c.realEstate + c.other + c.cash; c.net = c.assets - c.debt; });
    return cols;
  }

  /* ======================= DATA ======================= */
  let data = null;
  const api = async (body) => {
    const r = await fetch("/api/deals", body ? { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : { credentials: "same-origin" });
    if (r.status === 401) { location.replace("/"); throw new Error("signed out"); }
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { if (d.data) data = d.data; throw new Error(d.error || "Something went wrong. Try again."); }
    return d;
  };
  async function load(force) { if (!data || force) data = await api(); return data; }

  /* ======================= PAGE ======================= */
  const h = (tag, attrs = {}, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === "class") n.className = v; else if (k === "value") n.value = v; else if (k.startsWith("on")) n.addEventListener(k.slice(2), v); else n.setAttribute(k, v === true ? "" : v);
    }
    for (const k of kids.flat(Infinity)) if (k != null && k !== false) n.append(k.nodeType ? k : document.createTextNode(String(k)));
    return n;
  };
  const field = (label, input, hint) => h("label", { class: "tax-field" }, h("span", {}, label), input, hint ? h("small", {}, hint) : null);
  const section = (title, note) => h("div", { class: "dash-sec" }, h("h3", {}, title), note ? h("p", { class: "note" }, note) : null);
  const kpis = (items) => h("div", { class: "kpis" }, items.map((k) => h("div", { class: "kpi" + (k.lead ? " kpi--lead" : "") }, h("div", { class: "kpi-label" }, k.label), h("div", { class: "kpi-value" + (String(k.value).startsWith("−") ? " neg" : "") }, k.value), k.sub ? h("div", { class: "kpi-sub" }, k.sub) : null)));
  const table = (head, rows, cls) => h("div", { class: "sheet-scroll", tabindex: "0" }, h("table", { class: "grid dgrid" + (cls ? " " + cls : "") }, h("thead", {}, h("tr", {}, head.map((c, i) => h("th", { class: i ? "num" : null }, c)))),
    h("tbody", {}, rows.map((r) => h("tr", { class: r.cls || null }, r.cells.map((c, i) => h("td", { class: [i ? "num" : "", typeof c === "string" && c.startsWith("−") ? "neg" : ""].filter(Boolean).join(" ") || null }, c)))))));

  if (typeof document !== "undefined" && document.head) document.head.append(Object.assign(document.createElement("style"), { textContent: `
.dl-card { border: 1px solid #dbe3ee; border-radius: 10px; padding: 1rem 1.15rem; margin: 0 0 1.25rem; background: #fff; }
.dl-card.off { background: #f7f9fc; }
.dl-head { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem 0.9rem; }
.dl-head h3 { margin: 0; flex: 1 1 14rem; }
.dl-tag { font-size: 0.75rem; padding: 0.1rem 0.55rem; border-radius: 999px; background: #eef1f6; color: #4a5b78; }
.dl-tag.closed { background: #e9f3ec; color: #2e6b45; }
.dl-on { font-size: 0.875rem; color: #182b4a; display: inline-flex; gap: 0.4rem; align-items: center; }
.dl-on input { width: 1rem; height: 1rem; margin: 0; }
.dl-card, .dl-on, .dl-rows { color-scheme: light; }
.dl-save { position: sticky; bottom: 0; background: #fff8e6; border: 1px solid #f0dca8; border-radius: 8px; padding: 0.6rem 0.9rem; margin-top: 0.8rem; display: flex; flex-wrap: wrap; gap: 0.9rem; align-items: center; font-size: 0.875rem; color: #5c4400; z-index: 2; }
.dl-card details { margin-top: 0.7rem; }
.dl-card details > summary { cursor: pointer; color: #183763; }
.dl-rows { width: 100%; border-collapse: collapse; min-width: 40rem; }
.dl-rows th { text-align: left; font-weight: 500; font-size: 0.78rem; color: #4a5b78; padding: 0.25rem 0.3rem; }
.dl-rows td { padding: 0.15rem 0.3rem; vertical-align: middle; }
.dl-rows input:not([type="checkbox"]), .dl-rows select, .dl-card .tax-field input[type="text"], .dl-card .tax-field textarea { font: inherit; font-size: 0.9rem; width: 100%; box-sizing: border-box; border: 1px solid #c9d4e3; border-radius: 4px; padding: 0.35rem 0.45rem; background: #fff; color: #0c1c36; }
.dl-rows input[type="number"] { text-align: right; min-width: 5.5rem; }
.dl-rows .wide { min-width: 13rem; }
.dl-warn { color: #8a4b00; font-size: 0.875rem; margin: 0.5rem 0 0; }
.dl-facts td { vertical-align: top; } .dl-facts td:first-child { width: 15rem; }

` }));

  const KIND = { refi: "Refinance", purchase: "Purchase", project: "Project" };
  // [key, label, step, hint]; a string starts a new group. Quick fields sit at the top of the card.
  const QUICK = {
    refi: [["closeDate", "Closing date", "date"], ["amount", "New loan $", "1000"], ["rate", "Interest rate %", "0.01"], ["payoff", "Payoff of the old loan $", "0.01", "Blank uses its balance today"]],
    purchase: [["price", "Purchase price $", "1000"], ["closeDate", "Closing date", "date"], ["closingPct", "Closing costs, % of price", "0.1"], ["fixupPaidWith", "Pay for the fix-up with", [["cash", "What's left of the refinance, then rent"], ["loan", "A renovation loan"]]]],
    project: [["cost", "Total cost $", "1000"], ["closeDate", "Start date", "date"], ["downPct", "Paid in cash, %", "1", "The rest is borrowed"]],
  };
  const MORE = {
    refi: ["Loan", ["name", "Name", "text"], ["lender", "Lender", "text"], ["amortYears", "Amortization, years", "1"], ["termYears", "Term, years", "0.5"], ["firstPayment", "First payment", "date"], "Costs", ["lenderFeePct", "Lender fee %", "0.05"], ["brokerFeePct", "Broker fee %", "0.05"], ["otherCosts", "Other closing costs $", "500"],
      "Lender's test", ["noi", "Net income the lender used $", "1000"], ["minDscr", "Minimum coverage (DSCR)", "0.05"]],
    purchase: ["Building", ["name", "Name", "text"], ["address", "Address", "text"], ["title", "Who takes title", "text"], ["squareFeet", "Square feet", "1"], ["altSquareFeet", "Square feet if measured smaller", "1", "Shown beside the main case"], ["landPct", "Land, % of price", "1", "For depreciation; 20 if blank"],
      "After the fix-up", ["newRentPsf", "New rent per square foot $", "0.5"], ["newOccupancyPct", "Occupancy %", "1"], ["reservePct", "Repair reserve, % of income", "0.5"], ["capRate", "Cap rate %", "0.25"], ["targetProfitPct", "Profit wanted, % of finished value", "1"], ["rentGrowth", "New rent growth % / yr", "0.5"], ["expenseGrowth", "Expense growth % / yr", "0.5"],
      "Fix-up cost", ["suitePsf", "Suite renovation per square foot $", "1"], ["exterior", "Exterior $", "1000"], ["leasing", "Leasing commissions $", "1000"], ["occupiedPct", "Occupied today, %", "1"], ["fixupRate", "Renovation loan rate %", "0.1", "Used only when a loan pays"], ["fixupAmortYears", "Renovation loan years", "1"]],
    project: ["Loan", ["name", "Name", "text"], ["rate", "Interest rate %", "0.1"], ["termYears", "Loan term, years", "1"], ["extraCost", "Costs not in the quote yet $", "1000", "Permits, engineering, restoration"], ["discountRate", "Discount rate %", "0.5", "For the 15-year value; 10 if blank"], "Income", ["units", "Charging posts", "1"], ["usePerDay", "kWh a day, per post", "5"], ["useGrowth", "Use growth % / yr", "0.5"], ["price", "Price per kWh $", "0.01"], ["priceGrowth", "Price growth % / yr", "0.5"],
      "Costs", ["energyCost", "Electricity per kWh $", "0.01"], ["energyGrowth", "Electricity cost growth % / yr", "0.5"], ["serviceFee", "Service fee per kWh $", "0.01"], ["serviceMin", "Service minimum, per post a month $", "10"], ["serviceGrowth", "Service fee growth % / yr", "0.5"], ["otherOpex", "Other costs a year $", "500"]],
  };
  const BLANK = { refi: { amortYears: 30, termYears: 5 }, purchase: { closingPct: 1.5, newOccupancyPct: 95, occupiedPct: 100, reservePct: 2, capRate: 8, targetProfitPct: 20, rentGrowth: 2, expenseGrowth: 0, landPct: 20, fixupPaidWith: "cash", fixupAmortYears: 25, schedule: [], rentRoll: [], expenses: [] }, project: { downPct: 100, units: 0 } };

  const drafts = {}; // unsaved edits by deal id ("new" for one being added)
  const merged = (d) => (drafts[d.id || "new"] ? { ...d, ...drafts[d.id || "new"] } : d);
  let openMore = new Set(), root0 = null, ctx0 = null, repaint = null; // repaint: draws whichever page is showing the deals

  function totalsFor(M, T) {
    const RE = ["home", "reresi", "reoffice", "remedical", "reretail", "remixed", "strental", "realestate2"];
    const re = sum(T.assets.filter((a) => a.key.startsWith("sys:prop:") || RE.includes(a.type)), (a) => a.value);
    return { realEstate: re, other: T.totalAssets - re, debt: T.totalLiab };
  }
  const payoffFrom = (T) => (d) => sum(T.liabs.filter((l) => (d.payoffKeys || []).includes(l.key)), (l) => l.value);

  function stageTable(list, M, T) {
    const cols = stages(list, totalsFor(M, T), payoffFrom(T), M.asm.dealCashTo !== "cash");
    if (cols.length < 2) return null;
    const row = (label, f, cls) => ({ cls, cells: [label, ...cols.map(f)] });
    return table(["", ...cols.map((c) => (c.date ? [c.label, h("br"), h("span", { class: "muted small" }, fmtDate(c.date))] : c.label))], [
      row("Real estate", (c) => usd(c.realEstate)), row("Accounts and other assets", (c) => usd(c.other)), row("Refinance cash on hand", (c) => (c.date ? usd(c.cash - c.schwab) : "—")),
      ...(cols.some((c) => c.schwab) ? [row("Refinance cash moved to Schwab", (c) => (c.schwab ? usd(c.schwab) : "—"))] : []),
      row("Total assets", (c) => usd(c.assets), "sum"), row("Total liabilities", (c) => usd(-c.debt)), row("Net worth", (c) => usd(c.net), "total"), row("Debt to assets", (c) => pct(c.assets ? c.debt / c.assets : null)),
    ]);
  }

  // Overview: a section beside today's sheet. Nothing here is counted in the totals above it.
  function overview(M, T) {
    const list = ((data && data.deals) || []).filter((d) => d.status !== "closed");
    if (!list.length) return null;
    const s = section("Planned deals", "What the balance sheet would look like after each planned closing, with everything else held at today's values. Not counted in the figures above.");
    const t = stageTable(list, M, T);
    s.append(t || h("p", { class: "note" }, "Every planned deal is switched off."), h("p", { class: "note" }, h("a", { href: "#deals", class: "dark-link" }, "Open Planned Deals"), " to change the price, dates or any other assumption."));
    return s;
  }
  function cashflowBar(on, set) {
    const list = ((data && data.deals) || []).filter((d) => d.on !== false && d.status !== "closed");
    if (!list.length) return null;
    const c = h("input", { type: "checkbox" }); c.checked = on; c.addEventListener("change", () => set(c.checked));
    return h("p", {}, h("label", { class: "dl-on" }, c, `Include planned deals: ${ordered(list).map((d) => `${d.name} (${fmtDate(d.closeDate)})`).join(", ")}`), " ", h("a", { href: "#deals", class: "dark-link" }, "Change them"));
  }

  async function render(slug, root) {
    root0 = root; repaint = paint;
    root.replaceChildren(h("article", { class: "sheet dash ws" }, h("h2", {}, "Planned Deals"), h("p", { class: "lede" }, "Loading…")));
    try {
      await load(true);
      const snap = await window.BSWealthModel.snapshot(true), T = window.BSBalance.compute(snap.M);
      ctx0 = { M: snap.M, T };
      paint();
    } catch (e) { if (e.message !== "signed out") { console.error(e); root.replaceChildren(h("article", { class: "sheet dash ws" }, h("h2", {}, "Planned Deals"), h("p", { class: "lede" }, e.message))); } }
  }

  let refreshTop = () => {};
  function toast(msg, kind = "ok") { const s = root0 && root0.querySelector(".sheet"); if (!s) return; const t = h("div", { class: `ws-toast ${kind}`, role: "status" }, msg); s.prepend(t); setTimeout(() => t.remove(), kind === "err" ? 9000 : 3000); }
  async function run(body, msg, after) {
    try { data = await api({ ...body, version: data.version }); if (after) after(); if (window.BSWealth) window.BSWealth.invalidate(); await repaint(); if (msg) toast(msg); return true; }
    catch (e) { if (e.message !== "signed out") toast(e.message, "err"); return false; }
  }

  // Before-and-after table, and where the refinance cash goes.
  function drawTop(top, live) {
      const { M, T } = ctx0, list = live.map(merged), box = h("div");
      if (list.length) {
        const path = moneyPath(list, payoffFrom(T));
        const t = stageTable(list, M, T);
        if (t) box.append(section("Before and after", "Each column is the balance sheet right after that closing, with everything else at today's values."), t);
        if (path && list.some((d) => d.on !== false && d.kind !== "refi")) {
          const last = path.rows[path.rows.length - 1];
          const cols = stages(list, totalsFor(M, T), payoffFrom(T), M.asm.dealCashTo !== "cash"), sch = (cols.find((c) => c.schwab) || {}).schwab;
          box.append(section("The refinance cash", (sch ? `${usd(sch)} is left once the purchase closes and goes into Schwab. This follows that money plus the cash around it; what it earns in Schwab isn't included. ` : "") + "Money in from the refinance, out for the purchase, fix-up and any project switched on, plus what those buildings and projects earn after their own expenses and loans. The refinanced building's loan is paid from its own rent and isn't in this figure."),
            kpis([...(sch ? [{ label: "Moves to Schwab", value: usd(sch), sub: "assumes the fix-up is paid from it first*" }] : []), { label: "Lowest point", value: usd(path.low.cash), sub: `${ymLabel(path.low.ym)}${path.low.cash < 0 ? ": more cash is needed" : ""}`, lead: true }, { label: "After six years", value: usd(last.cash), sub: "if nothing is sold or spent" }]));
          if (window.Chart) {
            const c = h("canvas"); box.append(h("div", { class: "chart", style: "height:220px" }, c));
            setTimeout(() => { if (c.isConnected) { if (top._chart) top._chart.destroy(); top._chart = new window.Chart(c, { type: "line", data: { labels: path.rows.map((r) => `${MON[+r.ym.slice(5) - 1]} '${r.ym.slice(2, 4)}`), datasets: [{ label: sch ? "Refinance cash, including Schwab" : "Refinance cash on hand", data: path.rows.map((r) => r.cash), borderColor: "#183763", backgroundColor: "rgba(143,179,217,.25)", fill: true, borderWidth: 2, pointRadius: 0 }] },
              options: { responsive: true, maintainAspectRatio: false, animation: false, interaction: { mode: "index", intersect: false }, plugins: { legend: { display: false }, tooltip: { callbacks: { label: (x) => usd(x.raw) } } }, scales: { y: { ticks: { callback: (v) => (Math.abs(v) >= 1e6 ? `$${(v / 1e6).toFixed(1)}M` : `$${Math.round(v / 1e3)}K`) } } } } }); } }, 0);
          }
        }
      }
      top.replaceChildren(box);
  }

  function paint() {
    const { M, T } = ctx0, y = window.scrollY, live = data.deals.filter((d) => d.status !== "closed"), closed = data.deals.filter((d) => d.status === "closed");
    const s = h("article", { class: "sheet dash ws" }, h("h2", {}, "Planned Deals"), h("p", { class: "lede" }, "Deals that haven't closed yet. Change any number and everything on this page updates as you type; Save keeps it for both of you. Today's net worth isn't affected until a deal is marked closed."));
    const top = h("div"); s.append(top);
    refreshTop = () => drawTop(top, live);
    refreshTop();
    s.append(section(live.length ? "The deals" : "No planned deals yet", live.length ? null : "Add a refinance, a purchase or a project to see what it does before it happens."));
    ordered(live).forEach((d) => s.append(card(d)));
    const nd = drafts.new;
    if (nd) s.append(card({ kind: nd.kind, status: "planned", on: true }));
    else s.append(h("div", { class: "ws-row-btns" }, Object.entries(KIND).map(([k, l]) => h("button", { type: "button", class: "btn-small ghost", onclick: () => { drafts.new = { kind: k, on: true, openItems: [], payoffKeys: [], ...JSON.parse(JSON.stringify(BLANK[k])) }; openMore.add("new"); paint(); } }, `+ Add a ${l.toLowerCase()}`))));
    s.append(importButton());
    if (closed.length) { s.append(section("Closed")); closed.forEach((d) => s.append(closedCard(d))); }
    if ((data.trash || []).length) s.append(h("details", { class: "ws-add" }, h("summary", {}, `Removed (${data.trash.length})`), h("ul", {}, data.trash.map((d) => h("li", {}, `${d.name} `, h("button", { type: "button", class: "link-button dark", onclick: () => run({ op: "restore", id: d.id }, "Restored.") }, "Restore"))))));
    if ((data.log || []).length) s.append(h("details", { class: "ws-add" }, h("summary", {}, "History"), h("ul", {}, data.log.slice(0, 60).map((l) => h("li", {}, `${fmtDate(l.at)} · ${String(l.by).split("@")[0]} · ${l.name}: ${l.change}`)))));
    root0.replaceChildren(s); window.scrollTo({ top: y });
  }

  function results(d) {
    const { M, T } = ctx0, box = h("div");
    if (d.kind === "refi") {
      const today0 = payoffFrom(T)(d), R = refi(d, today0), a = T.assets.find((x) => x.key === d.assetKey);
      // The same current rent and costs the building's tab and the forecast use.
      const own = M.props.find((p) => `sys:prop:${p.id}` === d.assetKey), E = own && window.BSPropX && window.BSPropX.estimate ? window.BSPropX.estimate(own.p, own) : null, cover = E && E.noi > 0 && R.service > 0 ? E.noi / R.service : null;
      box.append(kpis([{ label: "Cash out", value: usd(R.cashOut), sub: `after ${usd(R.payoff)} payoff and ${usd(R.costs)} costs`, lead: true }, { label: "Monthly payment", value: usd(R.payment), sub: `${usd(R.service)} a year` }, { label: "Due at the end of the term", value: usd(R.balloon), sub: `${d.termYears || d.amortYears || "—"} years after the first payment` },
        { label: "Loan to value", value: pct(a && a.value ? R.amount / a.value : null), sub: a ? `on ${usd(a.value)} today` : "pick the building" }, ...(R.dscr ? [{ label: "Coverage (DSCR)", value: mult(R.dscr), sub: d.minDscr ? `on the lender's net income; its minimum is ${mult(n0(d.minDscr))}` : "on the lender's net income" }] : []),
        ...(cover ? [{ label: "Coverage on the building's own figures", value: mult(cover) + E.star.noi, sub: `${usd(E.gross)}${E.star.rent} rent less ${usd(E.opex)}${E.star.opex} costs` }] : [])]));
      if (cover && d.minDscr && cover < n0(d.minDscr)) box.append(h("p", { class: "dl-warn" }, `On the building's own rent and costs, coverage would be ${mult(cover)}${E.star.noi}, below the lender's minimum of ${mult(n0(d.minDscr))}. The lender used ${usd(d.noi)} of net income; the site has ${usd(E.noi)}${E.star.noi}.`));
      if (!(d.payoffKeys || []).length && (d.payoff == null || d.payoff === "")) box.append(h("p", { class: "dl-warn" }, "No old loan is picked, so nothing is being paid off. Pick it below."));
      if (R.dscr && d.minDscr && R.dscr < n0(d.minDscr)) box.append(h("p", { class: "dl-warn" }, "Coverage is below the lender's minimum."));
      const pv = M.props.concat(M.homes || []).find((p) => `sys:prop:${p.id}` === d.assetKey);
      if (pv && !pv.gross && !pv.opex) box.append(h("p", { class: "dl-warn" }, d.noi > 0 ? `${pv.name} has no rent or expenses on the site yet. The Cash Flow tab uses the lender's net income of ${usd(d.noi)} a year until they're entered on the building's tab.` : `${pv.name} has no rent or expenses on the site yet, so the forecast shows this loan's payments with no income to pay them.`));
      if (R.cashOut < 0) box.append(h("p", { class: "dl-warn" }, "The new loan doesn't cover the payoff and costs."));
    } else if (d.kind === "purchase") {
      const P = purchase(d);
      box.append(kpis([{ label: "Cash to close", value: usd(P.cashToClose), sub: `${usd(P.price)} plus ${usd(P.closing)} costs`, lead: true }, { label: "Net income today", value: usd(P.noiNow), sub: `${pct(P.returnNow)} on the cash to close` }, { label: "Net income when done", value: usd(P.noiDone), sub: `${pct(P.returnDone)} on ${usd(P.allIn)} all in` },
        { label: "Value when done", value: usd(P.valueDone), sub: P.profit != null ? `${usd(P.profit)} above total cost (${pct(P.valueDone ? P.profit / P.valueDone : null)})` : "enter a cap rate" }, { label: `Most to pay for ${n0(d.targetProfitPct)}% profit`, value: usd(P.maxPrice), sub: P.maxPrice != null ? `${usd(Math.abs(P.maxPrice - P.price))} ${P.maxPrice >= P.price ? "above" : "below"} the price entered` : "" }]));
      if (n0(d.altSquareFeet)) { const A = purchase(d, n0(d.altSquareFeet)); box.append(h("p", { class: A.maxPrice < P.price ? "dl-warn" : "note" }, `If it measures ${n0(d.altSquareFeet).toLocaleString()} square feet instead of ${P.sf.toLocaleString()}: worth ${usd(A.valueDone)} when done, and the most to pay is ${usd(A.maxPrice)}.`)); }
      const ys = [0, 1, 2, 3, 4].map((y) => purchaseYear(d, y)), r = (label, f, cls) => ({ cls, cells: [label, ...ys.map((x) => usd(f(x)))] });
      box.append(h("details", {}, h("summary", {}, "Year by year after closing"), table(["", ...ys.map((x) => `Year ${x.y + 1}`)], [r("Rent, existing tenants", (x) => x.oldRent), r("Rent, renovated suites", (x) => x.newRent), r("Expenses paid back by tenants", (x) => x.paidBack), r("Operating expenses and reserve", (x) => -x.opex), r("Net income", (x) => x.noi, "sum"), r("Fix-up spending", (x) => -x.fix)])));
      const un = (d.rentRoll || []).filter((x) => x.status === "unmatched").length;
      if (un) box.append(h("p", { class: "note" }, `${un} tenant${un > 1 ? "s" : ""} on the lobby directory ${un > 1 ? "don't" : "doesn't"} match the seller's rent list, so no rent is counted for ${un > 1 ? "them" : "it"}.`));
    } else {
      const J = project(d), y1 = projectYear(d, 0);
      box.append(kpis([{ label: "Cash needed", value: usd(J.down), sub: J.loan ? `${usd(J.loan)} borrowed` : "no loan", lead: true }, { label: "First-year net income", value: usd(y1.noi), sub: "before the loan payment" }, { label: "First year after the loan", value: usd(y1.noi - J.payment * 12), sub: J.loan ? `${usd(J.payment)} a month` : "" }]), projectView(d));
    }
    if (d.closeDate && d.closeDate < today()) box.append(h("p", { class: "dl-warn" }, `The planned date, ${fmtDate(d.closeDate)}, has passed. Mark it closed or change the date. Until then the forecast starts it next month.`));
    return box;
  }

  // Everything about a per-use project: how use, price and power cost change it, year by year, and who's nearby.
  function projectView(d) {
    const P = projectPlan(d), box = h("div"), yrs = (n) => (n == null ? `over ${LIFE}` : n.toFixed(1)), use = n0(d.usePerDay);
    if (!n0(d.units)) return box;
    const be = breakEvenUse(d), share = be && use ? be / use : null;
    box.append(kpis([{ label: "Pays for itself in", value: P.payback == null ? `Over ${LIFE} years` : `${yrs(P.payback)} years`, sub: "before any loan payment or tax" }, { label: `Value over ${LIFE} years`, value: usd(P.npv), sub: `today's dollars at ${Math.round(P.rate * 1000) / 10}% a year, after the cost` },
      ...(P.service ? [{ label: "Coverage in the first year", value: mult(P.cover1), sub: `averages ${mult(P.coverAvg)} over the loan` }] : []),
      { label: P.service ? "Use needed to cover the loan" : "Use needed to cover costs", value: be == null ? "—" : `${Math.ceil(be)} kWh`, sub: `a day, per post${share ? `; the plan assumes ${use}` : ""}` }, { label: "Average yearly revenue", value: usd(P.avgRent), sub: `over ${LIFE} years` }]));
    if (P.cover1 != null && P.cover1 < 1) box.append(h("p", { class: "dl-warn" }, `The first year would be ${usd(Math.abs(P.years[0].after))} short of the loan payments.`));
    const cases = (d.useCases || []).slice(); if (!cases.some((c) => n0(c.usePerDay) === use)) cases.push({ label: "As entered", usePerDay: use });
    cases.sort((a, b) => n0(b.usePerDay) - n0(a.usePerDay));
    const col = cases.map((c) => projectPlan({ ...d, usePerDay: c.usePerDay })), r = (label, f, cls) => ({ cls, cells: [label, ...col.map(f)] });
    box.append(h("h4", { class: "inc-head" }, "If people use it more or less"), table(["", ...cases.map((c) => c.label || `${c.usePerDay} kWh`)], [r("kWh a day, per post", (_, i) => String(n0(cases[i].usePerDay))), r("First-year revenue", (p) => usd(p.years[0].rent)), r("First-year net income", (p) => usd(p.years[0].noi), "sum"),
      ...(P.service ? [r("First year after the loan", (p) => usd(p.years[0].after)), r("Coverage, first year", (p) => mult(p.cover1)), r("Coverage, loan average", (p) => mult(p.coverAvg))] : []), r("Pays for itself, years", (p) => yrs(p.payback)), r(`Value over ${LIFE} years`, (p) => usd(p.npv), "total")]));
    const noted = cases.filter((c) => c.notes); if (noted.length) box.append(h("p", { class: "note" }, noted.map((c) => `${c.label}: ${c.notes}`).join(" ")));
    const step = (v, by) => Math.round((v + by) * 1000) / 1000, prices = [-0.1, -0.05, 0, 0.05].map((x) => step(n0(d.price), x)).filter((x) => x > 0), power = [-0.02, 0, 0.02, 0.05].map((x) => step(n0(d.energyCost), x)).filter((x) => x > 0), c$ = (v) => "$" + v.toFixed(2);
    box.append(h("details", {}, h("summary", {}, "If the price or the cost of power changes"), h("p", { class: "note" }, `First-year net income${P.service ? ` before the ${usd(P.service)} of loan payments` : ""}.`),
      table(["Price to drivers", ...power.map((e) => `Power at ${c$(e)}`)], prices.map((p) => ({ cls: p === n0(d.price) ? "total" : null, cells: [`${c$(p)} a kWh`, ...power.map((e) => usd(projectYear({ ...d, price: p, energyCost: e }, 0).noi))] })))));
    box.append(h("details", {}, h("summary", {}, `Year by year, ${LIFE} years`), table(["", "Revenue", "Costs", "Net income", ...(P.service ? ["Loan payments", "Left over"] : []), "Paid back so far"], P.years.map((x) => ({ cells: [`Year ${x.y + 1}`, usd(x.rent), usd(-x.opex), usd(x.noi), ...(P.service ? [usd(-x.debt), usd(x.after)] : []), usd(x.cum)] }))),
      h("p", { class: "note" }, "Before tax. Depreciation isn't counted here or in the Cash Flow forecast's tax for this project.")));
    if ((d.nearby || []).length) { const N = d.nearby.slice().sort((a, b) => n0(a.miles) - n0(b.miles));
      box.append(h("details", {}, h("summary", {}, `Nearby chargers (${N.length})`), table(["Site", "Miles", "Stalls", "Price a kWh", "Top speed, kW", "Hardware"], N.map((x) => ({ cells: [x.name, x.miles == null ? "—" : String(x.miles), x.stalls == null ? "—" : String(x.stalls), x.price == null ? "—" : c$(x.price), x.maxKw == null ? "—" : String(x.maxKw), x.notes || ""] }))))); }
    return box;
  }

  function card(saved) {
    const id = saved.id || "new", get = () => merged(saved), d = get(), isNew = !saved.id;
    const res = h("div"), saveBar = h("div", { class: "dl-save" }), msg = h("span");
    const set = (patch) => { drafts[id] = { ...(drafts[id] || {}), ...patch }; sync(); };
    const sync = () => { res.replaceChildren(results(get())); saveBar.style.display = drafts[id] ? "" : "none"; if (!isNew) refreshTop(); };
    const input = ([key, label, step, hint]) => {
      const cur = get()[key]; let el;
      if (Array.isArray(step)) { el = h("select", { class: "ws-select" }, step.map(([v, l]) => { const o = h("option", { value: v }, l); if (v === cur) o.selected = true; return o; })); el.addEventListener("change", () => set({ [key]: el.value })); }
      else { el = h("input", { type: step === "date" ? "date" : step === "text" ? "text" : "number", step: step === "date" || step === "text" ? null : "any", value: cur ?? "", "data-key": key }); el.addEventListener("input", () => { if (el.validity && el.validity.badInput) return; set({ [key]: el.value === "" ? null : step === "date" || step === "text" ? el.value : Number(el.value) }); }); }
      return field(label, el, hint);
    };
    const { T } = ctx0;
    const on = h("input", { type: "checkbox" }); on.checked = d.on !== false;
    on.addEventListener("change", () => (isNew ? set({ on: on.checked }) : run({ op: "toggle", id, on: on.checked }, on.checked ? "Included." : "Left out.")));
    const el = h("div", { class: "dl-card" + (d.on === false ? " off" : "") });
    el.append(h("div", { class: "dl-head" }, h("h3", {}, d.name || `New ${KIND[d.kind].toLowerCase()}`), h("span", { class: "dl-tag" }, KIND[d.kind]), h("label", { class: "dl-on" }, on, "Include")));
    el.append(h("div", { class: "tax-form" }, (isNew ? [["name", "Name", "text"]] : []).concat(QUICK[d.kind]).map(input)), res);

    const more = h("details", {}, h("summary", {}, "All assumptions")); more.open = openMore.has(id);
    more.addEventListener("toggle", () => { more.open ? openMore.add(id) : openMore.delete(id); });
    let grid = null;
    MORE[d.kind].forEach((f) => { if (typeof f === "string") { grid = h("div", { class: "tax-form" }); more.append(h("h4", { class: "inc-head" }, f), grid); } else if (!(isNew && f[0] === "name")) grid.append(input(f)); });
    if (d.kind === "refi" || d.kind === "project") {
      const as = h("select", { class: "ws-select" }, h("option", { value: "" }, "Pick one"), T.assets.filter((a) => a.key.startsWith("sys:prop:")).map((a) => { const o = h("option", { value: a.key }, a.name); if (a.key === d.assetKey) o.selected = true; return o; }));
      as.addEventListener("change", () => set({ assetKey: as.value || null }));
      more.append(h("h4", { class: "inc-head" }, d.kind === "refi" ? "Building and old loan" : "Building"), h("div", { class: "tax-form" }, field("Building", as)));
      if (d.kind === "refi") more.append(h("div", {}, h("p", { class: "note" }, "Loans this pays off:"), T.liabs.map((l) => { const c = h("input", { type: "checkbox" }); c.checked = (d.payoffKeys || []).includes(l.key); c.addEventListener("change", () => { const cur = get().payoffKeys || []; set({ payoffKeys: c.checked ? cur.concat([l.key]) : cur.filter((k) => k !== l.key) }); }); return h("div", {}, h("label", { class: "dl-on" }, c, `${l.name} (${usd(l.value)})`)); })));
    }
    if (d.kind === "purchase") {
      const yrs = [0, 1, 2, 3, 4];
      more.append(h("h4", { class: "inc-head" }, "How much of the building is renovated each year"), h("div", { class: "tax-form" }, yrs.map((i) => { const e = h("input", { type: "number", step: "any", min: "0", max: "100", value: (d.schedule || [])[i] ?? 0 }); e.addEventListener("input", () => { const a = yrs.map((k) => n0((get().schedule || [])[k])); a[i] = n0(e.value); set({ schedule: a }); }); return field(`Year ${i + 1}, %`, e); })));
      more.append(rowsEditor("Expenses today", "expenses", [["label", "Expense", "text"], ["amount", "A year $", "number"], ["paidBack", "Tenants pay it back after the fix-up", "check"]]));
      more.append(rowsEditor("Rent roll", "rentRoll", [["suite", "Suite", "text"], ["tenant", "Tenant", "text"], ["use", "Use", "text"], ["monthly", "Rent a month $", "number"], ["status", "Counted as", [["paying", "Paying"], ["unmatched", "Not on seller's list"], ["vacant", "Vacant"]]], ["leaseEnd", "Lease ends", "date"], ["notes", "Notes", "text"]], "Only suites marked Paying count as rent."));
    }
    if (d.kind === "project") {
      more.append(rowsEditor("Levels of use to compare", "useCases", [["label", "Name", "text"], ["usePerDay", "kWh a day, per post", "number"], ["notes", "Notes", "text"]]));
      more.append(rowsEditor("Nearby chargers", "nearby", [["name", "Site", "text"], ["miles", "Miles", "number"], ["stalls", "Stalls", "number"], ["price", "Price a kWh $", "number"], ["maxKw", "Top speed, kW", "number"], ["notes", "Hardware", "text"]]));
    }
    const notes = h("textarea", { rows: 3 }); notes.value = d.notes || ""; notes.addEventListener("input", () => set({ notes: notes.value }));
    more.append(h("h4", { class: "inc-head" }, "Notes"), h("div", {}, field("Notes", notes)));
    el.append(more);
    const todo = h("details", {}, h("summary", {}, `Open items (${(d.openItems || []).filter((x) => !x.done).length} left)`), rowsEditor(null, "openItems", [["done", "Done", "check"], ["text", "Item", "text"], ["who", "Who", "text"], ["notes", "Notes", "text"]]));
    todo.open = openMore.has(id + ":todo"); todo.addEventListener("toggle", () => { todo.open ? openMore.add(id + ":todo") : openMore.delete(id + ":todo"); });
    el.append(todo);

    function rowsEditor(title, key, cols, note) {
      const box = h("div");
      const draw = () => {
        const list = get()[key] || [];
        const upd = (i, k, v) => set({ [key]: (get()[key] || []).map((r, j) => (j === i ? { ...r, [k]: v } : r)) });
        const cell = (r, i, [k, label, type]) => {
          let e;
          if (Array.isArray(type)) { e = h("select", { "aria-label": label }, type.map(([v, l]) => { const o = h("option", { value: v }, l); if (v === (r[k] || type[0][0])) o.selected = true; return o; })); e.addEventListener("change", () => upd(i, k, e.value)); }
          else if (type === "check") { e = h("input", { type: "checkbox", "aria-label": label }); e.checked = !!r[k]; e.addEventListener("change", () => upd(i, k, e.checked)); }
          else { e = h("input", { type, step: type === "number" ? "any" : null, value: r[k] ?? "", "aria-label": label, class: ["tenant", "text", "notes", "label", "name"].includes(k) ? "wide" : null }); e.addEventListener("input", () => upd(i, k, e.value === "" ? null : type === "number" ? Number(e.value) : e.value)); }
          return h("td", {}, e);
        };
        box.replaceChildren(...[title ? h("h4", { class: "inc-head" }, title) : null, note ? h("p", { class: "note" }, note) : null,
          list.length ? h("div", { class: "sheet-scroll", tabindex: "0" }, h("table", { class: "dl-rows" }, h("thead", {}, h("tr", {}, cols.map((c) => h("th", {}, c[1])), h("th"))), h("tbody", {}, list.map((r, i) => h("tr", {}, cols.map((c) => cell(r, i, c)), h("td", {}, h("button", { type: "button", class: "link-button danger", onclick: () => { set({ [key]: (get()[key] || []).filter((_, j) => j !== i) }); draw(); } }, "Remove"))))))) : null,
          h("button", { type: "button", class: "link-button dark", onclick: () => { set({ [key]: (get()[key] || []).concat([{}]) }); draw(); } }, "+ Add a row")].filter(Boolean));
      };
      draw(); return box;
    }

    const saveB = h("button", { type: "button", class: "btn-small" }, isNew ? "Add this deal" : "Save for both of you");
    saveB.addEventListener("click", async () => { saveB.disabled = true; await run({ op: "save", deal: { ...get(), id: saved.id } }, "Saved.", () => { delete drafts[id]; }); saveB.disabled = false; });
    saveBar.append(h("span", {}, isNew ? "Not saved yet." : "Changed, not saved."), saveB, h("button", { type: "button", class: "link-button dark", onclick: () => { delete drafts[id]; repaint(); } }, isNew ? "Cancel" : "Discard"), msg);
    el.append(saveBar);
    if (!isNew) {
      const closeBox = h("div");
      el.append(h("div", { class: "ws-row-btns" }, h("button", { type: "button", class: "btn-small ghost", onclick: () => { if (closeBox.firstChild) return closeBox.replaceChildren(); if (drafts[id]) return toast("Save or discard your changes first.", "err"); closeBox.replaceChildren(closeForm(saved)); } }, "Mark closed…"),
        h("button", { type: "button", class: "link-button danger", onclick: () => { delete drafts[id]; run({ op: "remove", id }, "Removed. It can be restored below."); } }, "Remove")), closeBox);
    }
    sync();
    return el;
  }

  // The real closing: final figures in, then the building or loan becomes part of today's balance sheet.
  function closeForm(d) {
    const { T } = ctx0, box = h("div", { class: "ws-add" }), v = {};
    const inp = (key, label, value, type = "number", hint) => { const e = h("input", { type, step: type === "number" ? "any" : null, value: value ?? "" }); v[key] = e; return field(label, e, hint); };
    const sel = (key, label, opts) => { const e = h("select", { class: "ws-select" }, opts.map(([val, l]) => h("option", { value: val }, l))); v[key] = e; return field(label, e); };
    const r2 = (n) => Math.round(n * 100) / 100, form = h("div", { class: "tax-form" }, inp("closeDate", "Actual closing date", d.closeDate > today() ? today() : d.closeDate, "date"));
    let what = "";
    if (d.kind === "refi") {
      const R = refi(d, payoffFrom(T)(d));
      form.append(inp("amount", "Final loan amount $", R.amount), inp("rate", "Final rate %", d.rate), inp("payoff", "Old loan payoff $", r2(R.payoff)), inp("costs", "Total fees and costs $", r2(R.costs)), inp("firstPayment", "First payment", d.firstPayment, "date"), inp("lender", "Lender", d.lender, "text"),
        sel("cashTo", "The cash went to", [["row", "Add a row for it on the balance sheet"], ["existing", "An account already on the balance sheet"]]));
      what = "The old loan comes off the balance sheet (it can be restored), and the new loan goes on the building with its payment schedule.";
    } else if (d.kind === "purchase") {
      const P = purchase(d), rows = T.assets.filter((a) => a.key.startsWith("m:") && !a.plaidAccountId && !a.vistaAccountId);
      form.append(inp("price", "Final price $", P.price), inp("costs", "Closing costs $", r2(P.closing)), sel("paidFrom", "Paid from", [["existing", "An account that updates by itself"], ...rows.map((a) => [a.key, `${a.name} (${usd(a.value)})`])]));
      what = "The building is added to the balance sheet, with its own page, at its price, with today's rent and expenses as its starting figures. The fix-up plan keeps running in the forecast while Include is ticked.";
    } else { form.append(inp("cost", "Final cost $", project(d).cost)); what = "The project leaves the forecast. Add its loan and equipment on the Overview."; }
    const b = h("button", { type: "button", class: "btn-small" }, "Make it real");
    b.addEventListener("click", async () => { b.disabled = true; const final = Object.fromEntries(Object.entries(v).map(([k, e]) => [k, e.value])); const ok = await run({ op: "close", id: d.id, final }, "Closed."); if (ok) { window.dispatchEvent(new CustomEvent("bs:data-changed", { detail: ["balance", "properties", "loans"] })); repaint === paint ? render("deals", root0) : repaint(); } b.disabled = false; });
    box.append(h("p", { class: "note" }, `Replace these with the figures on the closing statement. ${what}`), form, h("div", { class: "ws-row-btns" }, b));
    return box;
  }
  function closedCard(d) {
    const f = d.final || {}, el = h("div", { class: "dl-card" });
    const on = h("input", { type: "checkbox" }); on.checked = d.on !== false; on.addEventListener("change", () => run({ op: "toggle", id: d.id, on: on.checked }));
    el.append(h("div", { class: "dl-head" }, h("h3", {}, d.name), h("span", { class: "dl-tag closed" }, `Closed ${fmtDate(f.closeDate)}`), d.kind === "purchase" ? h("label", { class: "dl-on" }, on, "Keep the fix-up plan in the forecast") : null),
      h("p", { class: "note" }, d.kind === "refi" ? `${usd(f.amount)} at ${f.rate}%, ${usd(f.cash)} cash out.` : d.kind === "purchase" ? `${usd(f.price)} plus ${usd(f.costs)} costs.` : `${usd(f.cost)}.`));
    return el;
  }

  // Facts with no field of their own, grouped; `save(list)` stores them.
  function factsView(facts, save, title = "Facts on file") {
    const box = section(title), out = h("div"), ed = h("div");
    const groups = [...new Set((facts || []).map((f) => f.group || "Other"))];
    groups.forEach((g) => out.append(h("h4", { class: "inc-head" }, g), h("div", { class: "sheet-scroll", tabindex: "0" }, h("table", { class: "grid dgrid dl-facts" }, h("tbody", {}, facts.filter((f) => (f.group || "Other") === g).map((f) => h("tr", {}, h("td", { class: "b" }, f.label || ""), h("td", {}, f.value || ""), h("td", {}, h("span", { class: "muted small" }, f.notes || "")))))))));
    if (!groups.length) out.append(h("p", { class: "note" }, "Nothing on file yet."));
    const edit = h("button", { type: "button", class: "link-button dark", onclick: () => {
      let list = JSON.parse(JSON.stringify(facts || [])); out.style.display = "none"; edit.style.display = "none";
      const draw = () => { const cols = [["group", "Section"], ["label", "What"], ["value", "Value"], ["notes", "Notes"]];
        ed.replaceChildren(h("div", { class: "sheet-scroll", tabindex: "0" }, h("table", { class: "dl-rows" }, h("thead", {}, h("tr", {}, cols.map((c) => h("th", {}, c[1])), h("th"))), h("tbody", {}, list.map((r, i) => h("tr", {}, cols.map(([k, l]) => { const e = h("input", { type: "text", value: r[k] ?? "", "aria-label": l, class: k === "group" ? null : "wide" }); e.addEventListener("input", () => { r[k] = e.value; }); return h("td", {}, e); }), h("td", {}, h("button", { type: "button", class: "link-button danger", onclick: () => { list.splice(i, 1); draw(); } }, "Remove"))))))),
          h("div", { class: "ws-row-btns" }, h("button", { type: "button", class: "link-button dark", onclick: () => { list.push({ group: list.length ? list[list.length - 1].group : "" }); draw(); } }, "+ Add a row"), h("button", { type: "button", class: "btn-small", onclick: () => save(list) }, "Save facts"), h("button", { type: "button", class: "link-button dark", onclick: () => { ed.replaceChildren(); out.style.display = edit.style.display = ""; } }, "Cancel"))); };
      draw();
    } }, "Edit facts");
    box.append(out, edit, ed); return box;
  }

  // What the purchase looks like at other prices and rents, from the same assumptions.
  function whatIfs(d) {
    const P = purchase(d), box = h("div"), prices = [...new Set([-300000, -200000, -100000, -50000, 0, 50000, 100000].map((x) => P.price + x).filter((x) => x > 0))];
    box.append(section("If the price changes"), table(["Price", "A square foot", "All in", "Value when done", "Profit", "Profit share", "Return on cost"], prices.map((v) => { const X = purchase({ ...d, price: v }); return { cls: v === P.price ? "total" : null, cells: [usd(v), usd(X.sf ? v / X.sf : null), usd(X.allIn), usd(X.valueDone), usd(X.profit), pct(X.valueDone ? X.profit / X.valueDone : null), pct(X.returnDone)] }; })));
    const base = n0(d.newRentPsf), rents = [-4, -2, 0, 3, 6].map((x) => base + x).filter((x) => x > 0);
    box.append(section("If the new rent comes in different"), table(["Rent a square foot", "Net income", "Value when done", "Most to pay", "Profit at this price"], rents.map((v) => { const X = purchase({ ...d, newRentPsf: v }); return { cls: v === base ? "total" : null, cells: [usd(v, v % 1 ? 2 : 0), usd(X.noiDone), usd(X.valueDone), usd(X.maxPrice), usd(X.profit)] }; })));
    return box;
  }
  function rollView(d) {
    const R = d.rentRoll || []; if (!R.length) return null;
    const S = { paying: "Paying", unmatched: "Not on seller's list", vacant: "Vacant" }, P = purchase(d);
    return h("div", {}, section("Rent roll", `${usd(P.rent)} a year from paying suites. Edit it under All assumptions.`), h("div", { class: "sheet-scroll", tabindex: "0" }, h("table", { class: "grid dgrid" }, h("thead", {}, h("tr", {}, ["Suite", "Tenant", "Use", "Rent a month", "Counted as", "Lease ends", "Notes"].map((c, i) => h("th", { class: i === 3 ? "num" : null }, c)))), h("tbody", {}, R.map((r) => h("tr", {}, h("td", {}, r.suite || ""), h("td", {}, r.tenant || "—"), h("td", {}, r.use || ""), h("td", { class: "num" }, r.monthly ? usd(r.monthly) : "—"), h("td", {}, S[r.status]), h("td", {}, r.leaseEnd ? fmtDate(r.leaseEnd) : "unknown"), h("td", {}, h("span", { class: "muted small" }, r.notes || ""))))))),
      (d.expenses || []).length ? [section("Expenses today", `${usd(P.opex)} a year.`), table(["Expense", "A year", "Paid back by tenants after the fix-up"], d.expenses.map((e) => ({ cells: [e.label, usd(e.amount), e.paidBack ? "Yes" : "No"] })))] : null);
  }

  // Deals drawn inside a building's own tab. `after` redraws that tab once something is saved.
  function embed({ root, M, T, pick, after, full }) {
    root0 = root; ctx0 = { M, T }; repaint = after;
    const live = data.deals.filter((d) => d.status !== "closed"), mine = ordered(live.filter(pick)), box = h("div");
    refreshTop = () => {};
    if (!mine.length) return null;
    const top = h("div"); box.append(top); refreshTop = () => drawTop(top, live); refreshTop();
    mine.forEach((d) => { box.append(section("Planned"), card(d)); if (full && d.kind === "purchase") box.append(rollView(d) || "", whatIfs(d)); if (full || (d.facts || []).length) box.append(factsView(d.facts, (facts) => run({ op: "save", deal: { ...d, facts } }, "Saved."), `${d.name}: facts on file`)); });
    return box;
  }
  const pageFacts = (id, root, after) => factsView(((data.pages || {})[id] || {}).facts, (facts) => { root0 = root; repaint = after; run({ op: "facts", page: id, facts }, "Saved."); }, "Building facts on file");

  // Reads a prepared file. Buildings and old loans are matched to the live rows by name.
  function importButton() {
    const f = h("input", { type: "file", accept: ".json,application/json", hidden: true, "aria-label": "Import file" });
    f.addEventListener("change", async () => {
      const file = f.files[0]; f.value = ""; if (!file) return;
      let j; try { j = JSON.parse(await file.text()); } catch { return toast("That isn't an import file for this page.", "err"); }
      if (!j || (!Array.isArray(j.deals) && !j.pages && !Array.isArray(j.corrections))) return toast("That isn't an import file for this page.", "err");
      const { T } = ctx0, hit = (list, want) => { const w = (want || []).map((x) => String(x).toLowerCase()); return w.length ? list.filter((r) => w.every((x) => String(r.name).toLowerCase().includes(x))) : []; };
      const deals = (j.deals || []).map(({ matchBuilding, matchOldLoan, ...d }) => { const a = hit(T.assets.filter((r) => r.key.startsWith("sys:prop:")), matchBuilding), l = hit(T.liabs, matchOldLoan); return { ...d, assetKey: d.assetKey || (a.length === 1 ? a[0].key : null), payoffKeys: d.payoffKeys || (l.length === 1 ? [l[0].key] : []) }; });
      await run({ op: "import", deals, pages: j.pages || {}, corrections: j.corrections || [] }, "Imported.");
    });
    return h("div", { class: "ws-row-btns" }, h("button", { type: "button", class: "btn-small ghost", onclick: () => f.click() }, "Import a file…"), f);
  }
  const useContext = (root, M, T, after) => { root0 = root; ctx0 = { M, T }; repaint = after; };

  // For Canvass tabs: the deals with their results.
  async function forCanvass() {
    await load();
    return data.deals.filter((d) => d.status !== "closed").map((d) => ({ name: d.name, kind: d.kind, included: d.on !== false, closeDate: d.closeDate, assumptions: Object.fromEntries(Object.entries(d).filter(([k, v]) => v != null && typeof v !== "object" && !/^(id|created|updated|status|on|kind|name|closeDate|notes)/.test(k))),
      rentRoll: d.rentRoll, expenses: d.expenses, fixupSchedulePct: d.schedule, openItems: (d.openItems || []).filter((x) => !x.done).map((x) => x.text), results: d.kind === "purchase" ? purchase(d) : d.kind === "project" ? { ...projectPlan(d), breakEvenUsePerDay: breakEvenUse(d) } : d.payoff != null ? refi(d, 0) : null }));
  }

  window.BSDeals = { tabs: [{ slug: "deals", name: "Planned Deals" }], render, load, forModel, overview, cashflowBar, forCanvass, embed, pageFacts, importButton, useContext, get data() { return data; }, _math: { refi, purchase, purchaseYear, project, projectYear, projectPlan, breakEvenUse, moneyPath, stages } };
})();
