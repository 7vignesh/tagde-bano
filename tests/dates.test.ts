import { describe, expect, it } from "vitest";
import { addDays, isValidTimeZone, localDate, summarizeVisits } from "@/lib/habit/dates";

describe("localDate", () => {
  // 2026-12-24 20:00 UTC is already Dec 25 in India (UTC+5:30) but still Dec 24 in New York.
  const instant = new Date("2026-12-24T20:00:00Z");

  it("uses the user's timezone, not UTC", () => {
    expect(localDate(instant, "Asia/Kolkata")).toBe("2026-12-25");
    expect(localDate(instant, "America/New_York")).toBe("2026-12-24");
    expect(localDate(instant, "UTC")).toBe("2026-12-24");
  });

  it("handles the exact IST midnight boundary", () => {
    expect(localDate(new Date("2026-12-24T18:29:59Z"), "Asia/Kolkata")).toBe("2026-12-24");
    expect(localDate(new Date("2026-12-24T18:30:00Z"), "Asia/Kolkata")).toBe("2026-12-25");
  });
});

describe("addDays", () => {
  it("crosses month, year and leap-day boundaries", () => {
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(addDays("2028-03-01", -1)).toBe("2028-02-29");
    expect(addDays("2027-01-01", -1)).toBe("2026-12-31");
  });
});

describe("isValidTimeZone", () => {
  it("accepts IANA zones and rejects junk", () => {
    expect(isValidTimeZone("Asia/Kolkata")).toBe(true);
    expect(isValidTimeZone("Not/AZone")).toBe(false);
    expect(isValidTimeZone("")).toBe(false);
    expect(isValidTimeZone("x".repeat(65))).toBe(false);
  });
});

describe("summarizeVisits", () => {
  const today = "2026-12-25";

  it("handles no visits", () => {
    expect(summarizeVisits([], today)).toEqual({
      today,
      visitedToday: false,
      streak: 0,
      daysSinceLastVisit: null,
      totalVisits: 0,
    });
  });

  it("counts a streak ending today", () => {
    const s = summarizeVisits(["2026-12-25", "2026-12-24", "2026-12-23", "2026-12-20"], today);
    expect(s).toMatchObject({
      visitedToday: true,
      streak: 3,
      daysSinceLastVisit: 0,
      totalVisits: 4,
    });
  });

  it("keeps the streak alive until today ends", () => {
    const s = summarizeVisits(["2026-12-24", "2026-12-23"], today);
    expect(s).toMatchObject({ visitedToday: false, streak: 2, daysSinceLastVisit: 1 });
  });

  it("breaks the streak after a missed day", () => {
    const s = summarizeVisits(["2026-12-23", "2026-12-22"], today);
    expect(s).toMatchObject({ streak: 0, daysSinceLastVisit: 2 });
  });

  it("streaks across a month boundary and ignores duplicates and future dates", () => {
    const s = summarizeVisits(
      ["2027-01-01", "2026-12-31", "2026-12-31", "2027-01-05"],
      "2027-01-01",
    );
    expect(s).toMatchObject({ streak: 2, totalVisits: 2 });
  });
});
