// Canvass: tabs Matt and Jen build by describing them to the Vistamark AI. Each tab is a small page the AI
// writes once; it holds no figures of its own. Every time it opens, the browser hands it today's site data
// (DATA) and the tab's saved assumptions (INPUTS), and it draws from those. The page runs in a sandboxed
// frame with no network access, so it can read what it is given and nothing else.
import { getSession, readJson as readBody, sameOrigin } from "../auth.js";
import { readJson, writeJson } from "../store.js";
import { brainModel } from "../brain-model.js";
import { newId } from "../docs.js";

const PATH = "data/canvass.json";
const API = (process.env.ANTHROPIC_BASE_URL || "https://api.anthropic.com") + "/v1/messages";
const NAMES = { "mrice@vistamarkllc.com": "Matt Rice", "jen@blueskyinvestmentgroup.com": "Jen Lambert" };
export const MAX_TABS = 40, MAX_HTML = 200000, MAX_SNAPSHOT = 150000, KEEP_VERSIONS = 5;
const INPUT_TYPES = ["money", "pct", "number", "text", "date"];

const str = (v, n) => (v == null ? "" : String(v).slice(0, n).trim());
const empty = () => ({ version: 0, tabs: [], trash: [] });

export function cleanInputs(list) {
  const seen = new Set(), out = [];
  for (const i of (Array.isArray(list) ? list : []).slice(0, 60)) {
    const key = str(i && i.key, 40);
    if (!/^[a-zA-Z][a-zA-Z0-9]{0,30}$/.test(key) || seen.has(key)) continue;
    seen.add(key);
    const type = INPUT_TYPES.includes(i.type) ? i.type : "number";
    let value = i.value;
    if (type === "text") value = str(value, 300);
    else if (type === "date") value = /^\d{4}-\d{2}-\d{2}$/.test(String(value || "")) ? String(value) : "";
    else value = value === "" || value == null || !Number.isFinite(Number(value)) ? null : Number(value);
    out.push({ key, label: str(i.label, 90) || key, type, value, note: str(i.note, 240) || null, group: str(i.group, 60) || null });
  }
  return out;
}

// What the AI hands back, checked before anything is saved.
export function cleanCanvas(input = {}) {
  const html = typeof input.html === "string" ? input.html.trim() : "";
  if (!html) throw new Error("The AI didn't return a page. Try again, or describe the tab a little differently.");
  if (html.length > MAX_HTML) throw new Error("The page the AI wrote is too large to save. Ask for something simpler.");
  return { name: str(input.name, 48) || "New tab", summary: str(input.summary, 400), html, inputs: cleanInputs(input.inputs) };
}

const TOOL = {
  name: "save_canvas",
  description: "Save the tab. Call this exactly once.",
  input_schema: {
    type: "object",
    required: ["name", "summary", "inputs", "html"],
    properties: {
      name: { type: "string", description: "Short tab name, at most 40 characters, in plain words." },
      summary: { type: "string", description: "One or two sentences saying what the tab shows and what it depends on." },
      inputs: {
        type: "array",
        description: "Every assumption the tab uses that is not in DATA: figures the user gave in the request and any you had to assume. The user edits these above the tab; the page reads them from INPUTS.",
        items: {
          type: "object", required: ["key", "label", "type", "value"],
          properties: {
            key: { type: "string", description: "camelCase letters and digits, e.g. loanAmount" },
            label: { type: "string" },
            type: { type: "string", enum: INPUT_TYPES, description: "money = dollars; pct = a percent, stored as 6.9 for 6.9%; number; text; date as YYYY-MM-DD" },
            value: { description: "Starting value: a number for money, pct and number; a string for text and date. null if the user must supply it." },
            note: { type: "string", description: "Where the figure came from, or what it means, in a few words." },
            group: { type: "string", description: "Optional heading to group related inputs under." },
          },
        },
      },
      html: { type: "string", description: "The page: an HTML fragment for <body>, with its own <style> and <script> if needed. No <html>, <head> or <body> tags." },
    },
  },
};

