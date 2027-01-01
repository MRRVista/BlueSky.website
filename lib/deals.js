// Planned deals: a refinance, a purchase or a project that hasn't happened yet. Nothing here touches today's balance
// sheet or any property until the deal is marked closed. Percents are percents (6.9 = 6.9%); dates are YYYY-MM-DD.
// This file cleans what the Planned Deals tab saves and turns a closed deal into real rows; the forecast math is in
// public/deals.js.
import { newId } from "./docs.js";
import { PROPERTY_TYPES } from "./acctypes.js";

export const DEALS_PATH = "data/deals.json";
export const defaultDeals = () => ({ version: 0, deals: [], trash: [], log: [] });

const num = (v) => (v === "" || v == null ? null : Number.isFinite(Number(v)) ? Number(v) : null);
const str = (v, n = 200) => (v == null ? null : String(v).slice(0, n).trim() || null);
export const isoDate = (v) => {
  const s = String(v || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const d = new Date(s + "T00:00:00Z");
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === s ? s : null;
};
const ID = /^[a-zA-Z0-9_-]{4,60}$/;

// [min, max] for every number a deal can hold.
const M = [0, 1e9], P = [0, 100], R = [0, 30], Y = [0, 50];
const NUMS = {
  refi: { amount: M, rate: R, amortYears: Y, termYears: Y, lenderFeePct: P, brokerFeePct: P, otherCosts: M, payoff: M, minDscr: [0, 10], noi: M },
  purchase: { price: M, closingPct: P, squareFeet: M, altSquareFeet: M, occupiedPct: P, newRentPsf: [0, 1000], newOccupancyPct: P, reservePct: P, capRate: R, targetProfitPct: P, rentGrowth: [-20, 20], expenseGrowth: [-20, 20],
    suitePsf: [0, 10000], exterior: M, leasing: M, fixupRate: R, fixupAmortYears: Y, landPct: [0, 99] },
  project: { cost: M, extraCost: M, discountRate: [0, 50], priceGrowth: [-20, 20], energyGrowth: [-20, 20], downPct: P, rate: R, termYears: Y, units: [0, 1000], usePerDay: M, useGrowth: [-50, 100], price: [0, 100], energyCost: [0, 100], serviceFee: [0, 100], serviceGrowth: [-20, 50], serviceMin: M, otherOpex: M },
};
const TEXT = { refi: { lender: 160 }, purchase: { address: 300, title: 200 }, project: {} };
const DATES = { refi: ["firstPayment"], purchase: [], project: [] };

const roll = (a) => (Array.isArray(a) ? a : []).slice(0, 200).map((r) => ({ suite: str(r.suite, 40), tenant: str(r.tenant, 160), use: str(r.use, 60), monthly: num(r.monthly), status: ["paying", "unmatched", "vacant"].includes(r.status) ? r.status : "paying", leaseEnd: isoDate(r.leaseEnd), notes: str(r.notes, 300) })).filter((r) => r.suite || r.tenant || r.monthly);
const expenses = (a) => (Array.isArray(a) ? a : []).slice(0, 60).map((r) => ({ label: str(r.label, 120), amount: num(r.amount) || 0, paidBack: r.paidBack === true })).filter((r) => r.label || r.amount);
const openItems = (a) => (Array.isArray(a) ? a : []).slice(0, 200).map((r) => ({ text: str(r.text, 400), who: str(r.who, 120), done: r.done === true, notes: str(r.notes, 400) })).filter((r) => r.text);

// A project's other levels of use to compare, and what nearby competitors charge.
const useCases = (a) => (Array.isArray(a) ? a : []).slice(0, 10).map((r) => ({ label: str(r.label, 80), usePerDay: num(r.usePerDay), notes: str(r.notes, 300) })).filter((r) => r.usePerDay > 0);
const nearby = (a) => (Array.isArray(a) ? a : []).slice(0, 40).map((r) => ({ name: str(r.name, 120), miles: num(r.miles), stalls: num(r.stalls), price: num(r.price), maxKw: num(r.maxKw), notes: str(r.notes, 200) })).filter((r) => r.name);

// Facts about a building that have no field of their own (parking, easements, equipment), grouped for its tab.
export const cleanFacts = (a) => (Array.isArray(a) ? a : []).slice(0, 200).map((r) => ({ group: str(r.group, 80), label: str(r.label, 160), value: str(r.value, 600), notes: str(r.notes, 600) })).filter((r) => r.label || r.value);

export function cleanDeal(d = {}, prev = null) {
  const kind = prev ? prev.kind : d.kind;
  if (!NUMS[kind]) throw new Error("Pick what kind of deal this is.");
  const o = { id: prev ? prev.id : newId(), kind, status: "planned", name: str(d.name, 120), on: d.on !== false, closeDate: isoDate(d.closeDate), notes: str(d.notes, 4000), openItems: openItems(d.openItems), facts: cleanFacts(d.facts) };
  if (!o.name) throw new Error("Name the deal.");
  if (!o.closeDate) throw new Error("Enter the expected closing date.");
  for (const [k, [lo, hi]] of Object.entries(NUMS[kind])) {
    o[k] = num(d[k]);
    if (o[k] != null && !(o[k] >= lo && o[k] <= hi)) throw new Error(`"${k}" is outside the range the site accepts (${lo} to ${hi}).`);
  }
  for (const [k, n] of Object.entries(TEXT[kind])) o[k] = str(d[k], n);
  for (const k of DATES[kind]) o[k] = isoDate(d[k]);
  if (kind === "refi") {
    if (!(o.amount > 0)) throw new Error("Enter the new loan amount.");
    if (!(o.rate >= 0) || o.rate == null) throw new Error("Enter the interest rate as a percent, e.g. 6.9.");
    if (!(o.amortYears > 0)) throw new Error("Enter the amortization in years.");
    if (o.termYears != null && !(o.termYears > 0 && o.termYears <= o.amortYears)) throw new Error("The term must be between 0 and the amortization.");
    if (o.firstPayment && o.firstPayment < o.closeDate) throw new Error("The first payment can't be before closing.");
    o.assetKey = str(d.assetKey, 80);
    o.payoffKeys = [...new Set((Array.isArray(d.payoffKeys) ? d.payoffKeys : []).map((k) => String(k).slice(0, 80)))].slice(0, 10);
  }
  if (kind === "purchase") {
    if (!(o.price > 0)) throw new Error("Enter the purchase price.");
    o.propertyType = PROPERTY_TYPES.has(d.propertyType) ? d.propertyType : "reoffice";
    o.rentRoll = roll(d.rentRoll); o.expenses = expenses(d.expenses);
    o.schedule = (Array.isArray(d.schedule) ? d.schedule : []).slice(0, 10).map((x) => Math.min(Math.max(num(x) || 0, 0), 100));
    if (o.schedule.reduce((a, x) => a + x, 0) > 100.01) throw new Error("The fix-up schedule adds to more than 100% of the building.");
    o.fixupPaidWith = d.fixupPaidWith === "loan" ? "loan" : "cash";
    if (o.fixupPaidWith === "loan" && !(o.fixupAmortYears > 0)) throw new Error("Enter the fix-up loan's amortization in years.");
  }
  if (kind === "project") {
    if (!(o.cost > 0)) throw new Error("Enter what the project costs.");
    o.useCases = useCases(d.useCases); o.nearby = nearby(d.nearby);
    if ((o.downPct ?? 100) < 100 && !(o.termYears > 0)) throw new Error("Enter the project loan's term in years.");
    o.assetKey = str(d.assetKey, 80);
  }
  return o;
}

// Adds what a prepared file knows to a deal already here. Anything entered stays: only blank fields are filled, and rows
// are added only when the same one isn't there. `corrections` ({ field: { from, to } }) change a field only while it still
// holds the `from` value. Returns null when there is nothing to add.
export function enrichDeal(cur, raw = {}, corrections = null) {
  if (cur.status === "closed" || (raw.kind && raw.kind !== cur.kind)) return null;
  const next = JSON.parse(JSON.stringify(cur)), skip = new Set(["id", "kind", "status", "name", "on", "openItems", "facts"]);
  const blank = (v) => v == null || v === "" || (Array.isArray(v) && !v.length);
  for (const [k, v] of Object.entries(raw)) if (!skip.has(k) && blank(next[k]) && !blank(v)) next[k] = v;
  const add = (k, id) => { const seen = new Set((cur[k] || []).map(id)); next[k] = (cur[k] || []).concat((Array.isArray(raw[k]) ? raw[k] : []).filter((r) => r && !seen.has(id(r)))); };
  add("facts", (f) => `${f.group}|${f.label}`); add("openItems", (x) => String(x.text));
  for (const [k, c] of Object.entries(corrections || {})) if (Object.hasOwn(NUMS[cur.kind], k) && c && num(cur[k]) === num(c.from)) next[k] = c.to;
  const d = cleanDeal(next, cur), before = cleanDeal(cur, cur);
  if (JSON.stringify(d) === JSON.stringify(before)) return null;
  return Object.assign(d, { createdAt: cur.createdAt, createdBy: cur.createdBy });
}

// What changed between two versions, for the deal's history.
export function describeChange(a, b) {
  const out = [];
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (["id", "kind", "status", "createdAt", "createdBy", "updatedAt", "updatedBy"].includes(k)) continue;
    if (JSON.stringify(a[k] ?? null) === JSON.stringify(b[k] ?? null)) continue;
    const show = (v) => (v == null || v === "" ? "blank" : typeof v === "object" ? null : typeof v === "string" && v.length > 60 ? null : String(v));
    const x = show(a[k]), y = show(b[k]);
    out.push(x != null && y != null ? `${k} ${x} → ${y}` : `${k} edited`);
  }
  return out.join("; ").slice(0, 800);
}

