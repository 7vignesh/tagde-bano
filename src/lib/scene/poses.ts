import type { Gesture } from "@/lib/character/gestures";

/**
 * Pure pose maths for the character, so animation is testable without WebGL.
 * Angles are radians. Arms hang down at 0; positive `shoulderZ` raises the arm
 * sideways, positive `shoulderX` swings it forward. `elbow` bends the forearm,
 * forwards by default. `twist` rolls the upper arm about its own axis; at
 * about PI/2 on a raised arm the elbow bends upwards instead (double biceps).
 */
export interface Pose {
  /** Vertical offset of the whole body (squats, bounces). */
  bodyY: number;
  /** Forward lean of the torso. */
  torsoX: number;
  headX: number;
  headY: number;
  headZ: number;
  leftShoulderX: number;
  leftShoulderZ: number;
  leftElbow: number;
  leftTwist: number;
  rightShoulderX: number;
  rightShoulderZ: number;
  rightElbow: number;
  rightTwist: number;
  /** Knee bend, both legs. */
  knee: number;
  /** 0 closed, 1 fully open. */
  mouth: number;
}

export type Mood = "idle" | "listening" | "thinking" | "speaking" | "greeting";

export const NEUTRAL: Pose = {
  bodyY: 0,
  torsoX: 0,
  headX: 0,
  headY: 0,
  headZ: 0,
  leftShoulderX: 0,
  leftShoulderZ: 0.12,
  leftElbow: 0.15,
  leftTwist: 0,
  rightShoulderX: 0,
  rightShoulderZ: 0.12,
  rightElbow: 0.15,
  rightTwist: 0,
  knee: 0,
  mouth: 0,
};

const wave = (t: number, hz: number, phase = 0) => Math.sin((t * hz + phase) * Math.PI * 2);
/** 0..1 pulse. */
const pulse = (t: number, hz: number) => (1 - Math.cos(t * hz * Math.PI * 2)) / 2;

/** Base pose for the conversation state, with gentle breathing. */
function moodPose(mood: Mood, t: number): Pose {
  const breathe = wave(t, 0.25) * 0.01;
  const p: Pose = { ...NEUTRAL, bodyY: breathe };
  switch (mood) {
    case "listening":
      // Lean in, head tilted, one hand cupped near the ear.
      return {
        ...p,
        torsoX: 0.12,
        headZ: 0.18,
        headX: 0.08,
        rightShoulderZ: 2.3,
        rightShoulderX: 0.2,
        rightElbow: 1.7,
        rightTwist: 1.5,
      };
    case "thinking":
      // Hand on chin, looking up and around.
      return {
        ...p,
        headX: -0.2,
        headY: wave(t, 0.3) * 0.25,
        rightShoulderX: 1.2,
        rightShoulderZ: 0.35,
        rightElbow: 2.3,
        leftShoulderX: 0.5,
        leftShoulderZ: 0.4,
        leftElbow: 1.5,
      };
    case "greeting":
      return {
        ...p,
        headZ: 0.12,
        headX: -0.05,
        rightShoulderZ: 2.5,
        rightElbow: 0.6 + wave(t, 1.6) * 0.45,
        rightTwist: 1.4,
        leftShoulderX: 0.15,
        bodyY: p.bodyY + Math.abs(wave(t, 1.6)) * 0.015,
      };
    case "speaking":
      return { ...p, headY: wave(t, 0.1) * 0.08 };
    case "idle":
      return {
        ...p,
        torsoX: wave(t, 0.25) * 0.025,
        headY: wave(t, 0.11) * 0.1,
        headZ: 0.035 + wave(t, 0.16) * 0.025,
        leftElbow: 0.22 + wave(t, 0.25) * 0.03,
      };
  }
}

