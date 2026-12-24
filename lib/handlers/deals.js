import { getSession, readJson as readBody, sameOrigin } from "../auth.js";
import { readJson, writeJson } from "../store.js";
import { BALANCE_PATH, defaultBalance } from "../balance.js";
import { DEALS_PATH, defaultDeals, cleanDeal, describeChange, closeDeal } from "../deals.js";

// Planned deals, shared by both sign-ins.
// GET  -> { version, deals, trash, log }
// POST { version, op, ... } ops: save { deal }, toggle { id, on }, remove { id }, restore { id }, close { id, final }
const PROPS_PATH = "data/properties.json", LOANS_PATH = "data/loans.json";
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Chicago" });

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "private, no-store");
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: "Sign in first." });
  const data = (await readJson(DEALS_PATH, null)) || defaultDeals();
  if (req.method === "GET") return res.status(200).json(data);
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed." });
  if (!sameOrigin(req)) return res.status(403).json({ error: "Request blocked." });
  const b = await readBody(req);
  if (Number(b.version) !== data.version) return res.status(409).json({ error: "Someone else changed the planned deals a moment ago. The latest version is loaded; please redo your change.", data });
  const who = session.email, at = new Date().toISOString();
  const log = (d, change) => { data.log = [{ at, by: who, id: d.id, name: d.name, change }].concat(data.log || []).slice(0, 500); };
  const find = () => { const d = data.deals.find((x) => x.id === b.id); if (!d) throw new Error("That deal no longer exists. Refresh the page."); return d; };
  const writes = [];
  try {
    if (b.op === "save") {
      const i = b.deal && b.deal.id ? data.deals.findIndex((x) => x.id === b.deal.id) : -1;
      if (b.deal && b.deal.id && i < 0) throw new Error("That deal no longer exists. Refresh the page.");
      const prev = i >= 0 ? data.deals[i] : null;
      if (prev && prev.status === "closed") throw new Error("This deal has closed. Change the building or loan on the Properties tab.");
      if (!prev && data.deals.length >= 40) throw new Error("Remove a deal before adding another.");
      const d = cleanDeal(b.deal, prev);
      Object.assign(d, prev ? { createdAt: prev.createdAt, createdBy: prev.createdBy } : { createdAt: at, createdBy: who }, { updatedAt: at, updatedBy: who });
      if (prev) { const ch = describeChange(prev, d); data.deals[i] = d; log(d, ch || "Saved with no changes"); } else { data.deals.push(d); log(d, "Added"); }
    } else if (b.op === "toggle") {
      const d = find(); d.on = b.on === true; log(d, d.on ? "Included in the forecast" : "Left out of the forecast");
    } else if (b.op === "remove") {
      const d = find(); data.deals = data.deals.filter((x) => x !== d); data.trash = [{ ...d, removedAt: at, removedBy: who }].concat(data.trash || []).slice(0, 40); log(d, "Removed");
    } else if (b.op === "restore") {
      const d = (data.trash || []).find((x) => x.id === b.id); if (!d) throw new Error("That deal is no longer in the removed list.");
      data.trash = data.trash.filter((x) => x !== d); delete d.removedAt; delete d.removedBy; data.deals.push(d); log(d, "Restored");
    } else if (b.op === "close") {
      const d = find();
      const [bal, props, loans] = await Promise.all([readJson(BALANCE_PATH, null), readJson(PROPS_PATH, null), readJson(LOANS_PATH, null)]);
      const B = bal || defaultBalance();
      const { final, dirty } = closeDeal(d, b.final || {}, { bal: B, props, loans, who, at, today: today() });
      if (dirty.props) { props.version = (props.version || 0) + 1; props.updatedAt = at; props.updatedBy = who; writes.push([PROPS_PATH, props]); }
      if (dirty.loans) writes.push([LOANS_PATH, loans]);
      if (dirty.bal) { B.version = (B.version || 0) + 1; B.updatedAt = at; B.updatedBy = who; writes.push([BALANCE_PATH, B]); }
      Object.assign(d, { status: "closed", closedAt: at, closedBy: who, final });
      log(d, `Closed ${final.closeDate}`);
    } else throw new Error("Unknown action.");
  } catch (e) { return res.status(400).json({ error: e.message }); }
  data.version += 1; data.updatedAt = at; data.updatedBy = who;
  // The deal is marked closed first: if a later write fails, closing again can't add the building or the cash twice.
  try { await writeJson(DEALS_PATH, data); for (const [path, value] of writes) await writeJson(path, value); }
  catch (err) { console.error("deals save failed", err); return res.status(500).json({ error: writes.length ? "Part of the closing didn't save. Check the Overview before trying again." : "Couldn't save. Try again." }); }
  return res.status(200).json(data);
}
