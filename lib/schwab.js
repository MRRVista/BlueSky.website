import { parseCsv, money, isoDate } from "./csv.js";
import { isoToday } from "./dates.js";

// Classify Schwab transaction actions.
export const FLOW_ACTIONS = new Set(["MoneyLink Transfer", "Wire Received", "Wire Sent", "Wire Funds", "Journal", "Security Transfer", "Funds Received", "MoneyLink Deposit", "MoneyLink Adj"]);
export const INCOME_ACTIONS = {
  "Cash Dividend": "Cash dividend (character set on 1099)",
  "Non-Qualified Div": "Non-qualified dividend",
  "Qualified Dividend": "Qualified dividend",
  "Pr Yr Cash Div": "Cash dividend (character set on 1099)",
  "Pr Yr Non-Qual Div": "Non-qualified dividend",
  "Substitute Inc Pmt": "Substitute payment in lieu",
  "Schwab Sub Inc Cr": "Substitute payment in lieu",
  "Credit Interest": "Interest",
  "Bond Interest": "Interest",
  "Return Of Capital": "Return of capital",
  "Long Term Cap Gain": "Capital gain distribution",
  "Short Term Cap Gain": "Capital gain distribution",
  "Cash In Lieu": "Cash in lieu",
  // A payment that is reinvested is income all the same; the shares it buys are a separate "Reinvest Shares" row.
  "Reinvest Dividend": "Cash dividend (character set on 1099)",
  "Qual Div Reinvest": "Qualified dividend",
  "Long Term Cap Gain Reinvest": "Capital gain distribution",
  "Short Term Cap Gain Reinvest": "Capital gain distribution",
  "Special Dividend": "Cash dividend (character set on 1099)",
  "Special Qual Div": "Qualified dividend",
  "Special Non Qual Div": "Non-qualified dividend",
  "Bank Interest": "Interest",
};
export const INTEREST_EXPENSE_ACTIONS = new Set(["Margin Interest", "Margin Interest Adj"]);

// Identify a Schwab export from its header cells alone (no AI, no file names).
// Works for CSVs straight from Schwab and for Excel files converted to CSV in the browser.
export function detectType(text) {
  const rows = parseCsv(String(text).slice(0, 4000)).slice(0, 6).map((r) => r.map((c) => String(c || "").trim()));
  const first = (rows[0] && rows[0][0]) || "";
  const hasRow = (...labels) => rows.some((r) => labels.every((l) => r.some((c) => c.toLowerCase().startsWith(l.toLowerCase()))));
  if (/^Investment Income/i.test(first)) return "income";
  if (rows.some((r) => /^CostBasis for Single Account/i.test(r[0] || ""))) return "lots";
  if (/^Realized Gain\/Loss/i.test(first) || hasRow("Symbol", "Closed Date", "Opened Date", "Proceeds")) return "realized";
  if (/^Positions for account/i.test(first) || hasRow("Symbol", "Mkt Val", "Cost Basis")) return "positions";
  if (/^Balances for account/i.test(first)) return "balances";
  if (hasRow("Date", "Action", "Symbol", "Description", "Amount") || rows.some(isTxHeader)) return "transactions";
  return null;
}

// Schwab Balances export: keep the raw rows; take the account value if the row is clearly labeled.
export function parseBalances(text) {
  const rows = parseCsv(text).map((r) => r.map((c) => String(c || "").trim()));
  const title = (rows[0] && rows[0][0]) || "";
  const m = title.match(/(\d{4})\/(\d{2})\/(\d{2})/) || title.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  let asOf = null;
  if (m) asOf = m[1].length === 4 ? `${m[1]}-${m[2]}-${m[3]}` : `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`;
  let value = null;
  for (const r of rows) {
    if (/^(Total )?Account Value/i.test(r[0] || "")) {
      const v = r.slice(1).map(money).find((n) => n !== 0);
      if (v) { value = v; break; }
    }
  }
  return { asOf, value, rows: rows.slice(0, 200) };
}

// Transactions come in two layouts: schwab.com ("Date, Action, Symbol, Description, Quantity, Price, Fees & Comm, Amount")
// and Schwab's advisor platform ("Date, Settlement date, Type, Symbol/CUSIP, Quantity, Description, Price, Amount, Account fee, …, Status").
const isTxHeader = (r) => r[0] === "Date" && (r[1] === "Action" || (r.includes("Type") && r.includes("Symbol/CUSIP") && r.includes("Amount")));

