import { addDays, daysBetween } from "./dates";

/**
 * Daily commitments. One plan per local date: a workout (optionally with a
 * focus and a time) or a planned rest day. Planned rest days count towards
 * the streak, so resting on purpose is never a penalty.
 */
export type PlanKind = "workout" | "rest";

export interface Plan {
  date: string;
  kind: PlanKind;
  /** Short free text such as "Legs" or "Chest + abs". */
  focus: string | null;
  /** Local "HH:MM", 24-hour. */
  time: string | null;
}

export type DayStatus =
  /** Went to the gym. */
  | "done"
  /** Planned rest day. */
  | "rest"
  /** A past workout plan without a visit. Shown neutrally, never as a failure. */
  | "missed"
  /** Today or later with a workout plan, not yet done. */
  | "planned"
  /** Nothing planned or logged. */
  | "open";

export interface WeekDay {
  date: string;
  /** Mon..Sun, first letter is enough for the strip. */
  weekday: number;
  isToday: boolean;
  status: DayStatus;
}

export const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
export const MAX_FOCUS_CHARS = 40;

/** Mon=0 .. Sun=6 for a YYYY-MM-DD date. */
export function weekdayOf(date: string): number {
  return (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;
}

/**
 * The last seven days ending today, oldest first. A rolling week reads better
 * than a calendar week: on Monday the strip is not empty.
 */
export function weekStrip(visits: string[], plans: Plan[], today: string): WeekDay[] {
  const visited = new Set(visits);
  const byDate = new Map(plans.map((p) => [p.date, p]));
  const days: WeekDay[] = [];
  for (let i = 6; i >= 0; i--) {
    const date = addDays(today, -i);
    const plan = byDate.get(date);
    let status: DayStatus = "open";
    if (visited.has(date)) status = "done";
    else if (plan?.kind === "rest") status = "rest";
    else if (plan?.kind === "workout") status = date < today ? "missed" : "planned";
    days.push({ date, weekday: weekdayOf(date), isToday: date === today, status });
  }
  return days;
}

/**
 * Consecutive days, ending today (or yesterday while today is still open),
 * that were either a gym visit or a planned rest day. A streak needs at
 * least one real visit, so rest days alone do not count.
 */
export function streakWithRest(visits: string[], restDays: string[], today: string): number {
  const good = new Set([...visits, ...restDays]);
  const visited = new Set(visits);
  let day = good.has(today) ? today : addDays(today, -1);
  let streak = 0;
  let sawVisit = false;
  while (good.has(day)) {
    streak++;
    if (visited.has(day)) sawVisit = true;
    day = addDays(day, -1);
  }
  return sawVisit ? streak : 0;
}

/** What the character should bring up first, based on yesterday and today. */
export type FollowUp =
  /** Yesterday had a workout plan with no visit, and today has nothing logged. */
  | { kind: "missed-yesterday"; plan: Plan }
  /** Today's workout is planned and not done yet. */
  | { kind: "today-planned"; plan: Plan; overdue: boolean }
  /** Today is a planned rest day. */
  | { kind: "rest-today" }
  /** Went today. */
  | { kind: "done-today" }
  /** Nothing planned for today. */
  | { kind: "no-plan" };

/** `nowTime` is the local "HH:MM", used to tell if a planned time has passed. */
export function followUp(
  visits: string[],
  plans: Plan[],
  today: string,
  nowTime: string,
): FollowUp {
  const visited = new Set(visits);
  const byDate = new Map(plans.map((p) => [p.date, p]));
  if (visited.has(today)) return { kind: "done-today" };
  const todayPlan = byDate.get(today);
  if (todayPlan?.kind === "rest") return { kind: "rest-today" };
  const yesterday = addDays(today, -1);
  const yPlan = byDate.get(yesterday);
  if (!todayPlan && yPlan?.kind === "workout" && !visited.has(yesterday)) {
    return { kind: "missed-yesterday", plan: yPlan };
  }
  if (todayPlan?.kind === "workout") {
    return {
      kind: "today-planned",
      plan: todayPlan,
      overdue: todayPlan.time !== null && nowTime > todayPlan.time,
    };
  }
  return { kind: "no-plan" };
}

/** Plans may be set for today and the next 6 days, and visits only for today or yesterday. */
export function isPlannableDate(date: string, today: string): boolean {
  const d = daysBetween(today, date);
  return d >= 0 && d <= 6;
}

export function isCheckInDate(date: string, today: string): boolean {
  const d = daysBetween(date, today);
  return d === 0 || d === 1;
}

/** Local HH:MM in a timezone. */
export function localTime(now: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(now);
}
