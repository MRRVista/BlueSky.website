// Property ledgers fed from Plaid: transactions in each property's tagged bank accounts (and any
// transaction someone tags to the property) become rent, expenses, transfers or loan payments.
// Rent is found by looking for deposits from the same payer, month after month, at the same or nearly
// the same amount. Known payees post automatically; anything new waits in the property's To review list.

import { isHome } from "./inputs.js";
import { isoToday } from "./dates.js";

// A ledger amount for money that moved: positive is the category's usual direction (rent in, a bill out), negative is the
// reverse (a refund of an expense, rent returned). `moved` is + for money in, − for money out.
export const ledgerAmount = (categories, category, moved) => round2(((categories.find((c) => c.name === category) || {}).type === "income" ? 1 : -1) * moved);

export const EXTRA_CATEGORIES = [
  { name: "Other income", type: "income" }, { name: "CAM reimbursements", type: "income" },
  { name: "Landscaping & snow", type: "expense" }, { name: "Janitorial", type: "expense" }, { name: "Legal & professional", type: "expense" },
  { name: "Capital improvements", type: "expense" }, { name: "Tenant improvements", type: "expense" }, { name: "Leasing commissions", type: "expense" },
];
export function ensureCategories(data) {
  let added = false;
  for (const c of EXTRA_CATEGORIES) if (!data.categories.some((x) => x.name.toLowerCase() === c.name.toLowerCase())) { data.categories.push(c); added = true; }
  return added;
}

