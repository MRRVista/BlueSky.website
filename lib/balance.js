// Balance sheet structure: which rows show on the Overview, in what order, their type, Plaid tag and
// links. Values are worked out in the browser from the same sources every tab uses (positions,
// properties, Admin loans, Inputs accounts) or from Plaid; manual rows carry their own value.
//
// Row keys: "sys:portfolio", "sys:prop:<id>", "sys:loan:<id>", "sys:pm:<propId>" (Properties-tab
// mortgage), "sys:margin" (implied by positions), "sys:acct:<inputsId>", "sys:cash", or "m:<id>"
// (added on the Overview: manual, Plaid, a Vista account read over the VistaBalancer link, or Vista and Plaid together).
import { isoToday } from "./dates.js";
import { TYPES, plaidType, plaidSide, vistaType } from "./acctypes.js";

export const BALANCE_PATH = "data/balance.json";
export const defaultBalance = () => ({ version: 0, rows: {}, order: { asset: [], liability: [] }, hidden: [], dismissed: [], log: [], migrated: false });

const tokens = (name) => String(name || "").toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length >= 3 && !["street", "st", "the", "ave", "road"].includes(t));
const nameHits = (acctName, propName) => { const pt = tokens(propName), an = String(acctName || "").toLowerCase(); return pt.length && pt.every((t) => an.includes(t)); };
const ACCT_TYPE = { ira: "ira", roth: "roth", taxable: "brokerage", bank: "checking", other: "otherasset" };

// Keys of every system row the data supports right now, with defaults.
export function systemRows({ props, loans, inputs, hasPortfolio }) {
  const out = [];
  if (hasPortfolio) out.push({ key: "sys:portfolio", side: "asset", type: "brokerage", name: "Schwab account …965" });
  for (const id of (props && (props.order || Object.keys(props.properties))) || []) {
    const p = props.properties[id];
    if (!p || p.status === "coming-soon") continue;
    out.push({ key: `sys:prop:${id}`, side: "asset", type: (p.profile && p.profile.useType) || "realestate2", name: p.name, archived: p.status === "archived" });
  }
  for (const a of (inputs && inputs.accounts) || []) out.push({ key: `sys:acct:${a.id}`, side: "asset", type: ACCT_TYPE[a.type] || "otherasset", name: a.name, value: a.value, asOf: a.asOf, source: a.source });
  for (const l of ((loans && loans.loans) || []).filter((x) => (x.status || "open") === "open")) {
    out.push({ key: `sys:loan:${l.id}`, side: "liability", type: l.kind === "margin" ? "margin" : l.kind === "line" ? "heloc" : l.secures && l.secures !== "portfolio" && l.secures !== "other" ? "mortgage" : "otherdebt", name: l.name });
  }
  for (const id of (props && Object.keys(props.properties)) || []) {
    const p = props.properties[id];
    if (p && p.mortgage && p.status === "active") out.push({ key: `sys:pm:${id}`, side: "liability", type: "mortgage", name: `${p.name} mortgage` });
  }
  return out;
}

