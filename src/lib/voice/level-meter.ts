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

/** Detects an effectively silent microphone. This does not classify speech or noise. */
export function monitorRecording(
  stream: MediaStream,
): { heardSound(): boolean; close(): void } | undefined {
  try {
    ctx ??= new AudioContext();
    if (ctx.state === "suspended") void ctx.resume().catch(() => {});
    const source = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    source.connect(analyser);
    const samples = new Uint8Array(analyser.fftSize);
    let activeSamples = 0;
    let observedSamples = 0;
    const timer = setInterval(() => {
      if (ctx?.state !== "running") return;
      analyser.getByteTimeDomainData(samples);
      observedSamples++;
      const energy =
        samples.reduce((total, sample) => total + ((sample - 128) / 128) ** 2, 0) / samples.length;
      if (Math.sqrt(energy) > 0.004) activeSamples++;
    }, 80);
    return {
      // Brief clips and a suspended/slow audio graph have too little evidence
      // to classify as silence. Let transcription handle those recordings.
      heardSound: () => observedSamples < 12 || activeSamples > 0,
      close() {
        clearInterval(timer);
        source.disconnect();
        analyser.disconnect();
      },
    };
  } catch {
    return undefined;
  }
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
