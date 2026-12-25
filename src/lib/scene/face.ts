import type { Gesture } from "@/lib/character/gestures";
import type { Mood } from "./poses";

/**
 * Facial expression, kept pure so it can be tested without WebGL.
 * brow*: -1 frown .. 0 neutral .. 1 raised. browTilt: + angry (inner down), - worried.
 * lid: 0 open .. 1 closed. gazeX/gazeY: -1..1 look direction. smile: -1 frown .. 1 grin.
 * jaw: extra mouth opening on top of lip-sync, for laughs and shouts.
 */
export interface Face {
  browL: number;
  browR: number;
  browTilt: number;
  lid: number;
  gazeX: number;
  gazeY: number;
  smile: number;
  jaw: number;
}

export const NEUTRAL_FACE: Face = {
  browL: 0,
  browR: 0,
  browTilt: 0,
  lid: 0.08,
  gazeX: 0,
  gazeY: 0,
  smile: 0.35,
  jaw: 0,
};

const EXPRESSIONS: Record<Gesture, Partial<Face>> = {
  talk: { smile: 0.4 },
  flex: { browL: 0.2, browR: 0.6, browTilt: 0.3, smile: 0.8, lid: 0.25 },
  cheer: { browL: 0.8, browR: 0.8, smile: 1, jaw: 0.6, lid: 0 },
  point: { browL: -0.2, browR: 0.7, browTilt: 0.35, smile: 0.5, lid: 0.2 },
  laugh: { browL: 0.5, browR: 0.5, smile: 1, jaw: 0.7, lid: 0.65 },
  nod: { browL: 0.3, browR: 0.3, smile: 0.6 },
  facepalm: { browL: 0.1, browR: 0.1, browTilt: -0.7, smile: -0.4, lid: 0.55 },
  squat: { browL: -0.4, browR: -0.4, browTilt: 0.6, smile: -0.1, lid: 0.3, jaw: 0.2 },
  curl: { browL: -0.3, browR: -0.3, browTilt: 0.5, smile: 0.2, lid: 0.2, gazeX: -0.4, gazeY: -0.3 },
  stretch: { browL: 0.3, browR: 0.3, smile: 0.5, lid: 0.6 },
};

/** Base expression for the conversation state, before any gesture. */
function moodFace(mood: Mood, t: number): Partial<Face> {
  switch (mood) {
    case "listening":
      // Curious and attentive: one brow up, eyes on the user.
      return { browL: 0.5, browR: 0.15, smile: 0.25, lid: 0 };
    case "thinking":
      // Eyes drift up and to the side.
      return {
        browL: 0.45,
        browR: -0.1,
        browTilt: -0.15,
        smile: 0.05,
        gazeX: 0.5 + Math.sin(t * 1.3) * 0.15,
        gazeY: 0.55,
      };
    case "greeting":
      return { browL: 0.7, browR: 0.7, smile: 1, jaw: 0.25, lid: 0 };
    case "speaking":
    case "idle":
      return {};
  }
}

/**
 * Seconds from `t` within the blink cycle where the eye is closing. A pseudo-
 * random gap of 2.5 to 5.5 s, with an occasional double blink, so it never
 * looks mechanical. Deterministic for a given t, so it is testable.
 */
export function blinkAmount(t: number): number {
  const CYCLE = 4;
  const cycle = Math.floor(t / CYCLE);
  // Hash the cycle index to vary the blink time inside it.
  const r = Math.abs(Math.sin(cycle * 12.9898) * 43758.5453) % 1;
  const at = 0.6 + r * 2.6;
  const local = t - cycle * CYCLE;
  const one = (center: number) => {
    const d = Math.abs(local - center);
    return d < 0.09 ? 1 - d / 0.09 : 0;
  };
  return Math.max(one(at), r > 0.8 ? one(at + 0.28) : 0);
}

/** Small eye darts while idle, so he feels alive between turns. */
function idleGaze(t: number): { gazeX: number; gazeY: number } {
  const step = Math.floor(t / 2.2);
  const r1 = Math.abs(Math.sin(step * 78.233) * 12543.11) % 1;
  const r2 = Math.abs(Math.sin(step * 39.425) * 9871.37) % 1;
  return { gazeX: (r1 - 0.5) * 0.5, gazeY: (r2 - 0.5) * 0.25 };
}

export function targetFace(mood: Mood, gesture: Gesture, t: number, reducedMotion = false): Face {
  const face: Face = {
    ...NEUTRAL_FACE,
    ...(mood === "idle" && !reducedMotion ? idleGaze(t) : {}),
    ...moodFace(mood, t),
    ...(mood === "speaking" ? EXPRESSIONS[gesture] : {}),
  };
  if (!reducedMotion) face.lid = Math.max(face.lid, blinkAmount(t));
  return face;
}

export function blendFace(current: Face, target: Face, dt: number, rate = 14): Face {
  const k = 1 - Math.exp(-rate * Math.max(0, Math.min(dt, 0.1)));
  const out = { ...current };
  for (const key of Object.keys(target) as (keyof Face)[]) {
    // Blinks must snap; everything else eases.
    const kk = key === "lid" && target.lid > current.lid ? 1 : k;
    out[key] = current[key] + (target[key] - current[key]) * kk;
  }
  return out;
}

/**
 * Z rotation for a brow. `side` is -1 for the character's right brow (screen
 * left), 1 for the other. Positive `tilt` drops the inner ends (determined,
 * angry); negative raises them (worried). At 0 the inner ends sit slightly
 * up, which reads as friendly.
 */
export function browAngle(side: -1 | 1, tilt: number): number {
  return side * (tilt * 0.4 - 0.08);
}
