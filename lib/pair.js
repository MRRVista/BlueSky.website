// Vista and Plaid on the same account. An asset added on the Overview can be tied to a Vista account (the
// VistaBalancer link: the adviser's book) and to a Plaid account (the custodian's own feed) at once. The two are
// compared on every read, one of them supplies the row's value, and either one carries the row alone when the
// other is missing, stale or disconnected. Nothing here writes; it works from what the two feeds last said.
//
// Matt, 2026-12-15: "I want the two to be able to talk and reconcile between themselves and generally operate
// only if one or the other exists."

const DAY = 864e5;
// Vista leads while its custodian files are no more than this many days behind Plaid's last refresh. Custodian
// files run a business day behind, so a long weekend can reach four days without anything being wrong.
export const STALE_DAYS = 5;
// The two agree when they are within this share of the value (or this many dollars, for small accounts).
export const AGREE_PCT = 0.0025, AGREE_USD = 25;
// Values dated different days may differ by a market move: this much per day apart, up to the cap.
export const DRIFT_PCT_PER_DAY = 0.015, DRIFT_PCT_CAP = 0.05;

const isDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(String(d || ""));
const daysBetween = (a, b) => (isDate(a) && isDate(b) ? Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / DAY) : null);
const chicago = (iso) => { const t = Date.parse(String(iso || "")); return Number.isNaN(t) ? null : new Date(t).toLocaleDateString("en-CA", { timeZone: "America/Chicago" }); };
const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const digits = (m) => String(m || "").replace(/[^0-9a-z]/gi, "").toLowerCase();
// "0965" and "965" name the same account; fewer than three characters is too little to go on.
export const sameMask = (a, b) => { const x = digits(a), y = digits(b); return x.length >= 3 && y.length >= 3 && (x.endsWith(y) || y.endsWith(x)); };

// What each feed says about one row. `plaid` and `vista` are the feeds' accounts (or null when the feed no
// longer lists the tagged account); `item` is the Plaid connection the account belongs to.
export function pairRow(row, { plaid = null, vista = null, item = null, vistaError = null } = {}) {
  const tagged = { vista: !!row.vistaAccountId, plaid: !!row.plaidAccountId };
  const pv = plaid ? num(plaid.current) : null, vv = vista ? num(vista.value) : null;
  const pDate = plaid && item ? chicago(item.refreshedAt) : null, vDate = vista ? (isDate(vista.asOf) ? vista.asOf : null) : null;
  const plaidDown = !!(item && (item.needsLogin || item.error));
  const out = {
    tagged,
    vista: tagged.vista ? { listed: !!vista, value: vv, asOf: vDate, linkDown: !!vistaError } : null,
    plaid: tagged.plaid ? { listed: !!plaid, value: pv, asOf: pDate, down: plaidDown, institution: plaid ? plaid.institution || null : null, mask: plaid ? plaid.mask || null : null } : null,
    lead: "stored", value: num(row.value), asOf: isDate(row.asOf) ? row.asOf : null, status: "none", diff: null, pct: null, daysApart: null, why: null,
  };
  const haveV = vv !== null, haveP = pv !== null;
  if (haveV && haveP) {
    const apart = daysBetween(vDate, pDate);
    out.daysApart = apart;
    // Vista leads; Plaid takes over when Vista has fallen behind and Plaid itself is current.
    const vistaBehind = apart !== null && apart > STALE_DAYS && !plaidDown;
    out.lead = vistaBehind ? "plaid" : "vista";
    out.why = vistaBehind ? `VistaBalancer's value is ${apart} days older than Plaid's` : plaidDown ? "the Plaid connection needs attention" : null;
    out.diff = pv - vv;
    const base = Math.max(Math.abs(pv), Math.abs(vv));
    out.pct = base ? out.diff / base : 0;
    const gap = Math.abs(out.diff);
    const drift = Math.min(DRIFT_PCT_CAP, AGREE_PCT + DRIFT_PCT_PER_DAY * Math.abs(apart || 0));
    out.status = gap <= Math.max(AGREE_USD, base * AGREE_PCT) ? "agree" : apart && gap <= base * drift ? "timing" : "differs";
  } else if (haveV) {
    out.lead = "vista";
    out.status = tagged.plaid ? "plaid-missing" : "vista-only";
    out.why = tagged.plaid ? (plaid ? "Plaid has no balance for it" : "Plaid no longer lists the tagged account") : null;
  } else if (haveP) {
    out.lead = "plaid";
    out.status = tagged.vista ? "vista-missing" : "plaid-only";
    out.why = tagged.vista ? "VistaBalancer no longer lists the tagged account" : null;
  } else {
    out.status = tagged.vista || tagged.plaid ? "both-missing" : "none";
    out.why = out.status === "both-missing" ? "neither feed lists the tagged account; showing the last value saved" : null;
  }
  if (out.lead === "vista") { out.value = vv; out.asOf = vDate; }
  if (out.lead === "plaid") { out.value = pv; out.asOf = pDate; }
  return out;
}