// One-time setup on the first load: tag the accounts Jen already connected, tie loans to what secures them,
// set property types, and tag each property's bank accounts. Every automatic match is marked for review.
export function migrate(bal, { props, loans, inputs, plaidAccounts, hasPortfolio, who, at }) {
  const changes = { loans: false, inputs: false, props: false, notes: [] };
  const taken = new Set();
  const tag = (key, acct, label) => {
    if (!acct || taken.has(acct.id)) return;
    taken.add(acct.id);
    bal.rows[key] = { ...(bal.rows[key] || {}), key, plaidAccountId: acct.id, autoMatched: true };
    changes.notes.push(`${label || key} matched to Plaid ${acct.institution} ${acct.shortName || acct.name} …${acct.mask}`);
  };
  const inv = plaidAccounts.filter((a) => a.type === "investment");
  if (hasPortfolio) tag("sys:portfolio", inv.find((a) => a.mask === "0965"), "Schwab account …965");

  // Inputs accounts (the IRA): keep a correct tag, fix one pointing at the wrong kind of account.
  for (const a of (inputs && inputs.accounts) || []) {
    const cur = plaidAccounts.find((x) => x.id === a.plaidAccountId);
    const wantRet = a.type === "ira" || a.type === "roth";
    let pick = cur;
    if (!cur || (wantRet && (cur.type !== "investment" || !/ira|roth|rollover|retire/i.test(`${cur.subtype} ${cur.name}`)))) {
      const cands = inv.filter((x) => !taken.has(x.id) && (a.type === "roth" ? /roth/i.test(`${x.subtype} ${x.name}`) && !/custodial/i.test(x.name) : /ira|rollover/i.test(`${x.subtype} ${x.name}`) && !/roth/i.test(`${x.subtype} ${x.name}`)));
      pick = cands.sort((x, y) => Math.abs((x.current || 0) - (a.value || 0)) - Math.abs((y.current || 0) - (a.value || 0)))[0] || null;
      if (pick && pick.id !== a.plaidAccountId) {
        changes.notes.push(`${a.name} was linked to ${cur ? `${cur.institution} ${cur.shortName || cur.name} …${cur.mask} (a ${cur.type} account)` : "nothing"}; relinked to ${pick.institution} ${pick.shortName || pick.name} …${pick.mask}`);
        a.plaidAccountId = pick.id; a.value = pick.current; a.asOf = isoToday(at); a.source = "plaid"; changes.inputs = true;
      }
    }
    if (pick) tag(`sys:acct:${a.id}`, pick, a.name);
  }

  // Loans: tie each to what secures it, then to its Plaid loan account.
  const propIds = props ? Object.keys(props.properties) : [];
  for (const l of ((loans && loans.loans) || []).filter((x) => (x.status || "open") === "open")) {
    if (!l.secures) {
      const n = `${l.name || ""} ${l.notes || ""}`.toLowerCase();
      const pid = l.kind === "margin" ? "portfolio" : propIds.find((id) => nameHits(n, props.properties[id].name)) || null;
      if (pid) { l.secures = pid; changes.loans = true; changes.notes.push(`${l.name} tied to ${pid === "portfolio" ? "the Schwab account" : props.properties[pid].name}`); }
    }
    if (l.kind === "margin") continue;
    const pname = l.secures && props && props.properties[l.secures] ? props.properties[l.secures].name : null;
    const lenderTok = tokens(l.lender)[0];
    const loanAccts = plaidAccounts.filter((a) => a.type === "loan" && !taken.has(a.id));
    const m = loanAccts.find((a) => pname && nameHits(a.name, pname)) || loanAccts.find((a) => lenderTok && String(a.institution).toLowerCase().includes(lenderTok));
    if (m) tag(`sys:loan:${l.id}`, m, l.name);
  }
  // Properties-tab mortgages without an Admin loan: a Plaid loan named for the property, or the lone loan at
  // a bank that holds an account named for the property.
  for (const id of propIds) {
    const p = props.properties[id];
    if (!p.mortgage || p.status !== "active") continue;
    if (((loans && loans.loans) || []).some((l) => (l.status || "open") === "open" && l.secures === id && l.kind !== "margin")) continue;
    const loanAccts = plaidAccounts.filter((a) => a.type === "loan" && !taken.has(a.id));
    let m = loanAccts.find((a) => nameHits(a.name, p.name));
    if (!m) {
      const banks = new Set(plaidAccounts.filter((a) => a.type === "depository" && nameHits(a.name, p.name)).map((a) => a.itemId));
      const at2 = loanAccts.filter((a) => banks.has(a.itemId));
      if (at2.length === 1) m = at2[0];
    }
    if (m) tag(`sys:pm:${id}`, m, `${p.name} mortgage`);
  }

  // Property bank accounts and types.
  if (props) for (const id of propIds) {
    const p = props.properties[id];
    p.profile = p.profile || {};
    if (!p.profile.useType) { p.profile.useType = id === "5100-main" ? "remixed" : id === "333-chestnut" ? "remedical" : "realestate2"; changes.props = true; }
    const accts = plaidAccounts.filter((a) => a.type === "depository" && nameHits(a.name, p.name)).map((a) => a.id);
    // An escrow account at the bank holding the property's loan pays its taxes and insurance.
    const loanKey = Object.entries(bal.rows).find(([k, r]) => (k === `sys:pm:${id}` || (k.startsWith("sys:loan:") && ((loans && loans.loans) || []).some((l) => `sys:loan:${l.id}` === k && l.secures === id))) && r.plaidAccountId);
    if (loanKey) {
      const la = plaidAccounts.find((a) => a.id === loanKey[1].plaidAccountId);
      if (la) plaidAccounts.filter((a) => a.itemId === la.itemId && a.type === "depository" && /escrow/i.test(a.name)).forEach((a) => accts.push(a.id));
    }
    const add = accts.filter((x) => !(p.accounts || []).includes(x));
    if (add.length) {
      p.accounts = (p.accounts || []).concat(add); p.accountsAuto = (p.accountsAuto || []).concat(add); changes.props = true;
      add.forEach((x) => { const a = plaidAccounts.find((y) => y.id === x); changes.notes.push(`${p.name}: tagged ${a.institution} ${a.shortName || a.name} …${a.mask}`); });
    }
  }
  bal.migrated = true;
  bal.log = [{ at, by: who, change: `Balance sheet set up. ${changes.notes.join("; ")}` }].concat(bal.log || []).slice(0, 300);
  return changes;
}

// Plaid accounts with the type and side the balance sheet would give them, and which row (if any) uses each.
export function plaidList(plaidAccounts, bal) {
  const tagged = {};
  for (const [k, r] of Object.entries(bal.rows || {})) if (r.plaidAccountId && !(bal.hidden || []).includes(k)) tagged[r.plaidAccountId] = k;
  return plaidAccounts.map((a) => ({ id: a.id, itemId: a.itemId, institution: a.institution, name: a.name, shortName: a.shortName, mask: a.mask, type: a.type, subtype: a.subtype,
    current: a.current, available: a.available, liability: a.liability || null, holdings: a.holdings ? a.holdings.length : 0,
    suggestedType: plaidType(a), suggestedSide: plaidSide(a), row: tagged[a.id] || null, dismissed: (bal.dismissed || []).includes(a.id) }));
}

