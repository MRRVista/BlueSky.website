// VistaBalancer link: the accounts Matt shares from the Blue Sky card of VistaLinks in VistaBalancer (v10.99.907),
// read server to server with a shared key. One way and read-only: this site sends GET alone and nothing goes back.
// The door is vistarandall.app/api/links/bluesky (v1.586.0): it holds the firm's read key, this site does not, and it
// hands on only the record Matt saved -- six named fields per account, never an account number.
//
//   GET VISTALINKS_VISTABALANCER_URL   (header x-vistalinks-key: VISTALINKS_VISTABALANCER_KEY)
//   200 { ok: true, snapshot: { accounts: [{ id, custodian, name, mask | number, registration?, type?, value, cash?, asOf? }],
//                               dataDate: "YYYY-MM-DD", renderedAt: ISO time, build? } }
//
// The key and address are settings on the bluesky-website Vercel project and never reach a browser. Only the
// last four characters of an account number are kept. The last good snapshot is stored in data/vista.json and
// shown, marked with the error, whenever the link fails.
import { readJson, writeJson } from "./store.js";

export const VISTA_PATH = "data/vista.json";
const TIMEOUT_MS = 8000;
const FRESH_MS = 15 * 60 * 1000; // a good snapshot is reused this long
const RETRY_MS = 2 * 60 * 1000;  // after a failure, wait this long before asking again
const emptyStore = () => ({ accounts: [], dataDate: null, renderedAt: null, build: null, readAt: null, triedAt: null, error: null });

export function linkConfig(env = process.env) {
  const key = String(env.VISTALINKS_VISTABALANCER_KEY || "").trim();
  const url = String(env.VISTALINKS_VISTABALANCER_URL || "").trim();
  const missing = [];
  if (!key) missing.push("VISTALINKS_VISTABALANCER_KEY");
  if (!/^https:\/\/[^\s]+$/.test(url)) missing.push("VISTALINKS_VISTABALANCER_URL");
  return { key, url, missing, configured: !missing.length };
}

const str = (v, n) => (v == null ? "" : String(v).replace(/[\u0000-\u001f]/g, " ").trim().slice(0, n));
const num = (v) => { if (v === null || v === undefined || v === "" || typeof v === "boolean") return null; const n = Number(v); return Number.isFinite(n) ? n : null; };
const isoDate = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v == null ? "" : v).trim()) ? String(v).trim() : null);

// VistaBalancer's answer -> the snapshot kept here, or null when it isn't one.
export function shapeSnapshot(j) {
  const s = j && typeof j === "object" && j.snapshot && typeof j.snapshot === "object" ? j.snapshot : null;
  if (!s || !Array.isArray(s.accounts)) return null;
  const at = Date.parse(String(s.renderedAt || ""));
  if (Number.isNaN(at)) return null;
  const seen = new Set(), accounts = [];
  for (const a of s.accounts.slice(0, 200)) {
    if (!a || typeof a !== "object") continue;
    const id = str(a.id, 80), value = num(a.value);
    if (!id || seen.has(id) || value === null) continue;
    seen.add(id);
    accounts.push({ id, custodian: str(a.custodian, 60), name: str(a.name, 120) || "Account", mask: str(a.mask || a.number, 40).replace(/[^0-9a-z]/gi, "").slice(-4),
      registration: str(a.registration, 80), type: str(a.type, 20), value, cash: num(a.cash), asOf: isoDate(a.asOf) || isoDate(s.dataDate) });
  }
  return { accounts, dataDate: isoDate(s.dataDate), renderedAt: new Date(at).toISOString(), build: str(s.build, 24) || null };
}

export async function fetchSnapshot(cfg, fetchImpl = fetch) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    const r = await fetchImpl(cfg.url, { method: "GET", signal: ctl.signal, redirect: "error", headers: { "x-vistalinks-key": cfg.key, accept: "application/json", "user-agent": "bluesky-website-vistalinks" } });
    const text = await r.text();
    if (r.status === 401 || r.status === 403) return { error: "LINK_KEY_REJECTED", hint: "The link key on this site doesn't match the one on VistaBalancer." };
    if (r.status === 404) return { error: "NO_SNAPSHOT_YET", hint: "Nothing is shared yet. In VistaBalancer, open VistaLinks, tick accounts on the Blue Sky card and press Share." };
    if (r.status === 409) return { error: "NOT_SAVED_BY_MATT", hint: "The shared list was last saved by another sign-in. Share it again from VistaLinks in VistaBalancer." };
    if (r.status === 503) return { error: "LINK_KEY_NOT_SET_AT_VISTABALANCER", hint: "The link key isn't set on the VistaBalancer side of the link." };
    if (r.status !== 200) return { error: `LINK_HTTP_${r.status}` };
    let j = null; try { j = JSON.parse(text); } catch { j = null; }
    const snap = shapeSnapshot(j);
    return snap ? { snapshot: snap } : { error: "LINK_BAD_SHAPE", hint: "VistaBalancer answered, but not with a list of accounts." };
  } catch (e) {
    return e && e.name === "AbortError" ? { error: "LINK_TIMEOUT", hint: "VistaBalancer took too long to answer." } : { error: "LINK_UNREACHABLE", hint: "VistaBalancer couldn't be reached." };
  } finally { clearTimeout(t); }
}

export const readVista = async () => ({ ...emptyStore(), ...((await readJson(VISTA_PATH, null)) || {}) });

// The stored snapshot, refreshed from VistaBalancer when it is due. A failure keeps the prior snapshot.
export async function refreshVista({ force = false, fetchImpl = fetch, env = process.env, now = Date.now() } = {}) {
  const cfg = linkConfig(env);
  const store = await readVista();
  if (!cfg.configured) return { cfg, store };
  const age = (iso) => (iso ? now - Date.parse(iso) : Infinity);
  if (!force && (store.error ? age(store.triedAt) < RETRY_MS : age(store.readAt) < FRESH_MS)) return { cfg, store };
  const at = new Date(now).toISOString();
  const r = await fetchSnapshot(cfg, fetchImpl);
  const next = r.snapshot ? { ...r.snapshot, readAt: at, triedAt: at, error: null } : { ...store, triedAt: at, error: { code: r.error, hint: r.hint || null, at } };
  try { await writeJson(VISTA_PATH, next); } catch (e) { console.error("vista snapshot save failed", e); }
  return { cfg, store: next };
}
