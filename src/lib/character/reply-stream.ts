import { parseReplyGesture, type Gesture } from "./gestures";
import { SentenceSplitter } from "./sentences";

const OPENERS = "[<(*";
/** A leading tag is short; past this the reply is treated as untagged. */
const MAX_TAG_CHARS = 20;

/**
 * Turns streamed model text into the gesture plus speakable sentences.
 * The gesture tag at the start is held back until it is complete, so it is
 * never spoken or shown. Sentences follow the same limits as trimForSpeech.
 */
export class ReplyStream {
  private head = "";
  private resolved = false;
  private gestureValue: Gesture = "talk";
  private readonly splitter = new SentenceSplitter();

  get gesture(): Gesture {
    return this.gestureValue;
  }

  /** True once two sentences (or the length cap) are reached. */
  get full(): boolean {
    return this.splitter.full;
  }

  push(text: string): string[] {
    if (this.resolved) return this.clean(this.splitter.push(text));
    this.head += text;
    const lead = this.head.trimStart();
    if (!lead) return [];
    if (!OPENERS.includes(lead[0])) return this.resolve(this.head);
    const close = lead.slice(1).search(/[\]>)*]/);
    if (close >= 0) {
      const tagEnd = close + 2;
      this.gestureValue = parseReplyGesture(lead.slice(0, tagEnd)).gesture;
      return this.resolve(lead.slice(tagEnd));
    }
    // Still inside a possible tag: wait for more, unless it is clearly not one.
    return lead.length > MAX_TAG_CHARS ? this.resolve(this.head) : [];
  }

  flush(): string[] {
    const pending = this.resolved ? [] : this.resolve(this.head);
    return [...pending, ...this.clean(this.splitter.flush())];
  }

  private resolve(rest: string): string[] {
    this.resolved = true;
    this.head = "";
    return this.clean(this.splitter.push(rest));
  }

  /** Strips stray tags inside a sentence, as the non-streaming path does. */
  private clean(sentences: string[]): string[] {
    return sentences.map((s) => parseReplyGesture(s).text).filter(Boolean);
  }
}
