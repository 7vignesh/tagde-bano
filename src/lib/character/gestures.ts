import { looksHealthRelated } from "@/lib/memory/health";

/**
 * Body language the character can perform. The chat model picks one per reply
 * by starting it with a tag such as "[flex]". The server strips the tag so it
 * is never spoken or shown.
 */
export const GESTURES = [
  "talk",
  "flex",
  "cheer",
  "point",
  "laugh",
  "nod",
  "facepalm",
  "squat",
  "curl",
  "stretch",
] as const;

export type Gesture = (typeof GESTURES)[number];

const KNOWN = new Set<string>(GESTURES);
const DEFAULT: Gesture = "talk";

// [tag], <tag>, (tag) or *tag*, one word, optionally with a space inside the brackets.
const TAG = /[[<(*]\s*([a-z_-]{2,12})\s*[\]>)*]/gi;

export function isGesture(v: unknown): v is Gesture {
  return typeof v === "string" && KNOWN.has(v);
}

/**
 * Splits a raw model reply into the gesture and the speakable text. Known
 * gesture tags are removed wherever they appear; the first one wins. Unknown
 * bracketed words at the very start are also removed so they are never spoken.
 */
export function parseReplyGesture(raw: string): { gesture: Gesture; text: string } {
  let gesture: Gesture | undefined;
  let text = raw.replace(TAG, (match, word: string) => {
    const w = word.toLowerCase();
    if (!KNOWN.has(w)) return match;
    gesture ??= w as Gesture;
    return " ";
  });
  // A leading unknown tag (the model inventing one) is still a stage direction.
  text = text.replace(/^\s*[[<(*]\s*[a-z_-]{2,12}\s*[\]>)*]/i, " ");
  text = text
    .replace(/\s{2,}/g, " ")
    .replace(/\s+([,.!?।])/g, "$1")
    .trim();
  return { gesture: gesture ?? DEFAULT, text };
}

export const GESTURE_PROMPT = `Body language: the user sees you as an animated character in a gym. Start every reply with exactly one tag that fits it, then the spoken words. Tags: [talk] normal, [flex] showing off or hyping, [cheer] celebrating a win or a gym visit, [point] calling them out or "you", [laugh] a joke, [nod] agreeing or supporting, [facepalm] mock disappointment, [squat] demonstrating a squat, [curl] demonstrating a bicep curl, [stretch] rest days, recovery or warming up. Use only these tags, only once, only at the start. Never use [laugh], [facepalm] or [point] when they mention pain, injury or illness. Example: [point] Tu chal mere saath.`;

/** Mocking or teasing body language, never shown when the user mentions pain or illness. */
const TEASING = new Set<Gesture>(["laugh", "facepalm", "point", "flex"]);

/** Replaces a teasing gesture with a supportive nod when the user's message is about health. */
export function fitGesture(gesture: Gesture, userText: string): Gesture {
  return TEASING.has(gesture) && looksHealthRelated(userText) ? "nod" : gesture;
}