const visible = (bal) => { const hidden = new Set(bal.hidden || []); return Object.entries(bal.rows || {}).filter(([k]) => !hidden.has(k)); };
const isInvest = (a) => a && (a.type === "investment" || a.type === "brokerage");
// One clear candidate, or none: a guess between two accounts with the same last four is no help.
const only = (list) => (list.length === 1 ? list[0] : null);
const nearest = (list, value) => (list.length <= 1 || value == null ? only(list) : (() => {
  const s = list.filter((a) => num(a.current ?? a.value) !== null).sort((a, b) => Math.abs((a.current ?? a.value) - value) - Math.abs((b.current ?? b.value) - value));
  // Same last four at two places: take the one whose value is close, when exactly one is.
  const close = s.filter((a) => Math.abs((a.current ?? a.value) - value) <= Math.max(AGREE_USD, Math.abs(value) * DRIFT_PCT_CAP));
  return only(close);
})());

// Everything the Overview needs about the pairs: what each two-feed row says, which single-feed rows have an
// obvious partner in the other feed, and which account looks to be on the sheet twice.
//   pairs:    { rowKey: pairRow(...) } for every asset added on the Overview that carries a tag
//   suggest:  [{ key, add: "plaid" | "vista", id }] a partner found by the account's last four digits
//   doubles:  [{ key, other, mask }] two visible rows that look like one account
//   readyHint:{ plaid: { plaidAccountId: rowKey }, vista: { vistaAccountId: rowKey } } an account waiting to be
//             added that is already on the sheet through the other feed
export function pairAll({ bal, plaidAccounts = [], vistaAccounts = [], items = [], vistaError = null, portfolioAccountId = null, portfolioVisible = false }) {
  const pById = Object.fromEntries(plaidAccounts.map((a) => [a.id, a])), vById = Object.fromEntries(vistaAccounts.map((a) => [a.id, a]));
  const itemById = Object.fromEntries(items.map((i) => [i.itemId, i]));
  const rows = visible(bal);
  const usedP = new Set(rows.map(([, r]) => r.plaidAccountId).filter(Boolean)), usedV = new Set(rows.map(([, r]) => r.vistaAccountId).filter(Boolean));
  if (portfolioVisible && portfolioAccountId) usedP.add(portfolioAccountId);
  const dismissed = new Set(bal.dismissed || []);
  const pairs = {}, suggest = [], doubles = [], readyHint = { plaid: {}, vista: {} };
  for (const [k, r] of rows) {
    if (!k.startsWith("m:") || r.side !== "asset" || !(r.vistaAccountId || r.plaidAccountId)) continue;
    const pa = r.plaidAccountId ? pById[r.plaidAccountId] || null : null, va = r.vistaAccountId ? vById[r.vistaAccountId] || null : null;
    const p = pairRow(r, { plaid: pa, vista: va, item: pa ? itemById[pa.itemId] || null : null, vistaError });
    p.isPortfolio = !!(pa && portfolioAccountId && pa.id === portfolioAccountId);
    pairs[k] = p;
    if (va && !r.plaidAccountId) {
      const cands = plaidAccounts.filter((a) => isInvest(a) && sameMask(a.mask, va.mask));
      const free = nearest(cands.filter((a) => !usedP.has(a.id)), va.value);
      if (free) { suggest.push({ key: k, add: "plaid", id: free.id }); if (!dismissed.has(free.id)) readyHint.plaid[free.id] = k; }
      // The same account already counted on another row (the Schwab account row, an Inputs account, a Plaid row).
      const taken = nearest(cands.filter((a) => usedP.has(a.id)), va.value);
      if (!free && taken) {
        const other = portfolioVisible && taken.id === portfolioAccountId ? "sys:portfolio" : (rows.find(([k2, r2]) => k2 !== k && r2.plaidAccountId === taken.id) || [])[0];
        if (other) doubles.push({ key: k, other, mask: va.mask });
      }
    }
    if (pa && !r.vistaAccountId && isInvest(pa)) {
      const free = nearest(vistaAccounts.filter((a) => sameMask(a.mask, pa.mask) && !usedV.has(a.id)), pa.current);
      if (free) { suggest.push({ key: k, add: "vista", id: free.id }); readyHint.vista[free.id] = k; }
    }
  }
  return { pairs, suggest, doubles, readyHint };
}