const STOP = /\b(ach|deposit|dep|credit|debit|ppd|ccd|web|tel|id|ref|reference|mobile|online|electronic|banking|transfer|xfer|from|to|pmt|payment|payments|pymt|trn|trace|des|indn|co|entry|descr|orig|sec|eff|date|ck|check|chk|pos|purchase|recurring|bill|pay|inc|llc|corp|ltd|the|rent|acct|account|ppd|ach)\b/g;
export function payerKey(t) {
  // QuickBooks bill payments carry a new five-letter code each time, and Plaid often takes the code for part of the vendor's name.
  const raw = String((/bill_pay/i.test(t.name || "") && t.name) || t.merchant || t.name || "").toLowerCase()
    .replace(/^withdrawal ach [a-z]{5}([a-z]{3,})\s*:\s*bill_pay\b.*$/, "$1") // "Withdrawal ACH <code>ACMEELEVATO : BILL_PAY ID: ..."
    .replace(/^bill_pay\s+\S+\s+ccd\s+\w+\s+\w+\s+(?=\S)/, "") // "BILL_PAY <code> CCD <account holder> ACME ELEVATOR"
    .replace(/^check\s*\((regular inclearings|on us)\)\s*#?\d*\s*/, "check ");
  let s = raw.replace(/zelle\s+(payment\s+)?(from|to)\s+/g, "zelle ").replace(/[#*:\/\\]+/g, " ").replace(/\b([a-z]{5,})\d+\b/g, "$1").replace(/\b[\w-]*\d[\w-]*\b/g, " ").replace(STOP, " ").replace(/[^a-z& ]+/g, " ").replace(/\s+/g, " ").trim();
  // Paper checks share one key, so they can be sorted together.
  return s.split(" ").slice(0, 4).join(" ") || (/^(check|chk|ck)\b/.test(raw) ? "checks" : raw.slice(0, 30));
}
const titleCase = (s) => s.replace(/\b[a-z]/g, (c) => c.toUpperCase());
const ym = (d) => d.slice(0, 7);
const ymNext = (m) => { const y = +m.slice(0, 4), mo = +m.slice(5, 7); return mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, "0")}`; };
const median = (a) => { const s = a.slice().sort((x, y) => x - y); const n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : 0; };
const round2 = (n) => Math.round(n * 100) / 100;

const RULES = [
  [/treasurer|tax collector|collector of|property tax|county (of|collector|treasurer)|real estate tax|re tax/i, "Property tax", "county treasurer / property tax payee"],
  [/insurance|insur|state farm|allstate|travelers|liberty mutual|\bcna\b|hartford|chubb|erie|cincinnati fin|zurich/i, "Insurance", "insurance carrier"],
  [/landscap|lawn|snow|plow|tree service|irrigation/i, "Landscaping & snow", "grounds vendor"],
  [/janitor|cleaning|custodial|maid|clean/i, "Janitorial", "cleaning vendor"],
  [/attorney|law (office|group|firm)|legal|\bcpa\b|accounting|accountant|\besq\b/i, "Legal & professional", "professional services"],
  [/(?<!waste )management|property mgmt|\bmgmt\b|realty/i, "Management", "management company"],
  [/comed|nicor|peoples gas|water|sewer|waste|republic services|\bgfl\b|electric (company|utility)|ameren|xfinity|comcast|at&t|verizon|utility/i, "Utilities", "utility"],
  [/hvac|heating|cooling|comfort co|plumb|\belectric(al)?\b|roof|repair|maintenance|elevator|fire protection|alarm|locksmith|allegion|paint|glass|door|home depot|lowe'?s|menards|grainger/i, "Repairs & maintenance", "repair or supply vendor"],
];
const PFC = {
  RENT_AND_UTILITIES: "Utilities", HOME_IMPROVEMENT: "Repairs & maintenance", BANK_FEES: "Other",
};

// Income taxes are the owner's, not a building cost.
const INCOME_TAX = /\birs\b|usataxpymt|eftps|internal revenue|dep(artmen)?t\.? of (the )?(revenue|treasury)|il(linois)? ?dept|franchise tax/i;
const BROKER = /\bcbre\b|\bjll\b|cushman|colliers|newmark|marcus (&|and) millichap|(?<!law )\breal estate\b(?! tax)|brokerage/i;
const PROJECT = /paving|asphalt|roof|parking lot|construction|excavat/i, PROJECT_MIN = 15000, BIG = 25000;
const OWNER_PAID = /^(zelle (payment )?to )?jen(nifer)? lambert$/i;
export const RULES_VERSION = 5; // raise it when the rules change, so waiting items are sorted again on the next visit
function suggestExpense(t) {
  const n = `${t.merchant || ""} ${t.name || ""}`;
  if (INCOME_TAX.test(n)) return { category: "Other", reason: "looks like income tax, not a building cost" };
  // Leasing commissions and big one-time projects are capital: kept, but not part of operating expenses.
  if (BROKER.test(n)) return { category: "Leasing commissions", reason: "real estate broker" };
  if (PROJECT.test(n) && t.amount >= PROJECT_MIN) return { category: "Capital improvements", reason: "large one-time project" };
  if (OWNER_PAID.test(String(t.merchant || t.name || "").trim())) return { category: "Other", reason: "looks like a payment to an owner", leave: true };
  if (/\b(village|city) of\b/i.test(n)) return { category: "Utilities", reason: "village or city water" };
  if (t.pfc === "GOVERNMENT_AND_NON_PROFIT" && t.pfcd !== "GOVERNMENT_AND_NON_PROFIT_TAX_PAYMENT" && !/treasurer|collector|county/i.test(n)) return { category: "Other", reason: "government fee" };
  for (const [re, cat, why] of RULES) if (re.test(n)) return { category: cat, reason: why };
  if (t.pfcd === "GOVERNMENT_AND_NON_PROFIT_TAX_PAYMENT") return { category: "Property tax", reason: "tax payment" };
  if (t.pfcd === "GENERAL_SERVICES_INSURANCE") return { category: "Insurance", reason: "insurance (Plaid category)" };
  // Plaid's broad category alone isn't enough to file a very large payment.
  if (t.pfc && PFC[t.pfc] && t.amount >= BIG) return { category: PFC[t.pfc], reason: "large payment, check the category" };
  if (t.pfc && PFC[t.pfc]) return { category: PFC[t.pfc], reason: `Plaid category ${t.pfc.toLowerCase().replace(/_/g, " ")}` };
  return { category: "Other", reason: "new payee" };
}

/* ---------- what can be counted before anyone reviews it ---------- */
// Deposits and checks whose description names nobody ("DEPOSIT", "Check 1042").
const UNNAMED = /^(checking|force|debit|pay|on|us|regular|inclearings|mobile|remote|counter|branch|customer|regular|merchant|capture|atm|image|teller|cash|misc|return|returned|item|deposit|check|checks|draft|share|by|at|in|out|withdrawal|\s)*$/;
export const unnamed = (t) => UNNAMED.test(payerKey(t).replace(/[^a-z ]+/g, " ").trim());
// Money the owners put in or borrow is never rent.
const OWNER_MONEY = /\blambert\b|blue ?sky|\bschwab\b|loan (advance|proceeds|disb)|capital contribution|\brefund\b/i;
const INTEREST = /\binterest\b|dividend|\bearnings?\b/i;
const MIN_MONTHS = 3;
// The part of a bank description that names who sent the money. What follows CCD, PPD or "Creditor" names the account it went to.
const sender = (t) => `${t.merchant || ""} ${String(t.name || "").split(/\s(?:ccd|ppd|ctx|web|creditor:|id:)(?:\s|$)/i)[0]}`.trim();
const ownerMoney = (t) => OWNER_MONEY.test(sender(t));
// One payer writes its name many ways ("Pmt ACME", "Receivable ACME", "RTP deposit from ACME"): the first two words that
// aren't banking terms, months or the building's own name identify it.
const BOILER = new Set("rtp wire credit creditor deposit from pmt payment receivable transfer trnsfer transfers at ach ccd ppd corp pay rent feb jan mar apr jun jul aug sep oct nov dec prorat ele electric occupancy business bill ap edi pymnt pymnts paymen the for and of street st ll llc inc".split(" "));
function payer(t, own) {
  const w = (t.merchant || sender(t)).toLowerCase().replace(/[^a-z0-9& ]+/g, " ").split(/\s+/).map((x) => x.replace(/^([a-z]{5,})\d+$/, "$1")).filter((x) => x.length > 1 && !/\d/.test(x) && !BOILER.has(x) && !own.has(x));
  return w.slice(0, 2).join(" ");
}
// Check deposits and QuickBooks payouts come from many tenants, so they don't identify one.
const POOLED = /^(micro|remote|by check|mobile|commercial|intuit)\b/;
// One vendor under several spellings gets one category: a match on its name decides, otherwise the category most of its payments have.
const WEAK = /^Plaid category|\(Plaid category\)$|^new payee$/;
const stem = (t) => {
  const w = payerKey(/\sccd\s/i.test(t.merchant || "") || (!t.merchant && !/bill_pay/i.test(t.name || "")) ? { name: sender({ name: t.merchant || t.name }) } : t).split(" ");
  return { s: w.join(""), initials: w.length > 1 && w.every((x) => x.length === 1) };
};
function sameVendor(items) {
  const by = new Map();
  for (const { r, t } of items) { const k = stem(t); if (r.unnamed || k.s.length < 3) continue; const g = by.get(k.s) || { ...k, rows: [], votes: {} }; g.rows.push(r); by.set(k.s, g);
    const c = r.suggested.category, w = r.suggested.reason === "new payee" || r.leave ? 0 : WEAK.test(r.suggested.reason) ? 1 : 1000; if (w) g.votes[c] = (g.votes[c] || 0) + w; }
  const groups = [...by.values()], alike = (a, b) => a === b || (a.s.length <= b.s.length ? b.s.startsWith(a.s) && (a.initials || a.s.length >= 6) : a.s.startsWith(b.s) && (b.initials || b.s.length >= 6));
  for (const g of groups) {
    const votes = {}; for (const o of groups) if (alike(g, o)) for (const [c, n] of Object.entries(o.votes)) votes[c] = (votes[c] || 0) + n;
    const top = Object.entries(votes).sort((a, b) => b[1] - a[1])[0];
    if (top && !CAPITAL_CATS.has(top[0])) g.to = top[0];
  }
  for (const g of groups) if (g.to) for (const r of g.rows) if (!r.leave && WEAK.test(r.suggested.reason) && (r.suggested.category !== g.to || !r.recognized) && Math.abs(r.amount) < PROJECT_MIN) {
    r.suggested = { category: g.to, reason: "same vendor as other payments" }; r.recognized = true;
  }
}
const CAPITAL_CATS = new Set(["Capital improvements", "Tenant improvements", "Leasing commissions"]);
// Deposits the bank gives no name for are judged by their pattern. Rent repeats: a similar amount (within 3%) at a similar
// time of the month (within a week), in at least three months not far apart, or a tenant's usual amount in a month that
// tenant didn't otherwise pay. Money that comes once, or that matches a large payment going out, isn't rent.
const near = (a, b, tol) => Math.abs(a - b) <= tol * Math.max(a, b);
const dayGap = (a, b) => { const d = Math.abs(+a.slice(8, 10) - +b.slice(8, 10)); return Math.min(d, 30 - d); };
// Which month's payment a date is, next to one usually made on `like`'s day: the 31st goes with a payment due on the 1st.
const cycle = (d, like) => { const off = +d.slice(8, 10) - +like.slice(8, 10); return +d.slice(0, 4) * 12 + +d.slice(5, 7) + (off > 15 ? 1 : off < -15 ? -1 : 0); };
const ordinal = (n) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] || "th"}`;
export function unnamedDeposits(mine, isTransfer, own = new Set()) {
  const inflow = mine.filter((t) => t.amount < 0 && !isTransfer(t) && !ownerMoney(t) && !/LOAN/.test(t.pfcd || "") && !INTEREST.test(`${t.merchant || ""} ${t.name || ""}`));
  const blank = inflow.filter(unnamed).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : 1)), out = new Map();
  const bigOut = mine.filter((t) => t.amount >= PROJECT_MIN && !isTransfer(t));
  // Money put in to cover a large bill: the same amount going out within a month.
  for (const t of blank) { const o = bigOut.find((x) => near(x.amount, -t.amount, 0.01) && Math.abs(Date.parse(x.date) - Date.parse(t.date)) <= 31 * 864e5); if (o) out.set(t.id, { rent: false, why: "about the same as a large payment made within a month of it" }); }
  // A tenant who pays by name most months, missing in this one.
  const by = {};
  for (const t of inflow) if (!unnamed(t)) { const k = payer(t, own) || payerKey(t); if (k && !POOLED.test(k)) (by[k] = by[k] || []).push(t); }
  const tenants = Object.entries(by).map(([k, list]) => { const usual = median(list.map((t) => -t.amount)), alike = list.filter((t) => near(-t.amount, usual, 0.03)); return { k, usual, alike, paid: new Set(list.map((t) => ym(t.date))) }; }).filter((x) => new Set(x.alike.map((t) => ym(t.date))).size >= MIN_MONTHS);
  for (const t of blank) if (!out.has(t.id)) {
    const x = tenants.find((o) => !o.paid.has(ym(t.date)) && near(-t.amount, o.usual, 0.02) && o.alike.some((a) => dayGap(a.date, t.date) <= 7));
    if (x) { x.paid.add(ym(t.date)); out.set(t.id, { rent: true, why: `the usual amount from ${titleCase(x.k)}, who has no other payment that month` }); }
  }
  // The same amount at the same time of the month, again and again: the largest such group first.
  for (;;) {
    let best = [], day = 0;
    for (const seed of blank) if (!out.has(seed.id)) {
      const g = new Map();
      for (const t of blank) if (!out.has(t.id) && near(-t.amount, -seed.amount, 0.03) && dayGap(t.date, seed.date) <= 7) { const m = cycle(t.date, seed.date), had = g.get(m); if (!had || t.id === seed.id || (had.id !== seed.id && Math.abs(t.amount - seed.amount) < Math.abs(had.amount - seed.amount))) g.set(m, t); }
      const list = [...g.values()], ms = [...g.keys()], span = Math.max(...ms) - Math.min(...ms) + 1;
      if (list.length >= MIN_MONTHS && span <= list.length * 2 && list.length > best.length) { best = list; day = +seed.date.slice(8, 10); }
    }
    if (!best.length) break;
    const why = `about the same amount around the ${ordinal(day)} in ${best.length} different months`;
    for (const t of best) out.set(t.id, { rent: true, why });
  }
  for (const t of blank) if (!out.has(t.id)) out.set(t.id, { rent: false, why: "no similar deposit at a similar time in other months" });
  return out;
}
// Marks each waiting item: `recognized` items count in the building's figures while they wait; the rest are shown as not counted.
function recognize(p, mine, isTransfer) {
  const months = {};
  const own = new Set(words(`${p.name} ${(p.building || {}).address || ""}`));
  for (const t of mine) if (t.amount < 0 && !isTransfer(t)) { const k = payer(t, own) || payerKey(t); (months[k] = months[k] || new Set()).add(ym(t.date)); }
  const byId = new Map(mine.map((t) => [t.id, t]));
  const payments = [], judged = unnamedDeposits(mine, isTransfer, own);
  for (const r of p.review) {
    const t = byId.get(r.txId);
    if (!t) { r.recognized = false; continue; }
    const text = `${t.merchant || ""} ${t.name || ""}`;
    r.unnamed = unnamed(t); r.key = payerKey(t); delete r.leave;
    if (r.amount > 0) {
      const n = (months[payer(t, own) || r.key] || new Set()).size;
      const says = /\brent\b/i.test(t.name || "");
      const ok = !r.unnamed && !ownerMoney(t) && !/LOAN/.test(t.pfcd || "") && (says || n >= MIN_MONTHS);
      if (ok && (!r.suggested.tenantId || INTEREST.test(text))) r.suggested = INTEREST.test(text) ? { category: "Other income", reason: "interest" } : n < MIN_MONTHS ? { category: "Rent", reason: "the deposit says it is rent" } : { category: "Rent", reason: `deposits in ${n} different months` };
      r.recognized = ok;
      const j = judged.get(t.id);
      if (j) { r.recognized = j.rent; r.suggested = j.rent ? { category: "Rent", reason: j.why } : { category: "Other income", reason: j.why }; }
    } else {
      const { leave, ...sg } = suggestExpense(t);
      r.suggested = sg; if (leave) r.leave = true;
      r.recognized = !leave && !/^(new payee|large payment)|income tax/.test(sg.reason);
      payments.push({ r, t });
    }
  }
  sameVendor(payments);
}
// Months whose rent is far from the usual: the largest deposits of a high one, and who didn't pay in a low one.
function standouts(p, mine, today) {
  const byId = new Map(mine.map((t) => [t.id, t])), own = new Set(words(`${p.name} ${(p.building || {}).address || ""}`)), rent = [];
  const add = (txId, date, amount, name) => { const t = byId.get(txId), k = t ? payer(t, own) || payerKey(t) : name; rent.push({ m: ym(date), date, amount, k, name: POOLED.test(k) ? (/intuit/.test(k) ? "QuickBooks payouts" : "Check deposits") : titleCase(k) }); };
  for (const e of p.entries) if (e.category === "Rent" && e.amount > 0) add(e.txId, e.date, e.amount, e.description || "");
  for (const r of p.review) if (r.recognized && r.amount > 0 && r.suggested.category === "Rent") add(r.txId, r.date, r.amount, r.name);
  const months = []; let m = `${+today.slice(0, 4) - 1}-${today.slice(5, 7)}`;
  while ((m = ymNext(m)) < ym(today)) months.push(m);
  const total = Object.fromEntries(months.map((x) => [x, rent.filter((r) => r.m === x).reduce((s, r) => s + r.amount, 0)]));
  const paid = months.filter((x) => total[x] > 0), usual = median(paid.map((x) => total[x]));
  if (paid.length < 6) return [];
  return paid.filter((x) => total[x] > 1.8 * usual || total[x] < 0.55 * usual).map((x) => {
    const o = { month: x, total: round2(total[x]), usual: round2(usual) };
    if (total[x] > usual) o.largest = rent.filter((r) => r.m === x).sort((a, b) => b.amount - a.amount).slice(0, 4).map((r) => ({ name: r.name, date: r.date, amount: round2(r.amount) }));
    else {
      const seen = {}; for (const r of rent) if (total[r.m] !== undefined) (seen[r.name] = seen[r.name] || new Set()).add(r.m);
      o.missing = Object.keys(seen).filter((n) => seen[n].size >= 4 && !seen[n].has(x));
    }
    return o;
  });
}

