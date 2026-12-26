import { z } from "zod";
import type { SarvamConfig } from "@/lib/config/env";
import { chat, type ChatMessage } from "@/lib/sarvam/chat";
import type { LanguageCode } from "@/lib/sarvam/languages";
import { looksHealthRelated } from "./health";

export interface Extraction {
  facts: { content: string; health: boolean }[];
  /** Known notes, quoted exactly, that the user corrected or contradicted in this turn. */
  replaces: string[];
  /** Whether the user said they went to the gym, and on which local day. */
  wentToGym: "today" | "yesterday" | "none";
}

const SYSTEM = `You extract durable notes about a user from one turn of a voice chat with a gym-buddy character. Output only one JSON object, no prose, no code fences:
{"facts":[{"text":"...","health":false}],"replaces":[],"went_to_gym":"none"}

facts: at most 3 new, lasting facts useful for encouraging the user to exercise later. Examples: preferred workout time, work schedule, goals, gym name, favourite exercise, what makes them skip. Write each in short plain English, third person, under 15 words, for example "Works night shifts". Skip greetings, jokes, moods of the moment and anything already in the known notes. Set "health": true for anything about injuries, pain, illness, medical conditions, medication, pregnancy, disability or mental health. If nothing qualifies, return an empty list. Only record what the user says about themselves: never the character's suggestions, a one-off event of the day, or requests unrelated to fitness. Do not restate a known note in other words.

replaces: when the user corrects or contradicts a known note (for example, mornings never work for them), copy that known note exactly here and put the corrected fact in facts. Otherwise an empty list.

went_to_gym: "today" only if the user clearly says they went to the gym or finished a workout today. "yesterday" if they clearly say they went yesterday. Otherwise "none". Plans, intentions and jokes are "none".`;

const outputSchema = z.object({
  facts: z
    .array(z.object({ text: z.string().trim().min(1).max(200), health: z.boolean().optional() }))
    .max(10)
    .default([]),
  replaces: z.array(z.string().trim().min(1).max(200)).max(10).catch([]).default([]),
  went_to_gym: z.enum(["today", "yesterday", "none"]).catch("none").default("none"),
});

const EMPTY: Extraction = { facts: [], replaces: [], wentToGym: "none" };

/** Parses model output. Anything malformed yields an empty extraction. */
export function parseExtraction(raw: string): Extraction {
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) return EMPTY;
  let json: unknown;
  try {
    json = JSON.parse(raw.slice(start, end + 1));
  } catch {
    return EMPTY;
  }
  const parsed = outputSchema.safeParse(json);
  if (!parsed.success) return EMPTY;
  return {
    facts: parsed.data.facts.slice(0, 3).map((f) => ({
      content: f.text,
      // The keyword check is a backstop in case the model mislabels health details.
      health: f.health === true || looksHealthRelated(f.text),
    })),
    replaces: parsed.data.replaces,
    wentToGym: parsed.data.went_to_gym,
  };
}

/** One chat call that reads the latest turn and returns notes worth keeping. */
export async function extractFromTurn(
  config: SarvamConfig,
  input: {
    previousReply?: string;
    userText: string;
    reply: string;
    knownFacts: string[];
    language: LanguageCode;
  },
): Promise<Extraction> {
  const transcript = [
    `Known notes: ${input.knownFacts.length ? input.knownFacts.join("; ") : "(none)"}`,
    input.previousReply ? `Character (previous): ${input.previousReply}` : undefined,
    `User: ${input.userText}`,
    `Character: ${input.reply}`,
  ]
    .filter(Boolean)
    .join("\n");
  const messages: ChatMessage[] = [{ role: "user", content: transcript }];
  const r = await chat(
    config,
    { language: input.language, system: SYSTEM, messages, maxTokens: 300, temperature: 0.1 },
    { timeoutMs: 20_000 },
  );
  return parseExtraction(r.reply);
}
