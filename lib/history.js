// Account values for the Schwab account (…965) on dates no statement or daily reading covers.
//
// Returns are measured between account values. When a month-end falls in a gap, its value is worked out from what is on
// file: the latest holdings and cash, rolled back through every transaction since, priced at that day's closes (EODHD).
// Days inside the gap with a large deposit or withdrawal get a value too, so the return isn't an estimate across them.
//
// The same method is run on the two known values around the gap. It has to land within TOLERANCE of both, or nothing is
// used; what it misses by is spread evenly across the gap. A value on file always wins over a rebuilt one.
import { readJson, writeJson, PORTFOLIO_PATH } from "./store.js";
import { eodSymbol } from "./symbols.js";
import { DEFAULT_INCEPTION, isFlow } from "./analytics.js";

export const HISTORY_PATH = "data/cache/rebuilt-values.json";
export const TOLERANCE = 0.02;
const LARGE_FLOW = 0.1;       // of the account's value at the start of the gap
const NEAR_DAYS = 3;          // a known value this close to a month-end already serves it
const RETRY_MS = 6 * 3600e3;
const DAY = 864e5;
const t = (d) => Date.parse(d + "T00:00:00Z");
const add = (d, n) => new Date(t(d) + n * DAY).toISOString().slice(0, 10);
const days = (a, b) => Math.round((t(b) - t(a)) / DAY);
const round2 = (n) => Math.round(n * 100) / 100;
const monthEnd = (d) => new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7), 0)).toISOString().slice(0, 10);
const TICKER = /^[A-Z][A-Z0-9.\-]{0,9}$/;
const SIGNED = new Set(["Journaled Shares", "Security Transfer", "Journal"]);

// [{ from, to, dates }]: each stretch between two known values that hides a month-end, and the dates to work out in it.
export function gaps(p) {
  const first = add((p.settings && p.settings.inception) || DEFAULT_INCEPTION, -3);
  const known = (p.valuations || []).filter((v) => v.date >= first).sort((a, b) => (a.date < b.date ? -1 : 1));
  const flowOn = {};
  for (const x of p.transactions || []) if (isFlow(x)) flowOn[x.date] = (flowOn[x.date] || 0) + x.amount;
  const out = [];
  for (let i = 1; i < known.length; i++) {
    const a = known[i - 1], b = known[i], dates = new Set();
    for (let m = monthEnd(a.date); m < b.date; m = monthEnd(add(m, 1))) if (days(a.date, m) > NEAR_DAYS && days(m, b.date) > NEAR_DAYS) dates.add(m);
    if (!dates.size) continue;
    for (const [d, amt] of Object.entries(flowOn)) if (d > a.date && d < b.date && Math.abs(amt) >= LARGE_FLOW * Math.abs(a.value)) dates.add(d);
    out.push({ from: a, to: b, dates: [...dates].sort() });
  }
  return out;
}

// Holdings and cash at the close of `date`: the latest reading less everything that happened after it.
export function holdingsOn(p, date) {
  const pos = p.positions, shares = {};
  for (const h of pos.holdings) shares[h.symbol] = (shares[h.symbol] || 0) + h.quantity;
  let cash = pos.cash;
  for (const x of p.transactions || []) {
    if (x.date <= date || x.date > pos.asOf) continue;
    cash -= x.amount || 0;
    if (/Split/.test(x.action) && x.quantity) return null; // share counts across a split can't be rolled back this way
    const q = x.action === "Buy" || x.action === "Reinvest Shares" || x.action === "Cancel Sell" ? x.quantity : x.action === "Sell" ? -x.quantity : SIGNED.has(x.action) || x.action === "Dist Rights Trans" ? x.quantity : 0;
    let sym = x.symbol;
    if (q && !sym && x.action === "Dist Rights Trans") {
      // A rights distribution arrives without a ticker; the journal row beside it names it (as in lots.js).
      const j = p.transactions.find((y) => y.symbol && y.action === "Journal" && Math.abs(Math.abs(y.quantity) - q) < 1e-6 && Math.abs(days(x.date, y.date)) <= NEAR_DAYS);
      sym = j ? j.symbol : "";
    }
    if (q && TICKER.test(sym || "")) shares[sym] = (shares[sym] || 0) - q;
  }
  return { cash, shares: Object.fromEntries(Object.entries(shares).filter(([, q]) => Math.abs(q) > 0.001)) };
}

