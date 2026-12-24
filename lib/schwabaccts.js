// The other Schwab accounts on the Schwab Accounts page: the IRA and the Roths. The …965 account has its own, fuller history
// (transactions, statements, lots; see analytics.js).
//
// Monthly values, deposits, fees and returns, sales, capital gain distributions and the open gain come from the firm's
// nightly Advyzon exports over the VistaBalancer link; dated distributions come from Plaid where the account is connected.
//
//   GET <VISTALINKS_VISTABALANCER_URL>/performance   (the link's key header, as for the lots)
//   200 { ok: true, accounts: [{ mask, periods, sales, gainDists, open }], realizedRange: { from, to } | null, missing: [] }
//
// Which accounts are listed follows the balance sheet's rule (canLinkVista): the linking sign-in sees every shared account,
// anyone else the ones already on the balance sheet.
import { readJson, writeJson } from "./store.js";
import { linkConfig, readVista } from "./vistalink.js";
import { plaidToSchwab } from "./feeds.js";
import { INCOME_ACTIONS } from "./schwab.js";

export const ACCOUNTS_PATH = "data/schwab-accounts.json";
const TIMEOUT_MS = 58000; // three firm-wide exports are opened on the other side
const FRESH_MS = 6 * 3600e3, RETRY_MS = 30 * 60e3;
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ""));
const n = (v) => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
const sym = (v) => (/^[A-Z][A-Z0-9.\-]{0,9}$/.test(String(v || "")) ? String(v) : null);
const list = (v) => (Array.isArray(v) ? v : []);

export function shapeAccounts(j) {
  if (!j || j.ok !== true || !Array.isArray(j.accounts)) return null;
  const accounts = j.accounts.slice(0, 20).filter((a) => a && /^\d{4}$/.test(String(a.mask || ""))).map((a) => ({
    mask: String(a.mask),
    periods: list(a.periods).filter((x) => x && isDate(x.from) && isDate(x.to) && n(x.begin) !== null && n(x.end) !== null)
      .map((x) => ({ from: x.from, to: x.to, begin: n(x.begin), end: n(x.end), net: n(x.net) || 0, fee: n(x.fee) || 0, ret: n(x.ret) })).sort((x, y) => (x.from < y.from ? -1 : 1)),
    sales: list(a.sales).filter((x) => x && sym(x.symbol) && isDate(x.closed) && n(x.gain) !== null)
      .map((x) => ({ symbol: x.symbol, opened: isDate(x.opened) ? x.opened : null, closed: x.closed, qty: n(x.qty) || 0, proceeds: n(x.proceeds) || 0, cost: n(x.cost) || 0, gain: n(x.gain) })),
    gainDists: list(a.gainDists).filter((x) => x && isDate(x.date) && n(x.amount) !== null).map((x) => ({ symbol: sym(x.symbol) || "", date: x.date, amount: n(x.amount) })),
    open: a.open && isDate(a.open.asOf) && n(a.open.value) !== null ? { asOf: a.open.asOf, value: n(a.open.value), cost: n(a.open.cost) || 0, gain: n(a.open.gain) || 0, cash: n(a.open.cash) || 0 } : null,
  }));
  if (!accounts.length) return null;
  const rr = j.realizedRange;
  return { accounts, realizedRange: rr && isDate(rr.from) && isDate(rr.to) ? { from: rr.from, to: rr.to } : null, missing: list(j.missing).map(String).slice(0, 3) };
}

// The realized export starts over each January and a file can be missing for a night: what an earlier reading held for
// other dates, or for the missing file, stays.
export function mergeAccounts(old, next) {
  const before = Object.fromEntries(list(old && old.accounts).map((a) => [a.mask, a]));
  const rr = next.realizedRange, or = old && old.realizedRange;
  const accounts = next.accounts.map((a) => {
    const o = before[a.mask];
    if (!o) return a;
    const start = a.periods.length ? a.periods[0].from : null;
    const keep = (rows, key) => (rr ? rows.filter((x) => x[key] < rr.from) : rows);
    return { ...a, periods: start ? o.periods.filter((x) => x.from < start).concat(a.periods) : o.periods, sales: keep(o.sales, "closed").concat(a.sales), gainDists: keep(o.gainDists, "date").concat(a.gainDists), open: a.open || o.open };
  });
  const joined = rr && or && or.from < rr.from && Date.parse(rr.from) - Date.parse(or.to) <= 10 * 864e5;
  return { accounts, realizedRange: rr ? { from: joined ? or.from : rr.from, to: rr.to } : or || null, missing: next.missing };
}

