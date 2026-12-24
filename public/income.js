// Where income comes from, for the Income tab: the Schwab account …965, each building, and any other investment account.
// Buildings use the figures on their own tabs (propx.js), estimates included. No drawing here.
(function () {
  const sum = (a, f = (x) => x) => a.reduce((s, x) => s + (f(x) || 0), 0);
  const DAY = 864e5, ms = (d) => Date.parse(d + "T00:00:00Z"), iso = (t) => new Date(t).toISOString().slice(0, 10);
  const SHELTERED = new Set(["hsa", "edu529"]);
  // Days in each calendar month after `from`, through `to`.
  function monthDays(from, to) {
    const out = {};
    for (let t = ms(from) + DAY; t <= ms(to); t += DAY) { const m = iso(t).slice(0, 7); out[m] = (out[m] || 0) + 1; }
    return out;
  }

  // Everything that can be counted. `snap` is BSWealthModel.snapshot(); `inputs` is what the Inputs page has on file.
  function sources(A, snap, inputs) {
    const list = [{ id: "portfolio", kind: "account", name: "Schwab after-tax account …965", on: true, items: A.income.items }];
    if (!snap) return list;
    const { M, Y1, ctx } = snap;
    for (const pv of M.props) {
      const E = window.BSWealthModel.estimateFor(M, pv, Y1), k = pv.bank, today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Chicago" });
      const useProforma = !E && pv.src === "proforma";
      let rows = [];
      if (!useProforma) {
        // The last 12 months as the building's tab has them; anything older straight from the ledger and the recognized bank items.
        const recent = k ? k.rows.concat(E ? E.rows : []) : [], first = iso(Date.UTC(+today.slice(0, 4) - 1, +today.slice(5, 7) - 1, +today.slice(8, 10)));
        const CAP = new Set(["Capital improvements", "Tenant improvements", "Leasing commissions"]);
        const older = (pv.p.entries || []).filter((e) => e.date <= first).map((e) => ({ date: e.date, amount: e.amount, income: window.BSProps.catType(e.category) === "income", capital: CAP.has(e.category) }))
          .concat((pv.p.review || []).filter((r) => r.recognized && r.date <= first).map((r) => ({ date: r.date, amount: Math.abs(r.amount), income: r.amount > 0, capital: CAP.has(r.suggested.category) })));
        rows = older.concat(recent);
      }
      const debts = M.debts.filter((d) => d.secures === pv.id && d.kind !== "margin");
      const pi = inputs && inputs.properties && inputs.properties[pv.id];
      list.push({ id: pv.id, kind: "building", name: pv.name, on: true, rows, proforma: useProforma ? { gross: pv.gross, opex: pv.opex } : null,
        interestYear: sum(debts, (d) => (d.balance * (d.rate || 0)) / 100), noRate: debts.some((d) => d.balance > 0 && !d.rate),
        investPct: ((pi && pi.interestInvestmentPct) || 0) / 100, depYear: pv.depAnnual || 0, depStart: pv.depStart, depEnd: pv.depEnd, offsets: M.asm.rentalTax !== "passive" });
    }
    // Other investment accounts on the balance sheet, with the dated income Plaid has for them.
    const an = ctx.analytics || A, rec = an.accountIncome || {}, ids = Object.keys(rec), used = new Set();
    let assets = [];
    if (window.BSBalance && ctx.balance) { try { assets = window.BSBalance.compute(M).assets; } catch (e) { console.error("income accounts", e); } }
    for (const r of assets) {
      const sheltered = r.typeInfo.group === "Retirement" || SHELTERED.has(r.type);
      if (r.key === "sys:portfolio" || !(sheltered || r.type === "brokerage")) continue;
      const mask = String((r.plaidAcct || r.vistaAcct || {}).mask || ""), hit = mask.length >= 3 ? ids.filter((id) => rec[id].mask && (rec[id].mask.endsWith(mask) || mask.endsWith(rec[id].mask))) : [];
      const id = r.plaidAccountId && rec[r.plaidAccountId] ? r.plaidAccountId : hit.length === 1 ? hit[0] : null;
      if ((id && id === an.portfolioAccountId) || /965$/.test(mask) || used.has(id || r.key)) continue; // …965 is already first
      used.add(id || r.key);
      const items = id ? rec[id].items || [] : [];
      list.push({ id: `acct:${id || r.key}`, kind: "account", name: r.name, on: false, sheltered, roth: r.type === "roth", items, why: items.length ? null : "No dated income is on file for this account. It needs a Plaid connection that shares its transactions." });
    }
    return list;
  }

  const blank = () => ({ gross: 0, costs: 0, interest: 0, tax: 0, saved: 0 });
  // Each source's income, costs, interest and estimated tax for the days after `from` through `to`, by month and in total.
  // Building losses offset the other counted buildings' profit but not other income (passive losses), so taxes depend on what's counted.
  function compute(list, isOn, from, to, rates, itemTax) {
    const days = monthDays(from, to), months = Object.keys(days), inWin = (d) => d > from && d <= to;
    const out = list.map((src) => {
      const by = {}, at = (m) => (by[m] = by[m] || blank()), r = { src, on: !src.why && isOn(src), by, star: {}, starMonths: new Set(), capital: 0, dep: 0, invInterest: 0 };
      if (src.kind === "account") {
        r.items = src.items.filter((x) => inWin(x.d));
        for (const x of r.items) {
          const b = at(x.d.slice(0, 7)), t = src.sheltered ? 0 : itemTax(x, rates);
          if (x.k === "Margin interest") { b.interest -= x.a; b.saved -= t; b.tax += t; } else { b.gross += x.a; b.tax += t; }
        }
        return r;
      }
      if (src.proforma) {
        months.forEach((m) => { const b = at(m); b.gross += (src.proforma.gross * days[m]) / 365; b.costs += (src.proforma.opex * days[m]) / 365; });
        r.star = { gross: src.proforma.gross > 0, costs: src.proforma.opex > 0 };
      }
      for (const x of src.rows) {
        if (!inWin(x.date)) continue;
        if (x.capital) { r.capital += x.amount; continue; }
        at(x.date.slice(0, 7))[x.income ? "gross" : "costs"] += x.amount;
        if (x.est) { r.star[x.income ? "gross" : "costs"] = true; if (x.income) r.starMonths.add(x.date.slice(0, 7)); }
      }
      r.depBy = {};
      months.forEach((m) => {
        at(m).interest += (src.interestYear * days[m]) / 365;
        if (src.depYear && src.depStart && `${m}-15` >= src.depStart && (!src.depEnd || `${m}-15` <= src.depEnd)) { r.depBy[m] = (src.depYear * days[m]) / 365; r.dep += r.depBy[m]; }
      });
      r.invInterest = sum(months, (m) => by[m].interest) * src.investPct;
      r.taxable = sum(months, (m) => by[m].gross - by[m].costs - by[m].interest * (1 - src.investPct)) - r.dep;
      return r;
    });
    const buildings = out.filter((r) => r.src.kind === "building");
    // Taxable investment income left over to deduct a building's investment-traced interest against.
    const room = (rs) => Math.max(0, sum(rs.filter((r) => r.src.kind === "account" && !r.src.sheltered), (r) => sum(r.items, (x) => (x.k === "Return of capital" ? 0 : x.a))));
    for (const r of buildings) {
      const group = r.on ? buildings.filter((x) => x.on) : [r];
      const counts = r.src.offsets || sum(group, (x) => x.taxable) > 0 ? 1 : 0;
      const inv = sum(group, (x) => x.invInterest), part = inv ? Math.min(1, room(r.on ? out.filter((x) => x.on) : []) / inv) : 0;
      for (const m of months) {
        const b = r.by[m], share = b.interest * r.src.investPct;
        const rental = (b.gross - b.costs - (b.interest - share) - (r.depBy[m] || 0)) * rates.ordinary * counts, saved = share * part * rates.interestSave;
        b.tax += rental - saved; b.saved += saved;
      }
      r.lossHeld = !counts && r.taxable < 0;
    }
    for (const r of out) {
      const t = blank(); Object.values(r.by).forEach((b) => Object.keys(t).forEach((k) => { t[k] += b[k]; }));
      Object.values(r.by).concat([t]).forEach((b) => { b.net = b.gross - b.costs - b.interest - b.tax; });
      r.t = t;
    }
    return out;
  }

  window.BSIncome = { sources, compute };
})();