// The advisor platform's name for an action -> schwab.com's, so flows keep the same key whichever export they came from.
const ACTION_NAMES = { "Wire Funds Received": "Wire Received" };

// The advisor platform's exports name one account in full near the top; null when the file doesn't.
export function exportAccount(text) {
  const top = parseCsv(String(text).slice(0, 2000)).slice(0, 4).map((r) => String(r[0] || "").trim());
  const t = top.map((x) => x.match(/^Transactions for account (\d{8,})/)).find(Boolean);
  return t ? t[1] : top.some((x) => /^CostBasis for Single Account/i.test(x)) && /^\d{8,}$/.test(top[0]) ? top[0] : null;
}

// Cost Basis export (advisor platform): every open lot as of its date. Each holding has a summary row, then one row per lot;
// lots is null when a holding's lots don't add up to its summary (exported with the lots hidden).
export function parseCostBasis(text) {
  const rows = parseCsv(text).map((r) => r.map((c) => String(c || "").trim()));
  const asOf = isoDate((rows.find((r) => /^CostBasis for Single Account/i.test(r[0] || "")) || [])[0]);
  const hi = rows.findIndex((r) => r[0] === "Symbol" && r.includes("Acquired/Opened"));
  if (!asOf || hi < 0) return { asOf, lots: null };
  const col = (label) => rows[hi].findIndex((h) => h === label);
  const c = { opened: col("Acquired/Opened"), qty: col("Quantity"), cost: col("Cost Basis") };
  const held = {}, sum = {}, lots = [];
  for (const r of rows.slice(hi + 1)) {
    const symbol = (r[0] || "").toUpperCase(), qty = money(r[c.qty]);
    if (!/^[A-Z][A-Z0-9.\-]{0,9}$/.test(symbol) || !(qty > 0)) continue;
    const opened = isoDate(r[c.opened]);
    if (!opened) { held[symbol] = (held[symbol] || 0) + qty; continue; }
    sum[symbol] = (sum[symbol] || 0) + qty;
    lots.push({ symbol, opened, qty, cost: money(r[c.cost]) });
  }
  const whole = lots.length > 0 && Object.keys(held).every((s) => Math.abs(held[s] - (sum[s] || 0)) < 0.001);
  return { asOf, lots: whole ? lots : null };
}

export function parseTransactions(text) {
  const rows = parseCsv(text).map((r) => r.map((c) => String(c || "").trim()));
  const hi = rows.findIndex(isTxHeader);
  if (hi < 0) return [];
  const col = (...names) => rows[hi].findIndex((h) => names.includes(h));
  const c = { action: col("Action", "Type"), symbol: col("Symbol", "Symbol/CUSIP"), description: col("Description"), quantity: col("Quantity"),
    price: col("Price"), fees: rows[hi].findIndex((h) => /^(Fees|Account fee)/.test(h)), amount: col("Amount"), status: col("Status") };
  const out = [];
  for (const r of rows.slice(hi + 1)) {
    const date = isoDate(r[0]);
    if (!date || (c.status >= 0 && r[c.status] && r[c.status] !== "Complete")) continue; // pending orders come back once they settle
    out.push({
      date,
      action: ACTION_NAMES[r[c.action]] || r[c.action] || "",
      symbol: r[c.symbol] === "NO NUMBER" ? "" : r[c.symbol] || "",
      description: r[c.description] || "",
      quantity: money(r[c.quantity]),
      price: money(r[c.price]),
      fees: money(r[c.fees]),
      amount: money(r[c.amount]),
    });
  }
  return out;
}

