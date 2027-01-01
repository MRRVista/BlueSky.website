// Shared assumptions edited on the Inputs page: tax profile and parameter overrides, accounts held
// outside the main Schwab account (e.g. the IRA), and per-property operating, depreciation and
// interest-tracing detail. Building values and mortgages stay in data/properties.json and loans in
// data/loans.json, so every tab keeps reading one source; the Inputs page edits those through their APIs.

import { isoToday } from "./dates.js";
import { SCHEDULE_METHODS } from "../public/taxcore.js";

export const INPUTS_PATH = "data/inputs.json";
const num = (v) => (v === "" || v == null ? null : Number.isFinite(Number(v)) ? Number(v) : null);
const str = (v, n = 200) => (v == null ? null : String(v).slice(0, n).trim() || null);
const isoDate = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || "")) ? String(v) : null);
const id = () => Math.random().toString(36).slice(2, 10);

export const DEFAULT_TAX = {
  year: 2026, filingStatus: "single", birthYear: null,
  otherOrdinaryIncome: 0, otherQualifiedDividends: 0, otherNetCapitalGain: 0, otherItemized: 0, otherStateLocalTax: 0,
  cashDivQualifiedPct: 0, rocPct: 0,
  iraDistributions: 0,
  stLossCarryforward: 0, ltLossCarryforward: 0, investmentInterestCarryforward: 0, passiveLossCarryforward: 0, qbiLossCarryforward: 0, nolCarryforward: 0,
  reps: false, activeParticipation: true, rentalQbi: false,
  niit: true, deductMarginInterest: true,
  // Quick marginal rates used by the Schwab Accounts, Income and Cash Flow tabs.
  marginalOrdinary: 37, marginalQualified: 20, stateRate: 4.95,
};

export const DEFAULT_PROPERTY = {
  rentRoll: [], vacancyPct: 5, rentGrowthPct: 3,
  expenses: { propertyTax: 0, insurance: 0, repairs: 0, utilities: 0, managementPct: 0, reserves: 0, other: 0 },
  expenseGrowthPct: 3, propertyTaxGrowthPct: 3,
  depreciation: { costBasis: null, landPct: 20, placedInService: null, life: 27.5, priorDepreciation: 0,
    schedule: [], land: null, // the filed depreciation schedule, one row per asset; when present it replaces the cost basis split and the cost segregation study
    costSeg: { done: false, year: null, pct5: 0, pct7: 0, pct15: 0, bonusPct: 100 } },
  interestInvestmentPct: 0, // share of the mortgage traced to investments (refinance cash-out)
  home: { deductFrom: null }, // a primary home: the date Jen's share of interest and property tax starts
  sale: { price: null, sellingCostPct: 5, exchange1031: false },
};

export function defaultInputs() {
  return {
    version: 0, seeded: false, log: [],
    tax: { ...DEFAULT_TAX },
    params: {},
    accounts: [],
    properties: {},
  };
}

// The type picked on the Overview decides it: a primary home has no rent, operating expenses or depreciation.
export const isHome = (p) => !!(p && p.profile && p.profile.useType === "home");

/* ---------- cleaning ---------- */
export const SCHEDULE_LIVES = [5, 7, 15, 27.5, 39];
function cleanSchedule(list) {
  return (Array.isArray(list) ? list : []).slice(0, 60).map((a) => (a.improvement ? {
    // Interior work on a commercial building: 15 years, straight-line, mid-quarter when it's ready in the last quarter.
    label: str(a.label, 80) || "Tenant improvements", cost: num(a.cost) ?? 0, life: 15, placedInService: isoDate(a.placedInService),
    bonusPct: Math.min(Math.max(num(a.bonusPct) ?? 100, 0), 100), estimated: !!a.estimated, improvement: true,
    method: +(isoDate(a.placedInService) || "").slice(5, 7) >= 10 ? "mqsl" : "hysl",
  } : {
    label: str(a.label, 80) || "", cost: num(a.cost) ?? 0, life: SCHEDULE_LIVES.includes(Number(a.life)) ? Number(a.life) : 39,
    placedInService: isoDate(a.placedInService), bonusPct: Math.min(Math.max(num(a.bonusPct) ?? 0, 0), 100), estimated: !!a.estimated,
    method: Number(a.life) < 27.5 && SCHEDULE_METHODS.includes(a.method) ? a.method : "",
  })).filter((a) => a.cost > 0);
}
const cleanNumObj = (src = {}, def) => Object.fromEntries(Object.keys(def).map((k) => [k, num(src[k]) ?? def[k]]));

