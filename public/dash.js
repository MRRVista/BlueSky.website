// Blue Sky analytics dashboard: Schwab Accounts (slug `performance`: returns with dollar gains and losses, …965 in full plus the IRA and Roths) and Income (gross, taxes and net, with the tax picture).
(function () {
  const usd = (n, d = 0) => n == null || !isFinite(n) ? "—" : (n < 0 ? "−" : "") + "$" + Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
  const pct = (n, d = 2) => n == null || !isFinite(n) ? "—" : (n < 0 ? "−" : "") + Math.abs(n * 100).toFixed(d) + "%";
  const fmtDate = (iso) => { if (!iso) return "—"; const [y, m, d] = iso.split("-"); return `${+m}/${+d}/${y}`; };
  const monthLabel = (ym) => { const [y, m] = ym.split("-"); return new Date(Date.UTC(+y, +m - 1, 1)).toLocaleString("en-US", { month: "short", year: "numeric", timeZone: "UTC" }); };
  const sum = (a, f = (x) => x) => a.reduce((s, x) => s + f(x), 0);
  const isoToUs = (t) => String(t || "").replace(/(\d{4})-(\d{2})-(\d{2})/g, (_, y, m, d) => `${+m}/${+d}/${y}`);

  const h = (tag, attrs = {}, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === "class") n.className = v;
      else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v === true ? "" : v);
    }
    for (const k of kids.flat()) if (k != null && k !== false) n.append(k.nodeType ? k : document.createTextNode(String(k)));
    return n;
  };
  const neg = (n) => (n < 0 ? "neg" : null);

  function sheet(title, lede) {
    const s = h("article", { class: "sheet dash" }, h("h2", {}, title));
    if (lede) s.append(h("p", { class: "lede" }, lede));
    return s;
  }
  function kpis(items) {
    return h("div", { class: "kpis" }, items.map((k) => h("div", { class: "kpi" + (k.lead ? " kpi--lead" : "") },
      h("div", { class: "kpi-label" }, k.label),
      h("div", { class: "kpi-value " + (k.value && String(k.value).startsWith("−") ? "neg" : "") }, k.value),
      k.sub ? h("div", { class: "kpi-sub" }, k.sub) : null)));
  }
  function section(title, note) {
    return h("div", { class: "dash-sec" }, h("h3", {}, title), note ? h("p", { class: "note" }, note) : null);
  }
  function table(cols, rows, opts = {}) {
    const t = h("table", { class: "grid dgrid" });
    t.append(h("thead", {}, h("tr", {}, cols.map((c) => h("th", { class: c.num ? "num" : null }, c.label)))));
    const tb = h("tbody");
    rows.forEach((r) => tb.append(h("tr", { class: r._class || null }, cols.map((c) => {
      const v = c.get(r);
      const raw = c.raw ? c.raw(r) : null;
      return h("td", { class: [c.num ? "num" : "", raw != null && raw < 0 ? "neg" : ""].filter(Boolean).join(" ") || null }, v);
    }))));
    t.append(tb);
    if (opts.foot) t.append(h("tfoot", {}, h("tr", {}, cols.map((c) => { const v = opts.foot[c.key]; return h("td", { class: [c.num ? "num" : "", typeof opts.footRaw?.[c.key] === "number" && opts.footRaw[c.key] < 0 ? "neg" : ""].filter(Boolean).join(" ") || null }, v == null ? "" : v); }))));
    return h("div", { class: "sheet-scroll", tabindex: "0" }, t);
  }

  /* ---------- charts ---------- */
  const C = { gold: "#c9a262", navy: "#183763", sky: "#2f5e96", haze: "#8fb3d9", red: "#b42318", green: "#2e7d4f", grey: "#9aa7bb", bronze: "#a76b2d" };
  function chartBox(height = 300) {
    const canvas = h("canvas");
    return { box: h("div", { class: "chart", style: `height:${height}px` }, canvas), canvas };
  }
  function draw(canvas, config) {
    if (!window.Chart) { canvas.parentElement.replaceChildren(h("p", { class: "note" }, "Chart library didn't load. Refresh to try again.")); return; }
    Chart.defaults.font.family = '"Jost", system-ui, sans-serif';
    Chart.defaults.color = "#4a5b78";
    return new Chart(canvas, config);
  }
  // The y-axis of a growth-of-$1 chart: 5% of the lines' own range below the lowest point and above the highest, never a forced $0,
  // with round amounts inside. Chart.js leaves hidden lines out of the limits by itself.
  function growthAxis() {
    let dp = 2;
    return {
      bounds: "data",
      afterDataLimits: (ax) => {
        const lo = ax.min, hi = ax.max, pad = (hi - lo) * 0.05 || Math.abs(hi) * 0.01 || 0.01;
        ax.min = lo >= 0 ? Math.max(0, lo - pad) : lo - pad;
        ax.max = hi + pad;
      },
      afterBuildTicks: (ax) => {
        const raw = (ax.max - ax.min) / 5, p = Math.pow(10, Math.floor(Math.log10(raw) + 1e-9)), m = raw / p;
        const step = (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p, out = [];
        for (let i = Math.ceil(ax.min / step - 1e-9); i * step <= ax.max + step * 1e-9; i++) out.push({ value: +(i * step).toPrecision(12) });
        dp = step < 0.01 ? 3 : 2;
        ax.ticks = out;
      },
      ticks: { callback: (v) => "$" + Number(v).toFixed(dp) },
    };
  }
  const moneyTick = (v) => (Math.abs(v) >= 1e6 ? `$${(v / 1e6).toFixed(1)}M` : Math.abs(v) >= 1e3 ? `$${Math.round(v / 1e3)}K` : `$${v}`);

  /* ---------- market data (EODHD via /api/market) ---------- */
  async function market(params) {
    const r = await fetch("/api/market?" + new URLSearchParams(params), { credentials: "same-origin" });
    return r.ok ? r.json() : { connected: true, error: "unavailable" };
  }


  const addDaysIso = (iso, n) => new Date(Date.parse(iso + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);

  /* ---------- reporting windows ---------- */
  let winKey = (() => { try { return sessionStorage.getItem("bs-win") || "YTD"; } catch { return "YTD"; } })();
  let custom = (() => { try { return JSON.parse(sessionStorage.getItem("bs-custom") || "null"); } catch { return null; } })();
  const windowsOf = (A) => A.performance.windows || [];
  const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const monthEnd = (ym) => { const [y, m] = ym.split("-").map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); };
  const prevMonthEnd = (ym) => addDaysIso(ym + "-01", -1);
  const dayDiff = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);

  // Account value at every valuation point (index matches performance.series).
  function valuePoints(A) {
    const P = A.performance;
    return P.series.map((x, k) => ({ date: x.date, value: k === 0 ? (P.periods[0] ? P.periods[0].begin : P.beginValue) : P.periods[k - 1].end_value }));
  }
  function nearestIdx(pts, d, tol) {
    let best = -1, bd = Infinity;
    pts.forEach((p, i) => { const dd = Math.abs(dayDiff(p.date, d)); if (dd < bd) { bd = dd; best = i; } });
    return bd <= tol ? best : -1;
  }
  function xirr(cf) {
    if (cf.length < 2) return null;
    const t0 = Date.parse(cf[0].date), yrs = cf.map((c) => (Date.parse(c.date) - t0) / (365 * 864e5));
    const npv = (r) => cf.reduce((a, c, i) => a + c.amount / Math.pow(1 + r, yrs[i]), 0);
    let lo = -0.9999, hi = 10, flo = npv(lo);
    if (flo * npv(hi) > 0) return null;
    for (let i = 0; i < 200; i++) { const mid = (lo + hi) / 2, fm = npv(mid); if (Math.abs(fm) < 1e-6) return mid; if (flo * fm < 0) hi = mid; else { lo = mid; flo = fm; } }
    return (lo + hi) / 2;
  }

  // A window between two dates. Performance needs account values at both ends (month-end statements);
  // cash views (income) use the exact dates. `snap` (custom ranges) moves to the nearest statement dates.
  function rangeWindow(A, def) {
    const P = A.performance, pts = valuePoints(A), I = A.inception || {};
    const anchor = pts[0].date, last = pts[pts.length - 1].date;
    const w = { key: def.key, label: def.label, chip: def.chip, group: def.group, start: def.start, end: def.end };
    w.cashStart = def.start < anchor ? anchor : def.start;
    w.cashEnd = def.end;
    w.cashAvailable = def.end > anchor && w.cashStart < def.end && !!A.income.firstDate;
    if (!w.cashAvailable) w.cashReason = `Before inception (${fmtDate(I.date)}).`;
    else if (def.start < anchor) w.cashNote = `Starts at inception, ${fmtDate(I.date)}.`;
    let a, b;
    if (def.snap) {
      a = nearestIdx(pts, def.start < anchor ? anchor : def.start, 1e6);
      b = nearestIdx(pts, def.end > last ? last : def.end, 1e6);
    } else {
      if (def.start < addDaysIso(anchor, -3)) { w.available = false; w.reason = `Before inception (${fmtDate(I.date)}).`; return w; }
      a = nearestIdx(pts, def.start, 3);
      b = def.end >= last ? pts.length - 1 : nearestIdx(pts, def.end, 3);
      if (a < 0) { w.available = false; w.reason = `Needs the ${fmtDate(def.start)} statement value. Add it on the Upload page.`; return w; }
      if (b < 0) { w.available = false; w.reason = `Needs the ${fmtDate(def.end)} statement value. Add it on the Upload page.`; return w; }
    }
    if (b <= a) { w.available = false; w.reason = "Pick a range that spans at least one statement period."; return w; }
    const ps = P.periods.slice(a, b);
    const net = sum(ps, (x) => x.netFlow), D = dayDiff(pts[a].date, pts[b].date);
    const twr = ps.reduce((g, x) => g * (1 + (x.ret || 0)), 1) - 1;
    const fl = (P.flows || []).filter((f) => f.d > pts[a].date && f.d <= pts[b].date);
    const irr = xirr([{ date: pts[a].date, amount: -pts[a].value }].concat(fl.map((f) => ({ date: f.d, amount: -f.a }))).concat([{ date: pts[b].date, amount: pts[b].value }]));
    Object.assign(w, {
      available: true, start: pts[a].date, end: pts[b].date, startIndex: a, endIndex: b, days: D,
      begin: pts[a].value, endValue: pts[b].value, netFlow: net, gain: pts[b].value - pts[a].value - net,
      income: sum(ps, (x) => x.income), interest: sum(ps, (x) => x.interest), realized: sum(ps, (x) => x.realized), unrealized: sum(ps, (x) => x.unrealized),
      twr, twrAnnualized: D >= 365 ? Math.pow(1 + twr, 365 / D) - 1 : null,
      mwrAnnualized: irr, mwr: irr == null ? null : D >= 365 ? irr : Math.pow(1 + irr, D / 365) - 1,
      estimated: ps.some((x) => x.flowHeavy) || (a === 0 && !!I.estimated),
    });
    if (def.snap && (pts[a].date !== def.start || pts[b].date !== def.end)) w.snapNote = `Returns run ${fmtDate(addDaysIso(pts[a].date, 1))} – ${fmtDate(pts[b].date)}, the nearest statement dates to ${fmtDate(custom.from)} – ${fmtDate(custom.to)}. The Income tab uses your exact dates.`;
    return w;
  }

  // Standard windows + past calendar years + each of the last 12 months + custom range.
  function allWindows(A) {
    const out = windowsOf(A).slice();
    const last = A.performance.end;
    if (!last) return out;
    const curY = +last.slice(0, 4);
    const firstY = +((A.income.firstDate || last).slice(0, 4));
    for (let y = firstY; y < curY; y++) out.push(rangeWindow(A, { key: `Y${y}`, label: String(y), chip: String(y), group: "year", start: `${y - 1}-12-31`, end: `${y}-12-31` }));
    const [ly, lm] = last.slice(0, 7).split("-").map(Number);
    for (let k = 11; k >= 0; k--) {
      const d = new Date(Date.UTC(ly, lm - 1 - k, 1));
      const ym = d.toISOString().slice(0, 7), mi = d.getUTCMonth(), yy = d.getUTCFullYear();
      const isCur = k === 0;
      out.push(rangeWindow(A, { key: `M${ym}`, label: `${MON[mi]} ${yy}${isCur && last < monthEnd(ym) ? " to date" : ""}`, chip: `${MON[mi]} '${String(yy).slice(2)}`, group: "month",
        start: prevMonthEnd(ym), end: isCur ? last : monthEnd(ym) }));
    }
    if (custom && custom.from && custom.to) out.push(rangeWindow(A, { key: "CUSTOM", label: "Custom range", chip: "Custom", group: "custom", start: addDaysIso(custom.from, -1), end: custom.to, snap: true }));
    return out;
  }
  function pickWindow(A, mode) {
    const ws = allWindows(A);
    const ok = (w) => (mode === "cash" ? w.cashAvailable : w.available);
    return ws.find((w) => w.key === winKey && ok(w)) || ws.find((w) => w.key === "YTD" && ok(w)) || ws.find(ok);
  }
  function periodBar(A, mode, rerender) {
    const current = pickWindow(A, mode);
    const all = allWindows(A);
    const ok = (w) => (mode === "cash" ? w.cashAvailable : w.available);
    const reasonOf = (w) => isoToUs(mode === "cash" ? (w.cashReason || `Transaction history starts ${A.income.firstDate}.`) : w.reason);
    const choose = (key) => { winKey = key; try { sessionStorage.setItem("bs-win", key); } catch {} rerender(); };
    const chip = (w) => {
      const on = current && w.key === current.key;
      const b = h("button", { type: "button", class: "pb" + (on ? " on" : ""), "aria-pressed": on ? "true" : "false", disabled: !ok(w), title: ok(w) ? w.label : reasonOf(w) }, w.chip || w.label);
      b.addEventListener("click", () => choose(w.key));
      return b;
    };
    const row = (label, ws) => h("div", { class: "periodbar", role: "group", "aria-label": label || "Reporting period" }, label ? h("span", { class: "pb-label" }, label) : null, ws.map(chip));
    const wrap = h("div", { class: "periodpick" });
    wrap.append(row(null, all.filter((w) => !w.group)));
    const years = all.filter((w) => w.group === "year");
    if (years.length) wrap.append(row("Calendar year", years));
    wrap.append(row("Month", all.filter((w) => w.group === "month")));

    // custom range
    const I = A.inception || {};
    const minD = I.date || A.performance.start, maxD = A.performance.end;
    const f = h("input", { type: "date", value: (custom && custom.from) || minD, min: minD, max: maxD, "aria-label": "Custom range start" });
    const t = h("input", { type: "date", value: (custom && custom.to) || maxD, min: minD, max: maxD, "aria-label": "Custom range end" });
    const go = h("button", { type: "button", class: "pb" + (current && current.key === "CUSTOM" ? " on" : "") }, "Apply");
    const cmsg = h("span", { class: "pb-range", role: "status" });
    go.addEventListener("click", () => {
      if (!f.value || !t.value) { cmsg.textContent = "Pick both dates."; return; }
      if (f.value > t.value) { cmsg.textContent = "The start date is after the end date."; return; }
      custom = { from: f.value, to: t.value };
      try { sessionStorage.setItem("bs-custom", JSON.stringify(custom)); } catch {}
      choose("CUSTOM");
    });
    wrap.append(h("div", { class: "periodbar", role: "group", "aria-label": "Custom range" }, h("span", { class: "pb-label" }, "Custom"),
      h("label", { class: "pb-date" }, h("span", {}, "From"), f), h("label", { class: "pb-date" }, h("span", {}, "To"), t), go, cmsg));

    if (current) {
      const from = mode === "cash" ? current.cashStart : current.start, to = mode === "cash" ? (current.cashEnd || current.end) : current.end;
      const line = h("p", { class: "pb-showing" }, h("strong", {}, current.label), ` · ${fmtDate(addDaysIso(from, 1))} – ${fmtDate(to)}`);
      const wanted = all.find((w) => w.key === winKey);
      if (wanted && wanted.key !== current.key) line.append(h("span", { class: "muted" }, ` · ${wanted.label} isn't available on this tab (${reasonOf(wanted)}), so ${current.label} is shown.`));
      const note = mode === "cash" ? current.cashNote : current.snapNote;
      if (note) line.append(h("span", { class: "muted" }, " · " + note));
      wrap.append(line);
    }
    return wrap;
  }
  // Performance and gain figures for one window.
  function perfView(A, w) {
    const P = A.performance, si = w.startIndex, ei = w.endIndex ?? P.series.length - 1;
    const base = P.series[si].growth;
    return { ...P, start: w.start, end: w.end, days: w.days, beginValue: w.begin, endValue: w.endValue, netContributions: w.netFlow,
      totalGain: w.gain, twr: w.twr, twrAnnualized: w.twrAnnualized, mwr: w.mwr, mwrAnnualized: w.mwrAnnualized,
      income: w.income, interest: w.interest, realized: w.realized, unrealized: w.unrealized, marketChange: w.gain - w.income - w.interest,
      periods: P.periods.slice(si, ei), series: P.series.slice(si, ei + 1).map((x) => ({ date: x.date, growth: x.growth / base })), estimated: w.estimated, label: w.label };
  }
  /* ---------- capital-gains tax effect of realized results ---------- */
  // Each closed lot at the Income-tab rates: short-term at the ordinary rate, long-term at the qualified rate
  // (federal + Illinois + NIIT). Positive = tax asset (a loss that will offset future gains); negative = tax owed.
  const cgRate = (t, r = taxRates()) => (t === "LT" ? r.qualified : r.ordinary);
  const allLots = (A) => Object.values(A.realized || {}).flatMap((r) => r.detail);
  const lotTax = (l, r) => -l.g * cgRate(l.t, r);
  function cgTaxAsset(A, lo, hi) { const r = taxRates(); return sum(allLots(A).filter((l) => l.c > lo && l.c <= hi), (l) => lotTax(l, r)); }
  const assetLabel = (v) => (v < 0 ? "Future CG tax liability" : "Future CG tax asset");
  const cgRateNote = () => { const r = taxRates(); return `Short-term at ${pct(r.ordinary, 1)}, long-term at ${pct(r.qualified, 1)} (Income tab rates). Assumes future capital gains to absorb the losses; without them, only $3,000 a year offsets ordinary income.`; };

  // Realized lots closed inside the window, grouped like the server's yearly summary.
  function realizedView(A, start, end) {
    const names = {};
    Object.values(A.realized).forEach((r) => r.bySymbol.forEach((b) => { names[b.symbol] = b.name; }));
    const lots = Object.values(A.realized).flatMap((r) => r.detail).filter((l) => l.c > start && l.c <= end);
    const rates = taxRates();
    const by = {};
    lots.forEach((l) => {
      const b = (by[l.s] = by[l.s] || { symbol: l.s, name: names[l.s] || "", lots: 0, proceeds: 0, cost: 0, gain: 0, washLots: 0, disallowed: 0, tax: 0, deferredTax: 0 });
      b.lots++; b.proceeds += l.p; b.cost += l.b; b.gain += l.g; b.tax += lotTax(l, rates);
      if (l.w) { b.washLots++; b.disallowed += l.d; b.deferredTax += l.d * cgRate(l.t, rates); }
    });
    const bs = Object.values(by);
    return { tax: sum(bs, (b) => b.tax), deferred: sum(bs, (b) => b.disallowed), deferredTax: sum(bs, (b) => b.deferredTax), washLots: sum(bs, (b) => b.washLots),
      proceeds: sum(bs, (b) => b.proceeds), cost: sum(bs, (b) => b.cost),
      net: sum(lots, (l) => l.g), gains: sum(lots.filter((l) => l.g > 0), (l) => l.g), losses: sum(lots.filter((l) => l.g < 0), (l) => l.g),
      st: sum(lots.filter((l) => l.t === "ST"), (l) => l.g), lt: sum(lots.filter((l) => l.t === "LT"), (l) => l.g), count: lots.length,
      bySymbol: Object.values(by).sort((a, b) => a.gain - b.gain) };
  }
  function unavailable(root, title, A, mode, rerender) {
    const s = sheet(title);
    s.append(periodBar(A, mode, rerender), h("p", { class: "note" }, "No period has enough data yet. Upload files or add statement values on the Upload page."));
    root.replaceChildren(s);
  }

  // Performance starts at inception (3/1/2026, the day before the 3/2 refinance wire).
  function inceptionNote(A) {
    const I = A.inception;
    if (!I || !I.start) return null;
    const p = h("p", { class: "note" }, `Inception ${fmtDate(I.date)}: returns start from the ${fmtDate(I.start)} account value of ${usd(I.value)}. `);
    if (I.estimated) {
      const b = I.basis || {};
      p.append(`That value is an estimate (${fmtDate(b.from)} value ${usd(b.priorValue)} + net deposits ${usd(b.flows)} + income ${usd(b.income)} + margin interest ${usd(b.interest)}); January–February market movement isn't in it. Enter the ${fmtDate(I.start)} statement ending value on the Upload page to make it exact.`);
    }
    return p;
  }

  /* ---------- margin rate (Loans tab, else recent margin interest) ---------- */
  let marginRateP = null;
  function marginRate(A) {
    if (!marginRateP) marginRateP = fetch("/api/loans", { credentials: "same-origin" }).then((r) => (r.ok ? r.json() : null)).catch(() => null).then((L) => {
      const row = L && (L.rows || []).find((x) => x.kind === "margin" && x.status === "open" && x.rate != null);
      if (row) return { rate: row.rate, source: "margin rate from the Loans tab" };
      const pos = A.positions, cut = addDaysIso(A.performance.end || new Date().toLocaleDateString("en-CA", { timeZone: "America/Chicago" }), -92);
      const paid = -sum(A.income.items.filter((x) => x.k === "Margin interest" && x.d > cut), (x) => x.a);
      if (pos && pos.margin > 0 && paid > 0) return { rate: (paid / pos.margin) * (365 / 92) * 100, source: "rate implied by the last 3 months of margin interest" };
      const b = bmCfg(A);
      return { rate: Number(b.borrowRate) || 6, source: b.borrowRate ? "benchmark borrowing rate (no margin loan on the Loans tab)" : "assumed 6%" };
    });
    return marginRateP;
  }

  /* ---------- benchmark proxy (blend of index ETFs, total return) ---------- */
  let bmDraft = null; // unsaved edits in this browser session
  const bmCache = {};
  const bmCfg = (A) => bmDraft || A.benchmark.saved || A.benchmark.defaults;
  const bmLabel = (A, cfg) => {
    const name = (c) => (A.benchmark.catalog.find((x) => x.symbol === c.symbol) || {}).name || (c.name && c.name !== c.symbol ? `${c.symbol} (${c.name})` : c.symbol);
    const mix = cfg.components.map((c) => `${+c.weight}% ${name(c)}`).join(" / ");
    return cfg.leverage && cfg.leverage !== 1 ? `${mix}, ${cfg.leverage}× levered` : mix;
  };
  const bmShort = (cfg) => cfg.components.map((c) => `${+c.weight}% ${c.symbol}`).join(" / ") + (cfg.leverage && cfg.leverage !== 1 ? `, ${cfg.leverage}×` : "");
  let bmParts = (() => { try { return sessionStorage.getItem("bs-bm-parts") === "1"; } catch { return false; } })();
  function bmFetch(A, symbols) {
    const dates = A.performance.series.map((x) => x.date).join(",");
    const key = symbols.slice().sort().join(",") + "|" + dates;
    if (!bmCache[key]) bmCache[key] = market({ kind: "benchmarks", dates, symbols: symbols.join(",") }).catch(() => ({ connected: true, error: 1 })).then((m) => { if (m.error) delete bmCache[key]; return m; }); // a failed read is tried again next time
    return bmCache[key];
  }
  // Growth of $1 for the blend at each statement date across the whole inception series.
  // Rebalanced to target weights at each statement date; leverage adds L× the blend return less (L−1)× borrowing cost.
  function blendGrowth(A, cfg, m) {
    const dates = A.performance.series.map((x) => x.date);
    const L = Number(cfg.leverage) || 1, rate = (Number(cfg.borrowRate) || 0) / 100;
    const g = [1];
    for (let k = 1; k < dates.length; k++) {
      if (g[k - 1] == null) { g.push(null); continue; }
      let r = 0, ok = true;
      for (const c of cfg.components) {
        const ser = m.series[`${c.symbol}.US`];
        if (!ser || ser[k] == null || ser[k - 1] == null) { ok = false; break; }
        r += (c.weight / 100) * (ser[k] / ser[k - 1] - 1);
      }
      if (!ok) { g.push(null); continue; }
      const dt = (Date.parse(dates[k]) - Date.parse(dates[k - 1])) / (365 * 864e5);
      r = L * r - (L - 1) * rate * dt;
      g.push(g[k - 1] * (1 + r));
    }
    return g;
  }

  /* ---------- public market equivalent (PME) ---------- */
  // A shadow account that starts with the account's value at the window start, receives the same dated
  // deposits and withdrawals, and holds the benchmark blend. Income is split out using dividend-adjusted
  // vs unadjusted prices for each ETF; leverage and borrowing cost follow the benchmark settings.
  const pmeCache = {};
  function pmeGrid(A, w) {
    const set = new Set([w.start, w.end]);
    valuePoints(A).forEach((p) => { if (p.date > w.start && p.date < w.end) set.add(p.date); });
    (A.performance.flows || []).forEach((f) => { if (f.d > w.start && f.d <= w.end) set.add(f.d); });
    for (let m = addDaysIso(w.start, 1).slice(0, 7); monthEnd(m) < w.end; m = addDaysIso(monthEnd(m), 1).slice(0, 7)) if (monthEnd(m) > w.start) set.add(monthEnd(m));
    return [...set].sort();
  }
  function pmeCompute(A, w, cfg, m, grid) {
    const L = Number(cfg.leverage) || 1, rate = (Number(cfg.borrowRate) || 0) / 100;
    const flows = A.performance.flows || [];
    let V = w.begin;
    const steps = [], missing = new Set();
    for (let k = 1; k < grid.length; k++) {
      let tr = 0, inc = 0;
      for (const c of cfg.components) {
        const key = `${c.symbol}.US`, T = m.series[key], Pp = m.price && m.price[key];
        if (!T || T[k] == null || T[k - 1] == null) { missing.add(c.symbol); continue; }
        const ti = T[k] / T[k - 1] - 1;
        let pi = Pp && Pp[k] != null && Pp[k - 1] != null ? Pp[k] / Pp[k - 1] - 1 : ti;
        if (Math.abs(ti - pi) > 0.15) pi = ti; // a split, not a distribution
        tr += (c.weight / 100) * ti;
        inc += (c.weight / 100) * Math.max(ti - pi, 0);
      }
      const dt = dayDiff(grid[k - 1], grid[k]) / 365;
      const borrow = V * (L - 1) * rate * dt;
      const gain = V * L * tr - borrow, income = V * L * inc;
      const flow = sum(flows.filter((f) => f.d === grid[k]), (f) => f.a);
      V += gain + flow;
      steps.push({ d: grid[k], gain, income, borrow, price: gain - income + borrow, flow, value: V });
    }
    const total = (lo, hi) => {
      const st = steps.filter((x) => x.d > lo && x.d <= hi);
      return { gain: sum(st, (x) => x.gain), income: sum(st, (x) => x.income), borrow: sum(st, (x) => x.borrow), price: sum(st, (x) => x.price), netFlow: sum(st, (x) => x.flow) };
    };
    return { ...total(w.start, w.end), begin: w.begin, end: V, steps, between: total, missing: [...missing] };
  }
  function pmeFor(A, w, rerender) {
    const cfg = bmCfg(A);
    const grid = pmeGrid(A, w);
    const key = JSON.stringify([cfg.components.map((c) => [c.symbol, c.weight]), cfg.leverage, cfg.borrowRate, grid]);
    if (pmeCache[key]) return pmeCache[key];
    pmeCache[key] = { status: "loading" };
    market({ kind: "benchmarks", dates: grid.join(","), symbols: cfg.components.map((c) => c.symbol).join(","), price: "1" })
      .then((m) => {
        if (m.connected === false) pmeCache[key] = { status: "off" };
        else if (m.error || !m.series) pmeCache[key] = { status: "error" };
        else pmeCache[key] = { status: "ready", res: pmeCompute(A, w, cfg, m, grid) };
      })
      .catch(() => { pmeCache[key] = { status: "error" }; })
      .finally(rerender);
    return pmeCache[key];
  }

  function benchmarkEditor(A, onApply) {
    const cat = A.benchmark.catalog, max = A.benchmark.max;
    const cfg = JSON.parse(JSON.stringify(bmCfg(A)));
    const box = h("div", { class: "bm-editor" });
    const rowsEl = h("div", { class: "bm-rows" });
    const totalEl = h("span", { class: "bm-total" });
    const msg = h("span", { class: "note inline", role: "status", "aria-live": "polite" });
    const listId = "bm-tickers-" + Math.random().toString(36).slice(2, 8);
    const datalist = h("datalist", { id: listId }, cat.map((c) => h("option", { value: c.symbol }, `${c.name} · ${c.group}`)));
    const lookups = {};
    const lookup = (sym) => {
      if (!lookups[sym]) lookups[sym] = market({ kind: "lookup", symbol: sym }).catch(() => ({ error: 1 })).then((m) => { if (m.error) delete lookups[sym]; return m; });
      return lookups[sym];
    };
    const total = () => cfg.components.reduce((a, c) => a + (Number(c.weight) || 0), 0);
    const paintTotal = () => {
      const t = Math.round(total() * 100) / 100;
      totalEl.textContent = `Total ${t}%`;
      totalEl.classList.toggle("bad", Math.abs(t - 100) > 0.01);
    };
    function paint() {
      rowsEl.replaceChildren(...cfg.components.map((c, i) => {
        const sel = h("input", { type: "text", class: "bm-ticker", list: listId, value: c.symbol, maxlength: "10", autocomplete: "off", spellcheck: "false", "aria-label": `Ticker ${i + 1}`, placeholder: "Ticker" });
        const info = h("small", { class: "muted" });
        const describe = () => {
          const known = cat.find((x) => x.symbol === c.symbol);
          if (known) { info.textContent = `${known.name}, via ${known.proxy}`; c.name = known.name; c.ok = true; return; }
          if (!c.symbol) { info.textContent = ""; c.ok = false; return; }
          info.textContent = "Checking…"; c.ok = null;
          const want = c.symbol;
          lookup(want).then((r) => {
            if (c.symbol !== want) return;
            if (r.connected === false) { info.textContent = "Ticker check needs the EODHD token; it will be checked when prices load."; c.ok = true; return; }
            if (r.error) { info.textContent = "Couldn't check this ticker right now."; c.ok = true; return; }
            if (!r.found) { info.textContent = `${want} wasn't found on a US exchange.`; info.classList.add("warn-text"); c.ok = false; return; }
            info.classList.remove("warn-text");
            c.name = r.name; c.ok = true; info.textContent = `${r.name}${r.type ? ` · ${r.type}` : ""}`;
          });
        };
        sel.addEventListener("change", () => { c.symbol = sel.value.trim().toUpperCase().replace(/\.US$/, ""); sel.value = c.symbol; c.name = null; info.classList.remove("warn-text"); describe(); });
        describe();
        const wt = h("input", { type: "number", min: "0", max: "100", step: "1", value: c.weight, "aria-label": `Weight for index ${i + 1}, percent` });
        wt.addEventListener("input", () => { c.weight = Number(wt.value); paintTotal(); });
        const rm = h("button", { type: "button", class: "link-button dark", "aria-label": `Remove index ${i + 1}`, disabled: cfg.components.length === 1 }, "Remove");
        rm.addEventListener("click", () => { cfg.components.splice(i, 1); paint(); });
        return h("div", { class: "bm-row" }, sel, h("label", { class: "bm-wt" }, wt, h("span", {}, "%")), rm, info);
      }));
      add.disabled = cfg.components.length >= max;
      paintTotal();
    }
    const add = h("button", { type: "button", class: "link-button dark" }, "+ Add ETF");
    add.addEventListener("click", () => { cfg.components.push({ symbol: "", weight: 0 }); paint(); const inputs = rowsEl.querySelectorAll(".bm-ticker"); inputs[inputs.length - 1].focus(); });
    const pos = A.positions;
    const acctLev = pos && pos.net > 0 ? pos.gross / pos.net : null;
    const lev = h("input", { type: "number", min: "0.5", max: "3", step: "0.05", value: cfg.leverage ?? 1 });
    lev.addEventListener("input", () => { cfg.leverage = Number(lev.value); });
    const rate = h("input", { type: "number", min: "0", max: "20", step: "0.05", value: cfg.borrowRate ?? 0 });
    rate.addEventListener("input", () => { cfg.borrowRate = Number(rate.value); });
    const levRow = h("div", { class: "tax-form bm-lev" },
      h("label", { class: "tax-field" }, h("span", {}, "Leverage (1.0 = none)"), lev, h("small", {}, acctLev ? `The account runs about ${acctLev.toFixed(2)}× (gross ÷ net) as of ${fmtDate(pos.asOf)}.` : "")),
      h("label", { class: "tax-field" }, h("span", {}, "Borrowing cost %"), rate, h("small", {}, "Charged on the levered portion only.")));
    const valid = () => {
      const live = cfg.components.filter((c) => c.weight > 0);
      if (live.some((c) => !/^[A-Z][A-Z0-9-]{0,9}$/.test(c.symbol || ""))) return "Enter a US ticker for each ETF with a weight, like SPY or JEPI.";
      if (live.some((c) => c.ok === false)) return `${live.find((c) => c.ok === false).symbol} wasn't found. Check the ticker.`;
      if (live.some((c) => c.ok == null)) return "Still checking a ticker; try again in a moment.";
      if (cfg.components.some((c) => !(Number(c.weight) >= 0))) return "Enter a weight for each index.";
      if (new Set(cfg.components.map((c) => c.symbol)).size !== cfg.components.length) return "Each index can appear only once.";
      if (Math.abs(total() - 100) > 0.01) return `Weights add up to ${Math.round(total() * 100) / 100}%; they need to total 100%.`;
      if (!(cfg.leverage >= 0.5 && cfg.leverage <= 3)) return "Leverage must be between 0.5× and 3×.";
      return null;
    };
    const apply = h("button", { type: "button", class: "btn-small" }, "Apply");
    apply.addEventListener("click", () => {
      const e = valid(); if (e) { msg.textContent = e; return; }
      bmDraft = { ...cfg, components: cfg.components.filter((c) => c.weight > 0).map((c) => ({ symbol: c.symbol, name: c.name || c.symbol, weight: c.weight })) };
      onApply();
    });
    const save = h("button", { type: "button", class: "btn-small ghost" }, "Save as default");
    save.addEventListener("click", async () => {
      const e = valid(); if (e) { msg.textContent = e; return; }
      const clean = { ...cfg, components: cfg.components.filter((c) => c.weight > 0).map((c) => ({ symbol: c.symbol, name: c.name || c.symbol, weight: c.weight })) };
      save.disabled = true; msg.textContent = "Saving…";
      try {
        const r = await fetch("/api/upload", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ benchmark: clean }) });
        const d = await r.json().catch(() => ({}));
        if (r.status === 401) { location.replace("/"); return; }
        if (!r.ok) { msg.textContent = d.error || "The blend couldn't be saved. Try again."; save.disabled = false; return; }
        A.benchmark.saved = clean; bmDraft = null; onApply();
      } catch { msg.textContent = "Can't reach the server. Check your connection and try again."; save.disabled = false; }
    });
    const reset = h("button", { type: "button", class: "link-button dark" }, "Reset to 60/40");
    reset.addEventListener("click", () => { bmDraft = JSON.parse(JSON.stringify(A.benchmark.defaults)); onApply(); });
    box.append(datalist, h("p", { class: "note" }, "Type any US-listed ETF ticker, or pick a suggestion. Weights must total 100%."), rowsEl, h("div", { class: "toolbar" }, add, totalEl), levRow, h("div", { class: "toolbar" }, apply, save, reset, msg));
    paint();
    return box;
  }

  function renderBenchmark(s, A, P, w, rerender) {
    const cfg = bmCfg(A);
    const saved = A.benchmark.saved;
    const isSaved = !bmDraft && !!saved;
    s.append(section("Benchmark proxy",
      "Blend up to six ETFs, any US ticker, into one benchmark. Returns use dividend-adjusted prices, so they include reinvested distributions net of each fund's fee. The blend is rebalanced to its weights at each statement date."));
    const det = h("details", { class: "bm-details" }, h("summary", {}, `${bmDraft ? "Trying" : isSaved ? "Saved blend" : "Default blend"}: ${bmLabel(A, cfg)}`));
    det.append(benchmarkEditor(A, rerender));
    if (bmDraft) det.open = true;
    s.append(det);
    if (isSaved && saved.savedBy) s.append(h("p", { class: "note" }, `Saved by ${saved.savedBy} on ${fmtDate(String(saved.savedAt || "").slice(0, 10))}. Apply tries a blend in this browser only; Save as default changes it for everyone.`));
    const partsBtn = cfg.components.length > 1 ? h("button", { type: "button", class: "btn-small ghost bm-parts", "aria-pressed": bmParts ? "true" : "false" }) : null;
    const paintParts = () => { if (partsBtn) { partsBtn.textContent = bmParts ? "Hide underlying ETFs" : `Show underlying ETFs (${cfg.components.map((c) => c.symbol).join(", ")})`; partsBtn.setAttribute("aria-pressed", bmParts ? "true" : "false"); } };
    paintParts();
    if (partsBtn) s.append(h("div", { class: "toolbar" }, partsBtn));
    const showParts = () => { if (!chart) return; chart.data.datasets.forEach((d) => { if (d.part) d.hidden = !bmParts; }); chart.update(); };
    if (partsBtn) partsBtn.addEventListener("click", () => { bmParts = !bmParts; try { sessionStorage.setItem("bs-bm-parts", bmParts ? "1" : "0"); } catch {} paintParts(); showParts(); });

    const kp = h("div");
    s.append(kp);
    s.append(section("Growth of $1", "The account's time-weighted path at each statement date against the benchmark proxy."));
    const { box, canvas } = chartBox(320);
    s.append(box);
    const bnote = h("p", { class: "note" }, "Loading benchmark…");
    s.append(bnote);
    const cmp = h("div");
    s.append(cmp);

    const labels = P.series.map((x) => fmtDate(x.date));
    const chart = draw(canvas, {
      type: "line", data: { labels, datasets: [{ label: "Blue Sky account (TWR)", data: P.series.map((x) => x.growth), borderColor: C.gold, backgroundColor: C.gold, borderWidth: 3, tension: 0.2, pointRadius: 3 }] },
      options: { responsive: true, maintainAspectRatio: false, interaction: { mode: "index", intersect: false },
        scales: { y: growthAxis() },
        plugins: { legend: { labels: { filter: (item, d) => !d.datasets[item.datasetIndex].part || !d.datasets[item.datasetIndex].hidden }, onClick: (e, item, legend) => { const ds = legend.chart.data.datasets[item.datasetIndex]; if (ds.part) return; Chart.defaults.plugins.legend.onClick.call(legend, e, item, legend); } },
          tooltip: { callbacks: { label: (c) => (c.raw == null ? `${c.dataset.label}: —` : `${c.dataset.label}: $${Number(c.raw).toFixed(3)} (${pct(c.raw - 1)})`) } } } },
    });

    bmFetch(A, cfg.components.map((c) => c.symbol)).then((m) => {
      if (!m.connected) { bnote.textContent = "The benchmark appears once the EODHD token (EODHD_API_TOKEN) is added to this site's Vercel project."; return; }
      if (m.error || !m.series) { bnote.textContent = "Benchmark prices are unavailable right now."; return; }
      const full = blendGrowth(A, cfg, m);
      const si = w.startIndex, ei = w.endIndex ?? full.length - 1, base = full[si];
      const win = full.slice(si, ei + 1).map((g) => (g == null || base == null ? null : g / base));
      if (chart) {
        chart.data.datasets.push({ label: `Benchmark (${bmShort(cfg)})`, data: win, borderColor: C.navy, backgroundColor: C.navy, borderWidth: 2.5, borderDash: [6, 4], tension: 0.2, pointRadius: 2 });
        if (cfg.components.length > 1) cfg.components.forEach((c, i) => {
          const ser = m.series[`${c.symbol}.US`];
          if (!ser || ser[si] == null) return;
          const col = [C.green, C.bronze, C.sky, C.red, C.haze, C.grey][i % 6];
          chart.data.datasets.push({ label: `${c.symbol} alone`, part: true, data: ser.slice(si, ei + 1).map((v) => (v == null ? null : v / ser[si])), borderColor: col, backgroundColor: col, borderWidth: 1.5, borderDash: [2, 3], tension: 0.2, pointRadius: 0, hidden: !bmParts });
        });
        chart.update();
      }
      const bRet = win[win.length - 1] == null ? null : win[win.length - 1] - 1;
      const long = P.days >= 365;
      const ann = (r, d) => (r == null ? null : Math.pow(1 + r, 365 / d) - 1);
      kp.replaceChildren(kpis([
        { label: `Account, ${P.label}`, value: pct(P.twr), sub: "time-weighted" },
        { label: `Benchmark, ${P.label}`, value: pct(bRet), sub: long ? `${pct(ann(bRet, P.days))} annualized` : `cumulative over ${P.days} days` },
        { label: "Account vs benchmark", value: bRet == null ? "—" : (P.twr - bRet >= 0 ? "+" : "") + pct(P.twr - bRet), sub: "percentage points", lead: true },
      ]));
      bnote.textContent = `Benchmark: ${bmLabel(A, cfg)}${cfg.leverage && cfg.leverage !== 1 ? `, borrowing at ${cfg.borrowRate}%` : ""}. ${cfg.components.length > 1 ? " Use the button above the chart to show each ETF on its own." : ""}${P.estimated ? " The account's first period is an estimate (see note below)." : ""}`;

      const rows = windowsOf(A).filter((x) => x.available).map((x) => {
        const b0 = full[x.startIndex], b1 = full[x.endIndex ?? full.length - 1];
        const br = b0 == null || b1 == null ? null : b1 / b0 - 1;
        return { ...x, br, ex: br == null ? null : x.twr - br, _class: x.key === w.key ? "sum" : null };
      });
      cmp.replaceChildren(section("Account vs benchmark by period"), table([
        { label: "Period", get: (r) => h("strong", {}, r.label) },
        { label: "From", num: 1, get: (r) => fmtDate(addDaysIso(r.start, 1)) },
        { label: "Account (TWR)", num: 1, get: (r) => pct(r.twr) + (r.estimated ? " *" : ""), raw: (r) => r.twr },
        { label: "Benchmark", num: 1, get: (r) => pct(r.br), raw: (r) => r.br },
        { label: "Difference", num: 1, get: (r) => (r.ex == null ? "—" : (r.ex >= 0 ? "+" : "") + pct(r.ex)), raw: (r) => r.ex },
      ], rows));
    });
  }

  /* ---------- calendar-month gains (Gains & Losses chart and popout) ---------- */
  // Each statement period is split into the calendar months it covers. Income, margin interest and
  // realized results are dated, so they split exactly; unrealized change and total gain only exist
  // per statement period, so a period spanning several months is reported as one combined group.
  function monthlyGains(A, from, to) {
    const P = A.performance, periods = [];
    // Several values inside one calendar month (daily readings, days with a large deposit) are one month here, returns linked.
    P.periods.filter((p) => p.start >= from && p.end <= to).forEach((p) => {
      const m = periods[periods.length - 1], ym = (q) => addDaysIso(q.start, 1).slice(0, 7);
      if (!m || ym(m) !== ym(p) || m.end.slice(0, 7) !== ym(m) || p.end.slice(0, 7) !== ym(p)) { periods.push({ ...p }); return; }
      m.ret = (1 + (m.ret || 0)) * (1 + (p.ret || 0)) - 1; m.end = p.end; m.end_value = p.end_value; m.flowHeavy = m.flowHeavy || p.flowHeavy;
      ["netFlow", "income", "interest", "realized", "unrealized", "gain"].forEach((k) => { m[k] += p[k]; });
    });
    const items = A.income.items;
    const lots = Object.values(A.realized).flatMap((r) => r.detail);
    const months = [], groups = [];
    periods.forEach((p) => {
      const first = addDaysIso(p.start, 1).slice(0, 7), lastM = p.end.slice(0, 7);
      const ms = [];
      for (let m = first; m <= lastM; m = addDaysIso(monthEnd(m), 1).slice(0, 7)) ms.push(m);
      let group = null;
      if (ms.length > 1) {
        group = { label: `${MON[+ms[0].slice(5) - 1]}–${MON[+lastM.slice(5) - 1]} ${lastM.slice(0, 4)}`, start: p.start, end: p.end, begin: p.begin, endValue: p.end_value, netFlow: p.netFlow,
          income: p.income, interest: p.interest, realized: p.realized, unrealized: p.unrealized, gain: p.gain, ret: p.ret, estimated: p.flowHeavy,
          missing: ms.slice(0, -1).map(monthEnd) };
        groups.push(group);
      }
      ms.forEach((m, i) => {
        const lo = i === 0 ? p.start : prevMonthEnd(m), hi = i === ms.length - 1 ? p.end : monthEnd(m);
        const inR = (d) => d > lo && d <= hi;
        const it = items.filter((x) => inR(x.d));
        const income = sum(it.filter((x) => x.k !== "Margin interest"), (x) => x.a), interest = sum(it.filter((x) => x.k === "Margin interest"), (x) => x.a);
        const realized = sum(lots.filter((l) => inR(l.c)), (l) => l.g);
        const partial = hi !== monthEnd(m);
        const mi = +m.slice(5) - 1, yy = m.slice(0, 4);
        const row = { month: m, label: `${MON[mi]} ${yy}${partial ? ` (to ${fmtDate(hi)})` : ""}`, short: `${MON[mi]} '${yy.slice(2)}${partial ? "*" : ""}`, lo, hi, income, interest, realized, group, groupLast: group && i === ms.length - 1 };
        if (!group) Object.assign(row, { begin: p.begin, endValue: p.end_value, netFlow: p.netFlow, unrealized: p.unrealized, gain: p.gain, ret: p.ret, estimated: p.flowHeavy });
        months.push(row);
      });
    });
    return { months, groups };
  }
  function monthlyDialog(MG, P) {
    const dlg = h("dialog", { class: "bs-dialog", "aria-labelledby": "mg-title" });
    const close = h("button", { type: "button", class: "link-button dark", "aria-label": "Close" }, "Close");
    close.addEventListener("click", () => dlg.close());
    dlg.addEventListener("close", () => dlg.remove());
    dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); });
    const rows = [];
    MG.months.forEach((m) => {
      rows.push(m);
      if (m.groupLast) rows.push({ ...m.group, label: `${m.group.label} combined`, _class: "sum", isGroup: true });
    });
    const dash = (r, v) => (r.group && !r.isGroup ? h("span", { class: "muted" }, "combined") : v);
    const gainSum = sum(MG.months.filter((m) => !m.group), (m) => m.gain) + sum(MG.groups, (g) => g.gain);
    const tot = { income: sum(MG.months, (m) => m.income), interest: sum(MG.months, (m) => m.interest), realized: sum(MG.months, (m) => m.realized),
      unrealized: sum(MG.months.filter((m) => !m.group), (m) => m.unrealized) + sum(MG.groups, (g) => g.unrealized), net: sum(MG.months.filter((m) => !m.group), (m) => m.netFlow) + sum(MG.groups, (g) => g.netFlow) };
    const cols = [
      { label: "Month", get: (r) => (r.isGroup ? h("strong", {}, r.label) : r.label), total: "Total" },
      { label: "Begin value", num: 1, get: (r) => dash(r, usd(r.begin)), total: "" },
      { label: "Net deposits", num: 1, get: (r) => dash(r, usd(r.netFlow)), raw: (r) => (r.group && !r.isGroup ? null : r.netFlow), total: usd(tot.net) },
      { label: "Distributions", num: 1, get: (r) => usd(r.income), total: usd(tot.income) },
      { label: "Margin interest", num: 1, get: (r) => usd(r.interest), raw: (r) => r.interest, total: usd(tot.interest) },
      { label: "Realized", num: 1, get: (r) => usd(r.realized), raw: (r) => r.realized, total: usd(tot.realized) },
      { label: "Future CG tax asset / (liability)", num: 1, get: (r) => usd(r.cgTax || 0), raw: (r) => r.cgTax, total: usd(sum(MG.months, (m) => m.cgTax || 0)) },
      { label: "Unrealized", num: 1, get: (r) => dash(r, usd(r.unrealized)), raw: (r) => (r.group && !r.isGroup ? null : r.unrealized), total: usd(tot.unrealized) },
      { label: "Total", num: 1, get: (r) => dash(r, h("strong", {}, usd(r.gain))), raw: (r) => (r.group && !r.isGroup ? null : r.gain), total: usd(gainSum) },
      { label: "Return", num: 1, get: (r) => dash(r, pct(r.ret) + (r.estimated ? " *" : "")), raw: (r) => (r.group && !r.isGroup ? null : r.ret), total: pct(P.twr) },
    ];
    if (MG.pme) {
      const pmT = sum(MG.months, (m) => m.pme.gain);
      cols.push(
        { label: "Benchmark equivalent", num: 1, get: (r) => usd(r.pme.gain), raw: (r) => r.pme.gain, total: usd(pmT) },
        { label: "Difference", num: 1, get: (r) => dash(r, ((r.gain - r.pme.gain) >= 0 ? "+" : "") + usd(r.gain - r.pme.gain)), raw: (r) => (r.group && !r.isGroup ? null : r.gain - r.pme.gain), total: ((gainSum - pmT) >= 0 ? "+" : "") + usd(gainSum - pmT) });
    }
    const body = h("div", { class: "bs-dialog-body" },
      h("div", { class: "bs-dialog-head" }, h("h3", { id: "mg-title" }, `Account …965: gain and loss by month, ${P.label}`), close),
      table(cols, rows, { foot: {} }));
    dlg.append(body);
    const foot = body.querySelector("tfoot tr");
    if (foot) cols.forEach((c, i) => { const v = c.total ?? ""; foot.children[i].textContent = v; foot.children[i].classList.toggle("neg", String(v).startsWith("−")); });
    if (MG.groups.length) body.append(h("p", { class: "note" }, `Months marked "combined" share one statement period because the ${MG.groups.map((g) => g.missing.map(fmtDate).join(", ")).join(", ")} account value isn't on file. Their income, margin interest and realized figures are exact; the unrealized change and total are shown on the combined row. Enter the statement value on the Upload page to split them.`));
    if (MG.months.some((m) => m.estimated || (m.group && m.group.estimated))) body.append(h("p", { class: "note" }, "* A large deposit or withdrawal landed inside this period, so the return is a cash-flow-weighted estimate."));
    if (MG.months.some((m) => m.hi !== monthEnd(m.month))) body.append(h("p", { class: "note" }, "Months marked with a date run only to the latest account value."));
    document.body.append(dlg);
    dlg.showModal();
  }

  /* ---------- the IRA and the Roths (A.schwabAccounts, see lib/schwabaccts.js) ---------- */
  // One account over a window. Values, deposits, fees and returns come from Advyzon's monthly rows, so a window is covered
  // only where its ends fall on their edges. Gain = ending value - beginning value - net deposits, already after fees.
  // Null where not covered: { why }.
  function otherAccount(S, acc, w, latest) {
    const ps = acc.periods;
    if (!ps.length) return { why: "no monthly history from Advyzon yet" };
    const startOf = (p) => addDaysIso(p.from, -1);
    const want = w.key === "ITD" ? startOf(ps[0]) : w.key === "YTD" ? `${+w.end.slice(0, 4) - 1}-12-31` : w.start;
    // A year to date that reaches before the first month on file starts there.
    const from = w.key === "YTD" && want < startOf(ps[0]) ? startOf(ps[0]) : want;
    const a = ps.findIndex((p) => Math.abs(dayDiff(startOf(p), from)) <= 3);
    let b = ps.length - 1;
    if (w.end < latest) b = ps.findIndex((p) => Math.abs(dayDiff(p.to, w.end)) <= 3);
    else if (dayDiff(ps[b].to, w.end) > 10) b = -1;
    if (a < 0 || b < a) return { why: "no month-end values for this period" };
    const run = ps.slice(a, b + 1), lo = startOf(run[0]), hi = run[run.length - 1].to, inR = (d) => d > lo && d <= hi;
    const net = sum(run, (p) => p.net), fee = sum(run, (p) => p.fee), end = run[run.length - 1].end, gain = end - run[0].begin - net;
    const ret = run.every((p) => p.ret != null) ? run.reduce((g, p) => g * (1 + p.ret), 1) - 1 : null;
    const out = { lo, hi, begin: run[0].begin, end, net, fee, gain, ret, run };
    const rr = S.realizedRange;
    if (!rr || addDaysIso(lo, 1) < rr.from) return { ...out, dist: null, realized: null, unrealized: null, split: "sales are on file only from " + (rr ? fmtDate(rr.from) : "a later date") };
    out.sales = acc.sales.filter((x) => inR(x.closed));
    out.realized = sum(out.sales, (x) => x.gain);
    // Plaid has every distribution once connected; Advyzon's files have the capital gain distributions alone.
    out.full = !!(acc.plaid && acc.plaid.from <= addDaysIso(lo, 35));
    out.dist = out.full ? sum(acc.plaid.items.filter((x) => inR(x.d)), (x) => x.a) : sum(acc.gainDists.filter((x) => inR(x.date)), (x) => x.amount);
    out.unrealized = gain - fee - out.dist - out.realized;
    return out;
  }
  // Which accounts show, picked with the chips. Only the Trust account does until someone turns another on; the choice lasts for the browser session.
  let shownAccts = (() => { try { const v = JSON.parse(sessionStorage.getItem("bs-accts") || "null"); return Array.isArray(v) ? v : ["trust"]; } catch { return ["trust"]; } })();
  function accountChips(rows, rerender) {
    return h("div", { class: "periodbar", role: "group", "aria-label": "Accounts shown" }, h("span", { class: "pb-label" }, "Show"), rows.map((r) => {
      const on = shownAccts.includes(r.id);
      return h("button", { type: "button", class: "pb" + (on ? " on" : ""), "aria-pressed": on ? "true" : "false", title: `${on ? "Hide" : "Show"} ${r.name}`, onclick: () => {
        shownAccts = on ? shownAccts.filter((x) => x !== r.id) : shownAccts.concat(r.id);
        try { sessionStorage.setItem("bs-accts", JSON.stringify(shownAccts)); } catch {}
        rerender();
      } }, r.name);
    }));
  }
  function accountsSummary(A, w, P, rerender) {
    const S = A.schwabAccounts || { accounts: [] }, pos = A.positions, latest = A.performance.end;
    const all = [{ id: "trust", name: "Trust account …965", lo: P.start, end: P.endValue, ret: P.twr, est: P.estimated, gain: P.totalGain, dist: P.income, full: true, realized: P.realized, unrealized: P.unrealized, fee: P.interest,
      open: pos ? sum(pos.holdings, (x) => x.gain) : null }];
    S.accounts.forEach((acc) => {
      const v = otherAccount(S, acc, w, latest);
      all.push({ ...v, id: acc.mask, acc, name: acc.name.includes(acc.mask) ? acc.name : `${acc.name} …${acc.mask}`, end: v.end ?? (w.end >= latest && acc.open ? acc.open.value : null), open: acc.open ? acc.open.gain : null });
    });
    const rows = all.filter((r) => shownAccts.includes(r.id));
    const reading = S.unlisted ? `${S.unlisted} more Schwab account${S.unlisted > 1 ? "s" : ""} will show for this sign-in once added to the balance sheet on the Overview.`
      : S.accounts.length ? null : S.error ? "The IRA and the Roths couldn't be read from Advyzon just now. The site tries again on its own." : "The IRA and the Roths appear here after the first reading from Advyzon, usually within a minute of opening the site.";
    const head = [section(`Accounts, ${P.label}`, "Pick the accounts to show. Each one runs over the period picked above, from the date shown. Returns are time-weighted and after fees."), accountChips(all, rerender)];
    if (!rows.length) return head.concat(h("p", { class: "note" }, "No account is showing. Pick one above."), reading ? h("p", { class: "note" }, reading) : []);
    const money = (k) => (r) => usd(r[k]);
    const cols = [
      { label: "Account", get: (r) => h("strong", {}, r.name) },
      { label: "From", num: 1, get: (r) => (r.lo ? fmtDate(addDaysIso(r.lo, 1)) : "—") },
      { label: "Value", num: 1, get: money("end"), k: "end" },
      { label: "Return", num: 1, get: (r) => pct(r.ret) + (r.est ? " *" : ""), raw: (r) => r.ret },
      { label: "Total gain", num: 1, get: (r) => h("strong", {}, usd(r.gain)), raw: (r) => r.gain, k: "gain" },
      { label: "Distributions", num: 1, get: (r) => usd(r.dist) + (r.dist != null && !r.full ? " †" : ""), k: "dist" },
      { label: "Realized", num: 1, get: money("realized"), raw: (r) => r.realized, k: "realized" },
      { label: "Change in unrealized", num: 1, get: (r) => usd(r.unrealized) + (r.unrealized != null && !r.full ? " †" : ""), raw: (r) => r.unrealized, k: "unrealized" },
      { label: "Margin interest & fees", num: 1, get: money("fee"), raw: (r) => r.fee, k: "fee" },
      { label: "Open gain now", num: 1, get: money("open"), raw: (r) => r.open, k: "open" },
    ];
    const tb = table(cols, rows, rows.length > 1 ? { foot: {} } : {}), foot = tb.querySelector("tfoot tr"); // one account needs no total
    let partial = false;
    if (foot) cols.forEach((c, i) => {
      const has = c.k ? rows.filter((r) => r[c.k] != null) : [], some = has.length > 0 && has.length < rows.length;
      if (some) partial = true;
      const v = i === 0 ? "Total" : has.length ? usd(sum(has, (r) => r[c.k])) + (some ? " ‡" : "") : "";
      foot.children[i].textContent = v; foot.children[i].classList.toggle("neg", v.startsWith("−"));
    });
    const out = head.concat(tb);
    const notes = [];
    if (partial) notes.push("‡ This total leaves out the accounts showing a dash in its column.");
    if (reading) notes.push(reading);
    const why = rows.filter((r) => r.why); if (why.length) notes.push(`${why.map((r) => `${r.name}: ${r.why}`).join("; ")}.`);
    const split = rows.filter((r) => r.split); if (split.length) notes.push(`${split.map((r) => r.name).join(", ")}: the gain can't be split because ${split[0].split}.`);
    if (rows.some((r) => r.dist != null && !r.full)) notes.push("† Only capital gain distributions are counted, because Advyzon's files don't list ordinary dividends. Those dividends are inside the change in unrealized until the account is connected through Plaid. The total gain is complete either way.");
    const dated = rows.filter((r) => r.acc && r.acc.open); if (S.readAt && dated.length) notes.push(`IRA and Roth figures: Advyzon, through ${fmtDate(dated.map((r) => r.acc.open.asOf).sort().pop())}.`);
    notes.forEach((t) => out.push(h("p", { class: "note" }, t)));
    rows.filter((r) => r.run).forEach((r) => out.push(accountDetail(S, r)));
    return out;
  }
  function accountDetail(S, r) {
    const det = h("details", { class: "lots" }, h("summary", {}, `${r.name}: month by month`));
    det.append(table([
      { label: "Month", get: (p) => `${fmtDate(p.from)} – ${fmtDate(p.to)}` },
      { label: "Begin", num: 1, get: (p) => usd(p.begin) },
      { label: "Net deposits", num: 1, get: (p) => usd(p.net), raw: (p) => p.net },
      { label: "Fees", num: 1, get: (p) => usd(p.fee), raw: (p) => p.fee },
      { label: "Realized", num: 1, get: (p) => (S.realizedRange && p.from >= S.realizedRange.from ? usd(sum(r.acc.sales.filter((x) => x.closed >= p.from && x.closed <= p.to), (x) => x.gain)) : "—") },
      { label: "Total gain", num: 1, get: (p) => h("strong", {}, usd(p.end - p.begin - p.net)), raw: (p) => p.end - p.begin - p.net },
      { label: "End", num: 1, get: (p) => usd(p.end) },
      { label: "Return", num: 1, get: (p) => pct(p.ret), raw: (p) => p.ret },
    ], r.run));
    if (r.sales && r.sales.length) {
      const by = {};
      r.sales.forEach((x) => { const b = (by[x.symbol] = by[x.symbol] || { s: x.symbol, p: 0, c: 0, g: 0, last: "" }); b.p += x.proceeds; b.c += x.cost; b.g += x.gain; if (x.closed > b.last) b.last = x.closed; });
      det.append(h("h4", { class: "inc-head" }, "Sales by fund"), table([
        { label: "Fund", get: (x) => h("strong", {}, x.s) }, { label: "Last sale", num: 1, get: (x) => fmtDate(x.last) },
        { label: "Proceeds", num: 1, get: (x) => usd(x.p) }, { label: "Cost", num: 1, get: (x) => usd(x.c) },
        { label: "Realized", num: 1, get: (x) => usd(x.g), raw: (x) => x.g },
      ], Object.values(by).sort((x, y) => x.g - y.g)));
    }
    return det;
  }

  /* ================= SCHWAB ACCOUNTS (returns and dollar gains & losses on one page) ================= */
  function renderPerformance(root, A) {
    const rerender = () => renderPerformance(root, A);
    const w = pickWindow(A, "perf");
    if (!w) return unavailable(root, "Schwab Accounts", A, "perf", rerender);
    const P = perfView(A, w), pos = A.positions;
    const R = realizedView(A, w.start, w.end);
    const long = P.days >= 365;
    const s = sheet("Schwab Accounts", `The public market portfolios: the Trust account …965, the IRA and the Roths, ${fmtDate(addDaysIso(P.start, 1))} through ${fmtDate(P.end)}. Total gain = distributions + realized + change in unrealized − margin interest and fees.`);
    s.append(periodBar(A, "perf", rerender));
    s.append(...accountsSummary(A, w, P, rerender));
    if (!shownAccts.includes("trust")) { root.replaceChildren(s); return; } // everything below is the Trust account
    s.append(section("Account …965 in detail", "Returns are measured on net equity, after the margin loan, so they include the effect of leverage."));
    const inote = inceptionNote(A); if (inote) s.append(inote);
    s.append(kpis([
      { label: `Time-weighted return, ${P.label}`, value: pct(P.twr), sub: long ? `${pct(P.twrAnnualized)} annualized` : `cumulative over ${P.days} days`, lead: true },
      { label: `Money-weighted return, ${P.label}`, value: pct(P.mwr), sub: long ? "annualized, on your actual dollars" : `for the period; ${pct(P.mwrAnnualized)} if annualized` },
      { label: `Gain, ${P.label}`, value: usd(P.totalGain), sub: "after margin interest", lead: true },
      { label: "Account value", value: usd(P.endValue), sub: `net equity on ${fmtDate(P.end)}` },
      { label: "Net money added", value: usd(P.netContributions), sub: "deposits less withdrawals" },
    ]));
    s.append(h("h4", { class: "inc-head" }, "Dollar results"));
    s.append(kpis([
      { label: "Distributions", value: usd(P.income), sub: "fund distributions and interest" },
      { label: "Margin interest", value: usd(P.interest), sub: "paid on the loan" },
      { label: "Realized (net)", value: usd(R.net), sub: `${usd(R.gains)} gains, ${usd(R.losses)} losses` },
      { label: assetLabel(R.tax), value: usd(Math.abs(R.tax)), sub: R.tax >= 0 ? "estimated tax the realized losses will save" : "estimated tax due on the realized gains" },
      { label: "Change in unrealized", value: usd(P.unrealized), sub: pos ? `open gain today ${usd(sum(pos.holdings, (x) => x.gain))}` : "" },
    ]));
    const filled = (A.performance.rebuilt || []).filter((v) => v.date >= w.start && v.date <= w.end);
    if (filled.length) s.append(h("p", { class: "note" }, `No statement value is on file for ${filled.map((v) => fmtDate(v.date)).join(", ")}, so the value was worked out from the holdings, transactions and closing prices. Entering a statement value on the Upload page replaces it.`));
    s.append(h("div", { class: "explain" },
      h("p", {}, h("strong", {}, "Time-weighted "), "measures the strategy itself. It links each month's return and ignores when money went in or out, so it's the number to compare with a benchmark or a manager's target."),
      h("p", {}, h("strong", {}, "Money-weighted "), "measures what your dollars earned. It counts timing: money added before a down month lowers it. When the two differ, timing of deposits and withdrawals is the reason. Periods under a year are shown as-is, not annualized.")));

    s.append(section("Returns by period", "Every standard window at once. Longer windows fill in as history builds."));
    s.append(table([
      { label: "Period", get: (r) => h("strong", {}, r.label) },
      { label: "From", num: 1, get: (r) => (r.available ? fmtDate(addDaysIso(r.start, 1)) : "—") },
      { label: "Time-weighted", num: 1, get: (r) => (r.available ? pct(r.twr) + (r.estimated ? " *" : "") : "—"), raw: (r) => (r.available ? r.twr : null) },
      { label: "Annualized", num: 1, get: (r) => (r.available && r.twrAnnualized != null ? pct(r.twrAnnualized) : "—"), raw: (r) => r.twrAnnualized },
      { label: "Money-weighted", num: 1, get: (r) => (r.available ? pct(r.mwr) : "—"), raw: (r) => (r.available ? r.mwr : null) },
      { label: "Gain", num: 1, get: (r) => (r.available ? usd(r.gain) : "—"), raw: (r) => (r.available ? r.gain : null) },
      { label: "Distributions", num: 1, get: (r) => (r.available ? usd(r.income) : "—") },
      { label: "", get: (r) => (r.available ? "" : h("span", { class: "muted" }, isoToUs(r.reason))) },
    ], windowsOf(A).map((r) => ({ ...r, _class: r.key === w.key ? "sum" : null }))));

    s.append(section("Where the gain came from", "The period's dollar gain, split by source."));
    const { box: b2, canvas: c2 } = chartBox(260);
    s.append(b2);
    draw(c2, {
      type: "bar",
      data: { labels: ["Distributions", "Margin interest", "Realized gains/losses", "Unrealized gains/losses", "Total gain", assetLabel(R.tax), "Total + CG tax effect"],
        datasets: [{ data: [P.income, P.interest, P.realized, P.unrealized, P.totalGain, R.tax, P.totalGain + R.tax], backgroundColor: [C.green, C.red, P.realized < 0 ? C.red : C.green, P.unrealized < 0 ? C.red : C.green, C.gold, C.sky, C.navy] }] },
      options: { indexAxis: "y", responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => usd(c.raw) } } }, scales: { x: { ticks: { callback: moneyTick } } } },
    });
    s.append(h("p", { class: "note" }, `Over this period, distributions brought in ${usd(P.income)} and margin interest cost ${usd(-P.interest)}. Price movement was ${usd(P.marketChange)}: ${usd(P.realized)} realized from sales and ${usd(P.unrealized)} unrealized in holdings. The realized result carries an estimated ${R.tax >= 0 ? "future tax saving" : "tax bill"} of ${usd(Math.abs(R.tax))}. ${cgRateNote()}`));
    renderBenchmark(s, A, P, w, rerender);

    const PM = pmeFor(A, w, () => { if (root.contains(s)) rerender(); });
    const PR = PM.status === "ready" && !PM.res.missing.length ? PM.res : null;
    s.append(section("Public market equivalent", `What the same dollars would have done in the benchmark: the account's ${usd(w.begin)} on ${fmtDate(w.start)}, plus every deposit and withdrawal on the day it happened, invested in ${bmLabel(A, bmCfg(A))}. Change the blend in the benchmark section above.`));
    if (PM.status === "loading") s.append(h("p", { class: "note" }, "Loading benchmark prices…"));
    else if (PM.status === "off") s.append(h("p", { class: "note" }, "Add the EODHD token to the Vercel project to turn on the benchmark comparison."));
    else if (PM.status === "error") s.append(h("p", { class: "note" }, "Benchmark prices are unavailable right now."));
    else if (!PR) s.append(h("p", { class: "note" }, `Price history for ${PM.res.missing.join(", ")} doesn't cover this period, so the comparison can't be drawn. Pick a later period or a different ETF.`));
    else {
      const diff = P.totalGain - PR.gain;
      // Account value at each statement date vs the benchmark shadow account on the same dates.
      const vp = valuePoints(A).filter((p) => p.date >= w.start && p.date <= w.end);
      const atD = (d) => (d === w.start ? PR.begin : (PR.steps.find((x) => x.d === d) || {}).value);
      const flowsW = (A.performance.flows || []).filter((f) => f.d > w.start && f.d <= w.end);
      const net = (d) => w.begin + sum(flowsW.filter((f) => f.d <= d), (f) => f.a);
      s.append(h("h4", { class: "inc-head" }, "Account vs benchmark, same deposits and withdrawals"));
      const { box: pbx, canvas: pcv } = chartBox(320);
      s.append(pbx);
      draw(pcv, {
        type: "line",
        data: { labels: vp.map((p) => fmtDate(p.date)), datasets: [
          { label: "Blue Sky account", data: vp.map((p) => p.value), borderColor: C.gold, backgroundColor: C.gold, borderWidth: 3, tension: 0.2, pointRadius: 3 },
          { label: `Benchmark, same cash flows (${bmShort(bmCfg(A))})`, data: vp.map((p) => atD(p.date) ?? null), borderColor: C.navy, backgroundColor: C.navy, borderWidth: 2.5, borderDash: [6, 4], tension: 0.2, pointRadius: 2 },
          { label: "Money in, net", data: vp.map((p) => net(p.date)), borderColor: C.grey, backgroundColor: C.grey, borderWidth: 1.5, borderDash: [2, 3], stepped: true, pointRadius: 0 },
        ] },
        options: { responsive: true, maintainAspectRatio: false, interaction: { mode: "index", intersect: false },
          scales: { y: { ticks: { callback: moneyTick } } },
          plugins: { tooltip: { callbacks: {
            label: (c) => `${c.dataset.label}: ${usd(c.raw)}`,
            afterBody: (its) => { if (!its.length) return []; const d = vp[its[0].dataIndex].date, b = atD(d); if (b == null) return []; const df = vp[its[0].dataIndex].value - b; return ["", `Account ${df >= 0 ? "ahead" : "behind"} by ${usd(Math.abs(df))}`]; },
          } } } },
      });
      s.append(h("p", { class: "note" }, `Both lines start from ${usd(w.begin)} on ${fmtDate(w.start)} and take every deposit and withdrawal on the day it happened; the grey line is the money put in. The gap between gold and navy is what the strategy earned or gave up against the benchmark in dollars.`));
      s.append(kpis([
        { label: "Benchmark-equivalent gain", value: usd(PR.gain), sub: `ending value ${usd(PR.end)}`, lead: true },
        { label: "Account vs benchmark", value: (diff >= 0 ? "+" : "") + usd(diff), sub: diff >= 0 ? "account ahead" : "account behind" },
        { label: "Benchmark distributions", value: usd(PR.income), sub: `account: ${usd(P.income)}` },
        { label: "Benchmark price change", value: usd(PR.price), sub: `account: ${usd(P.realized + P.unrealized)}` },
      ]));
      const rows = [
        { l: "Ending value", a: w.endValue, b: PR.end },
        { l: "Distributions", a: P.income, b: PR.income },
        { l: "Price change (realized + unrealized)", a: P.realized + P.unrealized, b: PR.price },
        { l: "Borrowing cost", a: P.interest, b: -PR.borrow },
        { l: "Total gain", a: P.totalGain, b: PR.gain, _class: "sum" },
      ];
      s.append(table([
        { label: "", get: (r) => r.l },
        { label: "Account", num: 1, get: (r) => usd(r.a), raw: (r) => r.a },
        { label: "Benchmark equivalent", num: 1, get: (r) => usd(r.b), raw: (r) => r.b },
        { label: "Difference", num: 1, get: (r) => (r.a - r.b >= 0 ? "+" : "") + usd(r.a - r.b), raw: (r) => r.a - r.b },
      ], rows));
      s.append(h("p", { class: "note" }, `Net deposits in the period: ${usd(PR.netFlow)}, applied to both on the same dates.${(bmCfg(A).leverage || 1) !== 1 ? ` The benchmark is levered ${bmCfg(A).leverage}× at ${bmCfg(A).borrowRate}%.` : " The benchmark isn't levered; set leverage in the benchmark section above to match the margin."} Benchmark income is estimated from each ETF's distributions.`));
    }

    const MG = monthlyGains(A, w.start, w.end);
    if (PR) { MG.pme = PR; MG.months.forEach((m) => { m.pme = PR.between(m.lo, m.hi); }); MG.groups.forEach((g) => { g.pme = PR.between(g.start, g.end); }); }
    MG.months.forEach((m) => { m.cgTax = cgTaxAsset(A, m.lo, m.hi); }); MG.groups.forEach((g) => { g.cgTax = cgTaxAsset(A, g.start, g.end); });
    const mgSec = section("Monthly gain, by source", "Calendar months. Income, margin interest and realized results are exact by date. The change in unrealized gains needs an account value at each month-end.");
    const openBtn = h("button", { type: "button", class: "btn-small" }, "Month-by-month totals");
    mgSec.append(h("div", { class: "toolbar" }, openBtn, h("span", { class: "note inline" }, "Or click any bar.")));
    s.append(mgSec);
    const { box, canvas } = chartBox(320);
    s.append(box);
    const showTotals = () => monthlyDialog(MG, P);
    openBtn.addEventListener("click", showTotals);
    const mrows = MG.months;
    draw(canvas, {
      type: "bar",
      data: { labels: mrows.map((m) => m.short), datasets: [
        { label: "Distributions", data: mrows.map((m) => m.income), backgroundColor: C.green, stack: "g" },
        { label: "Margin interest", data: mrows.map((m) => m.interest), backgroundColor: C.bronze, stack: "g" },
        { label: "Realized", data: mrows.map((m) => m.realized), backgroundColor: C.red, stack: "g" },
        { label: "Unrealized", data: mrows.map((m) => (m.group ? 0 : m.unrealized)), backgroundColor: C.haze, stack: "g" },
        ...(PR ? [{ type: "line", label: "Benchmark-equivalent gain", data: mrows.map((m) => m.pme.gain), borderColor: C.navy, backgroundColor: C.navy, pointRadius: 3, borderWidth: 2, stack: "pme", order: -1 }] : []),
        ...(MG.groups.length ? [{ label: "Unrealized, months combined", data: mrows.map((m) => (m.group && m.groupLast ? m.group.unrealized : 0)), backgroundColor: "#c9d8ec", borderColor: C.sky, borderWidth: 1, stack: "g" }] : []),
      ] },
      options: { responsive: true, maintainAspectRatio: false, onClick: showTotals, interaction: { mode: "index", intersect: false },
        plugins: { tooltip: { filter: (c) => !!c.raw, callbacks: {
          // Total first, a blank line, then the parts.
          beforeBody: (items) => { if (!items.length) return []; const m = mrows[items[0].dataIndex];
            return [m.group ? `Total (${m.group.label}): ${usd(m.group.gain)}` : `Total: ${usd(m.gain)}`, ""]; },
          label: (c) => `${c.dataset.label}: ${usd(c.raw)}`,
          afterLabel: (c) => { if (c.dataset.label !== "Realized") return ""; const m = mrows[c.dataIndex]; return `   ${assetLabel(m.cgTax)}: ${usd(Math.abs(m.cgTax))}`; },
          afterBody: (items) => { if (!items.length) return []; const m = mrows[items[0].dataIndex];
            const out = [];
            if (m.group) out.push("", `Unrealized for ${m.group.label} is combined: ${usd(m.group.unrealized)}`);
            const base = m.group ? m.group.gain : m.gain;
            if (m.cgTax && (!m.group || m.groupLast)) out.push("", `Total + CG tax effect: ${usd(base + (m.group ? m.group.cgTax : m.cgTax))}`);
            return out; },
        } } },
        scales: { x: { stacked: true }, y: { stacked: true, ticks: { callback: moneyTick } } } },
    });
    if (MG.groups.length) s.append(h("p", { class: "note" }, `${MG.groups.map((g) => g.label).join(", ")}: the unrealized change can't be split by month until the ${MG.groups.map((g) => g.missing.map(fmtDate).join(", ")).join(", ")} statement value is entered on the Upload page, so it's shown once, in the lighter bar.`));


    s.append(section("Period by period", `Each row runs between two account values. Total = ending value − beginning value − net deposits. ${assetLabel(1)} is the estimated tax effect of that period's realized gains and losses. ${cgRateNote()}`));
    const pTax = P.periods.map((r) => cgTaxAsset(A, r.start, r.end));
    const pbp = table([
      { label: "Period", get: (r) => `${fmtDate(r.start)} – ${fmtDate(r.end)}${r.flowHeavy ? " *" : ""}` },
      { label: "Begin", num: 1, get: (r) => usd(r.begin) },
      { label: "Net deposits", num: 1, get: (r) => usd(r.netFlow), raw: (r) => r.netFlow },
      { label: "Distributions", num: 1, get: (r) => usd(r.income) },
      { label: "Margin interest", num: 1, get: (r) => usd(r.interest), raw: (r) => r.interest },
      { label: "Realized", num: 1, get: (r) => usd(r.realized), raw: (r) => r.realized },
      { label: "Future CG tax asset / (liability)", num: 1, get: (r) => usd(pTax[P.periods.indexOf(r)]), raw: (r) => pTax[P.periods.indexOf(r)] },
      { label: "Unrealized", num: 1, get: (r) => usd(r.unrealized), raw: (r) => r.unrealized },
      { label: "Total", num: 1, get: (r) => h("strong", {}, usd(r.gain)), raw: (r) => r.gain },
      { label: "End", num: 1, get: (r) => usd(r.end_value) },
      { label: "Return", num: 1, get: (r) => pct(r.ret), raw: (r) => r.ret },
    ], P.periods, {
      foot: { label: "Total", netFlow: usd(P.netContributions), income: usd(P.income), interest: usd(P.interest), realized: usd(P.realized), unrealized: usd(P.unrealized), gain: usd(P.totalGain), ret: pct(P.twr) },
      footRaw: { interest: P.interest, realized: P.realized, gain: P.totalGain, unrealized: P.unrealized },
    });
    s.append(pbp);
    // map foot keys
    const foot = pbp.querySelector("tfoot tr");
    if (foot) { const cells = foot.children; const vals = ["Total", "", usd(P.netContributions), usd(P.income), usd(P.interest), usd(P.realized), usd(sum(pTax)), usd(P.unrealized), usd(P.totalGain), "", pct(P.twr)]; vals.forEach((v, i) => { cells[i].textContent = v; cells[i].classList.toggle("neg", String(v).startsWith("−")); }); }
    if (P.periods.some((x) => x.flowHeavy) || windowsOf(A).some((x) => x.estimated)) s.append(h("p", { class: "note" }, "* A large deposit or withdrawal landed inside a period with no account value on that day, so that return is a cash-flow-weighted estimate (Modified Dietz), not value-to-value" + (A.inception && A.inception.estimated ? ", and it starts from an estimated 2/28 value" : "") + ". Adding the missing statement values on the Upload page makes it exact."));

    if (pos) {
      const sec = section("Current holdings", `From the ${fmtDate(pos.asOf)} positions export. Gross ${usd(pos.gross)}, margin ${usd(-pos.margin)}, net ${usd(pos.net)}.`);
      const btn = h("button", { class: "btn-small", type: "button" }, "Refresh live prices");
      const status = h("span", { class: "note inline" }, "");
      sec.append(h("div", { class: "toolbar" }, btn, status));
      s.append(sec);
      const incomeBox = h("div");
      const holder = h("div");
      s.append(incomeBox, holder);
      let rateInfo = null, lastRows = null;
      const t12 = addDaysIso(A.performance.end || pos.asOf, -365);
      const recv = sum(A.income.items.filter((x) => x.k !== "Margin interest" && x.d > t12), (x) => x.a);
      const paidInt = -sum(A.income.items.filter((x) => x.k === "Margin interest" && x.d > t12), (x) => x.a);
      const firstD = A.income.items.map((x) => x.d).filter((d) => d > t12).sort()[0];
      const spanMo = firstD ? Math.max(1, Math.round(dayDiff(firstD, A.performance.end || pos.asOf) / 30.44)) : 12;
      const t12inc = A.income.items.filter((x) => x.k !== "Margin interest" && x.d > t12);
      const paintIncome = () => {
        if (!lastRows) return;
        const effTax = recv ? sum(t12inc, (x) => itemTax(x)) / recv : taxRates().ordinary;
        const gross = sum(lastRows, (r) => r.liveMV * (r.yield || 0));
        const mi = rateInfo ? (pos.margin * rateInfo.rate) / 100 * (365 / 360) : null;
        incomeBox.replaceChildren(
          h("h4", { class: "inc-head" }, "Estimated annual account income"),
          kpis([
            { label: "Income, gross", value: usd(gross), sub: `${pct(gross / sum(lastRows, (r) => r.liveMV))} on ${usd(sum(lastRows, (r) => r.liveMV))} of holdings`, lead: true },
            { label: "Margin interest", value: mi == null ? "…" : usd(-mi), sub: rateInfo ? `${usd(pos.margin)} at ${rateInfo.rate.toFixed(2)}%` : "loading rate" },
            { label: "Income, net of margin interest", value: mi == null ? "…" : usd(gross - mi), sub: mi == null ? "" : `${pct((gross - mi) / pos.net)} on ${usd(pos.net)} of net equity` },
            { label: "Net of estimated taxes and interest", value: mi == null ? "…" : usd(gross * (1 - effTax) - mi * (1 - taxRates().interestSave)), sub: `${pct(effTax, 1)} estimated tax on income (Income tab assumptions)` },
            { label: `Received, last ${spanMo < 12 ? `${spanMo} months` : "12 months"}`, value: usd(recv - paidInt), sub: `${usd(recv)} income less ${usd(paidInt)} margin interest` },
          ]),
          h("p", { class: "note" }, `Estimates use each fund's current yield on today's market value${rateInfo ? ` and the ${rateInfo.source}` : ""}. Schwab charges margin interest on a 360-day year. Distributions vary month to month.`));
      };
      marginRate(A).then((x) => { rateInfo = x; paintIncome(); });
      const renderHoldings = (quotes) => {
        const rows = pos.holdings.map((x) => {
          const q = quotes && quotes[x.symbol];
          const price = q ? q.price : x.price;
          const mv = q ? price * x.quantity : x.marketValue;
          return { ...x, livePrice: price, liveMV: mv, liveGain: mv - x.costBasis, chg: q ? q.changePct / 100 : null };
        }).sort((a, b) => b.liveMV - a.liveMV);
        lastRows = rows;
        const tMV = sum(rows, (r) => r.liveMV), tCost = sum(rows, (r) => r.costBasis), tGain = sum(rows, (r) => r.liveGain), tInc = sum(rows, (r) => r.liveMV * (r.yield || 0));
        holder.replaceChildren(table([
          { label: "Fund", get: (r) => h("span", {}, h("strong", {}, r.symbol), " ", h("span", { class: "muted" }, r.description)) },
          { label: "Shares", num: 1, get: (r) => r.quantity.toLocaleString("en-US", { maximumFractionDigits: 2 }) },
          { label: quotes ? "Price (live)" : "Price", num: 1, get: (r) => usd(r.livePrice, 2) },
          { label: "Today", num: 1, get: (r) => (r.chg == null ? "—" : pct(r.chg)), raw: (r) => r.chg },
          { label: "Market value", num: 1, get: (r) => usd(r.liveMV) },
          { label: "Cost basis", num: 1, get: (r) => usd(r.costBasis) },
          { label: "Unrealized", num: 1, get: (r) => usd(r.liveGain), raw: (r) => r.liveGain },
          { label: "Unrealized %", num: 1, get: (r) => pct(r.liveGain / r.costBasis), raw: (r) => r.liveGain },
          { label: "Yield", num: 1, get: (r) => pct(r.yield) },
          { label: "Est. income / yr", num: 1, get: (r) => usd(r.liveMV * (r.yield || 0)) },
        ], rows.concat([{ _class: "sum", total: true }]).map((r) => r.total ? { ...r, symbol: "Total", description: `${rows.length} holdings`, quantity: 0, livePrice: 0, chg: null, liveMV: tMV, costBasis: tCost, liveGain: tGain, yield: tInc / tMV } : r), {}));
        const totRow = holder.querySelector("tr.sum");
        if (totRow) { const c = totRow.children; c[1].textContent = ""; c[2].textContent = ""; c[3].textContent = ""; }
        paintIncome();
      };
      renderHoldings(null);
      btn.addEventListener("click", async () => {
        btn.disabled = true; status.textContent = "Fetching quotes…";
        const m = await market({ kind: "quotes", symbols: pos.holdings.map((x) => x.symbol).join(",") }).catch(() => ({ error: 1 }));
        btn.disabled = false;
        if (!m.connected) { status.textContent = "Add the EODHD token to the Vercel project to turn on live prices."; return; }
        if (m.error || !m.quotes) { status.textContent = "Quotes are unavailable right now."; return; }
        const map = Object.fromEntries(m.quotes.filter((q) => isFinite(q.price) && q.price > 0).map((q) => [q.symbol, q]));
        renderHoldings(map);
        status.textContent = `Delayed quotes from EODHD, ${new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.`;
      });
    }

    s.append(section(`Realized gains and losses by fund, ${P.label}`, R.count ? `${R.count} lots closed ${fmtDate(addDaysIso(P.start, 1))} – ${fmtDate(P.end)}, including funds since sold. Tax asset / (liability) is the estimated tax effect of each fund's realized result. Wash-sale losses are disallowed now and added to the cost of the replacement shares, so they come back as a deduction when those shares are sold; their future tax asset is shown separately. ${cgRateNote()}` : "No sales closed in this period."));
    if (R.count) s.append(table([
      { key: "fund", label: "Fund", get: (r) => h("span", {}, h("strong", {}, r.symbol), " ", h("span", { class: "muted" }, r.name)) },
      { key: "lots", label: "Lots", num: 1, get: (r) => r.lots },
      { key: "proceeds", label: "Proceeds", num: 1, get: (r) => usd(r.proceeds) },
      { key: "cost", label: "Cost", num: 1, get: (r) => usd(r.cost) },
      { key: "gain", label: "Gain / loss", num: 1, get: (r) => usd(r.gain), raw: (r) => r.gain },
      { key: "tax", label: "Tax asset / (liability)", num: 1, get: (r) => usd(r.tax), raw: (r) => r.tax },
      { key: "wash", label: "Wash-sale lots", num: 1, get: (r) => r.washLots || "" },
      { key: "def", label: "Wash-sale loss deferred", num: 1, get: (r) => (r.disallowed ? usd(r.disallowed) : "") },
      { key: "defTax", label: "Future tax asset (wash sales)", num: 1, get: (r) => (r.deferredTax ? usd(r.deferredTax) : "") },
    ], R.bySymbol, {
      foot: { fund: `All funds (${R.bySymbol.length})`, lots: R.count, proceeds: usd(R.proceeds), cost: usd(R.cost), gain: usd(R.net), tax: usd(R.tax), wash: R.washLots || "", def: R.deferred ? usd(R.deferred) : "", defTax: R.deferredTax ? usd(R.deferredTax) : "" },
      footRaw: { gain: R.net, tax: R.tax },
    }));
    if (R.count) s.append(kpis([
      { label: assetLabel(R.tax), value: usd(Math.abs(R.tax)), sub: "on realized gains and losses", lead: true },
      { label: "Future tax asset, wash sales", value: usd(R.deferredTax), sub: `${usd(R.deferred)} of losses deferred into replacement shares` },
      { label: "Total future tax asset", value: usd(R.tax + R.deferredTax), sub: "both together" },
    ]));
    root.replaceChildren(s);
  }

  /* ================= INCOME (gross, estimated taxes and net, plus the calendar-year tax picture) ================= */
  const TAX_DEFAULTS = { ord: 37, qual: 20, state: 4.95, roc: 0, other: 0, niit: true, dedInt: true };
  let taxA = (() => { try { return { ...TAX_DEFAULTS, ...JSON.parse(sessionStorage.getItem("bs-tax") || "{}") }; } catch { return { ...TAX_DEFAULTS }; } })();
  // Rates are shared through the Inputs page (/api/inputs); this browser copy is only a fallback.
  const saveTax = () => { try { sessionStorage.setItem("bs-tax", JSON.stringify(taxA)); } catch {} if (window.BSInputs && window.BSInputs.saveDashTax) window.BSInputs.saveDashTax(taxA); };
  const CASH_DIV = "Cash dividend (character set on 1099)";
  // Marginal rates by tax character (federal + Illinois + NIIT). Margin interest saves federal tax and NIIT when deducted (not Illinois).
  function taxRates(t = taxA) {
    const niit = t.niit ? 0.038 : 0, st = t.state / 100;
    return { ordinary: t.ord / 100 + st + niit, qualified: t.qual / 100 + st + niit, roc: Math.min(Math.max(t.roc, 0), 100) / 100, interestSave: t.dedInt ? t.ord / 100 + niit : 0 };
  }
  // Estimated tax on one income item (negative for margin interest: the deduction's tax saving).
  function itemTax(x, r = taxRates()) {
    if (x.k === "Margin interest") return x.a * r.interestSave; // x.a is negative
    if (x.k === "Return of capital") return 0; // reduces basis, not taxed now
    if (x.k === "Qualified dividend" || x.k === "Capital gain distribution") return x.a * r.qualified;
    if (x.k === CASH_DIV) return x.a * (1 - r.roc) * r.ordinary;
    return x.a * r.ordinary; // non-qualified, substitute payments, interest, cash in lieu
  }
  const rateText = (t = taxA) => `${t.ord}% federal ordinary, ${t.qual}% qualified, ${t.state}% Illinois${t.niit ? ", 3.8% NIIT" : ""}, ${t.roc}% return of capital${t.dedInt ? ", margin interest deducted" : ""}`;

  function taxForm(onChange) {
    const field = (key, label, step, hint) => {
      const inp = h("input", { type: "number", step, value: taxA[key] });
      inp.addEventListener("input", () => { taxA[key] = Number(inp.value) || 0; saveTax(); onChange(); });
      return h("label", { class: "tax-field" }, h("span", {}, label), inp, hint ? h("small", {}, hint) : null);
    };
    const check = (key, label) => {
      const inp = h("input", { type: "checkbox" }); inp.checked = !!taxA[key];
      inp.addEventListener("change", () => { taxA[key] = inp.checked; saveTax(); onChange(); });
      return h("label", { class: "tax-field tax-check" }, inp, h("span", {}, label));
    };
    return h("div", { class: "tax-form" },
      field("ord", "Federal ordinary rate %", "0.1"),
      field("qual", "Federal qualified / LT rate %", "0.1"),
      field("state", "State rate %", "0.01", "Illinois flat rate; margin interest isn't deductible for Illinois"),
      field("roc", "Return of capital share of cash dividends %", "1", "Covered-call funds often report a large share as ROC"),
      field("other", "Other net capital gains this year $", "100", "Outside this account; enter gains as positive"),
      check("niit", "Apply 3.8% net investment income tax"),
      check("dedInt", "Deduct margin interest (Form 4952, itemizing)"));
  }

  let incSeq = 0;
  async function renderIncome(root, A) {
    const mine = ++incSeq, rerender = () => renderIncome(root, A);
    const w = pickWindow(A, "cash");
    if (!w) return unavailable(root, "Income", A, "cash", rerender);
    if (!root.querySelector("[data-page=income]")) root.replaceChildren(sheet("Income", "Loading…"));
    // The buildings come from the same model as their own tabs; without it the page still shows the Schwab account.
    let snap = null, inputs = null;
    try { [snap, inputs] = await Promise.all([window.BSWealthModel.snapshot(), window.BSInputs ? window.BSInputs.load().then((d) => d.inputs).catch(() => null) : null]); if (!snap.ctx.props) snap = null; }
    catch (e) { console.error("income sources", e); }
    if (mine !== incSeq || location.hash !== "#income") return; // another tab or period was opened meanwhile
    const from = w.cashStart, to = w.cashEnd || w.end;
    const monthsSpan = Math.max(1, (new Date(to) - new Date(from)) / (30.4375 * 864e5));
    const all = window.BSIncome.sources(A, snap, inputs), isOn = (x) => window.BSInclude.isOn(x.id, x.on);

    const s = sheet("Income", "Rent from each building and distributions from the Schwab after-tax account, before and after operating expenses, interest and estimated taxes. Tick what to count in the roll-up below; everything on the page follows. Fund taxes use each payment's character as Schwab reports it today; final character comes on the 1099.");
    s.dataset.page = "income";
    s.append(periodBar(A, "cash", rerender));
    if (!snap) s.append(h("p", { class: "note warn-text" }, "The buildings and other accounts couldn't be loaded, so only the Schwab account is shown. Refresh to try again."));
    const kpiBox = h("div"), rollBox = h("div");
    s.append(kpiBox, section(`Roll-up, ${w.label}`, "Ticked rows count in the totals and in everything below. Your choice stays while this browser tab is open."), rollBox);

    const det = h("details", { class: "bm-details" });
    const sumEl = h("summary", {});
    det.append(sumEl, h("p", { class: "note" }, "Changes recalculate everything on this page, including the calendar-year tax estimate at the bottom. Defaults are conservative: no return of capital until the 1099 says so."));
    const paintCbs = [];
    det.append(taxForm(() => paintCbs.forEach((f) => f())));
    s.append(section("Tax assumptions"), det);

    if (w.clamped || w.key === "ITD") s.append(h("p", { class: "note" }, `Shown from inception (${fmtDate(A.inception && A.inception.date)}), for the buildings too, so every row covers the same dates.`));

    const palette = [C.green, C.navy, C.gold, C.haze, C.bronze, C.grey, C.sky];
    const { box, canvas } = chartBox(320);
    s.append(section("Income by month", "Bars are gross income; the line is what's left after operating expenses, interest and estimated taxes."), box);
    const monthTbl = h("div"), bldgBox = h("div"), fundBox = h("div"), schwabBox = h("div");
    s.append(monthTbl, bldgBox, fundBox, schwabBox);
    let chart = null;

    const paint = () => {
      const r = taxRates();
      sumEl.textContent = rateText();
      const rows = window.BSIncome.compute(all, isOn, from, to, r, itemTax), on = rows.filter((x) => x.on);
      const T = { gross: 0, costs: 0, interest: 0, tax: 0, saved: 0, net: 0 };
      on.forEach((x) => Object.keys(T).forEach((k) => { T[k] += x.t[k]; }));
      const bl = on.filter((x) => x.src.kind === "building"), ac = on.filter((x) => x.src.kind === "account");
      const star = (f) => (on.some(f) ? "*" : ""), sG = star((x) => x.star.gross), sC = star((x) => x.star.costs), sAny = sG || sC;
      const part = (list, k) => sum(list, (x) => x.t[k]);
      kpiBox.replaceChildren(kpis([
        { label: `Income, gross, ${w.label}`, value: usd(T.gross) + sG, sub: bl.length && ac.length ? `${usd(part(bl, "gross"))} rent, ${usd(part(ac, "gross"))} distributions` : `${fmtDate(addDaysIso(from, 1))} – ${fmtDate(to)}`, lead: true },
        ...(bl.length ? [{ label: "Building operating expenses", value: usd(-T.costs) + sC, sub: `${usd(part(bl, "gross") - T.costs)}${sAny} net operating income` }] : []),
        { label: "Interest", value: usd(-T.interest), sub: bl.length ? `${usd(part(bl, "interest"))} mortgages, ${usd(part(ac, "interest"))} margin` : "margin interest paid" },
        { label: "Estimated taxes", value: usd(-T.tax) + sAny, sub: T.saved > 0.5 ? `after ${usd(T.saved)} saved by deducting ${bl.length ? "investment" : "margin"} interest` : `${pct(T.gross ? T.tax / T.gross : 0, 1)} of gross income` },
        { label: "Left after costs, interest and taxes", value: usd(T.net) + sAny, sub: `${usd(T.net / monthsSpan)} a month`, lead: true },
      ]));

      const S = (x, k) => (x.star && x.star[k] ? "*" : ""), any = (x) => (x.star && (x.star.gross || x.star.costs) ? "*" : "");
      const val = (x, v, mark = "") => (x.src && x.src.why ? "—" : usd(v) + mark);
      const focused = document.activeElement, focusId = focused && rollBox.contains(focused) && focused.closest("tr") ? focused.closest("tr").dataset.src : null;
      const tbl = table([
        { label: "Counted", get: (x) => (x.total ? h("strong", {}, "Total of what's ticked") : window.BSInclude.box(x.src.id, x.src.name, x.src.on, paint, x.src.why)) },
        { label: "Income, gross", num: 1, get: (x) => val(x, x.t.gross, S(x, "gross")) },
        { label: "Operating expenses", num: 1, get: (x) => (x.src && x.src.kind === "account" ? "—" : val(x, -x.t.costs, S(x, "costs"))), raw: (x) => -x.t.costs },
        { label: "Interest", num: 1, get: (x) => val(x, -x.t.interest), raw: (x) => -x.t.interest },
        { label: "Est. taxes", num: 1, get: (x) => val(x, -x.t.tax, any(x)), raw: (x) => -x.t.tax },
        { label: "Left over", num: 1, get: (x) => h("strong", {}, val(x, x.t.net, any(x))), raw: (x) => x.t.net },
        { label: "A month", num: 1, get: (x) => val(x, x.t.net / monthsSpan, any(x)), raw: (x) => x.t.net },
      ], rows.map((x) => ({ ...x, _class: x.on ? null : "inc-off" })).concat([{ total: true, _class: "total", t: T, star: { gross: !!sG, costs: !!sC } }]));
      [...tbl.querySelectorAll("tbody tr")].forEach((tr, i) => { if (rows[i]) tr.dataset.src = rows[i].src.id; });
      const notes = [];
      if (rows.some((x) => x.star.gross || x.star.costs)) notes.push("* Includes estimates the bank doesn't show or nobody has confirmed. Each one is listed on the building's own tab, where you can replace it.");
      if (rows.some((x) => x.src.kind === "building")) notes.push("Mortgage interest is today's balance at today's rate for the days shown. Loan principal isn't taken off, because it pays down debt.");
      const cap = rows.filter((x) => x.capital > 0.5); if (cap.length) notes.push(`Not taken off: capital work and leasing commissions of ${cap.map((x) => `${usd(x.capital)} at ${x.src.name}`).join(" and ")}.`);
      const nr = rows.filter((x) => x.src.noRate); if (nr.length) notes.push(`${nr.map((x) => x.src.name).join(" and ")} has a loan with no rate on file, so its interest is understated. Add the rate on the Overview.`);
      const none = rows.filter((x) => x.src.kind === "building" && !x.t.gross); if (none.length) notes.push(`No rent is on file for ${none.map((x) => x.src.name).join(" and ")} in this period.`);
      if (rows.some((x) => x.src.sheltered && !x.src.why)) notes.push("Income inside an IRA or other retirement account shows no tax because none is due while it stays there.");
      if (rows.some((x) => x.src.why)) notes.push("Accounts that can't be ticked have no dated income on file. They need a Plaid connection that shares their transactions.");
      const reset = window.BSInclude.changed() ? h("div", { class: "toolbar" }, h("button", { type: "button", class: "link-button dark", onclick: () => { window.BSInclude.reset(); paint(); } }, "Back to the default: every building and the Schwab after-tax account")) : null;
      rollBox.replaceChildren(tbl, ...(reset ? [reset] : []), ...notes.map((n) => h("p", { class: "note" }, n)));
      if (focusId) { const tr = [...rollBox.querySelectorAll("tr")].find((x) => x.dataset.src === focusId), i = tr && tr.querySelector("input"); if (i) i.focus(); }

      // By month: stacked by source, or by tax character when a single account is counted.
      const months = [...new Set(on.flatMap((x) => Object.keys(x.by)))].sort();
      const mr = months.map((m) => { const o = { m }; Object.keys(T).forEach((k) => { o[k] = sum(on, (x) => (x.by[m] ? x.by[m][k] : 0)); }); o.star = { gross: on.some((x) => x.star.gross && (x.src.proforma || x.starMonths.has(m))), costs: false }; return o; });
      const inc = ac.flatMap((x) => x.items.filter((i) => i.k !== "Margin interest").map((i) => ({ ...i, tax: x.src.sheltered ? 0 : itemTax(i, r), sheltered: x.src.sheltered })));
      const bars = on.length === 1 && ac.length === 1
        ? [...new Set(inc.map((x) => x.k))].map((k) => ({ label: k, data: months.map((m) => sum(inc.filter((x) => x.k === k && x.d.startsWith(m)), (x) => x.a)) }))
        : on.map((x) => ({ label: x.src.name, data: months.map((m) => (x.by[m] ? x.by[m].gross : 0)) }));
      if (chart) chart.destroy();
      chart = draw(canvas, {
        type: "bar",
        data: { labels: mr.map((x) => monthLabel(x.m)), datasets: [
          ...bars.map((b, i) => ({ ...b, backgroundColor: palette[i % palette.length], stack: "i" })),
          { type: "line", label: "Left over", data: mr.map((x) => x.net), borderColor: C.red, backgroundColor: C.red, borderWidth: 2.5, pointRadius: 3, order: -1 },
        ] },
        options: { responsive: true, maintainAspectRatio: false, interaction: { mode: "index", intersect: false },
          plugins: { tooltip: { filter: (c) => !!c.raw, callbacks: { label: (c) => `${c.dataset.label}: ${usd(c.raw)}` } } },
          scales: { x: { stacked: true }, y: { stacked: true, ticks: { callback: moneyTick } } } },
      });
      monthTbl.replaceChildren(months.length ? table([
        { label: "Month", get: (x) => (x.total ? h("strong", {}, "Total") : monthLabel(x.m)) },
        ...(on.length > 1 ? on.map((o) => ({ label: o.src.name, num: 1, get: (x) => usd(x.total ? o.t.gross : o.by[x.m] ? o.by[x.m].gross : 0) + (o.star.gross && (x.total || o.src.proforma || o.starMonths.has(x.m)) ? "*" : "") })) : []),
        { label: "Income, gross", num: 1, get: (x) => usd(x.gross) + S(x, "gross") },
        ...(bl.length ? [{ label: "Operating expenses", num: 1, get: (x) => usd(-x.costs), raw: (x) => -x.costs }] : []),
        { label: "Interest", num: 1, get: (x) => usd(-x.interest), raw: (x) => -x.interest },
        { label: "Est. taxes", num: 1, get: (x) => usd(-x.tax), raw: (x) => -x.tax },
        { label: "Left over", num: 1, get: (x) => usd(x.net), raw: (x) => x.net },
      ], mr.concat([{ ...T, total: true, _class: "sum", star: { gross: !!sG } }])) : h("p", { class: "note" }, on.length ? "Nothing came in during this period." : "Nothing is ticked. Tick at least one property or account in the roll-up above."));

      bldgBox.replaceChildren(...(bl.length ? [section("How the rent is taxed", "Rent less operating expenses, the rental share of mortgage interest and depreciation, at the ordinary rate. A loss at one building offsets profit at another that's counted; what's left over is carried forward and saves no tax now. The Tax Plan has the full-year picture."),
        table([
          { label: "", get: (x) => (x.total ? h("strong", {}, "Total") : x.src.name) },
          { label: "Net operating income", num: 1, get: (x) => usd(x.t.gross - x.t.costs) + any(x), raw: (x) => x.t.gross - x.t.costs },
          { label: "Mortgage interest, rental share", num: 1, get: (x) => usd(-(x.t.interest - x.invInterest)), raw: (x) => -(x.t.interest - x.invInterest) },
          { label: "Depreciation", num: 1, get: (x) => usd(-x.dep), raw: (x) => -x.dep },
          { label: "Taxable", num: 1, get: (x) => usd(x.taxable) + any(x), raw: (x) => x.taxable },
          { label: "Interest traced to investments", num: 1, get: (x) => (x.invInterest > 0.5 ? usd(x.invInterest) : "—") },
          { label: "Est. taxes", num: 1, get: (x) => usd(x.t.tax) + any(x) },
        ], bl.concat([{ total: true, _class: "sum", star: { gross: !!sG, costs: !!sC }, t: { gross: part(bl, "gross"), costs: part(bl, "costs"), interest: part(bl, "interest"), tax: part(bl, "tax") }, invInterest: sum(bl, (x) => x.invInterest), dep: sum(bl, (x) => x.dep), taxable: sum(bl, (x) => x.taxable) }])),
        ...(bl.some((x) => !x.dep) ? [h("p", { class: "note" }, `No depreciation is on file for ${bl.filter((x) => !x.dep).map((x) => x.src.name).join(" and ")}, so the tax shown is on the high side.`)] : [])] : []));

      const total = sum(inc, (x) => x.a), tax = sum(inc, (x) => x.tax);
      const bySym = {}, byChar = {};
      inc.forEach((x) => { const k = x.s || "(cash)"; bySym[k] = bySym[k] || { symbol: k, amount: 0, tax: 0 }; bySym[k].amount += x.a; bySym[k].tax += x.tax; });
      inc.forEach((x) => { const k = x.sheltered ? "In a retirement account (not taxed now)" : x.k; byChar[k] = byChar[k] || { k, a: 0, tax: 0 }; byChar[k].a += x.a; byChar[k].tax += x.tax; });
      fundBox.replaceChildren(...(inc.length ? [
        section(`Distributions by fund, ${w.label}`, "Taxes here are before the saving from deducting margin interest."),
        table([
          { label: "Fund", get: (x) => (x.total ? h("strong", {}, "Total") : x.symbol) },
          { label: "Received, gross", num: 1, get: (x) => usd(x.amount, 2) },
          { label: "Share", num: 1, get: (x) => pct(total ? x.amount / total : 0, 1) },
          { label: "Est. taxes", num: 1, get: (x) => usd(-x.tax, 2), raw: (x) => -x.tax },
          { label: "Net of taxes", num: 1, get: (x) => usd(x.amount - x.tax, 2) },
          { label: "Effective rate", num: 1, get: (x) => pct(x.amount ? x.tax / x.amount : 0, 1) },
        ], Object.values(bySym).sort((a, b) => b.amount - a.amount).concat([{ total: true, _class: "sum", amount: total, tax }])),
        section(`Distributions by tax character, ${w.label}`),
        table([
          { label: "Character", get: (x) => (x.total ? h("strong", {}, "Total") : x.k) },
          { label: "Amount, gross", num: 1, get: (x) => usd(x.a, 2) },
          { label: "Share", num: 1, get: (x) => pct(total ? x.a / total : 0, 1) },
          { label: "Tax rate used", num: 1, get: (x) => pct(x.a ? x.tax / x.a : 0, 1) },
          { label: "Est. taxes", num: 1, get: (x) => usd(-x.tax, 2), raw: (x) => -x.tax },
          { label: "Net of taxes", num: 1, get: (x) => usd(x.a - x.tax, 2) },
        ], Object.values(byChar).sort((a, b) => b.a - a.a).concat([{ total: true, _class: "sum", a: total, tax }]))] : []));
      schwabBox.hidden = !on.some((x) => x.src.id === "portfolio");
    };
    paintCbs.push(paint);

    if (A.positions) {
      const up = A.positions.holdings.filter((x) => x.exDiv || x.payDate).sort((a, b) => (b.exDiv || "").localeCompare(a.exDiv || ""));
      schwabBox.append(section("Latest declared distributions, Schwab account …965", `From the ${fmtDate(A.positions.asOf)} positions export.`), table([
        { label: "Fund", get: (r) => r.symbol },
        { label: "Last distribution / share", num: 1, get: (r) => usd(r.lastDiv, 4) },
        { label: "Ex-date", num: 1, get: (r) => fmtDate(r.exDiv) },
        { label: "Pay date", num: 1, get: (r) => fmtDate(r.payDate) },
        { label: "Est. payment", num: 1, get: (r) => usd(r.lastDiv * r.quantity) },
      ], up));
    }
    taxPicture(schwabBox, A, paintCbs);
    root.replaceChildren(s);
    paint();
  }

  /* ---------- calendar-year tax picture (bottom of the Income tab) ---------- */
  function taxPicture(s, A, paintCbs) {
    const years = Object.keys(A.realized).sort();
    const year = years[years.length - 1] || (A.performance.end || "").slice(0, 4);
    const R = A.realized[year] || { st: 0, lt: 0, net: 0, gains: 0, losses: 0, washLots: 0, disallowed: 0, detail: [], byMonth: [] };
    const months = A.income.byMonth.filter((m) => m.month.startsWith(year));
    const inc = {};
    months.forEach((m) => Object.entries(m).forEach(([k, v]) => { if (k !== "month" && k !== "total") inc[k] = (inc[k] || 0) + v; }));
    const interestPaid = -sum(A.income.interestByMonth.filter((m) => m.month.startsWith(year)), (m) => m.interest);

    s.append(h("h2", { class: "sub-head", id: "tax" }, `Tax picture, Schwab account …965, calendar ${year}`));
    s.append(h("p", { class: "lede" }, `Full tax year: realized results ${fmtDate(R.from || year + "-01-01")} through ${fmtDate(R.to)} and all income received in ${year}, including the months before the ${fmtDate(A.inception && A.inception.date)} performance inception. The buildings aren't in this section; the Tax Plan covers everything together. An estimate to review with Jason, not tax advice; final character comes from the ${year} 1099.`));
    s.append(kpis([
      { label: "Net realized", value: usd(R.net), sub: `${usd(R.st)} short-term, ${usd(R.lt)} long-term`, lead: true },
      { label: "Realized gains", value: usd(R.gains) },
      { label: "Realized losses", value: usd(R.losses) },
      { label: "Wash-sale losses deferred", value: usd(R.disallowed), sub: `${R.washLots} lots; added to replacement shares' basis` },
      { label: "Margin interest paid", value: usd(interestPaid), sub: "investment interest expense" },
    ]));
    // Before vs since inception, so the tax year ties to the performance window
    const inc0 = (A.inception && A.inception.date) || `${year}-01-01`;
    const yItems = A.income.items.filter((x) => x.d.startsWith(year));
    const split = (pred) => {
      const it = yItems.filter((x) => pred(x.d));
      const lots = (R.detail || []).filter((l) => pred(l.c));
      return { income: sum(it.filter((x) => x.k !== "Margin interest"), (x) => x.a), interest: sum(it.filter((x) => x.k === "Margin interest"), (x) => x.a),
        st: sum(lots.filter((l) => l.t === "ST"), (l) => l.g), lt: sum(lots.filter((l) => l.t === "LT"), (l) => l.g), lots: lots.length };
    };
    if (inc0 > `${year}-01-01` && inc0.startsWith(year)) {
      const pre = split((d) => d < inc0), post = split((d) => d >= inc0);
      const tot = { income: pre.income + post.income, interest: pre.interest + post.interest, st: pre.st + post.st, lt: pre.lt + post.lt, lots: pre.lots + post.lots };
      s.append(section(`Tax year ${year}, before and since inception`, `Performance starts ${fmtDate(inc0)}; taxes don't. Everything in ${year} counts.`));
      const row = (label, x, cls) => ({ label, ...x, _class: cls });
      s.append(table([
        { label: "", get: (r) => r.label },
        { label: "Income", num: 1, get: (r) => usd(r.income) },
        { label: "Margin interest", num: 1, get: (r) => usd(r.interest), raw: (r) => r.interest },
        { label: "Short-term realized", num: 1, get: (r) => usd(r.st), raw: (r) => r.st },
        { label: "Long-term realized", num: 1, get: (r) => usd(r.lt), raw: (r) => r.lt },
        { label: "Closed lots", num: 1, get: (r) => r.lots },
      ], [row(`1/1 – ${fmtDate(addDaysIso(inc0, -1))} (before inception)`, pre), row(`${fmtDate(inc0)} – ${fmtDate(R.to)} (since inception)`, post), row(`Calendar ${year}`, tot, "sum")]));
    }

    s.append(section(`Estimated tax, calendar ${year}`, "Uses the tax assumptions at the top of this page, and adds this account's realized gains and losses and the margin-interest deduction to the income above."));
    const out = h("div", { class: "tax-out" });
    s.append(out);
    const cashDiv = inc["Cash dividend (character set on 1099)"] || 0;
    const nonQual = inc["Non-qualified dividend"] || 0;
    const qual = inc["Qualified dividend"] || 0;
    const subst = inc["Substitute payment in lieu"] || 0;
    const interest = (inc["Interest"] || 0) + (inc["Cash in lieu"] || 0);
    const capDist = inc["Capital gain distribution"] || 0, rocPaid = inc["Return of capital"] || 0;
    const calc = () => {
      const ord = taxA.ord / 100, ql = taxA.qual / 100, st = taxA.state / 100, roc = Math.min(Math.max(taxA.roc, 0), 100) / 100, other = Number(taxA.other) || 0;
      const niit = taxA.niit ? 0.038 : 0;
      const dedInt = !!taxA.dedInt;
      const rocAmt = cashDiv * roc;
      const ordinaryInc = cashDiv - rocAmt + nonQual + subst + interest;
      const intDeduction = dedInt ? Math.min(interestPaid, ordinaryInc) : 0;
      const netCap = R.st + R.lt + capDist + other;
      const capLossDeduction = netCap < 0 ? Math.min(3000, -netCap) : 0;
      const carryforward = netCap < 0 ? -netCap - capLossDeduction : 0;
      const taxableCapGain = netCap > 0 ? netCap : 0;
      const ordinaryTaxable = Math.max(ordinaryInc - intDeduction - capLossDeduction, 0);
      const nii = Math.max(ordinaryInc + qual + taxableCapGain - intDeduction, 0);
      const fed = ordinaryTaxable * ord + (qual + taxableCapGain) * ql;
      // Illinois starts from federal AGI: the $3K capital loss reduces it; itemized margin interest does not.
      const state = Math.max(ordinaryInc + qual + taxableCapGain - capLossDeduction, 0) * st;
      const niitTax = nii * niit;
      const total = fed + state + niitTax;
      const gross = cashDiv + nonQual + qual + subst + interest + capDist + rocPaid;
      out.replaceChildren(
        table([{ label: "Line", get: (r) => r.l }, { label: "Amount", num: 1, get: (r) => r.v, raw: (r) => r.raw }], [
          { l: "Cash dividends (character pending 1099)", v: usd(cashDiv) },
          { l: "  less assumed return of capital (reduces basis, not taxed now)", v: usd(-rocAmt), raw: -rocAmt },
          { l: "Non-qualified dividends", v: usd(nonQual) },
          { l: "Substitute payments in lieu of dividends (taxed as ordinary)", v: usd(subst) },
          { l: "Interest", v: usd(interest) },
          { l: "Ordinary investment income", v: usd(ordinaryInc), _class: "sum" },
          { l: "Qualified dividends", v: usd(qual) },
          ...(rocPaid ? [{ l: "Return of capital (reduces basis, not taxed now)", v: usd(rocPaid) }] : []),
          { l: "Margin interest deducted", v: usd(-intDeduction), raw: -intDeduction },
          { l: `Net capital result (this account ${usd(R.st + R.lt)}${capDist ? `, capital gain distributions ${usd(capDist)}` : ""}${other ? `, other ${usd(other)}` : ""})`, v: usd(netCap), raw: netCap },
          { l: "Capital loss used against ordinary income (annual limit $3,000)", v: usd(-capLossDeduction), raw: -capLossDeduction },
          { l: "Capital loss carried forward to next year", v: usd(carryforward) },
          { l: "Estimated federal income tax", v: usd(fed), _class: "sum" },
          { l: "Estimated state tax", v: usd(state) },
          { l: "Estimated net investment income tax", v: usd(niitTax) },
          { l: "Estimated total tax on this account's income", v: usd(total), _class: "total" },
          { l: "Effective rate on distributions received", v: pct(gross ? total / gross : 0, 1), _class: "sum" },
        ]),
        h("p", { class: "note" }, `For comparison, the workbook assumes an 11% effective rate. The gap is the return-of-capital share: set it above to see the break-even.`));
    };
    paintCbs.push(calc);
    calc();

    // Harvesting & wash-sale windows
    if (A.positions) {
      const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Chicago" });
      const rows = A.positions.holdings.slice().sort((a, b) => a.gain - b.gain);
      s.append(section("Harvesting and wash-sale windows", "Selling at a loss within 30 days of buying the same fund defers the loss (wash sale). Reinvestment is off on every position, so only purchases count."));
      s.append(table([
        { label: "Fund", get: (r) => h("strong", {}, r.symbol) },
        { label: "Unrealized", num: 1, get: (r) => usd(r.gain), raw: (r) => r.gain },
        { label: "Last purchase", num: 1, get: (r) => fmtDate(r.lastBuy) },
        { label: "Loss sale is wash-free from", num: 1, get: (r) => (r.gain >= 0 ? "—" : r.washSafeFrom && r.washSafeFrom > today ? fmtDate(r.washSafeFrom) : "Now") },
        { label: "Position held since", num: 1, get: (r) => fmtDate(r.positionStart) },
        { label: "Long-term from", num: 1, get: (r) => fmtDate(r.longTermFrom) },
      ], rows));
      s.append(h("p", { class: "note" }, "Dates come from the transaction history. Buying the fund again within 30 days after a loss sale also triggers a wash sale. 'Held since' is the earliest lot of the current position; later purchases have later long-term dates."));
    }

    // Monthly realized
    if (R.byMonth.length) {
      const { box, canvas } = chartBox(240);
      s.append(section(`Realized by month, ${year}`), box);
      draw(canvas, { type: "bar", data: { labels: R.byMonth.map((m) => monthLabel(m.month)), datasets: [
        { label: "Gains", data: R.byMonth.map((m) => m.gains), backgroundColor: C.green, stack: "r" },
        { label: "Losses", data: R.byMonth.map((m) => m.losses), backgroundColor: C.red, stack: "r" }] },
        options: { responsive: true, maintainAspectRatio: false, plugins: { tooltip: { callbacks: { label: (c) => `${c.dataset.label}: ${usd(c.raw)}` } } }, scales: { x: { stacked: true }, y: { stacked: true, ticks: { callback: moneyTick } } } } });
    }

    // For Jason
    s.append(section("For Jason (CPA)"));
    s.append(h("ul", { class: "jason" },
      h("li", {}, R.st + R.lt < 0 ? `Net capital loss of ${usd(-(R.st + R.lt))} (${usd(R.st)} short-term, ${usd(R.lt)} long-term) through ${fmtDate(R.to)}. It offsets capital gains elsewhere first; only $3,000 a year offsets ordinary income, and the rest carries forward.`
        : `Net capital gain of ${usd(R.st + R.lt)} (${usd(R.st)} short-term, ${usd(R.lt)} long-term) through ${fmtDate(R.to)}. Capital losses elsewhere or carried in offset it first.`),
      h("li", {}, `${R.washLots} lots were wash sales, deferring ${usd(R.disallowed)} of losses into the basis of replacement shares. Not lost, but not deductible this year unless those shares are sold without a repurchase.`),
      subst ? h("li", {}, `${usd(subst)} arrived as substitute payments in lieu of dividends. That happens when margin shares are lent out; these payments are ordinary income and never qualified.`) : null,
      h("li", {}, `${usd(interestPaid)} of margin interest paid in ${year}: confirm Form 4952 treatment against net investment income.`),
      h("li", {}, `${usd(cashDiv)} of cash dividends have no final character yet; the return-of-capital share on the 1099 drives the actual tax.`)));

    // Lot detail
    const det = h("details", { class: "lots" }, h("summary", {}, `All ${R.detail.length} closed lots`));
    det.append(table([
      { label: "Fund", get: (r) => r.s }, { label: "Opened", num: 1, get: (r) => fmtDate(r.o) }, { label: "Closed", num: 1, get: (r) => fmtDate(r.c) },
      { label: "Shares", num: 1, get: (r) => r.q.toLocaleString("en-US", { maximumFractionDigits: 3 }) },
      { label: "Proceeds", num: 1, get: (r) => usd(r.p, 2) }, { label: "Cost", num: 1, get: (r) => usd(r.b, 2) },
      { label: "Gain / loss", num: 1, get: (r) => usd(r.g, 2), raw: (r) => r.g }, { label: "Term", get: (r) => r.t },
      { label: "Wash sale", get: (r) => (r.w ? `Yes, ${usd(r.d, 2)} deferred` : "") },
    ], R.detail));
    s.append(det);
  }

  window.BSDash = {
    tabs: [
      { slug: "performance", name: "Schwab Accounts" },
      { slug: "income", name: "Income" },
    ],
    // Old tab links (#gains, #tax) land on the merged tabs.
    aliases: { gains: "performance", tax: "income" },
    taxRates, itemTax,
    // The Inputs page pushes the shared rates here (keys: ord, qual, state, roc, niit, dedInt).
    setTax(o) { for (const [k, v] of Object.entries(o || {})) if (v != null && k in TAX_DEFAULTS) taxA[k] = v; try { sessionStorage.setItem("bs-tax", JSON.stringify(taxA)); } catch {} },
    render(slug, root, A) {
      ({ performance: renderPerformance, income: renderIncome })[slug](root, A);
    },
  };
})();
