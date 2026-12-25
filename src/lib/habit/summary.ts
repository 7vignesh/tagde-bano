import { addDays, localDate } from "./dates";
import {
  followUp,
  localTime,
  streakWithRest,
  weekStrip,
  type FollowUp,
  type Plan,
  type WeekDay,
} from "./plans";

/** Everything the UI and the character need about the user's habit, for one moment in one timezone. */
export interface Habit {
  today: string;
  /** Local "HH:MM". */
  now: string;
  visitedToday: boolean;
  visitedYesterday: boolean;
  /** Days with a visit or a planned rest day, ending today or yesterday. */
  streak: number;
  totalVisits: number;
  week: WeekDay[];
  todayPlan: Plan | null;
  tomorrowPlan: Plan | null;
  followUp: FollowUp;
}

export function buildHabit(visits: string[], plans: Plan[], now: Date, timeZone: string): Habit {
  const today = localDate(now, timeZone);
  const time = localTime(now, timeZone);
  const yesterday = addDays(today, -1);
  const tomorrow = addDays(today, 1);
  const past = visits.filter((d) => d <= today);
  const restDays = plans.filter((p) => p.kind === "rest" && p.date <= today).map((p) => p.date);
  return {
    today,
    now: time,
    visitedToday: past.includes(today),
    visitedYesterday: past.includes(yesterday),
    streak: streakWithRest(past, restDays, today),
    totalVisits: new Set(past).size,
    week: weekStrip(past, plans, today),
    todayPlan: plans.find((p) => p.date === today) ?? null,
    tomorrowPlan: plans.find((p) => p.date === tomorrow) ?? null,
    followUp: followUp(past, plans, today, time),
  };
}

export function describePlan(p: Plan): string {
  if (p.kind === "rest") return "planned rest day";
  return [p.focus ?? "workout", p.time ? `at ${p.time}` : null].filter(Boolean).join(" ");
}