/* ---------- finding a building's own bank account ---------- */
// "333 Chestnut Street Checking" belongs to the building at 333 Chestnut Street. A building with an address needs its
// street number in the account's name, so a plain "Main Checking" is never taken for 5100 Main Street.
const words = (s) => String(s || "").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
export function accountsFor(p, accts) {
  const named = words(p.name).filter((w) => w.length >= 3 && !["street", "the", "ave", "avenue", "road"].includes(w));
  if (!named.length) return [];
  const no = (String((p.building || {}).address || "").match(/^\s*(\d+)\b/) || [])[1];
  return accts.filter((a) => {
    if (a.type !== "depository") return false;
    const w = new Set(words(`${a.name || ""} ${a.shortName || ""}`));
    return named.every((x) => w.has(x)) && (no ? w.has(no) : named.length > 1 || ["street", "st", "ave", "avenue", "building", "property"].some((x) => w.has(x)));
  });
}
const storeAccounts = (store) => ((store && store.items) || []).flatMap((it) => it.accounts || []);
// Someone choosing accounts by hand, even choosing none, always wins over the automatic match.
const choseByHand = (p) => p.accountsSet || (p.log || []).some((l) => /^Bank accounts tagged/.test(l.change || ""));
// A borrower's own membership at the bank holding the building's loan: the loan there secures this building, and every
// other account has a generic name ("0073 CHECKING", "ESCROW SHARE"), so nobody's personal account is taken by mistake.
const GENERIC = /^(\d+|regular|business|membership|member|share|shares|savings|checking|escrow|draft|account|money|market|prime|primary|\s)+$/i;
function loanBankAccounts(pid, store, balance) {
  const linked = new Map(Object.values((balance && balance.rows) || {}).filter((r) => r.side === "liability" && r.plaidAccountId && r.linkedTo).map((r) => [r.plaidAccountId, r.linkedTo]));
  return ((store && store.items) || []).flatMap((it) => {
    const accts = it.accounts || [], loans = accts.filter((a) => linked.has(a.id)), dep = accts.filter((a) => a.type === "depository");
    if (!loans.length || !loans.every((a) => linked.get(a.id) === `sys:prop:${pid}`)) return [];
    if (!dep.every((a) => GENERIC.test(String(a.name || a.shortName || "").replace(/[^a-z0-9]+/gi, " ").trim()))) return [];
    return dep.filter((a) => /checking|draft|escrow/i.test(`${a.name || ""} ${a.subtype || ""}`));
  });
}
function untagged(data, store, balance) {
  const accts = storeAccounts(store), act = Object.entries(data.properties).filter(([, p]) => p && p.status === "active" && !isHome(p));
  const used = new Set(act.flatMap(([, p]) => p.accounts || []));
  return act.filter(([, p]) => !choseByHand(p)).map(([pid, p]) => ({ p, add: [...new Set([...accountsFor(p, accts), ...loanBankAccounts(pid, store, balance)])].filter((a) => !used.has(a.id)) })).filter((x) => x.add.length);
}
// Accounts that look like the building's but aren't tagged on their own: a match on an account list someone chose by hand,
// or an account taking deposits from two or more of the same payers (the building's banking may have moved there).
function suggestAccounts(data, store, balance, all, isTransfer, since) {
  const accts = storeAccounts(store).filter((a) => a.type === "depository"), act = Object.entries(data.properties).filter(([, p]) => p && p.status === "active" && !isHome(p));
  const used = new Set(act.flatMap(([, p]) => p.accounts || []));
  const free = accts.filter((a) => !used.has(a.id));
  for (const [pid, p] of act) {
    const own = new Set(words(`${p.name} ${(p.building || {}).address || ""}`)), no = new Set(p.notAccounts || []), out = [];
    const match = new Set([...accountsFor(p, accts), ...loanBankAccounts(pid, store, balance)].map((a) => a.id));
    const payers = (ids) => new Set(all.filter((t) => t.kind === "bank" && ids.has(t.acct) && t.amount < 0 && !t.removed && t.date > since && !unnamed(t) && !ownerMoney(t) && !isTransfer(t)).map((t) => payer(t, own)).filter((k) => k.length > 3 && !POOLED.test(k)));
    const mine = free.length && (p.accounts || []).length ? payers(new Set(p.accounts)) : new Set();
    for (const a of free) {
      if (no.has(a.id)) continue;
      const same = mine.size ? [...payers(new Set([a.id]))].filter((k) => mine.has(k)).length : 0;
      if (match.has(a.id)) out.push({ id: a.id, why: "it matches this building's name or its loan" });
      else if (same >= 2) out.push({ id: a.id, why: `it takes deposits from ${same} of the same payers` });
    }
    if (out.length) p.suggestAccounts = out; else delete p.suggestAccounts;
  }
}
export const needsFeed = (data, store, balance) => (data.feedRules || 1) < RULES_VERSION || untagged(data, store, balance).length > 0 || Object.values(data.properties).some((p) => p && p.status === "active" && (p.review || []).some((r) => r.recognized === undefined));

