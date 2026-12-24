import { mouthLevel } from "@/lib/scene/poses";

/**
 * Measures the loudness of an <audio> element for lip-sync. One AudioContext
 * per page; each element can only be connected once, so a meter is created
 * per playback and closed after.
 */
let ctx: AudioContext | undefined;

export interface LevelMeter {
  read(): number;
  close(): void;
}

export function meterFor(el: HTMLAudioElement): LevelMeter | undefined {
  try {
    ctx ??= new AudioContext();
    if (ctx.state === "suspended") void ctx.resume();
    const source = ctx.createMediaElementSource(el);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    analyser.smoothingTimeConstant = 0.5;
    source.connect(analyser);
    analyser.connect(ctx.destination);
    const buf = new Uint8Array(analyser.fftSize);
    return {
      read() {
        analyser.getByteTimeDomainData(buf);
        return mouthLevel(buf);
      },
      close() {
        source.disconnect();
        analyser.disconnect();
      },
    };
  } catch {
    // No Web Audio: playback still works through the element, the mouth just stays still.
    return undefined;
  }
}
