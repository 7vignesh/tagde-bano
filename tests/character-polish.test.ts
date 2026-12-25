import { describe, expect, it } from "vitest";
import { MAX_REPLY_CHARS, trimForSpeech } from "@/lib/character/reply";
import { pickGreeting } from "@/lib/character/greeting";

describe("trimForSpeech", () => {
  it("keeps one or two sentences untouched", () => {
    expect(trimForSpeech("Chal bhai. Shoes pehen!")).toBe("Chal bhai. Shoes pehen!");
    expect(trimForSpeech("Haan bhai")).toBe("Haan bhai");
  });

  it("drops sentences beyond the second", () => {
    expect(trimForSpeech("Ek. Do? Teen! Chaar.")).toBe("Ek. Do?");
  });

  it("splits on the Devanagari danda", () => {
    expect(trimForSpeech("चल भाई। आज gym चलते हैं। फिर chai पीते हैं।")).toBe("चल भाई। आज gym चलते हैं।");
  });

  it("drops a second sentence that would exceed the limit", () => {
    const first = "Chal bhai, aaj legs karenge.";
    expect(trimForSpeech(`${first} ${"bahut ".repeat(50)}lamba.`)).toBe(first);
  });

  it("cuts one huge sentence at a word boundary, never mid-word", () => {
    const out = trimForSpeech("bhai ".repeat(100).trim());
    expect(out.length).toBeLessThanOrEqual(MAX_REPLY_CHARS + 3);
    expect(out.endsWith("bhai...")).toBe(true);
  });
});

describe("pickGreeting", () => {
  it("welcomes new users", () => {
    expect(pickGreeting(null, "en-IN", 0)).toMatch(/Welcome|There you are/);
  });

  it("mentions the streak", () => {
    const line = pickGreeting({ visitedToday: false, streak: 4, totalVisits: 9 }, "hi-IN", 0);
    expect(line).toContain("4");
  });

  it("celebrates when today is done and does not push", () => {
    expect(pickGreeting({ visitedToday: true, streak: 1, totalVisits: 3 }, "en-IN", 1)).toMatch(
      /done|trained/i,
    );
  });

  it("welcomes back after a break without guilt", () => {
    const line = pickGreeting({ visitedToday: false, streak: 0, totalVisits: 5 }, "en-IN", 0);
    expect(line).toMatch(/restart|back/i);
    expect(line).not.toMatch(/lazy|shame|fail/i);
  });

  it("uses Hinglish for Hindi and English otherwise, and is stable for a seed", () => {
    expect(pickGreeting(null, "hi-IN", 3)).toMatch(/bhai|Swagat|Bol/i);
    expect(pickGreeting(null, "ta-IN", 3)).toBe(pickGreeting(null, "en-IN", 3));
    expect(pickGreeting(null, "hi-IN", 7)).toBe(pickGreeting(null, "hi-IN", 7));
  });
});

describe("pickGreeting follow-ups", () => {
  const base = { visitedToday: false, streak: 3, totalVisits: 6 };
  const legs = { date: "2026-12-25", kind: "workout" as const, focus: "Legs", time: "19:00" };

  it("opens with yesterday's missed plan, kindly", () => {
    const line = pickGreeting(
      { ...base, followUp: { kind: "missed-yesterday", plan: legs } },
      "en-IN",
      0,
    );
    expect(line).toContain("Legs (19:00)");
    expect(line).toMatch(/no stress|happens/i);
  });

  it("reminds about today's plan, then asks once the time has passed", () => {
    expect(
      pickGreeting(
        { ...base, followUp: { kind: "today-planned", plan: legs, overdue: false } },
        "en-IN",
        0,
      ),
    ).toContain("Legs");
    expect(
      pickGreeting(
        { ...base, followUp: { kind: "today-planned", plan: legs, overdue: true } },
        "en-IN",
        0,
      ),
    ).toMatch(/did you go/i);
  });

  it("backs a rest day and never pushes", () => {
    const line = pickGreeting({ ...base, followUp: { kind: "rest-today" } }, "hi-IN", 0);
    expect(line).toMatch(/rest/i);
  });

  it("falls back to a generic label for a plan without focus", () => {
    const plan = { ...legs, focus: null, time: null };
    expect(
      pickGreeting(
        { ...base, followUp: { kind: "today-planned", plan, overdue: false } },
        "en-IN",
        0,
      ),
    ).toContain("the gym");
  });

  it("never leaves a placeholder in the text", () => {
    for (const kind of ["missed-yesterday", "today-planned"] as const)
      for (const lang of ["hi-IN", "en-IN"] as const)
        for (const seed of [0, 1]) {
          const f =
            kind === "today-planned" ? { kind, plan: legs, overdue: false } : { kind, plan: legs };
          expect(pickGreeting({ ...base, followUp: f }, lang, seed)).not.toMatch(/[{}]/);
        }
  });
});