const SYSTEM = `You build tabs for the Canvass area of bluesky.website, the private portal of Blue Sky Investment Group. Two people use it: Matt Rice (Vistamark Investments, the adviser) and Jen Lambert (the owner). They describe a tab in words; you write it and save it with the save_canvas tool.

How a tab runs
- Your HTML fragment is placed in the <body> of a sandboxed frame. It has no network access: no external scripts, stylesheets, fonts, images or fetch calls, and no localStorage or cookies. Everything must be inline.
- Before your code runs, three globals exist:
  - DATA: today's site data, rebuilt every time the tab opens. Its current contents are shown to you below so you know its shape.
  - INPUTS: an object of the tab's saved assumptions, keyed by the keys you declare in "inputs". money and number values are numbers, pct values are percents (6.9 means 6.9%), text and date values are strings; a value the user has not supplied is null.
  - fmt: helpers. fmt.usd(n, decimals=0), fmt.pct(n, decimals=1) where n is a percent such as 6.9, fmt.num(n, decimals=0), fmt.date("YYYY-MM-DD"), and fmt.pmt(annualRatePct, months, principal) for a level monthly loan payment. Each returns "—" for a missing value.
- The frame already styles body text, h2, h3, p, table, th, td, and these classes: .tiles (a grid) holding .tile blocks with .k (label), .v (figure) and .s (small note); .note (small grey text); .pos and .neg (green and red figures); td.n and th.n (right-aligned numbers); tr.total (a totals row); .scroll (wrap a wide table in it so it scrolls on a phone); .warn (an amber callout). Use them; add your own <style> only for what they don't cover.

Rules that matter most
1. Hold no figures in the page. Never type into your HTML or script a balance, value, rate, date or name that you read from DATA; read it from DATA when the page runs, so the tab stays right as the data changes. Find things by a stable field (id, key, type) or by matching a name, never by position in a list.
2. Anything that is not in DATA and came from the user's request, or that you had to assume, is an input. Declare it in "inputs" with its starting value and read it from INPUTS. The user edits inputs above the tab, and the frame reloads with the new values, so do not build your own input boxes.
3. Expect gaps. If something the tab needs is missing from DATA or an input is null, show "—" for the figures that depend on it and say plainly, in a .warn line, what is missing and where on the site to add it. Never invent a number to fill a gap.
4. Show your work: under each table or set of tiles, one .note line saying how the figures were worked out and which were assumptions.
5. Write for the two readers in plain words, short labels, no jargon without a few words of explanation. Dollars like $1,234; percents to one or two decimals; dates like 3/31/2026. It must read well on a phone: tiles wrap, wide tables sit inside .scroll.
6. This is planning analysis for the owners and their adviser, not tax or legal advice. Say so in one closing .note only when the tab turns on tax or legal treatment.
7. Keep it to what was asked. One clear page beats a dashboard of everything. For a simple chart, draw inline SVG by hand.

When you are asked to change an existing tab, you are given its current inputs and HTML. Return the whole tab again with the change made; keep the keys of existing inputs so saved values carry over.`;

