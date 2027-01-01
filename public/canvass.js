// Canvass tab: Matt and Jen describe a tab in words and the Vistamark AI builds it. Each tab is a small page
// that keeps no figures of its own: when it opens it is handed today's site data (DATA) and the tab's saved
// assumptions (INPUTS) and draws from those, inside a sandboxed frame that has no network access.
(function () {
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
  const api = async (body) => {
    const r = await fetch("/api/canvass", body ? { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : { credentials: "same-origin" });
    if (r.status === 401) { location.replace("/"); throw new Error("signed out"); }
    const d = await r.json().catch(() => ({}));
    if (r.status === 409 && d.data) { store = d.data; }
    if (!r.ok) throw new Error(d.error || (r.status === 504 ? "The AI took too long. Try again, or ask for something smaller." : "Something went wrong. Try again."));
    return d;
  };
  const fmtWhen = (iso) => (iso ? new Date(iso).toLocaleString("en-US", { month: "numeric", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }) : "");
  const WHO = { "mrice@vistamarkllc.com": "Matt", "jen@blueskyinvestmentgroup.com": "Jen" };
  const who = (e) => WHO[e] || e || "";
  const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Chicago" });

  document.head.append(Object.assign(document.createElement("style"), { textContent: `
.cv-strip { display: flex; flex-wrap: wrap; gap: 0.4rem; margin: 0.25rem 0 1rem; border-bottom: 1px solid #e3e9f2; padding-bottom: 0.75rem; }
.cv-strip button { font: inherit; font-size: 0.9rem; border: 1px solid #c9d4e3; background: #fff; color: #0c1c36; padding: 0.4rem 0.85rem; border-radius: 999px; cursor: pointer; }
.cv-strip button[aria-pressed="true"] { background: #0c1c36; border-color: #0c1c36; color: #fff; }
.cv-strip button.new { border-style: dashed; color: #4a5b78; }
.cv-strip button.new[aria-pressed="true"] { border-style: solid; color: #fff; }
.cv-strip .busy::after { content: " …"; }
.cv-head { display: flex; flex-wrap: wrap; gap: 0.5rem 1rem; align-items: baseline; justify-content: space-between; }
.cv-head h3 { margin: 0; }
.cv-actions { display: flex; flex-wrap: wrap; gap: 0.9rem; align-items: center; }
.cv textarea { width: 100%; font: inherit; font-size: 0.95rem; color: #0c1c36; background: #fff; border: 1px solid #c9d4e3; border-radius: 6px; padding: 0.6rem 0.7rem; min-height: 6.5rem; resize: vertical; box-sizing: border-box; }
.cv textarea:focus, .cv-inputs input:focus { outline: none; border-color: var(--gold, #c9a262); box-shadow: 0 0 0 3px rgba(201, 162, 98, 0.28); }
.cv-examples { display: flex; flex-wrap: wrap; gap: 0.4rem; margin: 0.6rem 0 0; }
.cv-examples button { font: inherit; font-size: 0.82rem; text-align: left; border: 1px solid #e3e9f2; background: #f6f8fb; color: #182b4a; padding: 0.35rem 0.6rem; border-radius: 6px; cursor: pointer; }
.cv-frame { width: 100%; border: 1px solid #e3e9f2; border-radius: 8px; background: #fff; min-height: 12rem; display: block; margin-top: 0.75rem; }
.cv-inputs { display: grid; grid-template-columns: repeat(auto-fit, minmax(13rem, 1fr)); gap: 0.2rem 1rem; }
.cv-inputs h4 { grid-column: 1 / -1; margin: 0.8rem 0 0; font-size: 0.85rem; color: #4a5b78; }
.cv-inputs input { font: inherit; font-size: 0.95rem; color: #0c1c36; background: #fff; border: 1px solid #c9d4e3; border-radius: 4px; padding: 0.5rem 0.6rem; width: 100%; box-sizing: border-box; }
.cv-inputs input.n { text-align: right; font-variant-numeric: tabular-nums; }
.cv-busy { background: #fff8e8; border: 1px solid #f0d9a6; border-radius: 8px; padding: 0.75rem 0.9rem; margin: 0.75rem 0; }
.cv-err { background: #fff3f2; border: 1px solid #f3c7c3; border-radius: 8px; padding: 0.75rem 0.9rem; margin: 0.75rem 0; color: #8a1f18; }
` }));

  /* ---------------- state ---------------- */
  let store = null, rootEl = null, loadErr = null;
  let current = null;            // tab id, or "new"
  let job = null;                // { kind: "create" | "revise", id, prompt, started }
  let solo = null;               // the one tab on screen when it was opened from its own place in the tab bar
  let jobErr = null, draft = "", flash = null;
  try { current = localStorage.getItem("bs-canvass-tab") || null; } catch {}
  const setCurrent = (id) => { if (solo) return; current = id; try { localStorage.setItem("bs-canvass-tab", id || ""); } catch {} };

  /* ---------------- today's site data, as the tabs see it ---------------- */
  const cut = (s, n = 700) => (typeof s === "string" && s.length > n ? s.slice(0, n) + "…" : s);
  const flat = (o, skip = []) => Object.fromEntries(Object.entries(o || {}).filter(([k, v]) => !skip.includes(k) && (v === null || ["string", "number", "boolean"].includes(typeof v)) && !/(updatedBy|updatedAt|createdBy|createdAt|plaidAccountId|vistaAccountId|autoMatched)$/.test(k)).map(([k, v]) => [k, cut(v)]));
  const getJson = (u) => fetch(u, { credentials: "same-origin" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);

  async function buildData() {
    const D = { asOf: today(), note: "Dollar amounts are dollars. Fields ending in Pct, and rate fields, are percents (5.95 means 5.95%). Dates are YYYY-MM-DD. A missing field means the site has nothing on file for it." };
    const [snap, notes, plan] = await Promise.all([
      window.BSWealthModel ? window.BSWealthModel.snapshot().catch((e) => { console.error("canvass snapshot", e); return null; }) : null,
      getJson("/api/notes"), getJson("/api/plan")]);
    if (snap) {
      const { M, Y1, ctx } = snap;
      try {
        const T = window.BSBalance.compute(M);
        const nameOf = Object.fromEntries(T.assets.map((a) => [a.key, a.name]));
        D.netWorth = { totalAssets: T.totalAssets, totalLiabilities: T.totalLiab, netWorth: T.netWorth };
        D.assets = T.assets.map((a) => ({ key: a.key, name: a.name, type: a.typeInfo.label, group: a.typeInfo.group, value: a.value, debtAgainstIt: a.debt, equity: a.equity, valueBasis: cut(a.basis, 200), source: a.src }));
        D.liabilities = T.liabs.map((l) => ({ key: l.key, name: l.name, type: l.typeInfo.label, balance: l.value, ratePct: l.rate || null /* a blank rate reaches here as 0 */, securedByKey: l.link || null, securedByName: nameOf[l.link] || null,
          lender: (l.plaidAcct && l.plaidAcct.institution) || (l.debt && l.debt.lender) || null, maturity: (l.debt && l.debt.maturity) || null, balanceBasis: cut(l.basis, 200), source: l.src, notes: cut(l.notes) || null }));
      } catch (e) { console.error("canvass balance sheet", e); }
      try {
        const P = ctx.props;
        D.properties = (P ? P.order || Object.keys(P.properties) : []).filter((id) => P.properties[id] && P.properties[id].status === "active").map((id) => {
          const p = P.properties[id], mv = (M.props || []).concat(M.homes || []).find((x) => x.id === id);
          const cutoff = new Date(Date.now() - 365 * 864e5).toLocaleDateString("en-CA", { timeZone: "America/Chicago" }), byCat = {};
          (p.entries || []).filter((e) => e.date > cutoff).forEach((e) => { byCat[e.category] = (byCat[e.category] || 0) + e.amount; });
          return { id, assetKey: `sys:prop:${id}`, name: p.name, ...(mv && mv.home ? { primaryHome: true } : {}), building: flat(p.building), profile: flat(p.profile), mortgageOnPropertiesTab: p.mortgage ? flat(p.mortgage) : null, model: mv ? flat(mv, ["id", "name"]) : null,
            tenants: (p.tenants || []).filter((t) => t.status === "active").map((t) => ({ name: t.name, suite: t.suite || null, expectedMonthlyRent: t.expected ?? null })),
            leases: (p.leases || []).slice(0, 40).map((l) => ({ tenant: l.tenant, suite: l.suite, sf: l.sf, useType: l.useType, commencement: l.commencement, expiration: l.expiration, leaseType: l.leaseType, securityDeposit: l.securityDeposit,
              rentSchedule: (l.rentSchedule || []).slice(0, 30), renewalOptions: (l.renewalOptions || []).map((r) => ({ term: r.term, noticeBy: r.noticeBy })) })),
            ledgerEntriesOnFile: (p.entries || []).length, ledgerLast12MonthsByCategory: byCat };
        });
      } catch (e) { console.error("canvass properties", e); }
      try {
        if (M.pos) D.portfolio = { name: "Schwab account", assetKey: "sys:portfolio", ...flat(M.pos), securitiesValue: M.mv0, estimatedAnnualIncome: M.inc0, incomeBasis: M.incBasis,
          holdings: (M.pos.holdings || []).slice(0, 80).map((x) => flat(x)) };
        D.forecastNext12Months = { legend: "By entity and in total, from the Cash Flow tab's assumptions: inc = income, opex = operating costs, noi = inc − opex, interest, principal, balloon, other, tax, dep = depreciation, pre = cash before tax, net = cash after tax.",
          byEntity: Y1.cols, total: Y1.tot };
      } catch (e) { console.error("canvass portfolio", e); }
    }
    if (window.BSDeals) { try { D.plannedDeals = await window.BSDeals.forCanvass(); } catch (e) { console.error("canvass deals", e); } }
    if (plan) { D.cashFlowAssumptions = plan.assumptions || {}; D.customCashFlows = (plan.items || []).map((i) => flat(i, ["id"])); }
    if (notes) {
      D.watchItems = (notes.watch || []).map((x) => ({ title: cut(x.title, 200), body: cut(x.body), status: x.status || null, raiseWith: x.owner || null, latest: cut(x.note) || null }));
      D.discussionTopics = (notes.discussion || []).map((x) => ({ section: x.section, title: cut(x.title, 200), status: x.status || null, response: cut(x.response, 400) || null, source: cut(x.source, 200) || null }));
    }
    // Keep what is sent to the AI to a size it can read quickly; the tab itself always gets everything.
    return D;
  }
  function forAI(D) {
    let s = JSON.stringify(D);
    if (s.length > 140000) s = JSON.stringify({ ...D, discussionTopics: (D.discussionTopics || []).map((x) => ({ section: x.section, title: x.title })) });
    if (s.length > 140000) s = JSON.stringify({ ...D, discussionTopics: undefined, watchItems: (D.watchItems || []).map((x) => ({ title: x.title, status: x.status })), portfolio: D.portfolio && { ...D.portfolio, holdings: D.portfolio.holdings.slice(0, 25) } });
    return s.slice(0, 149000);
  }

  /* ---------------- the frame a tab runs in ---------------- */
  const FRAME_CSS = `
:root { color-scheme: light; }
* { box-sizing: border-box; }
html, body { margin: 0; }
body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif; font-size: 15px; line-height: 1.5; color: #182b4a; padding: 16px 18px 20px; background: #fff; }
h2 { font-size: 1.15rem; margin: 1.4rem 0 0.5rem; color: #0c1c36; } h2:first-child { margin-top: 0; }
h3 { font-size: 1rem; margin: 1.1rem 0 0.4rem; color: #0c1c36; }
p { margin: 0 0 0.7rem; }
.tiles { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 12px; margin: 0 0 1rem; }
.tile { border: 1px solid #e3e9f2; border-radius: 8px; padding: 12px 14px; background: #fff; min-width: 0; }
.tile .k { font-size: 0.8rem; color: #4a5b78; }
.tile .v { font-size: 1.45rem; color: #0c1c36; font-variant-numeric: tabular-nums; line-height: 1.2; overflow-wrap: anywhere; }
.tile .s { font-size: 0.78rem; color: #6a7a94; }
.scroll { overflow-x: auto; margin: 0 0 0.6rem; }
table { border-collapse: collapse; width: 100%; font-size: 0.9rem; }
th, td { padding: 7px 9px; border-bottom: 1px solid #e3e9f2; text-align: left; vertical-align: top; }
th { font-size: 0.76rem; color: #4a5b78; font-weight: 600; }
td.n, th.n { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
tr.total td { font-weight: 600; border-top: 2px solid #0c1c36; }
.note { font-size: 0.82rem; color: #6a7a94; }
.pos { color: #1f7a4d; } .neg { color: #b3261e; }
.warn { background: #fff8e8; border: 1px solid #f0d9a6; border-radius: 8px; padding: 10px 12px; margin: 0 0 0.8rem; font-size: 0.9rem; }
ul, ol { margin: 0 0 0.7rem; padding-left: 1.2rem; }`;
  // Runs first inside the frame: hands over the data, the helpers, and reports height and errors to the page.
  const FRAME_BOOT = `
(function () {
  var miss = function (n) { return n === null || n === undefined || n === "" || !isFinite(Number(n)); };
  window.fmt = {
    usd: function (n, d) { if (miss(n)) return "\\u2014"; n = Number(n); d = d || 0; return (n < 0 ? "\\u2212" : "") + "$" + Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d }); },
    pct: function (n, d) { if (miss(n)) return "\\u2014"; n = Number(n); d = d === undefined ? 1 : d; return (n < 0 ? "\\u2212" : "") + Math.abs(n).toFixed(d) + "%"; },
    num: function (n, d) { if (miss(n)) return "\\u2014"; n = Number(n); d = d || 0; return (n < 0 ? "\\u2212" : "") + Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d }); },
    date: function (s) { var m = /^(\\d{4})-(\\d{2})-(\\d{2})/.exec(String(s || "")); return m ? (+m[2]) + "/" + (+m[3]) + "/" + m[1] : "\\u2014"; },
    pmt: function (ratePct, months, principal) { if (miss(ratePct) || miss(months) || miss(principal) || !Number(months)) return null; var r = Number(ratePct) / 1200, n = Number(months), p = Number(principal); return r === 0 ? p / n : p * r / (1 - Math.pow(1 + r, -n)); }
  };
  var say = function (m) { try { parent.postMessage(m, "*"); } catch (e) {} };
  window.addEventListener("error", function (e) { say({ canvass: "error", message: String(e.message || e.error || "error").slice(0, 300) }); });
  window.addEventListener("unhandledrejection", function (e) { say({ canvass: "error", message: String((e.reason && e.reason.message) || e.reason || "error").slice(0, 300) }); });
  var last = 0, tell = function () { var hh = Math.ceil(document.documentElement.scrollHeight); if (hh !== last) { last = hh; say({ canvass: "height", height: hh }); } };
  window.addEventListener("load", function () { tell(); setTimeout(tell, 300); setTimeout(tell, 1500); });
  if (window.ResizeObserver) window.addEventListener("DOMContentLoaded", function () { new ResizeObserver(tell).observe(document.body); });
})();`;
  const embed = (o) => JSON.stringify(o === undefined ? null : o).replace(/</g, "\\u003c").replace(/[\u2028\u2029]/g, (c) => (c.charCodeAt(0) === 0x2028 ? "\\u2028" : "\\u2029"));
  function frameDoc(tab, D) {
    const inputs = Object.fromEntries((tab.inputs || []).map((i) => [i.key, i.value === "" ? null : i.value]));
    return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; form-action 'none'; base-uri 'none'">
<style>${FRAME_CSS}</style><script>window.DATA = ${embed(D)}; window.INPUTS = ${embed(inputs)};${FRAME_BOOT}</script></head><body>
${tab.html}
</body></html>`;
  }
  let liveFrame = null, liveErrBox = null;
  window.addEventListener("message", (e) => {
    if (!liveFrame || e.source !== liveFrame.contentWindow || !e.data || typeof e.data !== "object") return;
    if (e.data.canvass === "height" && Number.isFinite(e.data.height)) liveFrame.style.height = `${Math.min(Math.max(e.data.height, 120), 20000)}px`;
    if (e.data.canvass === "error" && liveErrBox && !liveErrBox.firstChild) {
      const msg = String(e.data.message || "").slice(0, 300);
      liveErrBox.append(h("div", { class: "cv-err" }, "Part of this tab couldn't be drawn. ", h("button", { type: "button", class: "link-button dark", onclick: () => { const t = tabNow(); if (t) run("revise", t.id, `The tab shows this error when it runs: "${msg}". Find the cause and fix it without changing what the tab shows.`); } }, "Ask the AI to fix it")));
    }
  });

  /* ---------------- actions ---------------- */
  const tabNow = () => (store && store.tabs.find((t) => t.id === (solo || current))) || null;
  const onScreen = () => rootEl && rootEl.isConnected && location.hash === (solo ? `#canvass:${solo}` : "#canvass");
  async function load(force) {
    if (store && !force) return store;
    store = await api();
    return store;
  }
  async function run(kind, id, prompt) {
    if (job) return;
    jobErr = null;
    job = { kind, id, prompt, started: Date.now() };
    paint();
    try {
      const D = await buildData();
      const d = await api({ op: kind, id, prompt, snapshot: forAI(D) });
      store = d;
      if (kind === "create") { setCurrent(d.id); draft = ""; }
      else if (d.id && current !== d.id && current !== "new") { /* the reader moved to another tab; leave them there */ }
    } catch (e) {
      if (e.message === "signed out") return;
      jobErr = { kind, id, message: e.message };
      if (kind === "create") draft = prompt;
    }
    job = null;
    paint();
  }
  async function act(body, after) {
    try { store = await api({ ...body, version: store.version }); flash = null; if (after) after(); }
    catch (e) { if (e.message === "signed out") return; flash = e.message; }
    paint();
  }

  /* ---------------- drawing ---------------- */
  const EXAMPLES = [
    "Compare what each building and the Schwab account should earn over the next 12 months as a return on the equity in it.",
    "A one-page summary of every loan: lender, balance, rate, what secures it, monthly interest, and what is missing.",
    "What if the Schwab account fell 20%? Show net worth and the debt share before and after.",
    "A lease calendar: every tenant, when the lease ends, and the next rent increase.",
  ];
  const elapsed = () => { const s = Math.round((Date.now() - job.started) / 1000); return s < 60 ? `${s} seconds` : `${Math.floor(s / 60)} min ${s % 60} s`; };
  let tick = null;

  function newView() {
    const ta = h("textarea", { placeholder: "Describe the tab in your own words. Give any figures the site doesn't already have (a price, a rate, a date) and they become inputs you can change later.", oninput: (e) => { draft = e.target.value; } }, draft);
    ta.value = draft;
    const busy = job && job.kind === "create";
    const go = h("button", { type: "button", class: "btn-small", disabled: !!job, onclick: () => { const p = ta.value.trim(); if (!p) { ta.focus(); return; } draft = p; run("create", null, p); } }, busy ? "Building…" : "Build the tab");
    const wrap = h("div", {},
      h("h3", {}, "New tab"),
      h("p", { class: "note" }, "The Vistamark AI writes the tab from your description. It reads the same figures the rest of the site uses and keeps none of its own, so the tab stays current as balances, rents and rates change."),
      !store.configured ? h("div", { class: "cv-err" }, "Canvass needs the AI key (ANTHROPIC_API_KEY) on this site's Vercel project before it can build tabs.") : null,
      ta,
      h("div", { class: "cv-examples" }, EXAMPLES.map((x) => h("button", { type: "button", onclick: () => { draft = x; ta.value = x; ta.focus(); } }, x))),
      h("div", { class: "ws-row-btns" }, go, h("span", { class: "note" }, `${store.tabs.length} of ${store.max} tabs used`)),
      busy ? h("div", { class: "cv-busy", role: "status" }, `The Vistamark AI is writing the tab (${elapsed()} so far). It usually takes one to three minutes. You can use the other tabs while you wait.`) : null,
      jobErr && jobErr.kind === "create" ? h("div", { class: "cv-err", role: "alert" }, jobErr.message) : null);
    if (store.trash && store.trash.length) {
      wrap.append(h("details", { class: "ws-add" }, h("summary", {}, `Recently deleted (${store.trash.length})`),
        h("ul", {}, store.trash.map((t) => h("li", {}, `${t.name}, deleted by ${who(t.deletedBy)} ${fmtWhen(t.deletedAt)} `, h("button", { type: "button", class: "link-button dark", onclick: () => act({ op: "restore", id: t.id }, () => setCurrent(t.id)) }, "Restore"))))));
    }
    return wrap;
  }

  function inputsPanel(t) {
    if (!t.inputs || !t.inputs.length) return null;
    const fields = {}, grid = h("div", { class: "cv-inputs" });
    let group = null;
    for (const i of t.inputs) {
      if ((i.group || null) !== group && i.group) grid.append(h("h4", {}, i.group));
      group = i.group || null;
      const num = i.type !== "text" && i.type !== "date";
      const shown = i.value == null ? "" : i.type === "money" && Number.isFinite(Number(i.value)) ? Number(i.value).toLocaleString("en-US", { maximumFractionDigits: 2 }) : String(i.value);
      const inp = h("input", { type: i.type === "date" ? "date" : "text", inputmode: num ? "decimal" : null, class: num ? "n" : null, value: shown, "aria-label": i.label });
      fields[i.key] = { inp, i };
      grid.append(h("label", { class: "tax-field" }, h("span", {}, `${i.label}${i.type === "pct" ? " (%)" : i.type === "money" ? " ($)" : ""}`), inp, i.note ? h("small", {}, i.note) : null));
    }
    const msg = h("span", { class: "note" });
    const save = () => {
      const values = {};
      for (const [k, { inp, i }] of Object.entries(fields)) {
        const raw = inp.value.trim();
        if (i.type === "text" || i.type === "date") { values[k] = raw; continue; }
        if (raw === "") { values[k] = null; continue; }
        const neg = /^\(.*\)$/.test(raw) || /^[-−]/.test(raw);
        const n = Number(raw.replace(/[^0-9.]/g, ""));
        if (!Number.isFinite(n) || !/[0-9]/.test(raw)) { msg.textContent = `"${i.label}" needs a number.`; inp.focus(); return; }
        values[k] = neg ? -n : n;
      }
      act({ op: "inputs", id: t.id, values });
    };
    grid.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.tagName === "INPUT") { e.preventDefault(); save(); } });
    return h("details", { class: "ws-add", open: true }, h("summary", {}, `Inputs (${t.inputs.length})`),
      h("p", { class: "note" }, "These are the assumptions this tab uses on top of the site's own data. Change any of them and the tab is worked out again. Matt and Jen see the same values."),
      grid, h("div", { class: "ws-row-btns" }, h("button", { type: "button", class: "btn-small", onclick: save }, "Apply"), msg));
  }

  function tabView(t) {
    const busy = job && job.kind === "revise" && job.id === t.id;
    const ta = h("textarea", { placeholder: "Say what to change, add or fix. For example: add a row for the payment after the rate resets, or show this month by month." });
    const change = h("details", { class: "ws-add" }, h("summary", {}, "Change this tab with the AI"), ta,
      h("div", { class: "ws-row-btns" }, h("button", { type: "button", class: "btn-small", disabled: !!job, onclick: () => { const p = ta.value.trim(); if (!p) { ta.focus(); return; } run("revise", t.id, p); } }, "Make the change"),
        h("span", { class: "note" }, "The version before each change is kept, so a change can be undone.")));
    const idx = store.tabs.indexOf(t);
    const delBtn = h("button", { type: "button", class: "link-button dark danger", onclick: () => { if (delBtn.dataset.sure !== "1") { delBtn.dataset.sure = "1"; delBtn.textContent = "Press again to delete"; return; } act({ op: "delete", id: t.id }, () => setCurrent(store.tabs[0] ? store.tabs[0].id : "new")); } }, "Delete");
    const actions = h("div", { class: "cv-actions" },
      h("button", { type: "button", class: "link-button dark", onclick: () => { const n = h("input", { type: "text", value: t.name, maxlength: "48", "aria-label": "Tab name" }); const ok = h("button", { type: "button", class: "btn-small", onclick: () => act({ op: "rename", id: t.id, name: n.value }) }, "Save"); actions.replaceChildren(n, ok); n.focus(); n.addEventListener("keydown", (e) => { if (e.key === "Enter") ok.click(); }); } }, "Rename"),
      idx > 0 ? h("button", { type: "button", class: "link-button dark", onclick: () => act({ op: "move", id: t.id, dir: "left" }) }, "Move left") : null,
      idx < store.tabs.length - 1 ? h("button", { type: "button", class: "link-button dark", onclick: () => act({ op: "move", id: t.id, dir: "right" }) }, "Move right") : null,
      t.versions && t.versions.length ? h("button", { type: "button", class: "link-button dark", disabled: !!job, onclick: () => act({ op: "undo", id: t.id }) }, "Undo the last AI change") : null,
      delBtn);
    const frame = h("iframe", { class: "cv-frame", sandbox: "allow-scripts", title: t.name, referrerpolicy: "no-referrer" });
    const errBox = h("div", {});
    liveFrame = frame; liveErrBox = errBox;
    const holder = h("div", {}, h("p", { class: "note" }, "Reading today's figures…"));
    buildData().then((D) => { if (liveFrame !== frame) return; frame.srcdoc = frameDoc(t, D); holder.replaceChildren(errBox, frame); })
      .catch((e) => { console.error(e); holder.replaceChildren(h("div", { class: "cv-err" }, "This tab couldn't be drawn. Refresh the page to try again.")); });
    const last = (t.history || [])[0];
    return h("div", {},
      h("div", { class: "cv-head" }, solo ? null : h("h3", {}, t.name), actions),
      t.summary ? h("p", { class: "note" }, t.summary) : null,
      h("p", { class: "note" }, `Built by ${who(t.createdBy)} ${fmtWhen(t.createdAt)}${last && last.at !== t.createdAt ? `. Last change: ${last.change} (${who(last.by)}, ${fmtWhen(last.at)})` : ""}`),
      flash ? h("div", { class: "cv-err", role: "alert" }, flash) : null,
      busy ? h("div", { class: "cv-busy", role: "status" }, `The Vistamark AI is changing this tab (${elapsed()} so far). It usually takes one to three minutes.`) : null,
      jobErr && jobErr.kind === "revise" && jobErr.id === t.id ? h("div", { class: "cv-err", role: "alert" }, jobErr.message) : null,
      inputsPanel(t), holder, change,
      h("details", { class: "ws-add" }, h("summary", {}, "What was asked for, and the changes since"),
        h("p", {}, t.prompt || ""), h("ul", {}, (t.history || []).map((x) => h("li", { class: "note" }, `${fmtWhen(x.at)}, ${who(x.by)}: ${x.change}`)))));
  }

  function paint() {
    if (!onScreen()) { if (tick) { clearInterval(tick); tick = null; } return; }
    liveFrame = null; liveErrBox = null;
    const s = h("article", { class: "sheet dash ws cv" }, h("h2", {}, "Canvass"),
      h("p", { class: "lede" }, "Tabs you build yourselves. Describe what you want to see and the Vistamark AI writes the tab; every tab reads the site's live figures and is shared between Matt and Jen."));
    if (loadErr) { s.append(h("div", { class: "cv-err" }, loadErr)); rootEl.replaceChildren(s); return; }
    if (!store) { s.append(h("p", { class: "note" }, "Loading…")); rootEl.replaceChildren(s); return; }
    if (solo) {
      const t = tabNow();
      rootEl.replaceChildren(t ? h("article", { class: "sheet dash ws cv" }, h("h2", {}, t.name), tabView(t)) : h("article", { class: "sheet dash ws cv" }, h("h2", {}, "Canvass"), h("p", { class: "lede" }, "This tab was deleted. It can be restored from ", h("a", { href: "#canvass", class: "dark-link" }, "Canvass"), ", under + New tab.")));
      if (t) document.title = `${t.name} | Blue Sky Investment Group`;
      startTick();
      return;
    }
    if (current !== "new" && !tabNow()) current = store.tabs[0] ? store.tabs[0].id : "new";
    const strip = h("div", { class: "cv-strip", role: "group", "aria-label": "Canvass tabs" },
      store.tabs.map((t) => h("button", { type: "button", "aria-pressed": String(current === t.id), class: job && job.id === t.id ? "busy" : null, onclick: () => { flash = null; setCurrent(t.id); paint(); } }, t.name)),
      h("button", { type: "button", class: `new${job && job.kind === "create" ? " busy" : ""}`, "aria-pressed": String(current === "new"), onclick: () => { flash = null; setCurrent("new"); paint(); } }, "+ New tab"));
    s.append(strip, current === "new" ? newView() : tabView(tabNow()));
    rootEl.replaceChildren(s);
    startTick();
  }
  function startTick() {
    if (job && !tick) tick = setInterval(() => { if (!job) { clearInterval(tick); tick = null; return; } const b = rootEl && rootEl.querySelector(".cv-busy"); if (b) b.textContent = b.textContent.replace(/\([^)]*so far\)/, `(${elapsed()} so far)`); }, 1000);
  }

  async function render(slug, root, only) {
    rootEl = root; solo = only || null; flash = null;
    paint();
    try { await load(); loadErr = null; }
    catch (e) { if (e.message === "signed out") return; loadErr = "Canvass couldn't be loaded. Refresh the page to try again."; }
    paint();
  }
  window.addEventListener("bs:data-changed", () => { if (onScreen() && (solo || current !== "new") && !job) paint(); });

  // For the tab bar and the AI Assistant: the tabs by name, a fresh read of them, and today's figures to build one from.
  const list = () => (store ? store.tabs.map((t) => ({ slug: `canvass:${t.id}`, name: t.name })) : []);
  const renderOne = (id, root) => render("canvass", root, id);
  const snapshot = async () => forAI(await buildData());
  window.BSCanvass = { tabs: [{ slug: "canvass", name: "Canvass" }], render, renderOne, list, reload: () => load(true), snapshot, _test: { frameDoc, forAI, buildData } };
})();
