// Calendar days as YYYY-MM-DD strings. All arithmetic runs at noon UTC, so a day never
// slips across a daylight saving change.

export const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Today in the computer's own time zone. */
export function localToday(now = new Date()) {
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
}

const noon = (d) => Date.parse(`${d}T12:00:00Z`);

export const isDay = (s) => ISO_DAY.test(String(s || '')) && Number.isFinite(noon(s)) && new Date(noon(s)).toISOString().slice(0, 10) === s;

export function addDays(day, n) {
  return new Date(noon(day) + n * 86_400_000).toISOString().slice(0, 10);
}

/** Whole days from a to b (positive when b is later). */
export function daysBetween(a, b) {
  return Math.round((noon(b) - noon(a)) / 86_400_000);
}

/** The Monday of the week a day falls in. */
export function weekStart(day) {
  const dow = (new Date(noon(day)).getUTCDay() + 6) % 7;
  return addDays(day, -dow);
}

export const laterOf = (a, b) => (a && b ? (a > b ? a : b) : a || b || '');