const slug = (s) => String(s || "property").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "property";
const round2 = (n) => Math.round(n * 100) / 100;
export const rentInPlace = (d) => (d.rentRoll || []).filter((r) => r.status === "paying").reduce((a, r) => a + (r.monthly || 0) * 12, 0);
const usd = (n) => "$" + Math.round(n).toLocaleString("en-US");

// Marks a deal closed with its final figures and makes it real. Changes `bal`, `props` and `loans` in place and says
// which of them changed; throws (having changed nothing that is saved) when something doesn't line up.
export function closeDeal(deal, f, { bal, props, loans, who, at, today }) {
  if (deal.status === "closed") throw new Error("This deal is already closed.");
  const closeDate = isoDate(f.closeDate);
  if (!closeDate) throw new Error("Enter the actual closing date.");
  if (closeDate > today) throw new Error("The closing date is in the future. Mark it closed once it has closed.");
  const dirty = { bal: false, props: false, loans: false };
  bal.rows = bal.rows || {}; bal.hidden = bal.hidden || []; bal.order = bal.order || { asset: [], liability: [] };
  const log = (change) => { bal.log = [{ at, by: who, change }].concat(bal.log || []).slice(0, 300); };
  const pick = (k) => { const v = num(f[k]); return v == null ? deal[k] : v; };
  const final = { closeDate };

  if (deal.kind === "refi") {
    const amount = pick("amount"), rate = pick("rate"), payoff = num(f.payoff), costs = num(f.costs);
    if (!(amount > 0)) throw new Error("Enter the final loan amount.");
    if (!(rate >= 0 && rate < 30)) throw new Error("Enter the final interest rate as a percent.");
    if (payoff == null || payoff < 0) throw new Error("Enter the amount that paid off the old loan.");
    if (costs == null || costs < 0) throw new Error("Enter the total fees and closing costs.");
    const cash = round2(amount - payoff - costs);
    const pid = String(deal.assetKey || "").startsWith("sys:prop:") ? deal.assetKey.slice(9) : null;
    const p = pid && props && props.properties[pid];
    if (!p || p.status !== "active") throw new Error("Pick which building this loan is on (edit the deal), then close it.");
    const own = `sys:pm:${pid}`;
    // Terms on the building's page for a balance sheet loan being paid off (public/bsheet.js shows the two as one) go with it.
    const same = deal.payoffKeys.some((k) => k.startsWith("m:") && (bal.rows[k] || {}).linkedTo === `sys:prop:${pid}`);
    if (p.mortgage && !same && !deal.payoffKeys.includes(own)) throw new Error(`${p.name} already has a mortgage on its page that this deal doesn't pay off. Add it to the loans being paid off, or remove it first.`);
    for (const l of (loans && loans.loans) || []) {
      if ((l.status || "open") !== "open") continue;
      if (deal.payoffKeys.includes(`sys:loan:${l.id}`)) { l.status = "closed"; l.closedDate = closeDate; l.closeNote = `Paid off by ${deal.name}`; l.history = (l.history || []).concat([{ at, by: who, change: `Paid off by ${deal.name}` }]).slice(-100); dirty.loans = true; }
      else if (l.secures === pid && l.kind !== "margin") throw new Error(`An Admin loan ("${l.name}") is still tied to ${p.name}. Add it to the loans being paid off first.`);
    }
    const firstPayment = isoDate(f.firstPayment) || deal.firstPayment;
    if (firstPayment && firstPayment < closeDate) throw new Error("The first payment can't be before closing.");
    p.mortgage = { amount, rate, amortYears: pick("amortYears"), termYears: pick("termYears"), paymentOverride: null, lender: str(f.lender, 200) || deal.lender, loanDate: closeDate, firstPaymentDate: firstPayment || null, notes: `From the planned deal "${deal.name}".` };
    if (!p.mortgage.firstPaymentDate) { const [y, m] = closeDate.split("-").map(Number); p.mortgage.firstPaymentDate = new Date(Date.UTC(y, m + 1, 1)).toISOString().slice(0, 10); }
    p.log = [{ at, by: who, change: `Refinanced: ${usd(amount)} at ${rate}% (${deal.name})` }].concat(p.log || []).slice(0, 300);
    dirty.props = true;
    // The old loan leaves the sheet but is kept, so it can be restored. The new loan shows as the building's own mortgage row.
    bal.hidden = [...new Set(bal.hidden.concat(deal.payoffKeys.filter((k) => k !== own && !k.startsWith("sys:loan:"))))].filter((k) => k !== own);
    if (bal.rows[own]) { delete bal.rows[own].plaidAccountId; delete bal.rows[own].autoMatched; }
    if (cash > 0 && f.cashTo === "row") {
      const key = `m:${newId()}`;
      bal.rows[key] = { key, side: "asset", type: "checking", name: `Cash from ${deal.name}`.slice(0, 120), source: "manual", plaidAccountId: null, vistaAccountId: null, value: cash, asOf: closeDate, linkedTo: null, rate: null, notes: "Added when the refinance closed. Tag it to the bank account once that is connected.", createdBy: who, createdAt: at };
      bal.order.asset = (bal.order.asset || []).concat([key]);
      final.cashKey = key;
    }
    dirty.bal = true;
    Object.assign(final, { amount, rate, payoff, costs, cash });
    log(`${deal.name} closed ${closeDate}: ${usd(amount)} at ${rate}%, ${usd(cash)} cash out`);
  } else if (deal.kind === "purchase") {
    const price = pick("price"), costs = num(f.costs);
    if (!(price > 0)) throw new Error("Enter the final price.");
    if (costs == null || costs < 0) throw new Error("Enter the closing costs.");
    if (!props) throw new Error("Properties aren't set up yet.");
    const paid = round2(price + costs);
    if (f.paidFrom && f.paidFrom !== "existing") {
      const r = bal.rows[f.paidFrom];
      if (!r || r.side !== "asset" || !String(f.paidFrom).startsWith("m:") || r.plaidAccountId || r.vistaAccountId || bal.hidden.includes(f.paidFrom)) throw new Error("The money can only be taken from a row entered by hand. Pick another, or say the account updates by itself.");
      if ((r.value || 0) < paid) throw new Error(`${r.name} holds ${usd(r.value || 0)}, less than the ${usd(paid)} paid.`);
      r.value = round2(r.value - paid); r.asOf = closeDate; r.updatedBy = who; r.updatedAt = at;
    }
    let id = slug(deal.name); while (props.properties[id]) id = `${slug(deal.name)}-${Math.random().toString(36).slice(2, 5)}`;
    const rent = rentInPlace(deal), opex = (deal.expenses || []).reduce((a, e) => a + (e.amount || 0), 0);
    props.properties[id] = { name: deal.name, status: "active", mortgage: null, entries: [], trash: [],
      building: { address: deal.address, purchaseDate: closeDate, purchasePrice: price, currentValue: price, valueAsOf: closeDate, valuationMethod: "entered", propertyType: ["home", "reresi", "strental"].includes(deal.propertyType) ? "residential" : deal.propertyType === "remixed" ? "mixed" : "commercial", squareFeet: deal.squareFeet, landPct: deal.landPct, placedInService: closeDate,
        grossRent: rent || null, vacancyPct: 0, opexAnnual: opex || null, notes: deal.notes },
      log: [{ at, by: who, change: `Bought for ${usd(price)} (planned deal closed)` }], profile: { useType: deal.propertyType, equityInvested: paid }, accounts: [], tenants: [], leases: [], review: [], decided: {}, rules: {} };
    props.order = (props.order || []).concat([id]);
    const key = `sys:prop:${id}`;
    bal.rows[key] = { key };
    bal.order.asset = (bal.order.asset || []).concat([key]);
    dirty.props = dirty.bal = true;
    Object.assign(final, { price, costs, paid, propertyId: id });
    log(`${deal.name} bought ${closeDate} for ${usd(price)}`);
  } else {
    const cost = pick("cost");
    if (!(cost > 0)) throw new Error("Enter the final cost.");
    final.cost = cost;
  }
  return { final, dirty };
}

export const validId = (id) => ID.test(String(id || ""));
