import { getSession } from "../lib/auth.js";
import { guarded, readJson, PORTFOLIO_PATH } from "../lib/store.js";
import { computeAnalytics } from "../lib/analytics.js";
import { readStore, readArchive, allAccounts } from "../lib/plaidcore.js";
import { portfolioAccount, otherBuys, accountIncome } from "../lib/feeds.js";
import { cachedDividends } from "../lib/eod.js";
import { BALANCE_PATH } from "../lib/balance.js";
import { withLots } from "../lib/schwablots.js";
import { loadAccounts } from "../lib/schwabaccts.js";
import { canLinkVista } from "../lib/handlers/balance.js";

export default guarded(async function handler(req, res) {
  res.setHeader("Cache-Control", "private, no-store");
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: "Sign in to view analytics." });
  const portfolio = await withLots(await readJson(PORTFOLIO_PATH));
  if (!portfolio) return res.status(404).json({ error: "No account files have been uploaded yet." });
  // Buys in the other connected investment accounts (the IRA, Roths…) count for the wash-sale check.
  let accounts = null, portfolioAccountId = null, schwabAccounts = null;
  try {
    const [store, archive, bal, divs] = await Promise.all([readStore(), readArchive(), readJson(BALANCE_PATH, null), cachedDividends().catch(() => ({}))]);
    const acct = portfolioAccount(store, bal);
    const byId = Object.fromEntries(allAccounts(store).map((a) => [a.id, a]));
    portfolio._otherBuys = otherBuys(archive, acct ? acct.id : null, byId);
    portfolioAccountId = acct ? acct.id : null;
    // A Plaid holding whose distributions were never read isn't one that pays nothing; the forecast treats them differently.
    if (portfolio.positions && portfolio.positions.source === "plaid") portfolio.positions.holdings.forEach((h) => { if (!h.yield && !divs[h.symbol]) h.yieldUnknown = true; });
    accounts = accountIncome(allAccounts(store), archive, divs, undefined, portfolioAccountId);
    schwabAccounts = await loadAccounts({ balance: bal, plaidAccounts: allAccounts(store), archive, canLink: canLinkVista(session) });
  } catch (e) { console.error("other buys", e.message); }
  return res.status(200).json({ ...computeAnalytics(portfolio), accountIncome: accounts, portfolioAccountId, schwabAccounts });
});