export function cleanTax(t = {}) {
  const o = { ...DEFAULT_TAX };
  for (const [k, v] of Object.entries(DEFAULT_TAX)) {
    if (!(k in t)) continue;
    if (typeof v === "boolean") o[k] = !!t[k];
    else if (k === "filingStatus") o[k] = ["single", "mfj"].includes(t[k]) ? t[k] : "single";
    else o[k] = num(t[k]) ?? (v === null ? null : 0);
  }
  if (o.birthYear != null && !(o.birthYear > 1900 && o.birthYear < 2020)) o.birthYear = null;
  for (const k of ["cashDivQualifiedPct", "rocPct"]) o[k] = Math.min(Math.max(o[k] || 0, 0), 100);
  return o;
}

export function cleanAccount(a = {}) {
  const name = str(a.name, 80);
  if (!name) throw new Error("Name each account.");
  return {
    id: /^[a-z0-9]{6,20}$/.test(a.id || "") ? a.id : id(),
    name, institution: str(a.institution, 60) || "Schwab",
    type: ["ira", "roth", "taxable", "bank", "other"].includes(a.type) ? a.type : "taxable",
    owner: str(a.owner, 60), last4: str(a.last4, 8),
    value: num(a.value) ?? 0, asOf: isoDate(a.asOf), source: a.source === "plaid" ? "plaid" : "manual",
    plaidAccountId: str(a.plaidAccountId, 80), notes: str(a.notes, 500),
  };
}

export function cleanProperty(p = {}) {
  const d = DEFAULT_PROPERTY;
  const rr = (Array.isArray(p.rentRoll) ? p.rentRoll : []).slice(0, 500).map((r) => ({
    id: /^[a-z0-9]{6,20}$/.test(r.id || "") ? r.id : id(),
    unit: str(r.unit, 40) || "", tenant: str(r.tenant, 80), rent: num(r.rent) ?? 0, sqft: num(r.sqft),
    leaseEnd: isoDate(r.leaseEnd), increasePct: num(r.increasePct), vacant: !!r.vacant,
  }));
  const dep = p.depreciation || {}, cs = dep.costSeg || {};
  return {
    rentRoll: rr,
    vacancyPct: num(p.vacancyPct) ?? d.vacancyPct, rentGrowthPct: num(p.rentGrowthPct) ?? d.rentGrowthPct,
    expenses: cleanNumObj(p.expenses, d.expenses),
    expenseGrowthPct: num(p.expenseGrowthPct) ?? d.expenseGrowthPct, propertyTaxGrowthPct: num(p.propertyTaxGrowthPct) ?? d.propertyTaxGrowthPct,
    depreciation: {
      costBasis: num(dep.costBasis), landPct: num(dep.landPct) ?? 20, placedInService: isoDate(dep.placedInService),
      life: [27.5, 39].includes(Number(dep.life)) ? Number(dep.life) : 27.5, priorDepreciation: num(dep.priorDepreciation) ?? 0,
      schedule: cleanSchedule(dep.schedule), land: num(dep.land),
      costSeg: { done: !!cs.done, year: num(cs.year), pct5: num(cs.pct5) ?? 0, pct7: num(cs.pct7) ?? 0, pct15: num(cs.pct15) ?? 0, bonusPct: num(cs.bonusPct) ?? 100 },
    },
    interestInvestmentPct: Math.min(Math.max(num(p.interestInvestmentPct) ?? 0, 0), 100),
    home: { deductFrom: isoDate((p.home || {}).deductFrom) },
    sale: { price: num((p.sale || {}).price), sellingCostPct: num((p.sale || {}).sellingCostPct) ?? 5, exchange1031: !!(p.sale || {}).exchange1031 },
  };
}

// A building's detail with anything never entered here taken from its own record, so opening or saving this page can't reset it.
export const lifeOf = (b = {}) => (b.propertyType === "commercial" || b.propertyType === "mixed" ? 39 : 27.5);
export function propertyDefaults(pi, p = {}) {
  const b = p.building || {}, dep = (pi && pi.depreciation) || {}, has = (v) => v != null && v !== "";
  const basis = b.purchasePrice > 0 ? b.purchasePrice + (b.improvements || 0) : null;
  return cleanProperty({ ...(pi || {}), vacancyPct: pi && has(pi.vacancyPct) ? pi.vacancyPct : b.vacancyPct ?? undefined,
    depreciation: { ...dep, costBasis: has(dep.costBasis) ? dep.costBasis : basis, landPct: has(dep.landPct) ? dep.landPct : b.landPct,
      placedInService: dep.placedInService || b.placedInService || b.purchaseDate, life: has(dep.life) ? dep.life : lifeOf(b) } });
}

// The archived record of the same building ("5100 Main" for "Main"), by the first word of the name.
const nameWord = (n) => String(n || "").toLowerCase().split(/[^a-z]+/).filter((w) => w.length >= 3 && !["street", "the", "ave", "avenue", "road"].includes(w))[0] || "";
export const earlierRecord = (props, id, test = () => true) => (props.order || Object.keys(props.properties)).find((x) => x !== id && props.properties[x] && props.properties[x].status === "archived"
  && nameWord(props.properties[id].name) && nameWord(props.properties[x].name) === nameWord(props.properties[id].name) && test(x)) || null;
