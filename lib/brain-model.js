// The AI model for a task. It is chosen on VistaRandall's AI Models page (https://vistarandall.app/admin/models) and
// nowhere else: don't write a model name anywhere in this repository but the fallback below.
//
// VistaRandall knows this site by the identity token Vercel puts on each request, so there is no key to set. An answer
// is reused for five minutes. If VistaRandall can't be asked, the last answer stands, or the fallback when there is none.
const URL_ = "https://vistarandall.app/api/brain/model?task=";
const FALLBACK = "claude-opus-5-5";
const TTL = 5 * 60000, RETRY = 30000, TIMEOUT = 2500;
const known = new Map(); // task -> { id, until }

export async function brainModel(req, task) {
  const have = known.get(task);
  if (have && Date.now() < have.until) return have.id;
  const standing = (have && have.id) || FALLBACK;
  try {
    const token = (req && req.headers && req.headers["x-vercel-oidc-token"]) || process.env.VERCEL_OIDC_TOKEN;
    if (!token) throw new Error("no Vercel identity token on this request");
    const r = await fetch(URL_ + task, { headers: { authorization: "Bearer " + token }, cache: "no-store", signal: AbortSignal.timeout(TIMEOUT) });
    if (!r.ok) throw new Error("HTTP " + r.status);
    const id = String(((await r.json()) || {}).model || "").trim();
    if (!/^claude-[a-z0-9.-]+$/.test(id)) throw new Error((id || "the answer") + " is not a Claude model");
    if (!have || have.id !== id) console.log("[brain-model] " + task + ": " + id);
    known.set(task, { id, until: Date.now() + TTL });
    return id;
  } catch (e) {
    console.warn("[brain-model] " + task + ": AI Models not reached (" + String((e && e.message) || e).slice(0, 160) + "); using " + standing);
    known.set(task, { id: standing, until: Date.now() + RETRY });
    return standing;
  }
}
