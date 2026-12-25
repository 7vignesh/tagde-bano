"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { Gesture } from "@/lib/character/gestures";
import type { Mood } from "@/lib/scene/poses";

export interface StageState {
  mood: Mood;
  gesture: Gesture;
  /** Returns the current voice loudness, 0..1. Read every frame. */
  readLevel: () => number;
}

/** Element whose top edge marks where the bottom controls begin. */
export const STAGE_OCCLUDER_ID = "stage-occluder";
/** Element whose bottom edge marks where the header ends. */
export const STAGE_HEADER_ID = "stage-header";

let webglCache: boolean | undefined;
function webglAvailable(): boolean {
  if (webglCache !== undefined) return webglCache;
  try {
    const c = document.createElement("canvas");
    webglCache = !!(c.getContext("webgl2") ?? c.getContext("webgl"));
  } catch {
    webglCache = false;
  }
  return webglCache;
}

/**
 * Full-bleed 3D gym with the character. Three.js is loaded only in the
 * browser, after first paint. Without WebGL the page still works; the
 * character simply is not drawn.
 */
export function GymStage({ state }: { state: StageState }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stateRef = useRef(state);
  // Read once on the client; assumed available during server render.
  const hasWebgl = useSyncExternalStore(noopSubscribe, webglAvailable, () => true);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !hasWebgl) return;
    let disposed = false;
    let cleanup = () => {};
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    import("@/lib/scene/gym-scene")
      .then(({ createGymScene }) => {
        if (disposed) return;
        const scene = createGymScene(canvas, reduced);
        // Frame the character above whatever the controls cover, as they grow and shrink.
        const fit = () => {
          const rect = canvas.getBoundingClientRect();
          const occluder = document.getElementById(STAGE_OCCLUDER_ID);
          const top = occluder?.getBoundingClientRect().top ?? rect.bottom;
          const header = document.getElementById(STAGE_HEADER_ID);
          const headerBottom = header?.getBoundingClientRect().bottom ?? rect.top;
          scene.resize(
            rect.width,
            rect.height,
            Math.max(0, rect.bottom - top),
            Math.max(0, headerBottom - rect.top),
          );
        };
        fit();
        const observer = new ResizeObserver(fit);
        observer.observe(canvas);
        const occluder = document.getElementById(STAGE_OCCLUDER_ID);
        if (occluder) observer.observe(occluder);
        const header = document.getElementById(STAGE_HEADER_ID);
        if (header) observer.observe(header);
        let raf = 0;
        const feed = () => {
          const s = stateRef.current;
          scene.update({ mood: s.mood, gesture: s.gesture, level: s.readLevel() });
          raf = requestAnimationFrame(feed);
        };
        feed();
        cleanup = () => {
          cancelAnimationFrame(raf);
          observer.disconnect();
          scene.dispose();
        };
      })
      .catch(() => setFailed(true));

    return () => {
      disposed = true;
      cleanup();
    };
  }, [hasWebgl]);

  return (
    <div className="absolute inset-0 bg-(--gym-ink)" aria-hidden="true">
      {hasWebgl && !failed && <canvas ref={canvasRef} className="block h-full w-full" />}
    </div>
  );
}

function noopSubscribe() {
  return () => {};
}
