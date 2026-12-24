/** True for IANA zones the runtime understands, e.g. "Asia/Kolkata". */
export function isValidTimeZone(tz: string): boolean {
  if (!tz || tz.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** Calendar date (YYYY-MM-DD) of `now` in the given zone. */
export function localDate(now: Date, timeZone: string): string {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

/** Whole days from `a` to `b`, both YYYY-MM-DD. */
export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

export interface HabitSummary {
  today: string;
  visitedToday: boolean;
  /** Consecutive days with a visit, ending today, or yesterday if today has none yet. */
  streak: number;
  /** Days since the last visit, or null if there has never been one. */
  daysSinceLastVisit: number | null;
  totalVisits: number;
}

/** `visitDates` are unique YYYY-MM-DD strings in any order. */
export function summarizeVisits(visitDates: string[], today: string): HabitSummary {
  const dates = [...new Set(visitDates)]
    .filter((d) => d <= today)
    .sort()
    .reverse();
  const visitedToday = dates[0] === today;
  let streak = 0;
  if (dates.length > 0 && daysBetween(dates[0], today) <= 1) {
    streak = 1;
    for (let i = 1; i < dates.length && daysBetween(dates[i], dates[i - 1]) === 1; i++) streak++;
  }
  return {
    today,
    visitedToday,
    streak,
    daysSinceLastVisit: dates.length ? daysBetween(dates[0], today) : null,
    totalVisits: dates.length,
  };
}

/** `date` (YYYY-MM-DD) shifted by `days`. Pure calendar math, unaffected by DST. */
export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
