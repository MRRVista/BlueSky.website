import { get, put } from "@vercel/blob";

// Private Blob storage. A file that isn't there reads as empty; a read that FAILS throws instead, so a handler that
// reads, changes and saves can never write an empty copy over good data because storage had a bad moment.
export class StorageError extends Error {
  constructor(path, cause) { super(`storage read failed for ${path}: ${(cause && cause.message) || "unknown error"}`); this.name = "StorageError"; this.cause = cause; }
}
const WAITS = [150, 600]; // milliseconds before the second and third tries

// The file's text, or null when there is no such file.
export async function readText(path, options = { useCache: false }) {
  for (let i = 0; ; i++) {
    try {
      const blob = await get(path, { access: "private", ...options });
      if (!blob) return null;
      if (blob.statusCode !== 200 || !blob.stream) throw new Error(`status ${blob.statusCode}`);
      return await new Response(blob.stream).text();
    } catch (e) {
      if (e && e.name === "BlobNotFoundError") return null;
      if (i >= WAITS.length) throw new StorageError(path, e);
      await new Promise((r) => setTimeout(r, WAITS[i]));
    }
  }
}

export async function readJson(path, fallback = null) {
  const text = await readText(path);
  return text == null ? fallback : JSON.parse(text);
}

export async function writeJson(path, value) {
  await put(path, JSON.stringify(value), { access: "private", addRandomSuffix: false, allowOverwrite: true, contentType: "application/json" });
}

// Wraps an API handler so a failure answers with a plain message the pages can show, never a bare crash.
export const guarded = (fn) => async (req, res) => {
  try { return await fn(req, res); }
  catch (e) {
    console.error("request failed", (req.url || "").split("?")[0], e);
    if (res.headersSent) return res.end();
    return e instanceof StorageError
      ? res.status(503).json({ error: "The site's storage didn't answer. Nothing was changed. Try again in a minute." })
      : res.status(500).json({ error: "Something went wrong. Try again in a minute." });
  }
};

export const PORTFOLIO_PATH = "data/portfolio.json";