async function askAI({ req, prompt, snapshot, current, who }) {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) throw Object.assign(new Error("Canvass needs the AI key (ANTHROPIC_API_KEY) on this site's Vercel project."), { code: 503 });
  const parts = [`${NAMES[who] || who} asks:\n${prompt}`];
  if (current) parts.push(`This is a change to the existing tab "${current.name}".\n\nIts inputs now (with the values saved):\n${JSON.stringify(current.inputs)}\n\nIts HTML now:\n${current.html}`);
  parts.push(`DATA as it stands today (for its shape; the values will be different tomorrow):\n${snapshot}`);
  // The model picks the tool itself (some models refuse a forced tool choice); if it answers in words instead, it is asked once more.
  const messages = [{ role: "user", content: `${parts.join("\n\n")}\n\nSave the tab now by calling the save_canvas tool. Do not reply in text.` }];
  const model = await brainModel(req, "bluesky_canvass");
  const send = async () => {
    const body = { model, max_tokens: 20000, system: SYSTEM, tools: [TOOL], tool_choice: { type: "auto" }, messages };
    let r, attempt = 0;
    for (;;) {
      r = await fetch(API, { method: "POST", headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" }, body: JSON.stringify(body) });
      if ((r.status === 429 || r.status === 529 || r.status >= 500) && attempt < 1) { attempt++; await new Promise((s) => setTimeout(s, 2000)); continue; }
      break;
    }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      const msg = j && j.error && j.error.message;
      console.error("canvass ai error", r.status, msg);
      if (r.status === 401) throw Object.assign(new Error("The AI key was rejected. Check ANTHROPIC_API_KEY in the Vercel project."), { code: 503 });
      if (r.status === 429 || r.status === 529) throw Object.assign(new Error("The AI service is busy right now. Try again in a minute."), { code: 503 });
      throw Object.assign(new Error(`The AI service returned an error${msg ? `: ${msg}` : ""}.`), { code: 502 });
    }
    return j;
  };
  let j = await send();
  let use = (j.content || []).find((c) => c.type === "tool_use" && c.name === "save_canvas");
  if (!use && j.stop_reason !== "max_tokens" && Array.isArray(j.content) && j.content.length) {
    messages.push({ role: "assistant", content: j.content }, { role: "user", content: "Call the save_canvas tool now with the finished tab." });
    j = await send();
    use = (j.content || []).find((c) => c.type === "tool_use" && c.name === "save_canvas");
  }
  if (j.stop_reason === "max_tokens") throw Object.assign(new Error("The tab was too long for the AI to finish. Ask for something smaller, or split it into two tabs."), { code: 502 });
  if (!use) throw Object.assign(new Error("The AI didn't return a page. Try again."), { code: 502 });
  return cleanCanvas(use.input);
}

// Saved values win over the starting values the AI declares, as long as the key and type still match.
export function carryValues(next, prev) {
  const old = Object.fromEntries((prev || []).map((i) => [i.key, i]));
  return next.map((i) => (old[i.key] && old[i.key].type === i.type && old[i.key].value != null && old[i.key].value !== "" ? { ...i, value: old[i.key].value } : i));
}

