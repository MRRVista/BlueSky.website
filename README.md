# bluesky.website

Blue Sky Investment Group — sign-in page and the 5100 Main Equity Strip report. Hosted on Vercel; deploys on push to `main`.

## Routes
| Path | What it is |
|---|---|
| `/` | Sign-in page |
| `/home` | Signed-in home: Overview (landing page), Performance, Income, Cash Flow, Planned Deals, Tax Plan, AI Assistant, Canvass, Admin, and an **Other** menu in three groups: Workspace (Properties, Documents, Inputs, Valuation, Account Split, Transactions, Discussion Topics, Watch Items), Dashboards (Dashboard - Historical, Dashboard - Forward, Income - Plan vs Real) and Workbook (Statement Log, Assumptions, Forecast Model, Loan & Closing, Schwab Tracker, Matt's, Real #s) |
| `/upload` | Schwab exports, statement PDFs and the report workbook |
| `/account` | Change password |
| `/api/login`, `/api/logout`, `/api/me`, `/api/change-password` | Auth endpoints |
| `/api/report` | Report data (signed-in only); POST replaces it with a workbook read on the Upload page |

## Accounts
Only the emails in `lib/auth.js` → `ALLOWED_EMAILS` can sign in.

## How auth works
- Passwords are hashed with scrypt. No plaintext passwords live in this repo.
- Starting hashes come from the `USERS_SEED` environment variable (JSON `{ "email": "scrypt$..." }`).
- When a user changes their password, the new hash is written to a **private** Vercel Blob store (`BLOB_READ_WRITE_TOKEN`) and overrides the seed.
- Sessions are HMAC-signed, HttpOnly cookies (`SESSION_SECRET`), valid 7 days. Changing a password signs out every other session.

## Environment variables (set in Vercel, never committed)
- `SESSION_SECRET` — random 64+ char string
- `USERS_SEED` — starting password hashes
- `BLOB_READ_WRITE_TOKEN` — added automatically by the connected Blob store

## Report (signed-in home)
The workbook data is **not** in this repo; it lives in the private Blob store at `data/report.json` and is served only to signed-in users by `/api/report`.

To refresh after a new workbook: drop the `.xlsx` on the Upload page. `public/workbook.js` reads it in the browser (same output as `tools/extract.py`), files the original in Documents under Reports & models, and replaces the report. Each previous version is kept in `data/report-history/`.

`tools/extract.py <workbook.xlsx> report.json` still produces the same JSON for a manual upload.

Old links `#gains` and `#tax` open the merged Performance and Income tabs.

## Overview and Cash Flow
`public/wealth.js` combines the Schwab positions (`/api/analytics`), the properties (`/api/properties`), every Admin-tab loan (`/api/loans`) and the balance sheet (`/api/balance`).
- **Balance sheet** (`public/bsheet.js`, `lib/handlers/balance.js`, store `data/balance.json`): assets on top, liabilities below (shown negative), net worth at the bottom. Rows are the Schwab account, each property, each Inputs account, each Admin loan, Properties-tab mortgages and the implied margin loan, plus anything added on the Overview by hand or from a Plaid account. Types follow VistaWealthOffice's list (`lib/acctypes.js`) plus Margin loan, Medical Office, Retail and Mixed-use Commercial. Add, remove (restorable), drag or arrow to reorder, tag any row to a Plaid account, and link each liability to an asset. Linking an Admin loan writes its "Secured by". Adding a real-estate row creates a property on the Properties tab; removing it archives the property with its history. The first load matches existing rows to the Plaid accounts already connected and marks each automatic match for confirmation.
- **Vista accounts (VistaBalancer link)** (`lib/vistalink.js`, store `data/vista.json`): the accounts Vistamark manages come from VistaBalancer server to server, the VistaLinks way: one direction, GET only, a shared key that never reaches a browser. "+ Add asset" offers **A Vista account (VistaBalancer link)** beside "Enter by hand" and "A Plaid account"; accounts not yet on the sheet are listed under "Vista accounts ready to add" (Add, Add as…, or keep off), and an asset added on the Overview can be tagged to one from Edit. A Vista row takes its value from the link on every read. Only Matt's sign-in (`VISTA_LINKER` in `lib/handlers/balance.js`) is offered the option, sees the accounts the link lists, and can add, tag, dismiss or refresh them; anyone else sees only the Vista rows already on the sheet.
  - **Vista and Plaid on the same account** (`lib/pair.js`, 2026-12-15): an asset added on the Overview can carry a Vista tag and a Plaid tag together. `/api/balance` answers with `pairs` (per row: what each feed says, which one supplies the value, the gap, and `agree` / `timing` / `differs` or which feed is missing), `pairSuggest` (a partner found in the other feed by the account's last four digits; one click on "Link the two" ties them), `pairDoubles` (two visible rows that look like one account) and `pairReady` (an account waiting to be added that is already on the sheet through the other feed). Vista supplies the value; Plaid takes over when VistaBalancer's value is more than `STALE_DAYS` (5) older than Plaid's last refresh and the Plaid connection is healthy, or when VistaBalancer stops listing the account. Either feed carries the row alone, and untagging one leaves the other in place. They agree within 0.25% (or $25); values dated different days may differ by 1.5% a day, up to 5%, before the row is flagged in Needs attention. Changing a Vista tag is still Matt's sign-in only; tagging Plaid is open to both. Nothing is written back to VistaBalancer or Plaid.
  - Where the accounts come from (live 2026-12-15): in VistaBalancer (v10.99.907) the VistaLinks page has a Blue Sky card, drawn for Matt's sign-in alone, where he ticks the accounts to share and presses Share. vistarandall.app (`/api/links/bluesky`, v1.586.0) reads that one record with the firm's read key, refuses one Matt did not save, and hands this site six named fields per account, never an account number. This site holds no key that reads the firm's book. Values move when Matt's sign-in loads VistaBalancer.
  - Settings on the bluesky-website Vercel project (both set 2026-12-15): `VISTALINKS_VISTABALANCER_KEY` (equals `VISTALINKS_BLUESKY_KEY` on the vistarandall project) and `VISTALINKS_VISTABALANCER_URL` (`https://vistarandall.app/api/links/bluesky`). Until both exist the option says the link isn't connected yet and names what is missing; nothing is called.
  - What VistaBalancer must answer: `200 { ok: true, snapshot: { accounts: [{ id, custodian, name, mask or number, registration?, type?, value, cash?, asOf? }], dataDate: "YYYY-MM-DD", renderedAt: ISO time, build? } }` to a GET carrying `x-vistalinks-key`. `id` must stay the same from one read to the next; `type` may be one of the ids in `lib/acctypes.js`, otherwise it is worked out from the registration and name. Only the last four characters of an account number are kept. 401/403, 404, 409 and 503 are reported as key rejected, nothing shared yet, list not saved by Matt, and key not set on the other side.
  - Read at most every 15 minutes when the Overview loads, on the daily job, and on Refresh. When the link fails, the last good snapshot stays, marked with the error; an account the link stops listing keeps its last value and says so.
- **Needs attention** (`public/attention.js`): missed rent, transactions to review, possible tenants, lease critical dates, tax-lot mismatches, possible wash sales, loan maturities, Plaid connections needing a reconnect.
- Property value = NOI ÷ the market cap rate set on the Properties tab (or the entered value). NOI is the ledger's last 12 months, or the pro forma until a year of rent is on file.
- A property mortgage entered on the Properties tab is used only when no Admin loan secures that property. Plaid-tagged loans use the Plaid balance with the Admin/Properties terms.
- The forecaster's assumptions and custom cash flows are shared through `/api/plan` (`data/plan.json`). Tax rates come from the Income tab.

## Account Split
`lib/split.js` (served by `/api/split`, shown by `public/split.js`) divides the Schwab account into **5100 Main** (the 3/2/2026 refinance wire) and **Legacy** (the value before the wire plus every later deposit and withdrawal).
- Gains are split period by period between valuation points (month-end statements, positions exports) by each sleeve's time-weighted capital, and balances carry forward. Margin interest that accrued before the wire is Legacy's alone. The as-of date defaults to 9/30/2026 and can be changed; any date with an account value on file can be shown.
- Margin tracing rebuilds the daily cash balance from the positions exports and transactions. New borrowing takes the use of what it paid for (withdrawals: the use set on the tab, personal by default; purchases: investment); money coming in repays personal, then investment, then rental (Treas. Reg. 1.163-8T(d)). Each bill is split by average daily balance by use. Schwab interest adjustments follow the split of the bill they correct.
- The sleeve, use, note and reviewed flag for each flow are shared through `data/split.json`. The share-by-share move uses the latest positions export.

## Inputs, Tax Plan and Valuation
`public/inputs.js` (tabs) with `/api/inputs` (`lib/handlers/inputs.js`, store `data/inputs.json`), `/api/caprates` and `/api/plaid`.
- **Inputs** edits every assumption: accounts outside …965 (the IRA), each building's value, mortgage, rent roll, expenses, depreciation, cost segregation, share of mortgage interest traced to investments and sale assumptions; Admin loans and Fed Funds spreads; the tax profile; and the tax-law parameters. Building values and mortgages are written to `data/properties.json` and loans to `data/loans.json`, so every tab reads one source. The quick marginal rates are shared with the Performance, Income and Cash Flow tabs (`BSDash.setTax`). Every change is logged.
- First load seeds (10/7/2026): 5100 Main $8M value with a $5M placeholder mortgage, 333 Chestnut switched on at $18M with a $4.5M placeholder mortgage (both 6%, 30 years), and Jen's $250K Schwab IRA. Seeds never overwrite entered values.
- **Tax Plan** runs `lib/taxengine.js`: Schedule B/D (capital-loss netting, $3,000 limit, carryforwards), Schedule E with straight-line, MACRS cost segregation and bonus, Form 8582 passive limits, Form 4952 investment interest (margin plus traced mortgage interest), SALT cap, QBI (Form 8995), progressive brackets with the 0/15/20% stack, NIIT (Form 8960), Illinois with the bonus addback, and a hypothetical sale (§1245, unrecaptured §1250, §1231, 1031). Parameters in `lib/taxparams.js` (2026, with sources) and overridable on the Inputs page.
- **Valuation** is a cap-rate calculator; "Search current cap rates" asks Claude with web search for broker surveys and comparable sales (needs `ANTHROPIC_API_KEY`) and saves the result per building in `data/caprates/`.
- **Plaid** uses the Vistamark Plaid client id; set `PLAID_SECRET` (same as vistarandall), optionally `PLAID_ENV=sandbox`, and `PLAID_REDIRECT_URI=https://bluesky.website/home` (allow-listed in the Plaid dashboard) for OAuth banks such as Schwab. Access tokens are AES-GCM encrypted in `data/plaid.json`. Matt and Jen connect or remove accounts.

## Plaid, transaction archive and feeds
`lib/plaidcore.js`, `lib/plaidsync.js`, `lib/handlers/plaid.js`; stores `data/plaid.json` (encrypted tokens) and `data/archive/transactions.json`.
- One **Connect an account** button: Transactions required, Investments and Liabilities wherever the institution supports them, 24 months of history. Connections made before this button carry one product and 90 days; **Reconnect for full access** relinks them, retires the old connection, moves every tag to the new account ids and folds the old history into the new (rows that arrive later under new ids are de-duplicated on each sync).
- The archive keeps every transaction permanently (past Plaid's 24 months), follows Plaid's corrections and removals, and keeps edits (category, property, note). The **Transactions** tab (`public/txns.js`, `/api/archive`) searches, edits and exports it.
- Daily cron (`/api/work?r=daily`, 8am Central): Fed Funds, then every connection with cached balances. **Refresh live balances** on the Inputs tab asks banks for real-time balances (billed by Plaid).
- Feeds (`lib/feeds.js`): the …965 account's investment transactions become Schwab-style rows for dates Schwab uploads don't cover (`txRanges`); Plaid holdings become a positions snapshot enriched with EODHD dividends (`lib/eod.js`: trailing yield, last dividend, ex-div and pay dates); a daily Plaid balance valuation point. Schwab uploads always win for their dates.
- Property ledgers (`lib/propfeed.js`): transactions in each property's tagged accounts (and any transaction tagged to it on the Transactions tab) become rent, expenses, transfers or loan payments. Rent is detected from deposits by the same payer at the same amount (within 3%) for 3+ consecutive months; confirmed tenants post automatically; new payees go to **To review**; "Remember" saves a payee rule. Property taxes are recognized by county treasurer/collector payees. A building with no tagged account is matched to a connected bank account named for it (street number required when it has an address) the next time properties load; choosing accounts by hand always wins. Waiting items the feed recognizes (named payers with deposits in 3+ months, known expense payees) count in the building's figures as an unconfirmed estimate; unnamed deposits, checks, owner money and income tax are listed as not counted. **To review** sorts by payee (`reviewPayees`).

## Tax lots
`lib/lots.js`, returned in `/api/analytics` as `lots` and shown on the Tax Plan tab. Rebuilt from every Schwab transaction: Schwab's Realized Gain/Loss lots where the export covers the date, otherwise Schwab's Tax Lot Optimizer order (short-term losses, long-term losses, no gain, long-term gains, short-term gains; highest cost first). Checked against the latest holdings; Schwab's wash-sale basis adjustments are carried on the replacement lots. Sales after the last realized export count in the tax plan until Schwab's file covers them; possible wash sales check buys in every connected investment account.

## Planned deals
`public/deals.js` (tab, forecast math), `lib/deals.js` (cleaning, closing), `lib/handlers/deals.js` (`/api/deals`, store `data/deals.json`). A deal is a **refinance**, a **purchase** (rent roll, expenses, fix-up by year, value when done) or a **project** (cost, loan, per-kWh income). No figures are in this repo; everything is entered on the tab.
- Planned deals never change today's balance sheet, net worth or the Overview's 12-month cash flow. The Overview shows a before-and-after table; the Cash Flow tab includes them when "Include planned deals" is ticked (assumption `includeDeals`), each from its own month. Loan proceeds, purchase price and fix-up money go to cash and net worth on their own line, not into after-tax cash flow.
- A planned building is carried at price plus fix-up money spent, not at its hoped-for value.
- **Building tabs** (`public/buildings.js`): Chestnut, Main and Chicago (planned) each gather one building's value and returns, planned deals, facts, watch items, documents and full property page. Buildings are matched by name; "(planned)" drops off once the building is owned. Facts with no field of their own are rows in `data/deals.json` (`facts` on a deal, `pages[<property id>].facts` for an owned building).
- **Import a file** (Planned Deals tab, or the Chicago tab while it's empty) takes prepared JSON `{ deals, pages }`; `matchBuilding` and `matchOldLoan` are words matched to the live rows' names. Anything already there is skipped.
- **Mark closed** takes the final figures. A refinance hides the old loan row and puts the new loan on the building (Properties-tab mortgage), with an optional row for the cash. A purchase adds the building to the Properties tab and balance sheet; its fix-up plan keeps running in the forecast while its box is ticked.

## Properties, leases and metrics
`public/props.js` + `public/propx.js`. Each property: profile (rentable/gross SF, use mix adding to 100%, equity invested), tagged bank accounts, tenants and a 12-month rent grid with missed-rent alerts, the To review list (post, split across categories or properties, transfer, ignore), leases, loans (Plaid liability detail where the lender reports it), property tax/insurance/basis/reserves, and metrics (occupancy, economic occupancy, rent/SF by use, NOI, opex ratio, WALT, concentration, DSCR, debt yield, LTV, cap rate, cash-on-cash, equity multiple).
- **Leases** (`lib/handlers/leases.js`, queue `data/leases/pending.json`): bulk PDF upload on the Properties tab or the AI Assistant page; PDFs are filed in Documents (Property & leases), read one per request by Claude with a forced `record_lease` tool (fields with page numbers), matched to a property by address, and saved only after approval. Amendments apply to the lease they change. The **lease exhibit** shows the rent roll, expiration schedule and critical dates, exportable to Excel or printable.

## Canvass
`public/canvass.js`, `/api/canvass` (`lib/handlers/canvass.js`, store `data/canvass.json`). Matt and Jen build their own tabs by describing them; the Vistamark AI (the same model and `ANTHROPIC_API_KEY` as the AI Assistant; `CANVASS_MODEL` overrides it) writes each one and saves it with a forced `save_canvas` tool call. Tabs are shared between the two sign-ins, up to 40.
- **A tab holds no figures.** It is an HTML fragment with its script. Each time it opens, the browser builds `DATA` from the same sources as the Overview (balance sheet rows, properties with tenants and leases, the Schwab positions, the next-12-months statement, Cash Flow assumptions, Watch Items and Discussion Topics) and hands it to the tab with `INPUTS` and a few formatting helpers (`fmt`).
- **Inputs** are the assumptions a tab needs that the site doesn't have (a price, a proposed rate). The AI declares them; they are saved as data beside the tab and edited above it. A change re-runs the tab. Saved values carry over when the AI changes the tab.
- **Change with the AI** sends the current tab back with an instruction. The five versions before each change are kept (Undo the last AI change); deleted tabs can be restored from Recently deleted.
- **Isolation.** A tab runs in `<iframe sandbox="allow-scripts">` written from a string, with its own Content-Security-Policy of `default-src 'none'`: no network, no cookies, no storage, no access to the page around it. The home page sends `Content-Security-Policy: frame-src` limited to Plaid Link, so a tab cannot navigate its own frame to another site either. The only messages a tab can send the page are its height and a script error.
- One AI call builds or changes a tab and takes one to three minutes (`api/work.js` allows 300 seconds).
