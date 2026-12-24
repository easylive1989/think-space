/** days as Taipei counts them (YYYY-MM-DD): the stats' days, a blog post's date */

const TAIPEI_MS = 8 * 3600_000;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** the day (YYYY-MM-DD) a moment falls on in Taipei, which has no daylight saving */
export const taipeiDayOf = (ms: number): string => new Date(ms + TAIPEI_MS).toISOString().slice(0, 10);

/** a real calendar day written YYYY-MM-DD */
export const isDay = (s: string): boolean => {
  if (!DAY_RE.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
};

/** the day n days after (or before, n < 0) a day */
export const shiftDay = (day: string, n: number): string =>
  new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
