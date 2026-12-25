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