// Money moving between two of the family's own connected accounts.
function transferIndex(all) {
  const byAmt = {};
  for (const t of all) if (t.kind === "bank" && !t.removed && !t.pending) { const k = Math.round(Math.abs(t.amount) * 100); (byAmt[k] = byAmt[k] || []).push(t); }
  return (t) => {
    if (/\bschwab\b|\bfidelity\b|\bvanguard\b/i.test(`${t.merchant || ""} ${t.name || ""}`)) return true; // to or from an investment account
    if (/\bhome banking\b.*\btransfer\b/i.test(t.name || "")) return true; // moved by the owner in online banking
    // Plaid also files tenants' ACH and Zelle payments under "account transfer": a named deposit needs a matching withdrawal to count as one.
    if (t.pfcd && /ACCOUNT_TRANSFER$/.test(t.pfcd) && (t.amount > 0 || unnamed(t) || /\b(transfer|xfer|tfr)\b/i.test(t.name || ""))) return true;
    const list = byAmt[Math.round(Math.abs(t.amount) * 100)] || [];
    return list.some((o) => o.id !== t.id && o.acct !== t.acct && Math.sign(o.amount) === -Math.sign(t.amount) && Math.abs(Date.parse(o.date) - Date.parse(t.date)) <= 3 * 864e5);
  };
}
const isLoanPayment = (t, lenders) => t.amount > 0 && (t.pfc === "LOAN_PAYMENTS" || /loan (pmt|payment)|mortgage|ln pmt|loan pay/i.test(`${t.name} ${t.merchant || ""}`) || lenders.some((l) => l && `${t.name} ${t.merchant || ""}`.toLowerCase().includes(l.trim().split(/\s+/)[0].toLowerCase()) && /loan|pmt|payment/i.test(t.name)));

