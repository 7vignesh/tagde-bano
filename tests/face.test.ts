import { describe, expect, it } from "vitest";
import { GESTURES } from "@/lib/character/gestures";
import { NEUTRAL_FACE, blendFace, blinkAmount, browAngle, targetFace } from "@/lib/scene/face";
import type { Mood } from "@/lib/scene/poses";

const MOODS: Mood[] = ["idle", "listening", "thinking", "speaking", "greeting"];

describe("targetFace", () => {
  it("stays in range for every mood, gesture and time", () => {
    for (const m of MOODS)
      for (const g of GESTURES)
        for (const t of [0, 0.4, 1.7, 9.3, 500]) {
          const f = targetFace(m, g, t);
          for (const [k, v] of Object.entries(f)) {
            expect(Number.isFinite(v), `${m}/${g}/${k}`).toBe(true);
            expect(Math.abs(v), `${m}/${g}/${k}`).toBeLessThanOrEqual(1);
          }
        }
  });

  it("gives gestures distinct expressions while speaking", () => {
    const t = 0.1; // outside any blink
    const cheer = targetFace("speaking", "cheer", t);
    const facepalm = targetFace("speaking", "facepalm", t);
    const squat = targetFace("speaking", "squat", t);
    expect(cheer.smile).toBeGreaterThan(0.8);
    expect(cheer.browL).toBeGreaterThan(0.5);
    expect(facepalm.smile).toBeLessThan(0);
    expect(facepalm.browTilt).toBeLessThan(0);
    expect(squat.browTilt).toBeGreaterThan(0.3);
    const flex = targetFace("speaking", "flex", t);
    expect(flex.browR).toBeGreaterThan(flex.browL);
  });

  it("ignores gestures when not speaking", () => {
    expect(targetFace("listening", "cheer", 0.1)).toEqual(targetFace("listening", "facepalm", 0.1));
  });

  it("looks up and away while thinking", () => {
    const f = targetFace("thinking", "talk", 0.1);
    expect(f.gazeY).toBeGreaterThan(0.3);
    expect(f.gazeX).toBeGreaterThan(0.2);
  });

  it("reduced motion removes blinks and eye darts", () => {
    for (const t of [0, 1, 2, 3, 4, 5, 6, 7])
      expect(targetFace("idle", "talk", t, true)).toEqual({ ...NEUTRAL_FACE });
  });
});

describe("blinkAmount", () => {
  it("blinks every few seconds, briefly", () => {
    const samples = Array.from({ length: 4000 }, (_, i) => blinkAmount(i * 0.01));
    const closedFraction = samples.filter((v) => v > 0.5).length / samples.length;
    expect(closedFraction).toBeGreaterThan(0.005);
    expect(closedFraction).toBeLessThan(0.08);
    let blinks = 0;
    for (let i = 1; i < samples.length; i++)
      if (samples[i] > 0.5 && samples[i - 1] <= 0.5) blinks++;
    expect(blinks).toBeGreaterThanOrEqual(8);
    expect(blinks).toBeLessThanOrEqual(20);
  });
});

describe("blendFace", () => {
  it("snaps lids closed for a blink but eases everything else", () => {
    const target = { ...NEUTRAL_FACE, lid: 1, smile: 1 };
    const f = blendFace(NEUTRAL_FACE, target, 1 / 60);
    expect(f.lid).toBe(1);
    expect(f.smile).toBeLessThan(1);
    expect(f.smile).toBeGreaterThan(NEUTRAL_FACE.smile);
  });
});

describe("browAngle", () => {
  // Screen-left brow (side -1): its inner end is on the right, so a clockwise
  // (negative) rotation lowers the inner end.
  it("determined lowers the inner ends, worried raises them, mirrored per side", () => {
    expect(browAngle(-1, 0.6)).toBeLessThan(0);
    expect(browAngle(1, 0.6)).toBeGreaterThan(0);
    expect(browAngle(-1, -0.7)).toBeGreaterThan(0);
    expect(browAngle(1, -0.7)).toBeLessThan(0);
    expect(browAngle(-1, 0.3)).toBeCloseTo(-browAngle(1, 0.3));
  });
});
