import { MAX_REPLY_CHARS } from "./reply";

const END = /[.!?।]+["')\]]*(?=\s)/g;
const ENDS_IN = /[.!?।]+["')\]]*(?=\s|$)/g;
/** Below this, a "sentence" such as "Haan." is merged with the next so TTS calls stay worthwhile. */
const MIN_CHARS = 12;

/**
 * Splits streaming text into speakable sentences as soon as each one ends.
 * `push` returns completed sentences; `flush` returns what is left when the
 * stream ends. Applies the same limits as trimForSpeech (two sentences, 220
 * characters) so streamed and non-streamed replies match.
 */
export class SentenceSplitter {
  private buffer = "";
  private emitted = 0;
  private chars = 0;
  private stopped = false;

  constructor(
    private readonly maxSentences = 2,
    private readonly maxChars = MAX_REPLY_CHARS,
  ) {}

  /** True once the limit is reached; the caller can stop reading the stream. */
  get full(): boolean {
    return this.stopped;
  }

  push(text: string): string[] {
    if (this.stopped) return [];
    this.buffer += text;
    const out: string[] = [];
    let start = 0;
    END.lastIndex = 0;
    for (let m = END.exec(this.buffer); m; m = END.exec(this.buffer)) {
      const end = m.index + m[0].length;
      const sentence = this.buffer.slice(start, end).trim();
      // Wait for the next sentence (or the flush) before sending a tiny one.
      if (sentence.length < MIN_CHARS) continue;
      start = end;
      if (!this.accept(sentence, out)) break;
    }
    this.buffer = this.buffer.slice(start);
    return out;
  }

  flush(): string[] {
    if (this.stopped) return [];
    const rest = this.buffer.trim();
    this.buffer = "";
    const out: string[] = [];
    if (rest) this.accept(rest, out);
    this.stopped = true;
    return out;
  }

  private accept(sentence: string, out: string[]): boolean {
    const nextChars = this.chars + (this.chars ? 1 : 0) + sentence.length;
    const count = Math.max(1, sentence.match(ENDS_IN)?.length ?? 0);
    if (
      this.emitted > 0 &&
      (nextChars > this.maxChars || this.emitted + count > this.maxSentences)
    ) {
      this.stopped = true;
      return false;
    }
    let text = sentence;
    if (nextChars > this.maxChars) {
      // One very long first sentence: cut at a word boundary, like trimForSpeech.
      const cut = sentence.slice(0, this.maxChars);
      const space = cut.lastIndexOf(" ");
      text = `${(space > 40 ? cut.slice(0, space) : cut).replace(/[,;:\s]+$/, "")}...`;
    }
    out.push(text);
    // A merged chunk such as "Haan. Chal bhai." counts as two sentences, matching trimForSpeech.
    this.emitted += Math.max(1, text.match(ENDS_IN)?.length ?? 0);
    this.chars += (this.chars ? 1 : 0) + text.length;
    if (this.emitted >= this.maxSentences || text !== sentence) this.stopped = true;
    return !this.stopped;
  }
}