/** Gesture layered over the mood while the character speaks. */
function gesturePose(gesture: Gesture, base: Pose, t: number): Pose {
  switch (gesture) {
    case "flex": {
      const squeeze = pulse(t, 0.8) * 0.25;
      return {
        ...base,
        leftShoulderZ: 1.5,
        leftElbow: 1.75 + squeeze,
        leftTwist: 1.5,
        rightShoulderZ: 1.5,
        rightElbow: 1.75 + squeeze,
        rightTwist: 1.5,
        headX: -0.1,
        bodyY: base.bodyY + squeeze * 0.02,
      };
    }
    case "cheer": {
      const jump = pulse(t, 1.6);
      return {
        ...base,
        leftShoulderZ: 2.8 + wave(t, 1.6) * 0.15,
        rightShoulderZ: 2.8 - wave(t, 1.6) * 0.15,
        leftElbow: 0.3,
        rightElbow: 0.3,
        bodyY: jump * 0.12,
        knee: (1 - jump) * 0.3,
        headX: -0.15,
      };
    }
    case "point":
      return {
        ...base,
        rightShoulderX: 1.45 + wave(t, 1.2) * 0.06,
        rightShoulderZ: 0.1,
        rightElbow: 0.05,
        torsoX: 0.06,
        headX: 0.05,
      };
    case "laugh": {
      const shake = wave(t, 4);
      return {
        ...base,
        headX: -0.25 + shake * 0.06,
        torsoX: -0.08 + shake * 0.03,
        bodyY: base.bodyY + Math.abs(shake) * 0.02,
        leftShoulderX: 0.6,
        leftShoulderZ: 0.5,
        leftElbow: 1.8,
        rightShoulderX: 0.6,
        rightShoulderZ: 0.5,
        rightElbow: 1.8,
      };
    }
    case "nod":
      return { ...base, headX: 0.1 + wave(t, 1.5) * 0.18, rightShoulderX: 0.5, rightElbow: 1.2 };
    case "facepalm":
      return {
        ...base,
        headX: 0.35,
        headY: wave(t, 0.8) * 0.1,
        rightShoulderX: 1.5,
        rightShoulderZ: 0.55,
        rightElbow: 2.5,
        torsoX: 0.1,
      };
    case "squat": {
      const depth = pulse(t, 0.45);
      return {
        ...base,
        bodyY: -depth * 0.38,
        knee: depth * 1.45,
        torsoX: depth * 0.35,
        headX: -depth * 0.3,
        leftShoulderX: 1.4,
        leftElbow: 0.1,
        rightShoulderX: 1.4,
        rightElbow: 0.1,
      };
    }
    case "curl": {
      const rep = pulse(t, 0.7);
      return {
        ...base,
        rightShoulderZ: 0.15,
        rightElbow: 0.2 + rep * 2.2,
        leftShoulderZ: 0.15,
        leftElbow: 0.2 + (1 - rep) * 2.2,
        headX: 0.12,
      };
    }
    case "stretch": {
      const side = wave(t, 0.35);
      return {
        ...base,
        leftShoulderZ: 2.9,
        rightShoulderZ: 2.9,
        leftElbow: 0.4,
        rightElbow: 0.4,
        headZ: side * 0.2,
        torsoX: -0.05,
        bodyY: base.bodyY + 0.02,
      };
    }
    case "talk":
      return {
        ...base,
        rightShoulderX: 0.55 + wave(t, 0.9) * 0.2,
        rightShoulderZ: 0.3,
        rightElbow: 1.3 + wave(t, 0.9, 0.25) * 0.25,
        leftShoulderX: 0.3 + wave(t, 0.7, 0.5) * 0.1,
        leftElbow: 0.9,
        headY: base.headY + wave(t, 0.4) * 0.1,
      };
  }
}

/**
 * Target pose at time `t` (seconds). Gestures play while speaking; otherwise
 * the mood drives the body. `level` (0..1) is the live speech loudness and
 * drives the mouth.
 */
export function targetPose(mood: Mood, gesture: Gesture, t: number, level = 0): Pose {
  const base = moodPose(mood, t);
  const posed = mood === "speaking" ? gesturePose(gesture, base, t) : base;
  return { ...posed, mouth: mood === "speaking" ? clamp01(level) : 0 };
}

function clamp01(v: number): number {
  return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0;
}

/**
 * Moves `current` towards `target` with frame-rate independent smoothing.
 * `rate` is roughly how many times per second the gap closes by ~63%.
 */
export function blendPose(current: Pose, target: Pose, dt: number, rate = 8): Pose {
  const k = 1 - Math.exp(-rate * Math.max(0, Math.min(dt, 0.1)));
  const out = { ...current };
  for (const key of Object.keys(target) as (keyof Pose)[]) {
    out[key] = current[key] + (target[key] - current[key]) * k;
  }
  return out;
}

/** RMS of time-domain samples (0..255 centred on 128) mapped to 0..1 mouth openness. */
export function mouthLevel(samples: Uint8Array): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (const s of samples) {
    const v = (s - 128) / 128;
    sum += v * v;
  }
  const rms = Math.sqrt(sum / samples.length);
  // Speech RMS sits around 0.05..0.3. Gate out noise and scale into range.
  return clamp01((rms - 0.02) * 5);
}