export const readAccounts = async () => (await readJson(ACCOUNTS_PATH, null)) || { accounts: [], realizedRange: null, missing: [], readAt: null, triedAt: null, error: null };

export async function refreshAccounts({ force = false, fetchImpl = fetch, env = process.env, now = Date.now() } = {}) {
  const cfg = linkConfig(env), store = await readAccounts();
  if (!cfg.configured) return { store, changed: false };
  const age = (iso) => (iso ? now - Date.parse(iso) : Infinity);
  if (!force && (store.error ? age(store.triedAt) < RETRY_MS : age(store.readAt) < FRESH_MS)) return { store, changed: false };
  const at = new Date(now).toISOString();
  let next = null, error = null;
  try {
    const r = await fetchImpl(`${cfg.url.replace(/\/$/, "")}/performance`, { method: "GET", redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS), headers: { "x-vistalinks-key": cfg.key, accept: "application/json" } });
    const j = await r.json().catch(() => null);
    next = r.status === 200 ? shapeAccounts(j) : null;
    if (!next) error = r.status === 200 ? "PERFORMANCE_BAD_SHAPE" : String((j && j.error) || `LINK_HTTP_${r.status}`).slice(0, 60);
  } catch (e) { error = e && e.name === "TimeoutError" ? "LINK_TIMEOUT" : "LINK_UNREACHABLE"; }
  if (error) console.error("schwab accounts not read:", error);
  const saved = next ? { ...mergeAccounts(store, next), readAt: at, triedAt: at, error: null } : { ...store, triedAt: at, error };
  await writeJson(ACCOUNTS_PATH, saved);
  return { store: saved, changed: !!next && JSON.stringify(saved.accounts) !== JSON.stringify(store.accounts) };
}

// What the page gets: the stored readings this sign-in may see, named, with Plaid's dated distributions.
export function accountsView(perf, { vista = [], balance = null, plaidAccounts = [], archive = null, canLink = false } = {}) {
  const rows = Object.entries((balance && balance.rows) || {}).filter(([k, r]) => r.vistaAccountId && !((balance && balance.hidden) || []).includes(k)).map(([, r]) => r);
  const out = [];
  let unlisted = 0; // shared, but not on the balance sheet, so this sign-in doesn't see them yet
  for (const a of perf.accounts || []) {
    const v = vista.filter((x) => x.mask === a.mask);
    if (v.length !== 1) continue; // no longer shared
    const row = rows.find((r) => r.vistaAccountId === v[0].id);
    if (!row && !canLink) { unlisted++; continue; }
    const pa = plaidAccounts.filter((x) => (x.type === "investment" || x.type === "brokerage") && x.mask === a.mask);
    let plaid = null;
    if (pa.length === 1) {
      const tx = Object.values((archive && archive.txns) || {}).filter((x) => x.kind === "inv" && x.acct === pa[0].id && !x.removed);
      if (tx.length) plaid = { from: tx.reduce((m, x) => (x.date < m ? x.date : m), tx[0].date), items: tx.map(plaidToSchwab).filter((x) => x.action in INCOME_ACTIONS && x.amount).map((x) => ({ d: x.date, s: x.symbol, a: x.amount })) };
    }
    out.push({ ...a, name: (row && row.name) || v[0].name, registration: v[0].registration || "", plaid });
  }
  return { accounts: out, unlisted, realizedRange: perf.realizedRange || null, readAt: perf.readAt || null, error: perf.error || null };
}

export async function loadAccounts(ctx) {
  const [perf, vista] = await Promise.all([readAccounts(), readVista()]);
  return accountsView(perf, { ...ctx, vista: vista.accounts || [] });
}
