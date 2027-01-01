// Overview balance sheet: assets on top, liabilities below, net worth at the bottom. Rows come from the
// Schwab account, the properties, the Admin-tab loans and the Inputs accounts, plus anything added here by
// hand, from Plaid, or from a Vista account read over the VistaBalancer link. Add, remove, drag to reorder, tag
// to a Plaid or Vista account, and link each liability to the asset it's against. Everything is saved for both users (/api/balance).
// An asset can carry a Vista tag and a Plaid tag together: the server compares the two feeds (lib/pair.js, `pairs` in
// the answer), one supplies the value, and the row says how far apart they are. Either one carries the row alone.
(function () {
  const usd = (n, d = 0) => n == null || !isFinite(n) ? "—" : (n < 0 ? "−" : "") + "$" + Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
  const pct = (n, d = 1) => n == null || !isFinite(n) ? "—" : (n < 0 ? "−" : "") + Math.abs(n * 100).toFixed(d) + "%";
  const fmtDate = (iso) => { if (!iso) return "—"; const [y, m, d] = String(iso).slice(0, 10).split("-"); return `${+m}/${+d}/${y}`; };
  const sum = (a, f = (x) => x) => a.reduce((s, x) => s + f(x), 0);
  const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Chicago" });
  const h = (tag, attrs = {}, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === "class") n.className = v;
      else if (k === "value") n.value = v;
      else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v === true ? "" : v);
    }
    for (const k of kids.flat(Infinity)) if (k != null && k !== false) n.append(k.nodeType ? k : document.createTextNode(String(k)));
    return n;
  };
  const field = (label, input, hint) => h("label", { class: "tax-field" }, h("span", {}, label), input, hint ? h("small", {}, hint) : null);
  const api = async (url, body) => {
    const r = await fetch(url, body ? { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : { credentials: "same-origin" });
    if (r.status === 401) { location.replace("/"); throw new Error("signed out"); }
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(d.error || "Something went wrong. Try again."); e.data = d.data; throw e; }
    return d;
  };

  document.head.append(Object.assign(document.createElement("style"), { textContent: `
.bs-wrap { margin-top: 0.25rem; }
.bs-table td, .bs-table th { vertical-align: middle; }
.bs-table td.bs-h { width: 1.6rem; padding-right: 0; color: #9aa7bb; cursor: grab; user-select: none; white-space: nowrap; }
.bs-table tr.dragging { opacity: 0.45; }
.bs-table tr.drop-before td { box-shadow: inset 0 2px 0 var(--gold); }
.bs-name strong { font-weight: 500; color: #0c1c36; }
.bs-type { display: inline-block; margin-left: 0.4rem; font-size: 0.7rem; letter-spacing: 0.02em; padding: 0.05rem 0.45rem; border-radius: 999px; background: #eef1f6; color: #4a5b78; vertical-align: middle; }
.bs-src { display: inline-block; margin-left: 0.3rem; font-size: 0.7rem; padding: 0.05rem 0.45rem; border-radius: 999px; background: #e9f3ec; color: #2e6b45; vertical-align: middle; }
.bs-src.manual { background: #f3eee4; color: #7a5a1e; }
.bs-src.vista { background: #e6edf8; color: #1f4480; }
.bs-auto { display: block; font-size: 0.78rem; color: #7a5a00; margin-top: 0.15rem; }
.bs-auto button { margin-left: 0.35rem; }
.bs-pair { display: block; font-size: 0.78rem; color: #4a5b78; margin-top: 0.15rem; }
.bs-pair.ok::before { content: "✓ "; color: #2e6b45; }
.bs-pair.differs { color: #a33a12; }
.bs-pair button { margin-left: 0.35rem; }
.bs-gap { height: 1.4rem; }
.bs-nw { display: flex; justify-content: space-between; align-items: baseline; gap: 1rem; margin: 0.9rem 0 0.4rem; padding: 0.8rem 1rem; background: #0c1c36; color: #eef3f8; border-radius: 8px; }
.bs-nw strong { font-size: 1.35rem; font-weight: 400; color: var(--gold); font-variant-numeric: tabular-nums; }
.bs-nw .neg { color: #ffb4a8; }
.bs-nw small { color: rgba(238,243,248,.72); }
.bs-bar { display: flex; flex-wrap: wrap; gap: 0.5rem; margin: 0.6rem 0 0.2rem; }
.bs-mv { display: inline-flex; flex-direction: column; vertical-align: middle; margin-left: 0.2rem; }
.bs-mv button { font-size: 0.6rem; line-height: 1; padding: 0.05rem 0.25rem; border: 1px solid #d5dde9; background: #fff; color: #4a5b78; border-radius: 3px; cursor: pointer; }
.bs-mv button + button { margin-top: 1px; }
.bs-form { background: #f7f9fc; border: 1px solid #e3e9f2; border-radius: 8px; padding: 0.8rem 1rem; margin: 0.4rem 0 0.8rem; }
.bs-form .ws-row { margin-bottom: 0.4rem; }
.bs-ready li { margin: 0.25rem 0; }
.bs-sel { font: inherit; font-size: 0.84rem; max-width: 12rem; border: 1px solid #c9d4e3; border-radius: 4px; padding: 0.2rem 0.3rem; background: #fff; }
.bs-actions { white-space: nowrap; }
` }));

  /* ---------------- data ---------------- */
  let data = null;
  async function load(force) {
    if (data && !force) return data;
    data = await api("/api/balance");
    return data;
  }
  const typeOf = (id) => { for (const g of (data && data.groups) || []) for (const [tid, label] of g.t) if (tid === id) return { id, label, group: g.g, side: g.side }; return null; };
  const typeSelect = (side, value, onchange) => {
    const s = h("select", { class: "ws-select" });
    for (const g of data.groups.filter((x) => x.side === side)) {
      const og = h("optgroup", { label: g.g });
      g.t.forEach(([id, label]) => { const o = h("option", { value: id }, label); if (id === value) o.selected = true; og.append(o); });
      s.append(og);
    }
    if (onchange) s.addEventListener("change", onchange);
    return s;
  };
  // Vista accounts: the ones Vistamark manages, read from VistaBalancer over its link.
  const vistaAccts = () => (data && data.vista && data.vista.accounts) || [];
  const vistaName = (a) => `${a.custodian ? `${a.custodian} · ` : ""}${a.name}${a.mask ? ` …${a.mask}` : ""}`;
  const vistaLabel = (a) => `${vistaName(a)} · ${usd(a.value)}`;
  const vistaState = () => {
    const V = (data && data.vista) || { configured: false, missing: [], accounts: [] };
    if (!V.configured) return `The VistaBalancer link isn't connected yet. This site needs ${(V.missing || []).join(" and ") || "its link settings"} on its Vercel project, matching the link key on VistaBalancer.`;
    if (V.error) return `The VistaBalancer link didn't answer on the last try (${V.error.code}${V.error.hint ? `: ${V.error.hint}` : ""})${V.readAt ? ` Showing the accounts read ${fmtDate(V.readAt.slice(0, 10))}.` : " Nothing has been read yet."}`;
    return "";
  };
  const plaidLabel = (a) => `${a.institution} · ${a.shortName || a.name} …${a.mask}${a.current != null ? ` · ${usd(a.current)}` : ""}`;

  // Vista and Plaid on one row: what each says, in a line under the row's name.
  const pairText = (P) => {
    if (!P || !P.vista || !P.plaid) return null;
    const v = P.vista, p = P.plaid;
    const side = (label, x, missing) => (x.value != null ? `${label} ${usd(x.value)}${x.asOf ? ` (${fmtDate(x.asOf)})` : ""}` : `${label}: ${missing}`);
    const both = `${side("Vista", v, v.listed ? "no value" : "no longer listed")} · ${side("Plaid", p, p.listed ? "no balance" : "no longer connected")}`;
    const gap = P.diff != null ? `${usd(Math.abs(P.diff))} apart (${pct(Math.abs(P.pct), 2)})` : null;
    if (P.status === "agree") return { cls: "ok", text: `${both} · they agree${P.diff ? ` within ${usd(Math.abs(P.diff))}` : ""}` };
    if (P.status === "timing") return { cls: "", text: `${both} · ${gap}, dated ${Math.abs(P.daysApart)} day${Math.abs(P.daysApart) === 1 ? "" : "s"} apart` };
    if (P.status === "differs") return { cls: "differs", text: `${both} · ${gap}: more than timing explains` };
    return { cls: "", text: `${both}. Using ${P.lead === "plaid" ? "Plaid" : P.lead === "vista" ? "Vista" : "the last value saved"}${P.why ? `: ${P.why}` : ""}.` };
  };
  const pairLead = (P) => (P && P.vista && P.plaid && P.vista.value != null && P.plaid.value != null ? ` Value from ${P.lead === "plaid" ? "Plaid" : "Vista"}${P.why ? ` (${P.why})` : ""}.` : "");
  const suggestFor = (key) => ((data && data.pairSuggest) || []).filter((x) => x.key === key);
  const doubleFor = (key) => ((data && data.pairDoubles) || []).find((x) => x.key === key);

  // Row key for each forecast debt, and the forecast entity each asset row stands for.
  const debtKey = (d) => (String(d.id).startsWith("pm-") ? `sys:pm:${d.id.slice(3)}` : d.id === "margin-implied" ? "sys:margin" : String(d.id).startsWith("m:") ? d.id : `sys:loan:${d.id}`);
  const entityOf = (assetKey) => (assetKey === "sys:portfolio" ? "portfolio" : assetKey && assetKey.startsWith("sys:prop:") ? assetKey.slice(9) : "other");

  // A loan with its actual payment on file: a typed balance has the payments due since its date taken off, so it stays
  // current without retyping. A connected account's balance is already current. `left` is the payments to go.
  function levelLoan(r, balance, rate, live) {
    if (!(r.payment > 0) || !(balance > 0)) return null;
    const i = (rate || 0) / 1200, now = today(), step = (d, n) => { const t = +d.slice(0, 4) * 12 + +d.slice(5, 7) - 1 + n, y = Math.floor(t / 12), m = t % 12; return `${y}-${String(m + 1).padStart(2, "0")}-${String(Math.min(+d.slice(8, 10), new Date(Date.UTC(y, m + 1, 0)).getUTCDate())).padStart(2, "0")}`; };
    if (r.payment <= balance * i) return null; // doesn't cover the interest: not a level payment
    const first = r.nextDue || `${now.slice(0, 7)}-01`;
    let bal = balance, n = 0, made = 0;
    while (r.nextDue && step(first, n) <= now && n < 600) { if (!live && bal > 0 && step(first, n) > (r.asOf || "")) { bal = Math.max(bal - Math.min(r.payment - bal * i, bal), 0); made++; } n++; }
    const left = bal > 0 ? Math.ceil((i ? -Math.log(1 - (bal * i) / r.payment) / Math.log(1 + i) : bal / r.payment) - 1e-6) : 0, next = step(first, n);
    return { balance: bal, made, next, left, maturity: left ? step(first, n + left - 1) : null };
  }

  // Called from the model: drop removed loans, use Plaid balances where tagged, and add liabilities entered here.
  function adjustDebts(debts) {
    if (!data) return debts;
    const hidden = new Set(data.balance.hidden || []);
    const plaid = Object.fromEntries(data.plaid.map((a) => [a.id, a]));
    const rows = data.balance.rows || {};
    const out = [];
    for (const d of debts) {
      const k = debtKey(d);
      if (hidden.has(k)) continue;
      const r = rows[k] || {};
      const a = r.plaidAccountId && plaid[r.plaidAccountId];
      const x = { ...d, key: k };
      // A rate entered here for the loan implied by the positions replaces the assumed one; the Cash Flow change in floating rates still moves it.
      if (k === "sys:margin" && r.rate != null) { x.rate = r.rate + ((d.rate || 0) - (d.baseRate ?? d.rate ?? 0)); x.baseRate = r.rate; x.rateEntered = true; x.source = `${String(d.source).replace(/; rate assumed.*$/, "")}; rate entered here`; }
      if (a && a.current != null) { x.balance = a.current; x.source = `Plaid ${a.institution} …${a.mask}; terms from ${x.source}`; x.plaid = true; }
      if (r.linkedTo && d.secures === "other") x.secures = entityOf(r.linkedTo), x.linkedRow = r.linkedTo;
      out.push(x);
    }
    for (const [k, r] of Object.entries(rows)) {
      if (!k.startsWith("m:") || r.side !== "liability" || hidden.has(k)) continue;
      const a = r.plaidAccountId && plaid[r.plaidAccountId];
      const bal = a && a.current != null ? a.current : r.value;
      if (!(bal > 0)) continue;
      const rate = r.rate != null ? r.rate : a && a.liability && a.liability.rate != null ? a.liability.rate : 0;
      out.push({ id: k, key: k, name: r.name, lender: a ? a.institution : null, kind: "interest-only", floating: false, rate, baseRate: rate, secures: entityOf(r.linkedTo), linkedRow: r.linkedTo,
        guessed: false, balance: bal, source: a ? `Plaid ${a.institution} …${a.mask}` : `entered${r.asOf ? ` ${fmtDate(r.asOf)}` : ""}`, escrow: 0, plaid: !!a });
      const L = levelLoan(r, bal, rate, !!a);
      if (L && L.balance <= 0) out.pop(); // paid off
      else if (L) { const x = out[out.length - 1]; Object.assign(x, { kind: "amortizing", payment: r.payment, next: L.next, left: L.left, payoff: L.maturity, balance: L.balance, made: L.made, own: true, balloon: 0 }); if (L.made) x.source += `, less ${L.made} payment${L.made === 1 ? "" : "s"} due since*`; }
    }
    // Terms entered on a building for a loan that is already a row here describe one loan: keep the row and its balance, with the schedule.
    for (const pm of out.filter((d) => String(d.id).startsWith("pm-"))) {
      const same = out.filter((d) => d.key.startsWith("m:") && d.secures === pm.secures && !["heloc", "margin"].includes((rows[d.key] || {}).type) && Math.abs(d.balance - pm.balance) <= 0.15 * pm.balance);
      if (same.length !== 1) continue;
      const m = same[0], rate = m.rate || pm.rate;
      Object.assign(m, { kind: "amortizing", rate, baseRate: rate, lender: m.lender || pm.lender, ...(m.own ? {} : { payment: pm.payment, next: pm.next, left: pm.left }), maturity: pm.maturity, balloon: pm.balloon, merged: pm.key, source: `${m.source}; terms from the building's page` });
      out.splice(out.indexOf(pm), 1);
    }
    return out;
  }

  // Every row with its value, in saved order.
  function compute(M) {
    const B = data, hidden = new Set(B.balance.hidden || []);
    const plaid = Object.fromEntries(B.plaid.map((a) => [a.id, a]));
    const vista = Object.fromEntries(vistaAccts().map((a) => [a.id, a]));
    const stored = B.balance.rows || {};
    const list = [];
    const add = (base) => {
      // Saved type, name, tag and link win; the computed value and its basis always come from the data.
      const r = { ...base, ...(stored[base.key] || {}) };
      for (const k of ["value", "basis", "src", "rate", "debt", "missing", "manual", "archived", "pair"]) if (k in base) r[k] = base[k];
      r.typeInfo = typeOf(r.type) || { label: "", group: "" };
      r.hidden = hidden.has(r.key);
      r.plaidAcct = r.plaidAccountId ? plaid[r.plaidAccountId] || null : null;
      r.vistaAcct = r.vistaAccountId ? vista[r.vistaAccountId] || null : null;
      list.push(r);
    };
    for (const s of B.system) {
      if (s.key === "sys:portfolio") {
        if (!M.pos) continue;
        const v = M.mv0 + Math.max(M.pos.cash || 0, 0);
        add({ ...s, value: v, basis: `${M.pos.holdings.length} holdings, ${fmtDate(M.pos.asOf)} positions${M.pos.source === "plaid" ? " (Plaid)" : ""}`, src: "Positions" });
      } else if (s.key.startsWith("sys:prop:")) {
        const pv = M.props.concat(M.homes || []).find((p) => p.id === s.key.slice(9));
        if (!pv && !s.archived) continue;
        add({ ...s, value: pv ? pv.value || 0 : 0, basis: pv ? (pv.value ? pv.valueBasis : "no value yet: add a cap rate or value on the building's tab") : "removed", missing: pv && !pv.value, src: "Properties" });
      } else if (s.key.startsWith("sys:acct:")) {
        const r0 = stored[s.key] || {};
        const a = r0.plaidAccountId && plaid[r0.plaidAccountId];
        add({ ...s, value: a && a.current != null ? a.current : s.value || 0, basis: a ? `Plaid ${fmtDate(today())}` : `${s.source === "plaid" ? "Plaid" : "entered"} ${fmtDate(s.asOf)}`, src: "Inputs" });
      } else if (s.side === "liability") {
        const d = M.debts.find((x) => x.key === s.key);
        if (!d && !hidden.has(s.key)) continue;
        add({ ...s, value: d ? d.balance : 0, rate: d ? d.rate : null, basis: d ? d.source : "removed", debt: d, src: s.key.startsWith("sys:pm:") ? "Properties" : "Admin" });
      }
    }
    const marg = M.debts.find((d) => d.key === "sys:margin");
    if (marg || hidden.has("sys:margin")) add({ key: "sys:margin", side: "liability", type: "margin", name: "Schwab margin loan", value: marg ? marg.balance : 0, rate: marg && marg.rate, basis: marg ? marg.source : "removed", debt: marg, src: "Positions" });
    if (M.asm.startCash) add({ key: "sys:cash", side: "asset", type: "checking", name: "Other cash", value: M.asm.startCash, basis: "Cash Flow assumptions", src: "Cash Flow" });
    for (const [k, r] of Object.entries(stored)) {
      if (!k.startsWith("m:")) continue;
      const a = r.plaidAccountId && plaid[r.plaidAccountId];
      const P = r.side === "asset" && B.pairs ? B.pairs[k] : null;
      // Both feeds, or one: the server has said which supplies the value (Vista, unless it has fallen behind).
      const lead = P ? P.lead : a ? "plaid" : r.vistaAccountId && vista[r.vistaAccountId] ? "vista" : "stored";
      const va = lead !== "plaid" && r.vistaAccountId ? vista[r.vistaAccountId] : null;
      const gone = lead === "stored" && r.vistaAccountId && !va; // the link no longer lists it: keep the last value, say so
      const v = P && P.value != null ? P.value : lead === "plaid" && a && a.current != null ? a.current : va ? va.value : r.value;
      const d = r.side === "liability" ? M.debts.find((x) => x.key === k) : null;
      const lv = d && d.made ? d : r.side === "liability" && lead !== "plaid" && !d && r.payment > 0 && !hidden.has(k) ? { balance: 0, source: "paid off, by its payments*" } : null;
      add({ key: k, side: r.side, type: r.type, name: r.name, value: lv ? lv.balance : v || 0, debt: d || undefined, rate: d ? d.rate : r.rate, src: lead === "plaid" && a ? "Plaid" : va || gone ? "Vista" : "Manual", manual: true, pair: P || null,
        basis: lv ? lv.source : lead === "plaid" && a && r.vistaAccountId ? `Plaid ${a.institution} …${a.mask}${P && P.asOf ? `, ${fmtDate(P.asOf)}` : ""}${P && P.why ? ` (${P.why})` : ""}` : va ? `VistaBalancer${va.custodian ? `, ${va.custodian}` : ""}${va.asOf ? `, ${fmtDate(va.asOf)}` : ""}${B.vista && B.vista.error ? " (link down; last read)" : ""}` : gone ? `VistaBalancer no longer lists this account; value from ${fmtDate(r.asOf)}` : a ? `Plaid ${a.institution} …${a.mask}${a.liability && a.liability.nextDue ? `, next payment due ${fmtDate(a.liability.nextDue)}` : ""}` : `entered${r.asOf ? ` ${fmtDate(r.asOf)}` : ""}` });
    }
    // Linked liabilities against each asset.
    const linkOf = (r) => {
      if (r.key === "sys:margin") return "sys:portfolio";
      if (r.key.startsWith("sys:pm:")) return `sys:prop:${r.key.slice(7)}`;
      if (r.key.startsWith("sys:loan:") && r.debt) return r.debt.linkedRow || (r.debt.secures === "portfolio" ? "sys:portfolio" : r.debt.secures && r.debt.secures !== "other" ? `sys:prop:${r.debt.secures}` : null);
      return r.linkedTo || null;
    };
    list.forEach((r) => { if (r.side === "liability") r.link = linkOf(r); });
    // Order: saved order first, anything new after it.
    const sides = { asset: [], liability: [] };
    for (const side of ["asset", "liability"]) {
      const ord = (B.balance.order && B.balance.order[side]) || [];
      const mine = list.filter((r) => r.side === side);
      mine.sort((a, b) => { const ia = ord.indexOf(a.key), ib = ord.indexOf(b.key); return (ia < 0 ? 1e6 : ia) - (ib < 0 ? 1e6 : ib); });
      sides[side] = mine;
    }
    const assets = sides.asset.filter((r) => !r.hidden), liabs = sides.liability.filter((r) => !r.hidden);
    assets.forEach((a) => { a.debt = sum(liabs.filter((l) => l.link === a.key), (l) => l.value); a.equity = a.value - a.debt; });
    const totalAssets = sum(assets, (a) => a.value), totalLiab = sum(liabs, (l) => l.value);
    return { assets, liabs, removed: list.filter((r) => r.hidden), totalAssets, totalLiab, netWorth: totalAssets - totalLiab, unlinked: liabs.filter((l) => !l.link) };
  }

  /* ---------------- render ---------------- */
  function render(M, rerender, toast) {
    const T = compute(M);
    const wrap = h("div", { class: "bs-wrap" });
    const run = async (body, msg) => {
      try { data = await api("/api/balance", { ...body, version: data.balance.version }); window.dispatchEvent(new CustomEvent("bs:data-changed", { detail: ["balance", "properties", "loans", "inputs"] })); if (msg) toast(msg); rerender(); }
      catch (e) { if (e.data) data = e.data; if (e.message !== "signed out") toast(e.message, "err"); }
    };
    const shareNW = (r) => (T.netWorth ? r.equity / T.netWorth : null);

    // ----- assets
    const atab = rowsTable("asset", T.assets, [
      { label: "Value", num: 1, get: (r) => usd(r.value) },
      { label: "Debt against it", num: 1, get: (r) => (r.debt ? usd(-r.debt) : "—"), neg: (r) => r.debt > 0 },
      { label: "Equity", num: 1, get: (r) => usd(r.equity), neg: (r) => r.equity < 0 },
      { label: "Loan to value", num: 1, get: (r) => (r.value && r.debt ? pct(r.debt / r.value) : "—") },
      { label: "Share of net worth", num: 1, get: (r) => pct(shareNW(r)) },
      { label: "Value basis", get: (r) => h("span", { class: "muted small" }, r.basis || "") },
    ], { label: "Total assets", cells: [usd(T.totalAssets), T.totalLiab ? usd(-sum(T.assets, (a) => a.debt)) : "—", usd(sum(T.assets, (a) => a.equity)), "", T.netWorth ? "100.0%" : "—", ""] }, run);
    wrap.append(h("h4", { class: "inc-head" }, "Assets"), atab, h("div", { class: "bs-bar" }, h("button", { type: "button", class: "btn-small", onclick: () => openAdd("asset") }, "+ Add asset")));
    const addBoxA = h("div"); wrap.append(addBoxA);

    wrap.append(h("div", { class: "bs-gap" }));

    // ----- liabilities
    const assetOpts = [["", "Not linked"]].concat(T.assets.map((a) => [a.key, a.name]));
    const ltab = rowsTable("liability", T.liabs, [
      { label: "Balance", num: 1, get: (r) => usd(-r.value), neg: (r) => r.value > 0 },
      { label: "Linked to", get: (r) => {
        if (r.key === "sys:margin" || r.key.startsWith("sys:pm:")) return h("span", { class: "muted small" }, (T.assets.find((a) => a.key === r.link) || {}).name || "—");
        const s = h("select", { class: "bs-sel", "aria-label": `What ${r.name} is against` }, assetOpts.map(([v, l]) => { const o = h("option", { value: v }, l); if ((r.link || "") === v) o.selected = true; return o; }));
        s.addEventListener("change", () => run({ op: "link", key: r.key, linkedTo: s.value || null }, "Linked."));
        return s;
      } },
      { label: "Rate", num: 1, get: (r) => (r.rate != null && r.rate !== 0 ? pct(r.rate / 100, 2) : "—") },
      { label: "Payment / month", num: 1, get: (r) => (r.debt && r.debt.payment ? h("span", { title: r.debt.next ? `Next due ${fmtDate(r.debt.next)}` : null }, usd(r.debt.payment)) : "—") },
      { label: "Source", get: (r) => h("span", { class: "muted small" }, r.basis || "") },
    ], { label: "Total liabilities", cells: [usd(-T.totalLiab), "", "", "", ""] }, run);
    wrap.append(h("h4", { class: "inc-head" }, "Liabilities"), ltab, h("div", { class: "bs-bar" }, h("button", { type: "button", class: "btn-small", onclick: () => openAdd("liability") }, "+ Add liability")));
    const addBoxL = h("div"); wrap.append(addBoxL);

    wrap.append(h("div", { class: "bs-nw" }, h("span", {}, "Net worth ", h("small", {}, `${usd(T.totalAssets)} assets − ${usd(T.totalLiab)} liabilities`)), h("strong", { class: T.netWorth < 0 ? "neg" : null }, usd(T.netWorth))));

    // ----- Plaid accounts not on the balance sheet yet
    const ready = data.plaid.filter((a) => !a.row && !a.dismissed);
    if (ready.length) {
      const d = h("details", { class: "ws-add", open: ready.length <= 6 ? true : null }, h("summary", {}, `Plaid accounts ready to add (${ready.length})`));
      const ul = h("ul", { class: "bs-ready" });
      ready.forEach((a) => {
        const t = typeOf(a.suggestedType);
        // Already on the sheet as a Vista account: tie the two together instead of adding it a second time.
        const twin = ((data.pairReady || {}).plaid || {})[a.id], twinRow = twin && T.assets.find((x) => x.key === twin);
        if (twinRow) { ul.append(h("li", {}, `${plaidLabel(a)} `, h("span", { class: "muted small" }, `→ already on the balance sheet as ${twinRow.name} (Vista) `),
          h("button", { type: "button", class: "link-button dark", onclick: () => run({ op: "tag", key: twin, plaidAccountId: a.id }, "Linked. The two are now compared on every read.") }, "Link the two"), " · ",
          h("button", { type: "button", class: "link-button dark", onclick: () => run({ op: "dismiss", plaidAccountId: a.id }) }, "Not on the balance sheet"))); return; }
        ul.append(h("li", {}, `${plaidLabel(a)} `, h("span", { class: "muted small" }, `→ ${a.suggestedSide === "liability" ? "Liability" : "Asset"}, ${t ? t.label : ""} `),
          h("button", { type: "button", class: "link-button dark", onclick: () => run({ op: "add", row: { side: a.suggestedSide, type: a.suggestedType, plaidAccountId: a.id } }, "Added.") }, "Add"), " · ",
          h("button", { type: "button", class: "link-button dark", onclick: () => openAdd(a.suggestedSide, a) }, "Add as…"), " · ",
          h("button", { type: "button", class: "link-button dark", onclick: () => run({ op: "dismiss", plaidAccountId: a.id }) }, "Not on the balance sheet")));
      });
      d.append(ul);
      const dis = data.plaid.filter((a) => a.dismissed && !a.row);
      if (dis.length) d.append(h("p", { class: "note" }, `Kept off the balance sheet: `, dis.map((a, i) => [i ? ", " : "", h("button", { type: "button", class: "link-button dark", onclick: () => run({ op: "dismiss", plaidAccountId: a.id, undo: true }) }, `${a.shortName || a.name} …${a.mask}`)])));
      wrap.append(d);
    }
    // ----- Vista accounts (VistaBalancer link) not on the balance sheet yet
    const V = data.vista || { accounts: [] };
    const vReady = vistaAccts().filter((a) => !a.row && !a.dismissed);
    const vDis = vistaAccts().filter((a) => a.dismissed && !a.row);
    if (V.canLink && V.configured && (vReady.length || vDis.length || V.error)) {
      const d = h("details", { class: "ws-add", open: vReady.length && vReady.length <= 6 ? true : null }, h("summary", {}, `Vista accounts ready to add (${vReady.length})`));
      const ul = h("ul", { class: "bs-ready" });
      vReady.forEach((a) => {
        const t = typeOf(a.suggestedType);
        const twin = ((data.pairReady || {}).vista || {})[a.id], twinRow = twin && T.assets.find((x) => x.key === twin);
        if (twinRow) { ul.append(h("li", {}, `${vistaLabel(a)} `, h("span", { class: "muted small" }, `→ already on the balance sheet as ${twinRow.name} (Plaid) `),
          h("button", { type: "button", class: "link-button dark", onclick: () => run({ op: "tag", key: twin, vistaAccountId: a.id }, "Linked. The two are now compared on every read.") }, "Link the two"), " · ",
          h("button", { type: "button", class: "link-button dark", onclick: () => run({ op: "dismiss", vistaAccountId: a.id }) }, "Not on the balance sheet"))); return; }
        ul.append(h("li", {}, `${vistaLabel(a)} `, h("span", { class: "muted small" }, `→ Asset, ${t ? t.label : ""} `),
          h("button", { type: "button", class: "link-button dark", onclick: () => run({ op: "add", row: { side: "asset", type: a.suggestedType, vistaAccountId: a.id } }, "Added.") }, "Add"), " · ",
          h("button", { type: "button", class: "link-button dark", onclick: () => openAdd("asset", null, a) }, "Add as…"), " · ",
          h("button", { type: "button", class: "link-button dark", onclick: () => run({ op: "dismiss", vistaAccountId: a.id }) }, "Not on the balance sheet")));
      });
      d.append(ul);
      if (vDis.length) d.append(h("p", { class: "note" }, `Kept off the balance sheet: `, vDis.map((a, i) => [i ? ", " : "", h("button", { type: "button", class: "link-button dark", onclick: () => run({ op: "dismiss", vistaAccountId: a.id, undo: true }) }, `${a.name}${a.mask ? ` …${a.mask}` : ""}`)])));
      d.append(h("p", { class: "note" }, vistaState() || `Read from VistaBalancer ${V.readAt ? fmtDate(V.readAt.slice(0, 10)) : "—"}${V.dataDate ? `; custodian files dated ${fmtDate(V.dataDate)}` : ""}. `,
        " ", h("button", { type: "button", class: "link-button dark", onclick: () => run({ op: "vistaRefresh" }, "Read from VistaBalancer.") }, "Refresh")));
      wrap.append(d);
    }
    if (T.removed.length) {
      const d = h("details", { class: "ws-add" }, h("summary", {}, `Removed from the balance sheet (${T.removed.length})`));
      d.append(h("ul", {}, T.removed.map((r) => h("li", {}, `${r.name} `, h("button", { type: "button", class: "link-button dark", onclick: () => run({ op: "restore", key: r.key }, "Restored.") }, "Restore")))));
      d.append(h("p", { class: "note" }, "Removing a property hides it here and closes its page; its ledger, leases and history are kept."));
      wrap.append(d);
    }

    // ----- add form
    function openAdd(side, plaidAcct, vistaAcct) {
      const box = side === "asset" ? addBoxA : addBoxL;
      if (box.firstChild && !plaidAcct && !vistaAcct) { box.replaceChildren(); return; }
      const vAvail = side === "asset" ? vistaAccts().filter((a) => !a.row || a.id === (vistaAcct && vistaAcct.id)) : [];
      const avail = data.plaid.filter((a) => (!a.row || a.id === (plaidAcct && plaidAcct.id)) && (a.suggestedSide === side || a.id === (plaidAcct && plaidAcct.id)));
      const src = h("select", { class: "ws-select" }, h("option", { value: "manual" }, "Enter by hand"), avail.length ? h("option", { value: "plaid" }, "A Plaid account") : null,
        side === "asset" && data.vista && data.vista.canLink ? h("option", { value: "vista" }, "A Vista account (VistaBalancer link)") : null);
      const vSel = h("select", { class: "ws-select" }, vAvail.map((a) => h("option", { value: a.id }, vistaLabel(a))));
      const pSel = h("select", { class: "ws-select" }, avail.map((a) => h("option", { value: a.id }, plaidLabel(a))));
      const name = h("input", { type: "text", placeholder: side === "asset" ? "e.g. 1200 Oak Street" : "e.g. Chase Sapphire" });
      const value = h("input", { type: "number", step: "0.01", min: "0", placeholder: side === "asset" ? "value" : "amount owed" });
      const asOf = h("input", { type: "date", value: today() });
      const rate = h("input", { type: "number", step: "0.01", min: "0", placeholder: "e.g. 7.25" });
      const pay = h("input", { type: "number", step: "0.01", min: "0" }), due = h("input", { type: "date" });
      let typeSel = typeSelect(side, side === "asset" ? "checking" : "cc");
      const link = h("select", { class: "ws-select" }, assetOpts.map(([v, l]) => h("option", { value: v }, l)));
      const note = h("p", { class: "note" });
      const sync = () => {
        const isP = src.value === "plaid", isV = src.value === "vista";
        pSel.parentElement.style.display = isP ? "" : "none";
        vSel.parentElement.style.display = isV && vAvail.length ? "" : "none";
        value.parentElement.style.display = asOf.parentElement.style.display = isP || isV ? "none" : "";
        name.placeholder = side === "asset" ? "e.g. 1200 Oak Street" : "e.g. Chase Sapphire";
        save.disabled = isV && !vAvail.length;
        if (isV) { const a = vAvail.find((x) => x.id === vSel.value); if (a) { if (vLast !== a.id) typeSel.value = a.suggestedType; vLast = a.id; name.placeholder = vistaName(a); } }
        else vLast = null;
        if (isP) { const a = data.plaid.find((x) => x.id === pSel.value); if (a) { typeSel.value = a.suggestedType; if (!name.value) name.placeholder = `${a.shortName || a.name} …${a.mask}`; } }
        const t = typeOf(typeSel.value);
        note.textContent = isV ? (vAvail.length ? vistaState() : vistaState() || "Every Vista account VistaBalancer shares is already on the balance sheet.") : !isP && t && data.propertyTypes.includes(t.id) && side === "asset" ? "A building gets its own page (Other, Properties), where you add square footage, rent, expenses, leases and its loan." : "";
      };
      let vLast = null;
      const save = h("button", { type: "button", class: "btn-small" }, side === "asset" ? "Add asset" : "Add liability");
      src.addEventListener("change", sync); pSel.addEventListener("change", sync); vSel.addEventListener("change", sync); typeSel.addEventListener("change", sync);
      save.addEventListener("click", () => {
        const isP = src.value === "plaid", isV = src.value === "vista";
        run({ op: "add", row: { side, type: typeSel.value, name: name.value || null, plaidAccountId: isP ? pSel.value : null, vistaAccountId: isV ? vSel.value : null, value: isP || isV ? null : value.value, asOf: asOf.value, rate: rate.value, payment: pay.value, nextDue: due.value, linkedTo: link.value || null } }, "Added.").then(() => box.replaceChildren());
      });
      box.replaceChildren(h("div", { class: "bs-form" },
        h("div", { class: "ws-row" }, field("From", src), field("Plaid account", pSel), field("Vista account", vSel), field("Type", typeSel)),
        h("div", { class: "ws-row" }, field("Name", name), field(side === "asset" ? "Value $" : "Balance owed $", value), field("As of", asOf),
          side === "liability" ? field("Rate %", rate, "Optional; Plaid fills it for cards and loans it covers") : null, side === "liability" ? field("Linked to", link) : null),
        side === "liability" ? h("div", { class: "ws-row" }, field("Payment a month $", pay, "Principal and interest, for a loan with a set payment"), field("Next payment due", due)) : null,
        note, h("div", { class: "ws-row-btns" }, save, h("button", { type: "button", class: "link-button dark", onclick: () => box.replaceChildren() }, "Cancel"))));
      if (plaidAcct) { src.value = "plaid"; pSel.value = plaidAcct.id; }
      if (vistaAcct) { src.value = "vista"; vSel.value = vistaAcct.id; }
      sync();
      box.scrollIntoView({ block: "nearest" });
    }
    return { el: wrap, totals: T };
  }

  // A table of rows with drag-to-reorder, up/down buttons, edit and remove.
  function rowsTable(side, rows, cols, foot, run) {
    const t = h("table", { class: "grid dgrid bs-table" });
    t.append(h("thead", {}, h("tr", {}, h("th", {}, ""), h("th", {}, side === "asset" ? "Asset" : "Liability"), cols.map((c) => h("th", { class: c.num ? "num" : null }, c.label)), h("th", {}, ""))));
    const tb = h("tbody");
    const keys = rows.map((r) => r.key);
    const saveOrder = (ks) => run({ op: "reorder", side, keys: ks });
    let dragKey = null;
    rows.forEach((r, i) => {
      const pBadge = r.plaidAcct ? h("span", { class: "bs-src", title: `${r.plaidAcct.institution} ${r.plaidAcct.name}` }, `Plaid …${r.plaidAcct.mask}`) : null;
      const vBadge = r.vistaAccountId ? h("span", { class: "bs-src vista", title: r.vistaAcct ? `VistaBalancer link: ${vistaName(r.vistaAcct)}` : "VistaBalancer link" }, `Vista${r.vistaAcct && r.vistaAcct.mask ? ` …${r.vistaAcct.mask}` : ""}`) : null;
      const plaidBadge = vBadge || pBadge ? [vBadge, pBadge] : r.src === "Manual" ? h("span", { class: "bs-src manual" }, "Manual") : null;
      const pt = pairText(r.pair);
      const pairLine = pt ? h("span", { class: `bs-pair ${pt.cls}` }, pt.text, pairLead(r.pair)) : null;
      // A partner found in the other feed by the account's last four digits: one click ties them together.
      const offers = suggestFor(r.key).map((x) => {
        const acct = x.add === "plaid" ? data.plaid.find((a) => a.id === x.id) : vistaAccts().find((a) => a.id === x.id);
        if (!acct) return null;
        return h("span", { class: "bs-pair" }, x.add === "plaid" ? `Plaid has this account too: ${plaidLabel(acct)}.` : `VistaBalancer has this account too: ${vistaLabel(acct)}.`,
          h("button", { type: "button", class: "link-button dark", onclick: () => run(x.add === "plaid" ? { op: "tag", key: r.key, plaidAccountId: x.id } : { op: "tag", key: r.key, vistaAccountId: x.id }, "Linked. The two are now compared on every read.") }, "Link the two"));
      });
      const dbl = doubleFor(r.key);
      const dblRow = dbl ? rows.find((x) => x.key === dbl.other) : null;
      const dblLine = dblRow ? h("span", { class: "bs-pair differs" }, `Looks like the same account as ${dblRow.name} (both end ${dbl.mask}), so it may be counted twice. Remove one of the two rows.`) : null;
      const nameCell = h("td", { class: "bs-name" }, h("strong", {}, r.name), r.typeInfo.label ? h("span", { class: "bs-type" }, r.typeInfo.label) : null, plaidBadge,
        r.autoMatched && r.plaidAcct ? h("span", { class: "bs-auto" }, `Matched automatically to ${r.plaidAcct.institution} ${r.plaidAcct.shortName || r.plaidAcct.name} …${r.plaidAcct.mask}.`,
          h("button", { type: "button", class: "link-button dark", onclick: () => run({ op: "confirm", key: r.key }, "Confirmed.") }, "Confirm"),
          h("button", { type: "button", class: "link-button dark", onclick: () => toggleEdit(r, tr) }, "Change")) : null,
        pairLine, offers, dblLine,
        r.missing ? h("span", { class: "bs-auto" }, "No value yet.") : null);
      const mv = h("span", { class: "bs-mv" },
        h("button", { type: "button", title: "Move up", "aria-label": `Move ${r.name} up`, disabled: i === 0 ? true : null, onclick: () => { const k = keys.slice(); [k[i - 1], k[i]] = [k[i], k[i - 1]]; saveOrder(k); } }, "▲"),
        h("button", { type: "button", title: "Move down", "aria-label": `Move ${r.name} down`, disabled: i === rows.length - 1 ? true : null, onclick: () => { const k = keys.slice(); [k[i + 1], k[i]] = [k[i], k[i + 1]]; saveOrder(k); } }, "▼"));
      const tr = h("tr", { draggable: "true", "data-key": r.key },
        h("td", { class: "bs-h", title: "Drag to reorder" }, "⋮⋮", mv),
        nameCell,
        cols.map((c) => { const v = c.get(r); return h("td", { class: [c.num ? "num" : "", c.neg && c.neg(r) ? "neg" : ""].filter(Boolean).join(" ") || null }, v); }),
        h("td", { class: "bs-actions" },
          h("button", { type: "button", class: "link-button dark", onclick: () => toggleEdit(r, tr) }, "Edit"), " ",
          h("button", { type: "button", class: "link-button danger", onclick: () => { if (confirm(`Remove ${r.name} from the balance sheet?${r.key.startsWith("sys:prop:") ? " Its page closes too; its history is kept and you can restore it." : " You can restore it later."}`)) run({ op: "remove", key: r.key }, "Removed. Restore it below the balance sheet."); } }, "Remove")));
      tr.addEventListener("dragstart", (e) => { dragKey = r.key; tr.classList.add("dragging"); e.dataTransfer.effectAllowed = "move"; try { e.dataTransfer.setData("text/plain", r.key); } catch {} });
      tr.addEventListener("dragend", () => { tr.classList.remove("dragging"); tb.querySelectorAll(".drop-before").forEach((x) => x.classList.remove("drop-before")); });
      tr.addEventListener("dragover", (e) => { if (!dragKey || dragKey === r.key) return; e.preventDefault(); tb.querySelectorAll(".drop-before").forEach((x) => x.classList.remove("drop-before")); tr.classList.add("drop-before"); });
      tr.addEventListener("drop", (e) => {
        e.preventDefault();
        if (!dragKey || dragKey === r.key) return;
        const k = keys.filter((x) => x !== dragKey);
        k.splice(k.indexOf(r.key), 0, dragKey);
        dragKey = null;
        saveOrder(k);
      });
      tb.append(tr);
    });
    if (!rows.length) tb.append(h("tr", {}, h("td", { colspan: String(cols.length + 3) }, h("span", { class: "muted" }, side === "asset" ? "No assets yet." : "No liabilities."))));
    tb.append(h("tr", { class: "sum" }, h("td", {}, ""), h("td", {}, h("strong", {}, foot.label)), foot.cells.map((c, i) => h("td", { class: cols[i] && cols[i].num ? "num" : null }, c)), h("td", {}, "")));
    t.append(tb);

    function toggleEdit(r, tr) {
      const next = tr.nextElementSibling;
      if (next && next.classList.contains("bs-edit")) { next.remove(); return; }
      const isManual = r.key.startsWith("m:");
      const typeSel = typeSelect(side, r.type);
      const name = h("input", { type: "text", value: r.name || "" });
      const fromFeed = !!(r.plaidAcct || r.vistaAccountId);
      const value = h("input", { type: "number", step: "0.01", value: r.manual && !fromFeed ? (side === "liability" ? (data.balance.rows[r.key] || {}).value ?? r.value : r.value) : "" });
      const asOf = h("input", { type: "date", value: (data.balance.rows[r.key] || {}).asOf || today() });
      const implied = r.key === "sys:margin";
      const rate = h("input", { type: "number", step: "0.01", min: "0", max: "30", value: (data.balance.rows[r.key] || {}).rate ?? "", placeholder: implied && r.rate != null ? `${(+r.rate).toFixed(2)} assumed` : null });
      const st = data.balance.rows[r.key] || {}, pay = h("input", { type: "number", step: "0.01", min: "0", value: st.payment ?? "" }), due = h("input", { type: "date", value: st.nextDue || "" });
      const usedBy = {}; Object.entries(data.balance.rows).forEach(([k, x]) => { if (x.plaidAccountId && !(data.balance.hidden || []).includes(k)) usedBy[x.plaidAccountId] = k; });
      const tagOpts = [["", "Not tagged"]].concat(data.plaid.filter((a) => !usedBy[a.id] || usedBy[a.id] === r.key).map((a) => [a.id, plaidLabel(a)]));
      const tag = h("select", { class: "ws-select" }, tagOpts.map(([v, l]) => { const o = h("option", { value: v }, l); if ((r.plaidAccountId || "") === v) o.selected = true; return o; }));
      const canTag = r.key !== "sys:cash" && !r.key.startsWith("sys:prop:");
      // A Vista account can be tagged to an asset added here.
      const vUsed = {}; Object.entries(data.balance.rows).forEach(([k, x]) => { if (x.vistaAccountId && !(data.balance.hidden || []).includes(k)) vUsed[x.vistaAccountId] = k; });
      const vOpts = [["", "Not tagged"]].concat(vistaAccts().filter((a) => !vUsed[a.id] || vUsed[a.id] === r.key).map((a) => [a.id, vistaLabel(a)]));
      if (r.vistaAccountId && !r.vistaAcct) vOpts.push([r.vistaAccountId, "No longer listed by VistaBalancer"]);
      const vTag = h("select", { class: "ws-select" }, vOpts.map(([v, l]) => { const o = h("option", { value: v }, l); if ((r.vistaAccountId || "") === v) o.selected = true; return o; }));
      const canVista = isManual && side === "asset" && vOpts.length > 1 && !!(data.vista && data.vista.canLink);
      const save = h("button", { type: "button", class: "btn-small" }, "Save");
      save.addEventListener("click", async () => {
        const patch = { type: typeSel.value, name: name.value };
        if (isManual) Object.assign(patch, fromFeed ? {} : { value: value.value, asOf: asOf.value }, { rate: rate.value, ...(side === "liability" ? { payment: pay.value, nextDue: due.value } : {}) });
        if (implied) patch.rate = rate.value;
        await run({ op: "update", key: r.key, patch }, "Saved.");
        if (canVista && (vTag.value || null) !== (r.vistaAccountId || null)) await run({ op: "tag", key: r.key, vistaAccountId: vTag.value || null }, "Saved.");
        if (canTag && (tag.value || null) !== (r.plaidAccountId || null)) await run({ op: "tag", key: r.key, plaidAccountId: tag.value || null }, "Saved.");
      });
      const hint = r.key === "sys:portfolio" ? "The value comes from the latest positions (Schwab export, or Plaid's holdings once tagged); the Plaid tag also feeds its transactions into performance, income and tax lots."
        : r.key.startsWith("sys:prop:") ? "Value, rent and loans are on the building's own page." : r.key.startsWith("sys:loan:") ? "Terms are on the Admin tab; a Plaid tag keeps the balance current." : r.key.startsWith("sys:pm:") ? "Terms are on the building's own page; a Plaid tag keeps the balance current."
        : isManual && side === "asset" && (canVista || r.vistaAccountId) ? `Tag a Vista account, a Plaid account, or both. With both, the row uses Vista's value and checks it against Plaid's on every read; Plaid takes over if VistaBalancer falls more than a few days behind, and either one carries the row alone if the other goes away.${r.pair && r.pair.isPortfolio ? " This Plaid account is the one the Schwab Accounts, Income and Tax Plan tabs are built from." : ""}`
        : isManual && side === "liability" ? "With a payment a month, the forecast splits it into interest and principal, and a balance typed here has each payment taken off as it comes due. Leave the payment blank for interest only."
        : implied ? "This loan comes from the margin balance on the positions export. Leave the rate blank to use the Fed Funds upper bound + 0.75%. The Cash Flow tab's change in floating rates is added on top." : "";
      const ed = h("tr", { class: "bs-edit" }, h("td", { colspan: String(cols.length + 3) }, h("div", { class: "bs-form" },
        h("div", { class: "ws-row" }, field("Name", name), field("Type", typeSel), canTag ? field("Plaid account", tag) : null, canVista ? field("Vista account", vTag) : null),
        isManual ? h("div", { class: "ws-row" }, fromFeed ? null : field(side === "asset" ? "Value $" : "Balance owed $", value), fromFeed ? null : field("As of", asOf), side === "liability" ? field("Rate %", rate) : null, side === "liability" ? field("Payment a month $", pay) : null, side === "liability" ? field("Next payment due", due) : null) : null,
        implied ? h("div", { class: "ws-row" }, field("Rate %", rate)) : null,
        hint ? h("p", { class: "note" }, hint) : null,
        h("div", { class: "ws-row-btns" }, save, h("button", { type: "button", class: "link-button dark", onclick: () => ed.remove() }, "Cancel")))));
      tr.after(ed);
    }
    return h("div", { class: "sheet-scroll", tabindex: "0" }, t);
  }

  window.BSBalance = { load, get data() { return data; }, adjustDebts, compute, render };
})();