// Recurring deposits from one payer: at least 3 consecutive months within 3% of each other (or exact repeats).
export function detectTenants(txns, { tolerance = 0.03, minMonths = 3 } = {}) {
  const groups = {};
  for (const t of txns) if (t.amount < 0) { const k = payerKey(t); (groups[k] = groups[k] || []).push(t); }
  const out = [];
  for (const [key, list] of Object.entries(groups)) {
    const byMonth = {};
    list.forEach((t) => { byMonth[ym(t.date)] = (byMonth[ym(t.date)] || 0) + -t.amount; });
    const months = Object.keys(byMonth).sort();
    // longest run of consecutive months whose amounts all sit within the tolerance of the run's median
    let best = [];
    const fits = (run) => { const m = median(run.map((x) => byMonth[x])); return run.every((x) => Math.abs(byMonth[x] - m) <= Math.max(tolerance * m, 0.01)); };
    for (let i = 0; i < months.length; i++) {
      const run = [months[i]];
      for (let j = i + 1; j < months.length && months[j] === ymNext(run[run.length - 1]); j++) {
        if (!fits(run.concat([months[j]]))) break;
        run.push(months[j]);
      }
      if (run.length > best.length) best = run;
    }
    if (best.length < minMonths) continue;
    const last3 = best.slice(-3).map((x) => byMonth[x]);
    const sample = list.slice().sort((a, b) => (a.date < b.date ? 1 : -1))[0];
    out.push({ key, name: titleCase(key.replace(/^zelle /, "")), expected: round2(median(last3)), months: best.length, firstSeen: best[0], lastSeen: best[best.length - 1],
      sampleName: sample.name, txIds: list.filter((t) => best.includes(ym(t.date))).map((t) => t.id), day: Math.round(median(list.map((t) => +t.date.slice(8, 10)))) });
  }
  return out.sort((a, b) => b.expected - a.expected);
}

