// Calendar dates ("YYYY-MM-DD") are handled in UTC so the result never
// depends on the server's time zone or a daylight-saving change.
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isIsoDate(value) {
  if (typeof value !== 'string') return false;
  const match = ISO_DATE.exec(value);
  if (!match) return false;
  const [, y, m, d] = match.map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  // Rejects impossible dates such as 2026-02-30 that Date would roll over.
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

// The gyms are in Somaliland, so "today" and check-in times follow East
// Africa Time (UTC+3, no daylight saving) rather than the server's clock,
// which is UTC on Vercel. Before this, a visit between midnight and 03:00
// was filed under the previous day, the "already checked in today" rule
// reset at 03:00, and check-in times showed three hours early.
export const GYM_TIME_ZONE = 'Africa/Mogadishu';

const dateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: GYM_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
});
const timeFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: GYM_TIME_ZONE, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

// "YYYY-MM-DD" for the gym's local day at `now`.
export function todayIsoDate(now = new Date()) {
  return dateFormatter.format(now);
}

// "HH:MM:SS" for the gym's local clock time at `now`.
export function gymTimeOfDay(now = new Date()) {
  return timeFormatter.format(now);
}

export function addDaysToIsoDate(isoDate, days) {
  const [y, m, d] = isoDate.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}
