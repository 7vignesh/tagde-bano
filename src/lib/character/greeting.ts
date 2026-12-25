import type { LanguageCode } from "@/lib/sarvam/languages";

export interface GreetingHabit {
  visitedToday: boolean;
  streak: number;
  totalVisits: number;
}

type Situation = "new" | "done" | "streak" | "comeback" | "regular";

/** Hinglish lines for Hindi; English for everything else, since these are not translated. */
const LINES: Record<Situation, { hi: string[]; en: string[] }> = {
  new: {
    hi: [
      "Aa gaya bhai! Mic daba, bata aaj ka plan kya hai.",
      "Swagat hai mere gym mein. Bol, shuru kahan se karein?",
    ],
    en: [
      "There you are! Hit the mic and tell me today's plan.",
      "Welcome to my gym. Talk to me, where do we start?",
    ],
  },
  done: {
    hi: [
      "Aaj ka kaam ho gaya, champion! Pani pi, protein le.",
      "Gym ho gaya aaj? Sher hai tu bhai.",
    ],
    en: [
      "Today's done, champion! Water and protein now.",
      "Already trained today? Absolute beast.",
    ],
  },
  streak: {
    hi: ["{n} din ki streak, bhai! Aaj todna mat.", "{n} din lagataar! Aaj bhi chalein?"],
    en: ["{n}-day streak! Don't break it today.", "{n} days in a row. Going again today?"],
  },
  comeback: {
    hi: [
      "Bhai kahan gayab tha? Chal, aaj se phir shuru.",
      "Wapas aa gaya! Koi baat nahi, aaj ek set hi sahi.",
    ],
    en: [
      "Where did you vanish? No stress, we restart today.",
      "You're back! Even one set today counts.",
    ],
  },
  regular: {
    hi: ["Aa gaya mera bhai! Aaj kya maarna hai?", "Chal bhai, aaj ka scene bata."],
    en: ["My guy is here! What are we hitting today?", "Alright, what's the plan today?"],
  },
};

function situation(habit: GreetingHabit | null | undefined): Situation {
  if (!habit || habit.totalVisits === 0) return "new";
  if (habit.visitedToday) return "done";
  if (habit.streak >= 2) return "streak";
  if (habit.streak === 0) return "comeback";
  return "regular";
}

/**
 * Opening line shown when the page loads. Local only: no API call and no
 * speech, since browsers block audio before the first tap. `seed` picks the
 * variant so it changes from day to day but not on every render.
 */
export function pickGreeting(
  habit: GreetingHabit | null | undefined,
  language: LanguageCode,
  seed: number,
): string {
  const s = situation(habit);
  const pool = language === "hi-IN" ? LINES[s].hi : LINES[s].en;
  const line = pool[Math.abs(Math.trunc(seed)) % pool.length];
  return line.replace("{n}", String(habit?.streak ?? 0));
}