// closes: { SYM: [{ date, close }] } oldest first -> { values, checks }
export function rebuild(p, closes) {
  const values = [], checks = [];
  const priceOn = (s, d) => { let v = null; for (const r of closes[s] || []) { if (r.date <= d) v = r; else break; } return v && days(v.date, d) <= 7 ? Number(v.close) : null; };
  const worth = (d) => {
    const h = holdingsOn(p, d);
    if (!h) return { missing: "a stock split" };
    let v = h.cash;
    for (const [s, q] of Object.entries(h.shares)) { const px = priceOn(s, d); if (!(px > 0)) return { missing: `a ${d} price for ${s}` }; v += q * px; }
    return { value: v };
  };
  for (const g of gaps(p)) {
    const check = { from: g.from.date, to: g.to.date, dates: g.dates, ok: false };
    checks.push(check);
    if (!p.positions || g.to.date > p.positions.asOf) { check.reason = "The latest holdings are older than the gap."; continue; }
    const a = worth(g.from.date), b = worth(g.to.date);
    const miss = a.missing || b.missing;
    if (miss) { check.reason = `Missing ${miss}.`; continue; }
    const ea = a.value - g.from.value, eb = b.value - g.to.value;
    check.offFrom = round2(ea); check.offTo = round2(eb);
    if (Math.abs(ea) > TOLERANCE * Math.abs(g.from.value) || Math.abs(eb) > TOLERANCE * Math.abs(g.to.value)) { check.reason = "The rebuilt value doesn't match the known values."; continue; }
    const at = g.dates.map((d) => ({ d, w: worth(d) }));
    const bad = at.find((x) => x.w.missing);
    if (bad) { check.reason = `Missing ${bad.w.missing}.`; continue; }
    const span = days(g.from.date, g.to.date);
    at.forEach(({ d, w }) => { const f = days(g.from.date, d) / span; values.push({ date: d, value: round2(w.value - (ea * (1 - f) + eb * f)), rebuilt: true, source: "Rebuilt from holdings, transactions and closing prices" }); });
    check.ok = true;
  }
  return { values, checks };
}

// The end of a gap moves every day until the next statement, so its date isn't part of what makes a reading new.
const signature = (p, g) => JSON.stringify([g.map((x) => [x.from.date, x.from.value, x.dates]), (p.transactions || []).length, round2((p.transactions || []).reduce((s, x) => s + (x.amount || 0), 0))]);

export async function refreshHistory({ fetchImpl = fetch, env = process.env, now = Date.now() } = {}) {
  const p = await readJson(PORTFOLIO_PATH, null), store = await readJson(HISTORY_PATH, null);
  if (!p || !p.positions) return { changed: false, store };
  const g = gaps(p), key = signature(p, g);
  if (store && store.key === key && (!store.error || now - Date.parse(store.at) < RETRY_MS)) return { changed: false, store };
  const at = new Date(now).toISOString();
  if (!g.length) {
    if (!store || !store.values.length) return { changed: false, store };
    const next = { key, at, values: [], checks: [], error: null };
    await writeJson(HISTORY_PATH, next);
    return { changed: true, store: next };
  }
  const token = env.EODHD_API_TOKEN;
  if (!token) return { changed: false, store };
  const need = new Set(), lo = g[0].from.date, hi = g[g.length - 1].to.date;
  for (const x of g) for (const d of [x.from.date, ...x.dates, x.to.date]) { const h = d <= p.positions.asOf ? holdingsOn(p, d) : null; if (h) Object.keys(h.shares).forEach((s) => need.add(s)); }
  const closes = {}, failed = [], queue = [...need].filter((s) => TICKER.test(s));
  const worker = async () => {
    for (let s; (s = queue.shift());) {
      try {
        const r = await fetchImpl(`https://eodhd.com/api/eod/${encodeURIComponent(eodSymbol(s))}?from=${add(lo, -8)}&to=${hi}&period=d&fmt=json&api_token=${token}`, { signal: AbortSignal.timeout(15000) });
        if (!r.ok) throw new Error(String(r.status));
        closes[s] = (await r.json()).filter((x) => x && x.date && Number(x.close) > 0).sort((a, b) => (a.date < b.date ? -1 : 1));
      } catch { failed.push(s); }
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
  // The latest holdings carry their own price, which covers today before the close is published.
  for (const h of p.positions.holdings) if (h.price > 0) closes[h.symbol] = (closes[h.symbol] || []).filter((x) => x.date < p.positions.asOf).concat([{ date: p.positions.asOf, close: h.price }]);
  const r = rebuild(p, closes), bad = r.checks.find((c) => !c.ok);
  const error = bad ? bad.reason : null;
  if (failed.length || error) console.error("rebuilt values:", error || "", failed.length ? `no prices for ${failed.join(", ")}` : "");
  // When prices are unavailable the last good values stay.
  const values = error && failed.length && store && store.values.length ? store.values : r.values;
  const next = { key, at, values, checks: r.checks, error };
  await writeJson(HISTORY_PATH, next);
  return { changed: JSON.stringify((store || {}).values || []) !== JSON.stringify(values), store: next };
}