export function parseRealized(text) {
  const rows = parseCsv(text);
  const title = (rows[0] && rows[0][0]) || "";
  const range = title.match(/from (\d{2}\/\d{2}\/\d{4}) to (\d{2}\/\d{2}\/\d{4})/);
  const from = range ? isoDate(range[1]) : null;
  const to = range ? isoDate(range[2]) : null;
  const hi = rows.findIndex((r) => r[0] === "Symbol" && r[2] === "Closed Date");
  const lots = [];
  for (const r of rows.slice(hi + 1)) {
    const closed = isoDate(r[2]);
    if (!r[0] || !closed) continue;
    lots.push({
      symbol: r[0].trim(),
      name: (r[1] || "").trim(),
      closed,
      opened: isoDate(r[3]),
      quantity: money(r[4]),
      proceeds: money(r[7]),
      cost: money(r[8]),
      gain: money(r[9]),
      lt: money(r[11]),
      st: money(r[12]),
      term: (r[13] || "").trim(),
      wash: /yes/i.test(r[15] || ""),
      disallowed: money(r[16]),
    });
  }
  const year = (to || from || "").slice(0, 4) || isoToday().slice(0, 4);
  return { year, from, to, lots };
}

// A Realized Gain/Loss file as one record per calendar year closed in, each with the part of the file's dates in that year.
export function realizedYears(text) {
  const { year, from, to, lots } = parseRealized(text);
  const years = new Set(lots.map((l) => l.closed.slice(0, 4)));
  if (from && to) for (let y = +from.slice(0, 4); y <= +to.slice(0, 4); y++) years.add(String(y));
  if (!years.size) years.add(year);
  const clip = (d, lo, hi) => (d == null ? null : d < lo ? lo : d > hi ? hi : d);
  return [...years].sort().map((y) => ({ year: y, from: clip(from, `${y}-01-01`, `${y}-12-31`), to: clip(to, `${y}-01-01`, `${y}-12-31`), lots: lots.filter((l) => l.closed.startsWith(y)) }));
}
// A newer file takes the place of everything in its dates; sales an earlier file has outside them stay.
export function mergeRealized(old, r) {
  if (!old || !old.from || !old.to || !r.from || !r.to) return r;
  const kept = old.lots.filter((l) => l.closed < r.from || l.closed > r.to);
  return { ...r, from: old.from < r.from ? old.from : r.from, to: old.to > r.to ? old.to : r.to, lots: kept.concat(r.lots) };
}

export function parsePositions(text) {
  const rows = parseCsv(text);
  const title = (rows[0] && rows[0][0]) || "";
  const m = title.match(/(\d{4})\/(\d{2})\/(\d{2})/);
  const asOf = m ? `${m[1]}-${m[2]}-${m[3]}` : isoToday();
  const account = (title.match(/account (.*?) as of/) || [])[1] || "";
  const hi = rows.findIndex((r) => r[0] === "Symbol");
  const header = rows[hi] || [];
  const col = (label) => header.findIndex((h) => h.startsWith(label));
  const c = {
    desc: col("Description"), mv: col("Mkt Val"), yld: col("Div Yld"), qty: col("Qty"), price: col("Price"),
    pct: col("% of Acct"), cost: col("Cost Basis"), gain: col("Gain $"), gainPct: col("Gain %"),
    lastDiv: col("Last Div"), exDiv: col("Ex-Div"), payDate: col("Div Pay Date"), marginReq: col("Margin Req"), type: col("Asset Type"),
  };
  const holdings = [];
  let cash = 0, net = 0;
  for (const r of rows.slice(hi + 1)) {
    const sym = (r[0] || "").trim();
    if (!sym) continue;
    if (/^Cash/i.test(sym)) { cash = money(r[c.mv]); continue; }
    if (/^(Positions|Account) Total/i.test(sym)) { net = money(r[c.mv]); continue; }
    holdings.push({
      symbol: sym, description: r[c.desc], marketValue: money(r[c.mv]), yield: money(r[c.yld]) / 100,
      quantity: money(r[c.qty]), price: money(r[c.price]), costBasis: money(r[c.cost]), gain: money(r[c.gain]),
      lastDiv: money(r[c.lastDiv]), exDiv: isoDate(r[c.exDiv]), payDate: isoDate(r[c.payDate]),
      marginReq: money(r[c.marginReq]), assetType: r[c.type],
    });
  }
  const gross = holdings.reduce((a, h) => a + h.marketValue, 0);
  if (!net) net = gross + cash;
  return { asOf, account, holdings, cash, gross, margin: cash < 0 ? -cash : 0, net };
}

export function parseIncome(text) {
  const rows = parseCsv(text);
  if (/no investment income/i.test(String(text))) return { rows: [], empty: true };
  return { rows: rows.slice(1).filter((r) => r.some((v) => v && v.trim())), empty: false };
}
