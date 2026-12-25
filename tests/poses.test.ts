import { describe, expect, it } from "vitest";
import { GESTURES } from "@/lib/character/gestures";
import { NEUTRAL, blendPose, mouthLevel, targetPose, type Mood } from "@/lib/scene/poses";

const MOODS: Mood[] = ["idle", "listening", "thinking", "speaking", "greeting"];

describe("targetPose", () => {
  it("produces finite values for every mood, gesture and time", () => {
    for (const mood of MOODS)
      for (const g of GESTURES)
        for (const t of [0, 0.37, 1, 12.5, 1000]) {
          const p = targetPose(mood, g, t, 0.5);
          for (const [k, v] of Object.entries(p))
            expect(Number.isFinite(v), `${mood}/${g}/${k}`).toBe(true);
        }
  });

  it("only plays gestures while speaking", () => {
    expect(targetPose("idle", "squat", 1)).toEqual(targetPose("idle", "talk", 1));
    expect(targetPose("speaking", "squat", 1).knee).toBeGreaterThan(0.5);
  });

  it("raises both arms for flex and cheer, one for point", () => {
    const flex = targetPose("speaking", "flex", 0);
    expect(flex.leftShoulderZ).toBeGreaterThan(1.2);
    expect(flex.rightShoulderZ).toBeGreaterThan(1.2);
    expect(flex.rightElbow).toBeGreaterThan(1.5);
    expect(targetPose("speaking", "cheer", 0).leftShoulderZ).toBeGreaterThan(2.5);
    const point = targetPose("speaking", "point", 0);
    expect(point.rightShoulderX).toBeGreaterThan(1.2);
    expect(point.leftShoulderX).toBeLessThan(0.5);
  });

  it("squats down and back up over time", () => {
    const depths = [0, 0.5, 1.1, 1.6, 2.2].map((t) => targetPose("speaking", "squat", t).bodyY);
    expect(Math.min(...depths)).toBeLessThan(-0.3);
    expect(Math.max(...depths)).toBeGreaterThan(-0.05);
  });

  it("raises a hand to the ear when listening", () => {
    expect(targetPose("listening", "talk", 0).rightShoulderZ).toBeGreaterThan(2);
  });

  it("opens the mouth only when speaking, clamped to 0..1", () => {
    expect(targetPose("idle", "talk", 0, 1).mouth).toBe(0);
    expect(targetPose("speaking", "talk", 0, 0.4).mouth).toBe(0.4);
    expect(targetPose("speaking", "talk", 0, 9).mouth).toBe(1);
    expect(targetPose("speaking", "talk", 0, Number.NaN).mouth).toBe(0);
  });
});

describe("blendPose", () => {
  const target = { ...NEUTRAL, rightShoulderZ: 2 };

  it("moves towards the target without overshooting", () => {
    const p = blendPose(NEUTRAL, target, 1 / 60);
    expect(p.rightShoulderZ).toBeGreaterThan(NEUTRAL.rightShoulderZ);
    expect(p.rightShoulderZ).toBeLessThan(2);
  });

  it("is frame-rate independent", () => {
    let a = NEUTRAL;
    for (let i = 0; i < 60; i++) a = blendPose(a, target, 1 / 60);
    let b = NEUTRAL;
    for (let i = 0; i < 30; i++) b = blendPose(b, target, 1 / 30);
    expect(a.rightShoulderZ).toBeCloseTo(b.rightShoulderZ, 5);
  });

  it("caps huge frame gaps, such as returning to a background tab", () => {
    const p = blendPose(NEUTRAL, target, 30);
    expect(p.rightShoulderZ).toBeLessThan(2);
    expect(blendPose(NEUTRAL, target, -1)).toEqual(NEUTRAL);
  });
});

describe("mouthLevel", () => {
  it("is closed for silence and opens with loudness", () => {
    expect(mouthLevel(new Uint8Array(256).fill(128))).toBe(0);
    expect(mouthLevel(new Uint8Array(0))).toBe(0);
    const loud = Uint8Array.from({ length: 256 }, (_, i) => (i % 2 ? 200 : 56));
    expect(mouthLevel(loud)).toBe(1);
    const soft = Uint8Array.from({ length: 256 }, (_, i) => (i % 2 ? 140 : 116));
    const v = mouthLevel(soft);
    expect(v).toBeGreaterThan(0);
    expect(v).toBeLessThan(1);
  });
});

describe("flex", () => {
  it("rolls both raised arms so the forearms bend upwards", () => {
    const p = targetPose("speaking", "flex", 0);
    expect(p.leftTwist).toBeGreaterThan(1.2);
    expect(p.rightTwist).toBeGreaterThan(1.2);
  });
});

describe("greeting", () => {
  it("waves the right hand overhead and moves over time", () => {
    const a = targetPose("greeting", "talk", 0);
    const b = targetPose("greeting", "talk", 0.15);
    expect(a.rightShoulderZ).toBeGreaterThan(2);
    expect(a.rightElbow).not.toBeCloseTo(b.rightElbow, 2);
  });
});

describe("squat form", () => {
  it("keeps the head up while the torso leans", () => {
    for (const t of [0.5, 1.1, 1.6]) {
      const p = targetPose("speaking", "squat", t);
      expect(p.torsoX + p.headX).toBeLessThan(0.1);
    }
  });
});
