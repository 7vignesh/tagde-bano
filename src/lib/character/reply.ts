/** Hard ceiling on spoken length, in characters. About 15 seconds of speech. */
export const MAX_REPLY_CHARS = 220;
const MAX_SENTENCES = 2;

/**
 * Keeps replies short enough to feel like conversation. The prompt asks for
 * one or two sentences; this enforces it when the model runs long. Cuts only
 * at sentence ends (., !, ?, the Devanagari danda) so speech never stops mid-word.
 */
export function trimForSpeech(text: string): string {
  const sentences = text.match(/[^.!?।]+[.!?।]+["')\]]*\s*|[^.!?।]+$/g) ?? [text];
  let out = "";
  for (const s of sentences.slice(0, MAX_SENTENCES)) {
    if (out && (out + s).trim().length > MAX_REPLY_CHARS) break;
    out += s;
  }
  out = out.trim();
  if (out.length <= MAX_REPLY_CHARS) return out;
  // One very long sentence: cut at the last word boundary that fits.
  const cut = out.slice(0, MAX_REPLY_CHARS);
  const space = cut.lastIndexOf(" ");
  return `${(space > 40 ? cut.slice(0, space) : cut).replace(/[,;:\s]+$/, "")}...`;
}
