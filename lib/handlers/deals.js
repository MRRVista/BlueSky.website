import { getSession, readJson as readBody, sameOrigin } from "../auth.js";
import { readJson, writeJson } from "../store.js";
import { BALANCE_PATH, defaultBalance } from "../balance.js";
import { DEALS_PATH, defaultDeals, cleanDeal, cleanFacts, describeChange, closeDeal, enrichDeal } from "../deals.js";

// Planned deals, shared by both sign-ins.
// GET  -> { version, deals, trash, log }
// `pages` holds the facts shown on each owned building's tab, by property id.
// POST { version, op, ... } ops: facts { page, facts }, import { deals, pages, corrections }, save { deal }, toggle { id, on }, remove { id }, restore { id }, close { id, final }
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
      if (prev && prev.status === "closed") throw new Error("This deal has closed. Change the building or loan on the building's tab.");
      if (!prev && data.deals.length >= 40) throw new Error("Remove a deal before adding another.");
      const d = cleanDeal(b.deal, prev);
      Object.assign(d, prev ? { createdAt: prev.createdAt, createdBy: prev.createdBy } : { createdAt: at, createdBy: who }, { updatedAt: at, updatedBy: who });
      if (prev) { const ch = describeChange(prev, d); data.deals[i] = d; log(d, ch || "Saved with no changes"); } else { data.deals.push(d); log(d, "Added"); }
    } else if (b.op === "facts") {
      const page = String(b.page || "");
      const props = await readJson(PROPS_PATH, null);
      if (!props || !Object.hasOwn(props.properties, page)) throw new Error("That building no longer exists. Refresh the page.");
      data.pages = data.pages || {}; data.pages[page] = { facts: cleanFacts(b.facts) };
      log({ id: page, name: props.properties[page].name }, "Building facts edited");
    } else if (b.op === "import") {
      // A prepared file: new deals and facts are added. A deal already here (same name) keeps everything entered and only
      // gains what it lacks; `corrections` change a figure only while it still holds the value being corrected.
      const have = new Set(data.deals.map((d) => d.name.toLowerCase())), at0 = (n) => data.deals.findIndex((x) => x.name.toLowerCase() === String(n || "").trim().toLowerCase());
      let added = 0;
      for (const raw of (Array.isArray(b.deals) ? b.deals : []).slice(0, 20)) {
        const i = at0(raw && raw.name);
        if (i >= 0) {
          const cur = data.deals[i], d = enrichDeal(cur, raw);
          if (d) { log(cur, `From an import file: ${describeChange(cur, d)}`); data.deals[i] = Object.assign(d, { updatedAt: at, updatedBy: who }); added++; }
          continue;
        }
        if (!raw || !raw.kind) continue; // additions meant for a deal that isn't here
        const d = cleanDeal({ ...raw, id: undefined });
        have.add(d.name.toLowerCase());
        Object.assign(d, { createdAt: at, createdBy: who, updatedAt: at, updatedBy: who }); data.deals.push(d); log(d, "Added from an import file"); added++;
      }
      for (const c of (Array.isArray(b.corrections) ? b.corrections : []).slice(0, 20)) {
        const i = at0(c && c.deal), d = i >= 0 ? enrichDeal(data.deals[i], {}, c.fields) : null;
        if (d) { log(d, `From an import file${c.why ? ` (${String(c.why).slice(0, 200)})` : ""}: ${describeChange(data.deals[i], d)}`); data.deals[i] = Object.assign(d, { updatedAt: at, updatedBy: who }); added++; }
      }
      const props = await readJson(PROPS_PATH, null);
      let propsChanged = false;
      for (const [page, v] of Object.entries(b.pages && typeof b.pages === "object" ? b.pages : {}).slice(0, 20)) {
        if (!props || !Object.hasOwn(props.properties, page)) continue;
        data.pages = data.pages || {}; const cur = (data.pages[page] && data.pages[page].facts) || [], seen = new Set(cur.map((f) => `${f.group}|${f.label}`));
        const more = cleanFacts(v && v.facts).filter((f) => !seen.has(`${f.group}|${f.label}`));
        if (more.length) { data.pages[page] = { facts: cur.concat(more).slice(0, 200) }; log({ id: page, name: props.properties[page].name }, `${more.length} facts added from an import file`); added++; }
        // The building's size, only where none is on file.
        const sf = Number(v && v.squareFeet), p = props.properties[page];
        if (sf > 0 && sf < 1e8 && !(p.building || {}).squareFeet && !(p.profile || {}).grossSf) {
          p.building = { ...(p.building || {}), squareFeet: sf }; p.profile = { ...(p.profile || {}), grossSf: sf };
          p.log = [{ at, by: who, change: `Size set to ${sf.toLocaleString("en-US")} square feet from an import file` }].concat(p.log || []).slice(0, 300);
          propsChanged = true; added++;
        }
      }
      if (propsChanged) { props.version = (props.version || 0) + 1; props.updatedAt = at; props.updatedBy = who; writes.push([PROPS_PATH, props]); }
      if (!added) throw new Error("Everything in that file is already here.");
      if (data.deals.length > 40) throw new Error("That would be more than 40 deals. Remove some first.");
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
  catch (err) { console.error("deals save failed", err); return res.status(500).json({ error: writes.length && b.op === "close" ? "Part of the closing didn't save. Check the Overview before trying again." : "Couldn't save. Try again." }); }
  return res.status(200).json(data);
}
