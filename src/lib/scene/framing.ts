/**
 * Camera framing that keeps the character in the part of the screen not
 * covered by the header (top) and the controls (bottom). Pure, so it can be
 * tested without WebGL.
 *
 * Uses a view offset: the camera renders a taller virtual image and shows a
 * window of it, so the image centre lands in the middle of the free area.
 * The camera distance is chosen so the character fits that area both ways.
 */
export interface Framing {
  /** Camera aspect for the full virtual image, so pixels stay square. */
  aspect: number;
  position: [number, number, number];
  target: [number, number, number];
  /** Arguments for PerspectiveCamera.setViewOffset, or null for none. */
  viewOffset: [number, number, number, number, number, number] | null;
  /** Camera distance from the character, for distance-based effects such as fog. */
  distance: number;
}

export const FOV_DEG = 38;
/** Keep at least this much of the screen for the character, even under tall controls. */
const MIN_VISIBLE = 0.45;
/** World-space box to keep in view: shins to a raised hand, arms out. */
const SUBJECT_CENTER_Y = 1.35;
const SUBJECT_HALF_H = 1.1;
const SUBJECT_HALF_W = 0.95;
const MARGIN = 1.1;

export function frameCharacter(
  width: number,
  height: number,
  coveredBottom: number,
  coveredTop = 0,
): Framing {
  let top = Math.max(0, coveredTop);
  let bottom = Math.max(0, coveredBottom);
  const maxCovered = height * (1 - MIN_VISIBLE);
  if (top + bottom > maxCovered) {
    const k = maxCovered / (top + bottom);
    top *= k;
    bottom *= k;
  }
  const free = height - top - bottom;
  // How far the image centre must move up (positive) or down to sit mid-free-area.
  const shift = bottom / 2 - top / 2;
  const fullH = height + 2 * Math.abs(shift);
  const offsetY = shift > 0 ? 2 * shift : 0;

  const tanHalf = Math.tan(((FOV_DEG / 2) * Math.PI) / 180);
  const tanV = tanHalf * (free / fullH);
  const tanH = tanHalf * (width / fullH);
  const distance = Math.min(
    10,
    Math.max(3.2, MARGIN * Math.max(SUBJECT_HALF_H / tanV, SUBJECT_HALF_W / tanH)),
  );
  return {
    aspect: width / fullH,
    // Slightly above the target, looking a touch down, like standing in front of him.
    position: [0, SUBJECT_CENTER_Y + 0.25, distance],
    target: [0, SUBJECT_CENTER_Y, 0],
    viewOffset: shift !== 0 ? [width, fullH, 0, offsetY, width, height] : null,
    distance,
  };
}