const listing = (d) => ({ version: d.version, tabs: d.tabs, trash: (d.trash || []).map((t) => ({ id: t.id, name: t.name, deletedBy: t.deletedBy, deletedAt: t.deletedAt })), configured: !!process.env.ANTHROPIC_API_KEY, max: MAX_TABS });

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: "Sign in first." });
  let data = (await readJson(PATH, null)) || empty();
  if (req.method === "GET") return res.status(200).json(listing(data));
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed." });
  if (!sameOrigin(req)) return res.status(403).json({ error: "Request blocked." });

  const b = await readBody(req);
  const who = session.email, at = () => new Date().toISOString();
  const log = (t, change) => { t.history = [{ at: at(), by: who, change }].concat(t.history || []).slice(0, 60); t.updatedAt = at(); t.updatedBy = who; };
  try {
    if (b.op === "create" || b.op === "revise") {
      const prompt = str(b.prompt, 6000);
      if (!prompt) throw new Error(b.op === "create" ? "Describe what the tab should show." : "Say what to change.");
      const snapshot = typeof b.snapshot === "string" ? b.snapshot : JSON.stringify(b.snapshot || {});
      if (snapshot.length > MAX_SNAPSHOT) throw new Error("The site data sent with the request was too large. Refresh the page and try again.");
      if (b.op === "create" && data.tabs.length >= MAX_TABS) throw new Error(`Canvass holds up to ${MAX_TABS} tabs. Delete one first.`);
      // The same request sent again (a dropped connection) returns the tab already built for it.
      const key = str(b.key, 80);
      const done = key && data.tabs.find((t) => (b.op === "create" || t.id === b.id) && t.lastKey === key);
      if (done) return res.status(200).json({ ...listing(data), id: done.id });
      const before = b.op === "revise" ? data.tabs.find((t) => t.id === b.id) : null;
      if (b.op === "revise" && !before) throw Object.assign(new Error("That tab no longer exists. Refresh the page."), { code: 404 });
      const made = await askAI({ req, prompt, snapshot, current: before, who });
      // The AI call takes a minute or more; read the store again so a change saved meanwhile isn't lost.
      data = (await readJson(PATH, null)) || empty();
      if (b.op === "create") {
        const t = { id: newId(), ...made, prompt, createdBy: who, createdAt: at(), versions: [] };
        log(t, "Built by the AI");
        if (key) t.lastKey = key;
        data.tabs.push(t);
        b.id = t.id;
      } else {
        const t = data.tabs.find((x) => x.id === b.id);
        if (!t) throw Object.assign(new Error("That tab was deleted while the AI was working."), { code: 404 });
        t.versions = [{ name: t.name, summary: t.summary, html: t.html, inputs: t.inputs, at: at(), by: who }].concat(t.versions || []).slice(0, KEEP_VERSIONS);
        Object.assign(t, { summary: made.summary, html: made.html, inputs: carryValues(made.inputs, t.inputs) });
        if (key) t.lastKey = key;
        log(t, `Changed by the AI: ${prompt.slice(0, 160)}`);
      }
    } else {
      if (b.version != null && Number(b.version) !== data.version) return res.status(409).json({ error: "Someone else changed Canvass a moment ago. The latest is loaded; please redo your change.", data: listing(data) });
      if (b.op === "restore") {
        const i = (data.trash || []).findIndex((x) => x.id === b.id);
        if (i < 0) throw new Error("Not in recently deleted.");
        if (data.tabs.length >= MAX_TABS) throw new Error(`Canvass holds up to ${MAX_TABS} tabs. Delete one first.`);
        const [t] = data.trash.splice(i, 1);
        delete t.deletedBy; delete t.deletedAt;
        log(t, "Restored");
        data.tabs.push(t);
      } else {
        const t = data.tabs.find((x) => x.id === b.id);
        if (!t) throw Object.assign(new Error("That tab no longer exists. Refresh the page."), { code: 404 });
        if (b.op === "inputs") {
          const vals = b.values && typeof b.values === "object" ? b.values : {};
          const changed = [];
          t.inputs = cleanInputs(t.inputs.map((i) => (i.key in vals ? { ...i, value: vals[i.key] } : i)).map((i, k) => { if (String(i.value ?? "") !== String(t.inputs[k].value ?? "")) changed.push(i.label); return i; }));
          if (changed.length) log(t, `Inputs changed: ${changed.join(", ").slice(0, 200)}`);
        } else if (b.op === "rename") {
          const name = str(b.name, 48);
          if (!name) throw new Error("Give the tab a name.");
          t.name = name; log(t, `Renamed to ${name}`);
        } else if (b.op === "undo") {
          const v = (t.versions || []).shift();
          if (!v) throw new Error("There is no earlier version of this tab.");
          Object.assign(t, { summary: v.summary, html: v.html, inputs: carryValues(v.inputs, t.inputs) });
          log(t, "Went back to the version before the last AI change");
        } else if (b.op === "delete") {
          data.tabs = data.tabs.filter((x) => x.id !== t.id);
          data.trash = [{ ...t, deletedBy: who, deletedAt: at() }].concat(data.trash || []).slice(0, 20);
        } else if (b.op === "move") {
          const i = data.tabs.indexOf(t), j = i + (b.dir === "left" ? -1 : 1);
          if (j >= 0 && j < data.tabs.length) [data.tabs[i], data.tabs[j]] = [data.tabs[j], data.tabs[i]];
        } else throw new Error("Unknown action.");
      }
    }
  } catch (e) {
    return res.status(e.code || 400).json({ error: e.message });
  }
  data.version = (data.version || 0) + 1;
  data.updatedAt = at(); data.updatedBy = who;
  try { await writeJson(PATH, data); }
  catch (err) { console.error("canvass save failed", err); return res.status(500).json({ error: "Couldn't save. Try again." }); }
  return res.status(200).json({ ...listing(data), id: b.id || null });
}
