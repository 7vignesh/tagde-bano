import { describe, expect, it } from "vitest";
import { FOV_DEG, frameCharacter } from "@/lib/scene/framing";

/** Where a world point at height y (z = 0) lands on screen, in pixels from the top. */
function screenY(w: number, h: number, bottom: number, top: number, y: number) {
  const f = frameCharacter(w, h, bottom, top);
  const [, cy, cz] = f.position;
  const [, ty] = f.target;
  const pitch = Math.atan2(cy - ty, cz);
  const angle = Math.atan2(cy - y, cz) - pitch;
  const fullH = f.viewOffset ? f.viewOffset[1] : h;
  const offsetY = f.viewOffset ? f.viewOffset[3] : 0;
  const tanHalf = Math.tan(((FOV_DEG / 2) * Math.PI) / 180);
  return fullH / 2 + (Math.tan(angle) / tanHalf) * (fullH / 2) - offsetY;
}

describe("frameCharacter", () => {
  it("uses no offset when nothing covers the scene, or top and bottom are equal", () => {
    expect(frameCharacter(1280, 800, 0).viewOffset).toBeNull();
    expect(frameCharacter(1280, 800, 100, 100).viewOffset).toBeNull();
    expect(frameCharacter(1280, 800, 0).aspect).toBeCloseTo(1280 / 800);
  });

  it("keeps pixels square by using the virtual image aspect", () => {
    const f = frameCharacter(390, 844, 400);
    expect(f.aspect).toBeCloseTo(390 / (844 + 400));
    expect(f.viewOffset).toEqual([390, 1244, 0, 400, 390, 844]);
  });

  it.each([
    ["desktop", 1280, 800, 300, 80],
    ["phone", 390, 844, 330, 60],
    ["small phone", 360, 640, 290, 60],
  ])("puts the whole character between header and controls on %s", (_n, w, h, bottom, top) => {
    const head = screenY(w, h, bottom, top, 2.45);
    const shins = screenY(w, h, bottom, top, 0.3);
    expect(head).toBeGreaterThan(top);
    expect(shins).toBeLessThan(h - bottom);
    // Big enough to read: most of the free space.
    expect(shins - head).toBeGreaterThan((h - top - bottom) * 0.7);
  });

  it("never lets header and controls take more than 55% of the height", () => {
    const f = frameCharacter(360, 640, 600, 100);
    const [, fullH, , offsetY] = f.viewOffset!;
    // Free area = window minus scaled covers; scaled bottom + top = 55% of 640.
    expect(fullH - 640).toBeGreaterThan(0);
    expect(offsetY).toBeLessThanOrEqual(640 * 0.55);
  });

  it("pulls back further when the free area is narrow", () => {
    expect(frameCharacter(390, 844, 330, 60).distance).toBeGreaterThan(
      frameCharacter(1280, 800, 300, 80).distance,
    );
  });
});
