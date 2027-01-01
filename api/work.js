// One function serves the workspace endpoints (rewritten from /api/loans, /api/notes, /api/docs, /api/fedfunds, /api/properties, /api/ai,
// /api/plan, /api/split, /api/inputs, /api/caprates, /api/plaid, /api/balance, /api/archive, /api/leases, /api/canvass, /api/deals, /api/layout) and the daily cron.
import loans from "../lib/handlers/loans.js";
import notes from "../lib/handlers/notes.js";
import docs from "../lib/handlers/docs.js";
import fedfunds from "../lib/handlers/fedfunds.js";
import properties from "../lib/handlers/properties.js";
import ai from "../lib/handlers/ai.js";
import plan from "../lib/handlers/plan.js";
import split from "../lib/handlers/split.js";
import inputs from "../lib/handlers/inputs.js";
import caprates from "../lib/handlers/caprates.js";
import plaid, { dailyPlaid } from "../lib/handlers/plaid.js";
import balance from "../lib/handlers/balance.js";
import archive from "../lib/handlers/archive.js";
import leases from "../lib/handlers/leases.js";
import canvass from "../lib/handlers/canvass.js";
import deals from "../lib/handlers/deals.js";
import layout from "../lib/handlers/layout.js";
import { guarded } from "../lib/store.js";
import { getFedFunds } from "../lib/fedfunds.js";
import { refreshVista } from "../lib/vistalink.js";
import { refreshLots } from "../lib/schwablots.js";
import { refreshAccounts } from "../lib/schwabaccts.js";
import { refreshHistory } from "../lib/history.js";

// Daily (Vercel Cron, 8am Central): Fed Funds, then every Plaid connection into the archive and ledgers, then the VistaBalancer link, Schwab's tax lots,
// the other Schwab accounts, and account values for month-ends no statement covers.
async function daily(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (!(process.env.CRON_SECRET && req.headers.authorization === `Bearer ${process.env.CRON_SECRET}`)) return res.status(401).json({ error: "Unauthorized" });
  const out = {};
  try { const ff = await getFedFunds({ force: true, patient: true }); out.fedfunds = { upper: ff.upper, error: ff.error || null }; } catch (e) { out.fedfunds = { error: e.message }; }
  try { out.plaid = await dailyPlaid(); } catch (e) { out.plaid = { error: e.message }; }
  try { const v = await refreshVista({ force: true }); out.vista = v.cfg.configured ? { accounts: v.store.accounts.length, dataDate: v.store.dataDate, error: v.store.error ? v.store.error.code : null } : { skipped: "VistaBalancer link not configured" }; } catch (e) { out.vista = { error: e.message }; }
  try { const l = await refreshLots({ force: true }); out.lots = { asOf: l.store.asOf, lots: l.store.lots.length, error: l.store.error }; } catch (e) { out.lots = { error: e.message }; }
  try { const a = await refreshAccounts({ force: true }); out.schwabAccounts = { accounts: a.store.accounts.length, error: a.store.error }; } catch (e) { out.schwabAccounts = { error: e.message }; }
  try { const v = await refreshHistory(); out.rebuiltValues = { values: v.store ? v.store.values.length : 0, error: v.store ? v.store.error : null }; } catch (e) { out.rebuiltValues = { error: e.message }; }
  return res.status(200).json(out);
}

const routes = { loans, notes, docs, fedfunds, properties, ai, plan, split, inputs, caprates, plaid, balance, archive, leases, canvass, deals, layout, daily };

export default async function handler(req, res) {
  const route = Object.hasOwn(routes, String(req.query.r)) ? routes[req.query.r] : null;
  if (!route) return res.status(404).json({ error: "Not found." });
  return guarded(route)(req, res);
}