// Copies the traced share of mortgage interest from the earlier record to a building that has none of its own.
export function carryInterestShare(inputs, props) {
  const out = [], share = (id) => ((inputs.properties || {})[id] || {}).interestInvestmentPct || 0;
  for (const [id, p] of Object.entries(props.properties || {})) {
    if (p.status !== "active" || share(id) > 0) continue;
    const old = earlierRecord(props, id, (x) => share(x) > 0);
    if (!old) continue;
    inputs.properties[id] = { ...propertyDefaults(inputs.properties[id], p), interestInvestmentPct: share(old) };
    out.push(`${p.name}: ${share(old)}% of mortgage interest traced to investments, carried over from the ${props.properties[old].name} record`);
  }
  return out;
}

// Saves one building's detail and keeps its record (read by the Overview, Cash Flow and Properties) in step.
export function applyProperty(inputs, props, pid, data) {
  const p = props.properties[pid], pi = propertyDefaults(data, p), bl = { ...(p.building || {}) }, dep = pi.depreciation, ru = rollup(pi);
  inputs.properties[pid] = pi;
  if (isHome(p)) {
    bl.homeCosts = Math.round((pi.expenses.propertyTax || 0) + (pi.expenses.insurance || 0)); // paid from personal cash, not a building's operating expenses
    if (dep.costBasis && !(bl.purchasePrice > 0)) bl.purchasePrice = dep.costBasis;
  } else {
    if (ru.grossRent != null) bl.grossRent = ru.grossRent;
    if (ru.opexAnnual != null) bl.opexAnnual = Math.round(ru.opexAnnual);
    bl.vacancyPct = pi.vacancyPct;
    bl.landPct = dep.landPct;
    if (dep.placedInService) bl.placedInService = dep.placedInService;
    if (dep.costBasis && !(bl.purchasePrice > 0)) bl.purchasePrice = dep.costBasis;
    if (lifeOf(bl) !== dep.life) bl.propertyType = dep.life === 39 ? "commercial" : "residential"; // "mixed" is 39 years too: keep it
    if (dep.schedule.length) bl.depSchedule = dep.schedule; else delete bl.depSchedule;
  }
  p.building = bl;
  return pi;
}

// A prepared file of tax details for buildings already on file (Upload page). Only what the file names changes.
const merge = (a, b) => { const o = { ...(a || {}) }; for (const [k, v] of Object.entries(b || {})) o[k] = v && typeof v === "object" && !Array.isArray(v) ? merge(o[k], v) : v; return o; };
export function importTaxDetails(inputs, props, file, who, at) {
  const list = Object.entries((file && file.properties) || {}).slice(0, 50), done = [];
  if (!list.length && !(file && file.tax)) throw new Error("This file has no building tax details in it.");
  for (const [pid] of list) if (!Object.hasOwn(props.properties, pid) || props.properties[pid].status !== "active") throw new Error(`The file names a building that isn't on the site (${str(pid, 60)}). Nothing was saved.`);
  for (const [pid, x] of list) {
    const p = props.properties[pid];
    if (x.primaryHome) p.profile = { ...(p.profile || {}), useType: "home" };
    const pi = applyProperty(inputs, props, pid, merge(propertyDefaults(inputs.properties[pid], p), x.inputs));
    if (Number(x.purchasePrice) > 0) p.building.purchasePrice = Number(x.purchasePrice);
    if (isoDate(x.purchaseDate)) p.building.purchaseDate = x.purchaseDate;
    const change = `${x.primaryHome ? "marked as the primary home; " : ""}${pi.depreciation.costBasis ? `cost basis $${Math.round(pi.depreciation.costBasis).toLocaleString("en-US")}` : "no cost basis"}${pi.depreciation.schedule.length && !isHome(p) ? `, ${pi.depreciation.schedule.length}-line depreciation schedule` : ""}`;
    p.building.updatedBy = who; p.building.updatedAt = at;
    p.log = [{ at, by: who, change: `Tax details from a file: ${change}` }].concat(p.log || []).slice(0, 300);
    done.push(`${p.name}: ${change}`);
  }
  if (file.tax) { inputs.tax = cleanTax({ ...inputs.tax, ...file.tax }); done.push(`tax profile: ${Object.keys(file.tax).filter((k) => k in DEFAULT_TAX).join(", ")}`); }
  return done;
}

