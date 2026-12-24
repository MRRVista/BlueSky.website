// Schwab's own tax lots for the …965 account, read over the VistaBalancer link (see vistalink.js) from the newest
// "Account Position by Lots" export. The door hands on that one account's lots and nothing else.
//
//   GET <VISTALINKS_VISTABALANCER_URL>/lots   (header x-vistalinks-key)
//   200 { ok: true, mask: "0965", asOf: "YYYY-MM-DD", lots: [{ symbol, type, opened, qty, cost }] }
//
// lots.js starts from the latest reading and applies any trade after it (Plaid or a Schwab export), so a missed reading
// costs nothing. The last good reading stays in data/lots.json when a read fails.
import { readJson, writeJson } from "./store.js";
import { linkConfig } from "./vistalink.js";
import { HISTORY_PATH } from "./history.js";

export const LOTS_PATH = "data/lots.json";
const TIMEOUT_MS = 50000; // the export is the whole firm's and takes several seconds to open on the other side
const FRESH_MS = 6 * 3600e3, RETRY_MS = 30 * 60e3;
const isoDate = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || "")) ? String(v) : null);

export function shapeLots(j) {
  if (!j || j.ok !== true || !/965$/.test(String(j.mask || "")) || !isoDate(j.asOf) || !Array.isArray(j.lots)) return null;
  const lots = j.lots.slice(0, 5000).map((l) => ({ symbol: String((l && l.symbol) || "").toUpperCase(), opened: isoDate(l && l.opened), qty: Number(l && l.qty), cost: Number(l && l.cost) }))
    .filter((l) => /^[A-Z][A-Z0-9.\-]{0,9}$/.test(l.symbol) && l.opened && l.qty > 0 && Number.isFinite(l.cost));
  // All or nothing: a reading with a lot left out would look like a sale.
  return lots.length && lots.length === j.lots.length ? { asOf: j.asOf, lots } : null;
}

export const readLots = async () => (await readJson(LOTS_PATH, null)) || { asOf: null, lots: [], readAt: null, triedAt: null, error: null };

export async function refreshLots({ force = false, fetchImpl = fetch, env = process.env, now = Date.now() } = {}) {
  const cfg = linkConfig(env), store = await readLots();
  if (!cfg.configured) return { store, changed: false };
  const age = (iso) => (iso ? now - Date.parse(iso) : Infinity);
  if (!force && (store.error ? age(store.triedAt) < RETRY_MS : age(store.readAt) < FRESH_MS)) return { store, changed: false };
  const at = new Date(now).toISOString();
  let next = null, error = null;
  try {
    const r = await fetchImpl(`${cfg.url.replace(/\/$/, "")}/lots`, { method: "GET", redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS), headers: { "x-vistalinks-key": cfg.key, accept: "application/json", "user-agent": "bluesky-website-vistalinks" } });
    const j = await r.json().catch(() => null);
    next = r.status === 200 ? shapeLots(j) : null;
    if (!next) error = r.status === 200 ? "LOTS_BAD_SHAPE" : String((j && j.error) || `LINK_HTTP_${r.status}`).slice(0, 60);
  } catch (e) { error = e && e.name === "TimeoutError" ? "LINK_TIMEOUT" : "LINK_UNREACHABLE"; }
  if (next && store.asOf && next.asOf < store.asOf) next = { asOf: store.asOf, lots: store.lots }; // an older file never replaces a newer reading
  const saved = next ? { ...next, readAt: at, triedAt: at, error: null } : { ...store, triedAt: at, error };
  if (error) console.error("schwab lots not read:", error);
  await writeJson(LOTS_PATH, saved);
  return { store: saved, changed: !!next && JSON.stringify([next.asOf, next.lots]) !== JSON.stringify([store.asOf, store.lots]) };
}

// Lots from a Cost Basis export dropped on the Upload page. An older file never replaces a newer reading.
export async function saveLots({ asOf, lots }, now = Date.now()) {
  const store = await readLots();
  if (store.asOf && asOf < store.asOf) return { saved: false, asOf: store.asOf };
  const at = new Date(now).toISOString();
  await writeJson(LOTS_PATH, { asOf, lots, readAt: at, triedAt: at, error: null });
  return { saved: true, asOf };
}

// The portfolio with the latest reading attached, for buildLots, and the account values rebuilt for dates no statement covers.
export async function withLots(p) {
  if (!p) return p;
  const [s, hist] = await Promise.all([readLots().catch(() => null), readJson(HISTORY_PATH, null).catch(() => null)]);
  if (s && s.asOf && s.lots.length) p.lotFile = { asOf: s.asOf, lots: s.lots };
  if (hist && Array.isArray(hist.values)) p.rebuiltValues = hist.values;
  return p;
}
