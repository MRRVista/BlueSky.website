// Layout settings shared by both sign-ins (data/layout.json). The AI Assistant writes here through the same handler.
import { getSession, readJson as readBody, sameOrigin } from "../auth.js";
import { readJson, writeJson } from "../store.js";
import { LAYOUT_PATH, KEEP, emptyStore, applyChanges } from "../layout.js";

const show = (d) => ({ version: d.version, layout: d.layout, updatedBy: d.updatedBy || null, updatedAt: d.updatedAt || null, canUndo: d.history.length > 0, history: d.history.map((x) => ({ at: x.at, by: x.by, change: x.change })) });

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: "Sign in first." });
  const d = (await readJson(LAYOUT_PATH, null)) || emptyStore();
  if (req.method === "GET") return res.status(200).json(show(d));
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed." });
  if (!sameOrigin(req)) return res.status(403).json({ error: "Request blocked." });
  const b = await readBody(req);
  const at = new Date().toISOString();
  try {
    if (b.op === "undo") {
      const last = d.history.shift();
      if (!last) throw new Error("There is no earlier layout to go back to.");
      d.layout = last.before;
    } else if (b.op === "change") {
      const next = applyChanges(d.layout, b.changes, b.inventory);
      if (b.check) return res.status(200).json({ ok: true });
      // Each entry keeps the layout as it was before that change, so undo steps back one approved change at a time.
      d.history = [{ at, by: session.email, change: String(b.note || "Layout changed").slice(0, 300), before: d.layout }].concat(d.history).slice(0, KEEP);
      d.layout = next;
    } else throw new Error("Unknown action.");
  } catch (e) { return res.status(400).json({ error: e.message }); }
  d.version += 1; d.updatedBy = session.email; d.updatedAt = at;
  try { await writeJson(LAYOUT_PATH, d); }
  catch (err) { console.error("layout save failed", err); return res.status(500).json({ error: "Couldn't save. Try again." }); }
  return res.status(200).json(show(d));
}