// Parameter overrides: only numbers and bracket arrays of [threshold, rate].
export function cleanParams(p = {}, depth = 0) {
  if (depth > 4 || !p || typeof p !== "object") return {};
  const o = {};
  for (const [k, v] of Object.entries(p).slice(0, 80)) {
    if (!/^[a-zA-Z0-9]{1,40}$/.test(k)) continue;
    if (Array.isArray(v)) {
      const rows = v.slice(0, 20).map((r) => (Array.isArray(r) ? r.slice(0, 2).map(num) : num(r)));
      if (rows.every((r) => (Array.isArray(r) ? r.every((x) => x != null) : r != null))) o[k] = rows;
    } else if (typeof v === "object" && v) o[k] = cleanParams(v, depth + 1);
    else if (typeof v === "boolean") o[k] = v;
    else if (num(v) != null) o[k] = num(v);
  }
  return o;
}

/* ---------- property roll-ups (written back to the building record so every tab agrees) ---------- */
export function rollup(pi) {
  const units = pi.rentRoll || [];
  const grossRent = units.reduce((a, u) => a + (u.vacant ? 0 : (u.rent || 0) * 12), 0) || null;
  const e = pi.expenses || {};
  const fixed = (e.propertyTax || 0) + (e.insurance || 0) + (e.repairs || 0) + (e.utilities || 0) + (e.reserves || 0) + (e.other || 0);
  const egi = (grossRent || 0) * (1 - (pi.vacancyPct || 0) / 100);
  const opex = fixed + egi * (e.managementPct || 0) / 100;
  return { grossRent, opexAnnual: opex || null, noi: grossRent ? egi - opex : null, egi };
}

/* ---------- first-run seeds requested 10/7/2026 (placeholders until real terms are on file) ---------- */
export const SEEDS = {
  values: { "5100-main": 8000000, "333-chestnut": 18000000 },
  loans: { "5100-main": 5000000, "333-chestnut": 4500000 },
  rate: 6, amortYears: 30,
  ira: { name: "Jen Lambert Schwab IRA", institution: "Schwab", type: "ira", owner: "Jen Lambert", value: 250000 },
  interestInvestmentPct: { "5100-main": 30.2 }, // $1,509,969 of refinance cash-out ÷ $5,000,000 loan
};

// Applies seeds to properties.json (values, mortgages, Chestnut switched on) without touching anything already entered.
export function applySeeds(inputs, props, loanStore, who, at) {
  const changes = [];
  const loans = (loanStore && loanStore.loans) || [];
  for (const [pid, value] of Object.entries(SEEDS.values)) {
    const p = props && props.properties[pid];
    if (!p) continue;
    if (p.status !== "active") { p.status = "active"; changes.push(`${p.name} switched on`); }
    p.building = p.building || {};
    if (!(p.building.currentValue > 0)) {
      p.building.currentValue = value;
      p.building.valueAsOf = isoToday(at);
      if (!(p.building.capRate > 0) || !p.building.valuationMethod) p.building.valuationMethod = "entered";
      changes.push(`${p.name} value set to $${value.toLocaleString("en-US")}`);
    }
    const adminLoan = loans.some((l) => (l.status || "open") === "open" && l.secures === pid);
    if (!p.mortgage && !adminLoan) {
      const loanDate = pid === "5100-main" ? "2026-03-02" : "2025-11-01"; // Chestnut date unknown: a full year of payments in 2026
      const [y, mo] = loanDate.split("-").map(Number);
      p.mortgage = { amount: SEEDS.loans[pid], rate: SEEDS.rate, amortYears: SEEDS.amortYears, termYears: null, paymentOverride: null, lender: null,
        loanDate, firstPaymentDate: new Date(Date.UTC(y, mo + 1, 1)).toISOString().slice(0, 10),
        notes: "PLACEHOLDER (10/7/2026): replace with the actual loan terms.", placeholder: true, updatedBy: who, updatedAt: at };
      changes.push(`${p.name} placeholder mortgage $${SEEDS.loans[pid].toLocaleString("en-US")} at ${SEEDS.rate}%, ${SEEDS.amortYears} years`);
    }
    p.log = changes.filter((c) => c.startsWith(p.name)).map((change) => ({ at, by: who, change: `${change} (Inputs seed)` })).concat(p.log || []).slice(0, 300);
    inputs.properties[pid] = cleanProperty({ ...(inputs.properties[pid] || {}), interestInvestmentPct: (inputs.properties[pid] || {}).interestInvestmentPct ?? SEEDS.interestInvestmentPct[pid] ?? 0,
      depreciation: { ...((inputs.properties[pid] || {}).depreciation || {}), costBasis: ((inputs.properties[pid] || {}).depreciation || {}).costBasis ?? value } });
  }
  if (!inputs.accounts.some((a) => a.type === "ira")) {
    inputs.accounts.push(cleanAccount({ ...SEEDS.ira, asOf: isoToday(at) }));
    changes.push("Added Jen Lambert Schwab IRA, $250,000");
  }
  inputs.seeded = true;
  return changes;
}
