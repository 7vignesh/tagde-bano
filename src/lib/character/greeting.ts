import type { FollowUp } from "@/lib/habit/plans";
import type { LanguageCode } from "@/lib/sarvam/languages";

/** The parts of the habit the greeting needs. */
export interface GreetingHabit {
  visitedToday: boolean;
  streak: number;
  totalVisits: number;
  followUp?: FollowUp;
}

type Situation =
  "new" | "done" | "rest" | "missed" | "planned" | "overdue" | "streak" | "comeback" | "regular";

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
  rest: {
    hi: [
      "Aaj rest day hai bhai. Muscle aaram mein hi banta hai.",
      "Rest day, full respect. Neend poori kar, kal phod denge.",
    ],
    en: [
      "Rest day today. Muscles grow while you recover.",
      "Planned rest, full respect. Sleep well, we go hard tomorrow.",
    ],
  },
  missed: {
    hi: [
      "Kal ka {plan} plan tha bhai... koi na. Aaj chhota sa kar lete hain?",
      "Kal {plan} reh gaya? Chill. Aaj ka naya plan bana.",
    ],
    en: [
      "Yesterday's {plan} didn't happen... no stress. Something small today?",
      "Missed {plan} yesterday? Happens. Let's set today's plan.",
    ],
  },
  planned: {
    hi: ["Aaj {plan} ka promise hai. Yaad hai na?", "Aaj {plan}! Main ready hoon, tu?"],
    en: ["Today's promise: {plan}. Still on?", "{plan} today! I'm ready, are you?"],
  },
  overdue: {
    hi: ["{plan} ka time nikal gaya bhai. Gaya ki nahi?", "Bata bhai, {plan} hua? Sach bolna."],
    en: ["Time for {plan} has passed. Did you go?", "So... did {plan} happen? Be honest."],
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
  const f = habit?.followUp;
  if (f?.kind === "done-today" || habit?.visitedToday) return "done";
  if (f?.kind === "rest-today") return "rest";
  if (f?.kind === "missed-yesterday") return "missed";
  if (f?.kind === "today-planned") return f.overdue ? "overdue" : "planned";
  if (!habit || habit.totalVisits === 0) return "new";
  if (habit.streak >= 2) return "streak";
  if (habit.streak === 0) return "comeback";
  return "regular";
}

function planLabel(habit: GreetingHabit | null | undefined, language: LanguageCode): string {
  const f = habit?.followUp;
  const plan = f?.kind === "missed-yesterday" || f?.kind === "today-planned" ? f.plan : undefined;
  if (!plan) return "";
  const what = plan.focus ?? (language === "hi-IN" ? "gym" : "the gym");
  return plan.time ? `${what} (${plan.time})` : what;
}

/**
 * Opening line shown when the page loads. Local only: no API call and no
 * speech, since browsers block audio before the first tap. Follows up on
 * plans first, then the streak. `seed` picks the variant so it changes from
 * day to day but not on every render.
 */
export function pickGreeting(
  habit: GreetingHabit | null | undefined,
  language: LanguageCode,
  seed: number,
): string {
  const s = situation(habit);
  const pool = language === "hi-IN" ? LINES[s].hi : LINES[s].en;
  const line = pool[Math.abs(Math.trunc(seed)) % pool.length];
  return line
    .replace("{n}", String(habit?.streak ?? 0))
    .replace("{plan}", planLabel(habit, language));
}

const CHECK_IN = {
  hi: [
    "Shabaash sher! Aaj ka kaam ho gaya.",
    "Yeh hui na baat! Protein le aur aaram kar.",
    "Dekha? Tu kar sakta hai. Proud of you bhai!",
  ],
  en: [
    "That's my champ! Today's done.",
    "Let's go! Water, protein, rest.",
    "See? You showed up. Proud of you.",
  ],
};

/** Celebration line for a button check-in. Local, instant, no API call. */
export function pickCheckInLine(language: LanguageCode, seed: number): string {
  const pool = language === "hi-IN" ? CHECK_IN.hi : CHECK_IN.en;
  return pool[Math.abs(Math.trunc(seed)) % pool.length];
}