// Run the feed for every active property. Mutates `data` (properties.json). Returns a summary per property.
export function runPropertyFeed(data, archive, plaidStore, { lendersByProp = {}, balance = null, who = "Plaid", at = new Date().toISOString(), newId }) {
  ensureCategories(data);
  const resort = (data.feedRules || 1) < RULES_VERSION;
  data.feedRules = RULES_VERSION;
  const all = Object.values(archive.txns || {});
  // Money arriving in an escrow account came out of the building's own loan payment; loan proceeds aren't income either.
  const escrow = new Set(storeAccounts(plaidStore).filter((a) => /escrow/i.test(`${a.name || ""} ${a.shortName || ""}`)).map((a) => a.id));
  const paired = transferIndex(all);
  const isTransfer = (t) => (t.amount < 0 && (escrow.has(t.acct) || /LOAN/.test(t.pfcd || "") || /\bloan (advance|proceeds|disb)/i.test(t.name || ""))) || paired(t);
  const summary = {};
  for (const { p, add } of untagged(data, plaidStore, balance)) {
    const ids = add.map((a) => a.id);
    p.accounts = (p.accounts || []).concat(ids); p.accountsAuto = (p.accountsAuto || []).concat(ids);
    p.log = [{ at, by: who, change: `Matched to ${add.map((a) => `${a.shortName || a.name} …${a.mask}`).join(", ")} automatically` }].concat(p.log || []).slice(0, 300);
  }
  const yearAgo = `${+at.slice(0, 4) - 1}${at.slice(4, 10)}`;
  suggestAccounts(data, plaidStore, balance, all, isTransfer, `${+at.slice(0, 4) - 2}${at.slice(4, 10)}`);
  for (const pid of data.order || Object.keys(data.properties)) {
    const p = data.properties[pid];
    if (!p || p.status !== "active" || isHome(p)) continue;
    p.accounts = p.accounts || []; p.tenants = p.tenants || []; p.rules = p.rules || {}; p.review = p.review || []; p.decided = p.decided || {};
    const accts = new Set(p.accounts);
    const mine = all.filter((t) => t.kind === "bank" && !t.removed && !t.pending && ((accts.has(t.acct) && !(t.u && t.u.propertyId && t.u.propertyId !== pid)) || (t.u && t.u.propertyId === pid)));
    if (!mine.length && !p.accounts.length) continue;
    // Entries posted before refunds kept their sign: put right the ones nobody has edited.
    const moved = new Map(mine.map((t) => [t.id, -t.amount]));
    let turned = 0;
    for (const e of p.entries) if (e.source === "plaid" && !e.split && moved.has(e.txId) && e.updatedAt === e.createdAt) {
      const right = ledgerAmount(data.categories, e.category, moved.get(e.txId));
      if (right === -e.amount && right !== 0) { e.amount = right; turned++; }
    }
    if (turned) p.log = [{ at, by: who, change: `${turned} refund${turned === 1 ? "" : "s"} or returned payment${turned === 1 ? "" : "s"} now count${turned === 1 ? "s" : ""} against the category instead of adding to it` }].concat(p.log || []).slice(0, 300);
    const s = { posted: 0, review: 0, transfers: 0, loans: 0, suggestions: 0 };
    // tenant suggestions from the deposits
    const rejected = new Set(p.tenants.filter((x) => x.status === "rejected").flatMap((x) => x.keys));
    const known = new Set(p.tenants.flatMap((x) => x.keys));
    const deposits = mine.filter((t) => t.amount < 0 && !isTransfer(t) && !ownerMoney(t) && !INTEREST.test(`${t.merchant || ""} ${t.name || ""}`));
    if (resort) { // payers may now be keyed differently: forget suggestions nobody confirmed and make them again
      const txs = new Map(mine.map((t) => [t.id, t]));
      p.tenants = p.tenants.filter((x) => x.status !== "suggested" || x.source !== "detected");
      for (const r of p.review) if (txs.has(r.txId)) { r.key = payerKey(txs.get(r.txId)); if (r.amount > 0) r.suggested = { category: "Other income", reason: "one-off deposit" }; }
      known.clear(); p.tenants.forEach((x) => x.keys.forEach((k) => known.add(k)));
    }
    for (const c of detectTenants(deposits)) {
      if (known.has(c.key) || rejected.has(c.key)) {
        const tn = p.tenants.find((x) => x.keys.includes(c.key));
        if (tn && tn.status === "suggested") Object.assign(tn, { expected: c.expected, months: c.months, firstSeen: c.firstSeen, lastSeen: c.lastSeen, day: c.day });
        continue;
      }
      p.tenants.push({ id: newId(), name: c.name, keys: [c.key], expected: c.expected, months: c.months, firstSeen: c.firstSeen, lastSeen: c.lastSeen, day: c.day, sampleName: c.sampleName,
        status: "suggested", source: "detected", alertDay: 10, createdAt: at });
      s.suggestions++;
    }
    const tenantFor = (t) => p.tenants.find((x) => x.status === "active" && x.keys.includes(payerKey(t)));
    const suggestedFor = (t) => p.tenants.find((x) => x.status === "suggested" && x.keys.includes(payerKey(t)));
    const lenders = lendersByProp[pid] || [];
    // Review items whose transaction is gone (Plaid removed it, or it moved to a reconnected id) drop off.
    const live = new Set(mine.map((t) => t.id));
    p.review = p.review.filter((r) => live.has(r.txId));
    // Waiting deposits from a payer now recognized as a possible tenant get that suggestion.
    for (const r of p.review) if (r.amount > 0 && r.suggested && r.suggested.category !== "Rent") {
      const sg = p.tenants.find((x) => x.status === "suggested" && x.keys.includes(r.key));
      if (sg) r.suggested = { category: "Rent", reason: `matches suggested tenant ${sg.name}`, tenantId: sg.id };
    }
    const reviewIds = new Set(p.review.map((r) => r.txId));
    for (const t of mine.sort((a, b) => (a.date < b.date ? -1 : 1))) {
      if (p.decided[t.id]) continue;
      const amt = -t.amount; // + money in, − money out
      const post = (category, extra = {}) => {
        p.entries.push({ id: newId(), date: t.date, category, amount: ledgerAmount(data.categories, category, amt), description: (t.merchant || t.name || "").slice(0, 300), source: "plaid", txId: t.id, acct: t.acct, ...extra,
          createdBy: who, createdAt: at, updatedBy: who, updatedAt: at });
        p.decided[t.id] = "posted"; s.posted++;
        p.review = p.review.filter((r) => r.txId !== t.id);
      };
      if (t.u && t.u.category) { // someone set a category on the Transactions tab
        if (t.u.category === "Transfer") { p.decided[t.id] = "transfer"; s.transfers++; p.review = p.review.filter((r) => r.txId !== t.id); continue; }
        if (data.categories.some((c) => c.name === t.u.category)) { post(t.u.category); continue; }
      }
      if (amt > 0 && tenantFor(t)) { post("Rent", { tenantId: tenantFor(t).id }); continue; } // a known tenant's deposit is rent even if an equal transfer happened nearby
      if (isTransfer(t)) { p.decided[t.id] = "transfer"; s.transfers++; p.review = p.review.filter((r) => r.txId !== t.id); continue; }
      if (amt < 0 && isLoanPayment(t, lenders)) { p.decided[t.id] = "loan"; s.loans++; p.review = p.review.filter((r) => r.txId !== t.id); continue; }
      const key = payerKey(t);
      if (amt > 0) {
        const tn = tenantFor(t);
        if (tn) { post("Rent", { tenantId: tn.id }); continue; }
        const rule = p.rules[key];
        if (rule && (rule.kind === "ignore" || rule.kind === "income")) { if (rule.kind === "ignore") { p.decided[t.id] = "ignored"; p.review = p.review.filter((r) => r.txId !== t.id); continue; } post(rule.category); continue; }
        if (reviewIds.has(t.id)) continue;
        const sg = suggestedFor(t);
        p.review.push({ txId: t.id, date: t.date, amount: round2(amt), name: (t.merchant || t.name || "").slice(0, 200), acct: t.acct, key,
          suggested: sg ? { category: "Rent", reason: `matches suggested tenant ${sg.name}`, tenantId: sg.id } : { category: "Other income", reason: "one-off deposit" } });
        s.review++;
      } else {
        const rule = p.rules[key];
        if (rule && (rule.kind === "ignore" || rule.kind === "expense")) { if (rule.kind === "ignore") { p.decided[t.id] = "ignored"; p.review = p.review.filter((r) => r.txId !== t.id); continue; } post(rule.category); continue; }
        if (reviewIds.has(t.id)) continue;
        p.review.push({ txId: t.id, date: t.date, amount: round2(amt), name: (t.merchant || t.name || "").slice(0, 200), acct: t.acct, key, suggested: suggestExpense(t) });
        s.review++;
      }
    }
    recognize(p, mine, isTransfer);
    // Left out of the ledger over the last 12 months, so the page can say so.
    p.leftOut = { transferIn: 0, transferOut: 0, loan: 0, loanMonths: 0, card: 0 };
    const loanMonths = {};
    for (const t of mine) if (t.date > yearAgo) {
      if (p.decided[t.id] === "transfer") p.leftOut[t.amount < 0 ? "transferIn" : "transferOut"] += Math.abs(t.amount);
      else if (p.decided[t.id] === "loan") { if (/CREDIT_CARD/.test(t.pfcd || "")) p.leftOut.card += t.amount; else { p.leftOut.loan += t.amount; loanMonths[ym(t.date)] = (loanMonths[ym(t.date)] || 0) + t.amount; } }
    }
    p.leftOut.loanMonths = Object.keys(loanMonths).length;
    p.leftOut.loanMonthly = round2(median(Object.values(loanMonths)));
    for (const k of Object.keys(p.leftOut)) p.leftOut[k] = round2(p.leftOut[k]);
    p.entries.sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : 0));
    p.review.sort((x, y) => (x.date < y.date ? 1 : x.date > y.date ? -1 : x.txId < y.txId ? -1 : 1));
    p.standouts = standouts(p, mine, isoToday(at));
    summary[pid] = s;
  }
  return summary;
}
