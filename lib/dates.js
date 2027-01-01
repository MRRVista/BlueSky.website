// Calendar dates as people here see them: Central time, not UTC (which is already tomorrow after 6 or 7 PM).
export const isoToday = (at = new Date()) => new Date(at).toLocaleDateString("en-CA", { timeZone: "America/Chicago" });
// The same day `n` years later; February 29 becomes March 1.
export function addYears(iso, n) {
  const y = +iso.slice(0, 4) + n, d = new Date(Date.UTC(y, +iso.slice(5, 7) - 1, +iso.slice(8, 10)));
  return d.toISOString().slice(0, 10);
}
// The first day a sale of something bought on `opened` is long-term: the year is counted from the day after it was bought.
export const longTermFrom = (opened) => (opened ? addYears(new Date(Date.parse(opened + "T00:00:00Z") + 864e5).toISOString().slice(0, 10), 1) : null);
