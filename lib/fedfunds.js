import { readJson, writeJson } from "./store.js";

// Fed Funds target range. The rate comes from VistaIntel (public, no key; it reads FRED). The New York Fed's EFFR
// release supplies the dates of past changes, and stands in for the rate when VistaIntel can't be reached.
const PATH = "data/fedfunds.json";
const VISTAINTEL_URL = "https://www.vistaintel.app/api/fedfunds";
const NYFED_URL = "https://markets.newyorkfed.org/api/rates/unsecured/effr/last/600.json";
const STALE_MS = 3600e3;
const TIMEOUT_MS = 8000, PATIENT_MS = 20000;

// `patient`: the daily run has nobody waiting, so a source that is slow to wake gets longer and a second try.
async function getJson(url, name, patient) {
  for (let last = !patient; ; last = true) {
    try {
      const r = await fetch(url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(patient ? PATIENT_MS : TIMEOUT_MS) });
      if (!r.ok) throw new Error(`answered ${r.status}`);
      return await r.json();
    } catch (e) { if (last) throw new Error(`${name}: ${e.name === "TimeoutError" ? "no answer in time" : e.message}`); }
  }
}

const isDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d || "");
const isRange = (lo, hi) => typeof lo === "number" && typeof hi === "number" && lo >= 0 && hi > lo && hi < 30;

// VistaIntel's answer -> { lower, upper, date, effr, effectiveDate }; throws when it isn't a usable range.
async function fetchVistaIntel(patient) {
  const j = await getJson(VISTAINTEL_URL, "VistaIntel", patient);
  if (!isRange(j.targetLower, j.targetUpper) || !isDate(j.targetAsof)) throw new Error("VistaIntel sent no usable target range");
  return { lower: j.targetLower, upper: j.targetUpper, date: j.targetAsof, effr: typeof j.rate === "number" ? j.rate : null, effectiveDate: isDate(j.asof) ? j.asof : null };
}

async function fetchNyFed(patient) {
  const j = await getJson(NYFED_URL, "NY Fed", patient);
  const rows = (j.refRates || []).filter((x) => isRange(x.targetRateFrom, x.targetRateTo) && isDate(x.effectiveDate)).sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate));
  if (!rows.length) throw new Error("NY Fed sent no rows");
  const x = rows[rows.length - 1];
  return { history: changesFrom(rows), latest: { lower: x.targetRateFrom, upper: x.targetRateTo, date: x.effectiveDate, effr: x.percentRate, effectiveDate: x.effectiveDate } };
}

// Collapse daily observations into the dates the target range changed. The first row only opens the window,
// so it isn't a change unless there is nothing else to show.
export function changesFrom(rows) {
  const out = [];
  for (const x of rows) {
    const last = out[out.length - 1];
    if (!last || last.upper !== x.targetRateTo || last.lower !== x.targetRateFrom) out.push({ date: x.effectiveDate, lower: x.targetRateFrom, upper: x.targetRateTo });
  }
  return out.length > 1 ? out.slice(1) : out;
}

export async function getFedFunds({ force = false, patient = false } = {}) {
  const old = await readJson(PATH, null);
  // A record without `feed` predates VistaIntel, and its history can hold repeated changes: read it again.
  const fresh = old && old.feed && old.fetchedAt && Date.now() - Date.parse(old.fetchedAt) < STALE_MS;
  if (!force && fresh) return old;

  const [vi, ny] = await Promise.allSettled([fetchVistaIntel(patient), fetchNyFed(patient)]);
  for (const r of [vi, ny]) if (r.status === "rejected") console.error("fed funds read failed", r.reason && r.reason.message);
  const fromVi = vi.status === "fulfilled" ? vi.value : null, fromNy = ny.status === "fulfilled" ? ny.value : null;
  if (!fromVi && !fromNy) {
    if (!old) return { upper: null, lower: null, error: "Neither VistaIntel nor the New York Fed could be reached.", history: [] };
    return { ...old, error: "Latest refresh failed; showing the last good value." };
  }

  // VistaIntel leads unless its answer is a cached one older than the New York Fed's latest day.
  const useVi = fromVi && !(fromNy && fromNy.latest.date > fromVi.date);
  const now = useVi ? fromVi : fromNy.latest;
  // The history is rebuilt whole each time, never appended to: a rolling window re-adds ranges already left behind.
  const history = fromNy ? [...fromNy.history] : [...((old && old.history) || [])];
  const last = history[history.length - 1];
  // A change the New York Fed hasn't published yet (it runs a business day behind).
  if (last && now.date > last.date && (last.upper !== now.upper || last.lower !== now.lower)) history.push({ date: now.date, lower: now.lower, upper: now.upper });

  const ff = {
    lower: now.lower, upper: now.upper, effr: now.effr, effectiveDate: now.effectiveDate, targetAsOf: now.date,
    fetchedAt: new Date().toISOString(), feed: useVi ? "VistaIntel" : "New York Fed",
    source: useVi ? "VistaIntel (Federal Reserve data from FRED)" : "Federal Reserve Bank of New York, effective federal funds rate release",
    history: history.slice(-40),
    error: fromVi ? null : "VistaIntel couldn't be reached; showing the New York Fed's rate.",
  };
  try { await writeJson(PATH, ff); } catch (err) { console.error("fed funds save failed", err.message); }
  return ff;
}

// The rate the site uses: the live one, or a manual override until the Fed next changes its target.
export function applyOverride(feed, override) {
  if (!override || override.upper == null) return feed;
  const setOn = override.setAt ? new Date(override.setAt).toLocaleDateString("en-CA", { timeZone: "America/Chicago" }) : null;
  const moved = setOn && feed && feed.upper != null ? (feed.history || []).find((x) => x.date > setOn) : null;
  if (moved) return { ...feed, overrideEnded: moved.date };
  return { ...feed, upper: override.upper, lower: override.lower, overridden: true };
}
