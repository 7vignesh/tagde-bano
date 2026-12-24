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
        const fit = () => scene.resize(canvas.clientWidth, canvas.clientHeight);
        fit();
        const observer = new ResizeObserver(fit);
        observer.observe(canvas);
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
    <div className="absolute inset-0 bg-[#1d2028]" aria-hidden="true">
      {hasWebgl && !failed && <canvas ref={canvasRef} className="block h-full w-full" />}
    </div>
  );
}

function noopSubscribe() {
  return () => {};
}
