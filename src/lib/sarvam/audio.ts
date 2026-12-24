/** Duration in seconds of a PCM WAV buffer, or undefined if the header is not understood. */
export function wavDurationSeconds(wav: Uint8Array): number | undefined {
  if (wav.length < 12) return undefined;
  const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  const tag = (o: number) => String.fromCharCode(...wav.subarray(o, o + 4));
  if (tag(0) !== "RIFF" || tag(8) !== "WAVE") return undefined;

  let byteRate: number | undefined;
  let offset = 12;
  while (offset + 8 <= wav.length) {
    const id = tag(offset);
    const size = view.getUint32(offset + 4, true);
    if (id === "fmt " && offset + 20 <= wav.length) {
      byteRate = view.getUint32(offset + 16, true);
    } else if (id === "data") {
      if (!byteRate) return undefined;
      // Streamed WAVs may carry a placeholder size, so clamp to the real length.
      const bytes = Math.min(size, wav.length - offset - 8);
      return bytes / byteRate;
    }
    offset += 8 + size + (size % 2);
  }
  return undefined;
}