// Vista accounts (VistaBalancer link) with the type the balance sheet would give them, and which row uses each.
export const vistaDismissKey = (id) => `vista:${id}`;
export function vistaList(accounts, bal) {
  const tagged = {};
  for (const [k, r] of Object.entries(bal.rows || {})) if (r.vistaAccountId && !(bal.hidden || []).includes(k)) tagged[r.vistaAccountId] = k;
  return (accounts || []).map((a) => ({ ...a, suggestedType: vistaType(a), suggestedSide: "asset", row: tagged[a.id] || null, dismissed: (bal.dismissed || []).includes(vistaDismissKey(a.id)) }));
}

export function cleanRow(r = {}) {
  const type = TYPES[r.type] ? r.type : null;
  const num = (v) => (v === "" || v == null ? null : Number.isFinite(Number(v)) ? Number(v) : null);
  const str = (v, n = 120) => (v == null ? null : String(v).slice(0, n).trim() || null);
  // An asset may carry both tags (lib/pair.js compares the two feeds); a liability has no Vista side.
  const plaidAccountId = str(r.plaidAccountId, 80), vistaAccountId = r.side === "liability" ? null : str(r.vistaAccountId, 80);
  return { side: r.side === "liability" ? "liability" : "asset", type, name: str(r.name), source: vistaAccountId ? "vista" : plaidAccountId ? "plaid" : "manual",
    plaidAccountId, vistaAccountId, value: num(r.value), asOf: /^\d{4}-\d{2}-\d{2}$/.test(r.asOf || "") ? r.asOf : null,
    linkedTo: str(r.linkedTo, 80), rate: num(r.rate), notes: str(r.notes, 1000),
    // A loan's actual monthly principal and interest, and when the next one is due (public/bsheet.js takes off payments made since).
    payment: r.side === "liability" && num(r.payment) > 0 ? num(r.payment) : null, nextDue: r.side === "liability" && /^\d{4}-\d{2}-\d{2}$/.test(r.nextDue || "") ? r.nextDue : null };
}

// Loan terms prepared from lender statements (Upload page): fills in liabilities already on the balance sheet and adds nothing.
// { kind: "loan-terms", loans: [{ match: [words in the row's name], balance, asOf, rate, payment, nextDue, linkTo: property id }] }
// Every loan must point at exactly one row, or nothing is saved. Returns what was done, in words.
export function importLoanTerms(bal, props, file, who, at) {
  if (!file || file.kind !== "loan-terms" || !Array.isArray(file.loans) || !file.loans.length) throw new Error("This isn't a loan terms file.");
  const low = (s) => String(s || "").toLowerCase(), used = new Set(), hits = [];
  const open = Object.entries(bal.rows || {}).filter(([k, r]) => k.startsWith("m:") && r.side === "liability" && !(bal.hidden || []).includes(k));
  for (const l of file.loans.slice(0, 20)) {
    const label = String(l.name || (l.match || [])[0] || "A loan").slice(0, 80), words = (l.match || []).map(low).filter(Boolean);
    const rate = Number(l.rate), payment = Number(l.payment);
    if (!(rate >= 0 && rate <= 30) || l.rate == null || !(payment > 0)) throw new Error(`${label}: the rate or payment is missing.`);
    const named = open.filter(([k, r]) => !used.has(k) && words.some((w) => low(r.name).includes(w)));
    if (named.length !== 1) throw new Error(named.length ? `${label}: more than one liability on the Overview matches (${named.map(([, r]) => r.name).join(", ")}). Nothing was changed.` : `${label}: no liability on the Overview matches. Add it there first; nothing was changed.`);
    used.add(named[0][0]);
    hits.push({ l, rate, payment, key: named[0][0] });
  }
  return hits.map(({ l, rate, payment, key }) => {
    const cur = bal.rows[key], patch = { rate, payment, nextDue: l.nextDue || null };
    // A connected account keeps its live balance; a typed one takes the statement's when that is newer.
    if (!cur.plaidAccountId && Number(l.balance) > 0 && l.asOf && !(cur.asOf > l.asOf)) Object.assign(patch, { value: l.balance, asOf: l.asOf });
    if (l.linkTo && !cur.linkedTo && props && props.properties && props.properties[l.linkTo]) patch.linkedTo = `sys:prop:${l.linkTo}`;
    bal.rows[key] = { ...cur, ...cleanRow({ ...cur, ...patch }), updatedBy: who, updatedAt: at };
    return `${cur.name}: ${rate}%, $${payment.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} a month${patch.linkedTo ? `, linked to ${props.properties[l.linkTo].name}` : ""}`;
  });
}
