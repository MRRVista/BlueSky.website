// A ticker as EODHD names it: BRK.B (a share class) is BRK-B.US there; anything with its exchange already on it stays as it is.
export function eodSymbol(s) {
  const t = String(s || "").trim().toUpperCase().replace(/[^A-Z0-9.\-]/g, "");
  const cls = t.match(/^([A-Z]+)[./]([A-Z])$/);
  return cls ? `${cls[1]}-${cls[2]}.US` : t.includes(".") ? t : `${t}.US`;
}
