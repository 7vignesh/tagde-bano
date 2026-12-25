import { describe, expect, it } from "vitest";
import {
  followUp,
  isCheckInDate,
  isPlannableDate,
  localTime,
  streakWithRest,
  weekStrip,
  weekdayOf,
  type Plan,
} from "@/lib/habit/plans";
import { planToIcs } from "@/lib/habit/calendar";

const T = "2026-12-25"; // a Friday
const workout = (date: string, time: string | null = null, focus: string | null = null): Plan => ({
  date,
  kind: "workout",
  focus,
  time,
});
const rest = (date: string): Plan => ({ date, kind: "rest", focus: null, time: null });

describe("weekStrip", () => {
  it("covers the last seven days ending today, oldest first", () => {
    const w = weekStrip([], [], T);
    expect(w).toHaveLength(7);
    expect(w[0].date).toBe("2026-12-19");
    expect(w[6]).toMatchObject({ date: T, isToday: true, status: "open" });
    expect(weekdayOf(T)).toBe(4);
  });

  it("marks visits, rest days, missed and planned days", () => {
    const w = weekStrip(
      ["2026-12-23"],
      [rest("2026-12-24"), workout("2026-12-22"), workout(T), workout("2026-12-23")],
      T,
    );
    const by = Object.fromEntries(w.map((d) => [d.date, d.status]));
    expect(by["2026-12-23"]).toBe("done"); // a visit beats a plan
    expect(by["2026-12-24"]).toBe("rest");
    expect(by["2026-12-22"]).toBe("missed");
    expect(by[T]).toBe("planned");
    expect(by["2026-12-20"]).toBe("open");
  });
});

describe("streakWithRest", () => {
  it("counts planned rest days without breaking the streak", () => {
    expect(streakWithRest(["2026-12-23", "2026-12-25"], ["2026-12-24"], T)).toBe(3);
  });

  it("stays alive until today ends", () => {
    expect(streakWithRest(["2026-12-24", "2026-12-23"], [], T)).toBe(2);
  });

  it("breaks on an unplanned gap", () => {
    expect(streakWithRest(["2026-12-22"], [], T)).toBe(0);
  });

  it("rest days alone are not a streak", () => {
    expect(streakWithRest([], ["2026-12-24", T], T)).toBe(0);
  });

  it("a rest day planned for today keeps yesterday's streak counting", () => {
    expect(streakWithRest(["2026-12-24"], [T], T)).toBe(2);
  });
});

describe("followUp", () => {
  it("asks about yesterday's missed plan first", () => {
    expect(followUp([], [workout("2026-12-24", "19:00", "Legs")], T, "09:00")).toMatchObject({
      kind: "missed-yesterday",
      plan: { focus: "Legs" },
    });
  });

  it("does not bring up yesterday once today has a plan (rescheduled)", () => {
    expect(followUp([], [workout("2026-12-24"), workout(T, "18:00")], T, "09:00").kind).toBe(
      "today-planned",
    );
  });

  it("knows when today's planned time has passed", () => {
    expect(followUp([], [workout(T, "18:00")], T, "17:59")).toMatchObject({ overdue: false });
    expect(followUp([], [workout(T, "18:00")], T, "18:01")).toMatchObject({ overdue: true });
    expect(followUp([], [workout(T)], T, "23:00")).toMatchObject({ overdue: false });
  });

  it("respects rest days and celebrates visits", () => {
    expect(followUp([], [rest(T), workout("2026-12-24")], T, "09:00").kind).toBe("rest-today");
    expect(followUp([T], [workout(T)], T, "09:00").kind).toBe("done-today");
    expect(followUp([], [], T, "09:00").kind).toBe("no-plan");
  });

  it("a visit yesterday means yesterday was not missed", () => {
    expect(followUp(["2026-12-24"], [workout("2026-12-24")], T, "09:00").kind).toBe("no-plan");
  });
});

describe("date windows", () => {
  it("plans today up to six days ahead, check-ins for today or yesterday", () => {
    expect(isPlannableDate(T, T)).toBe(true);
    expect(isPlannableDate("2026-12-31", T)).toBe(true);
    expect(isPlannableDate("2027-01-01", T)).toBe(false);
    expect(isPlannableDate("2026-12-24", T)).toBe(false);
    expect(isCheckInDate("2026-12-24", T)).toBe(true);
    expect(isCheckInDate("2026-12-23", T)).toBe(false);
    expect(isCheckInDate("2026-12-26", T)).toBe(false);
  });

  it("formats local time in the user's zone", () => {
    expect(localTime(new Date("2026-12-25T13:00:00Z"), "Asia/Kolkata")).toBe("18:30");
    expect(localTime(new Date("2026-12-24T18:30:00Z"), "Asia/Kolkata")).toBe("00:00");
  });
});

describe("planToIcs", () => {
  const now = new Date("2026-12-25T06:00:00Z");

  it("creates a timed event with a 30 minute reminder", () => {
    const ics = planToIcs(workout(T, "19:30", "Legs, day"), { now, uid: "abc@tagde-bano" });
    expect(ics).toContain("DTSTART:20261225T193000");
    expect(ics).toContain("DTEND:20261225T203000");
    expect(ics).toContain("TRIGGER:-PT30M");
    expect(ics).toContain("SUMMARY:Gym with Tagde Bano: Legs\\, day");
    expect(ics).toContain("DTSTAMP:20261225T060000Z");
    expect(ics.split("\r\n").every((l) => new TextEncoder().encode(l).length <= 75)).toBe(true);
    expect(ics.endsWith("END:VCALENDAR\r\n")).toBe(true);
  });

  it("creates an all-day event without a time, and crosses midnight correctly", () => {
    expect(planToIcs(workout(T), { now, uid: "x" })).toContain("DTSTART;VALUE=DATE:20261225");
    expect(planToIcs(workout(T, "23:30"), { now, uid: "x" })).toContain("DTEND:20261226T003000");
  });

  it("folds long lines without splitting characters", () => {
    const ics = planToIcs(workout(T, "07:00", "छाती ".repeat(8).trim()), { now, uid: "x" });
    const unfolded = ics.replace(/\r\n /g, "");
    expect(unfolded).toContain("छाती छाती");
  });

  it("refuses rest days", () => {
    expect(() => planToIcs(rest(T), { now, uid: "x" })).toThrow();
  });
});
