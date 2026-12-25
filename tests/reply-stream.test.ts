import { describe, expect, it } from "vitest";
import { ReplyStream } from "@/lib/character/reply-stream";
import { SentenceSplitter } from "@/lib/character/sentences";
import { parseReplyGesture } from "@/lib/character/gestures";
import { trimForSpeech } from "@/lib/character/reply";

/** Feeds text in fixed-size pieces, like tokens arriving. */
function run(text: string, size = 3) {
  const r = new ReplyStream();
  const out: string[] = [];
  for (let i = 0; i < text.length; i += size) out.push(...r.push(text.slice(i, i + size)));
  out.push(...r.flush());
  return { gesture: r.gesture, sentences: out };
}

describe("SentenceSplitter", () => {
  it("emits each sentence as soon as it ends", () => {
    const s = new SentenceSplitter();
    expect(s.push("Chal bhai, shoes pehen")).toEqual([]);
    expect(s.push("! Aaj legs ")).toEqual(["Chal bhai, shoes pehen!"]);
    expect(s.push("karenge.")).toEqual([]);
    expect(s.flush()).toEqual(["Aaj legs karenge."]);
  });

  it("waits for whitespace so decimals and ellipses do not split", () => {
    const s = new SentenceSplitter();
    expect(s.push("Bas 2.5 km daud aaj")).toEqual([]);
    expect(s.flush()).toEqual(["Bas 2.5 km daud aaj"]);
  });

  it("merges very short sentences with the next", () => {
    const s = new SentenceSplitter();
    expect(s.push("Haan. Chal bhai, gym chalte hain. ")).toEqual([
      "Haan. Chal bhai, gym chalte hain.",
    ]);
  });

  it("stops after two sentences and reports full", () => {
    const s = new SentenceSplitter();
    expect(s.push("Pehli baat hai yeh. Doosri baat hai yeh. Teesri baat. ")).toEqual([
      "Pehli baat hai yeh.",
      "Doosri baat hai yeh.",
    ]);
    expect(s.full).toBe(true);
    expect(s.push("Aur bhi.")).toEqual([]);
    expect(s.flush()).toEqual([]);
  });

  it("splits on the Devanagari danda", () => {
    const s = new SentenceSplitter();
    expect(s.push("चल भाई, gym चलते हैं। ")).toEqual(["चल भाई, gym चलते हैं।"]);
  });
});

describe("ReplyStream", () => {
  it("holds back a tag split across chunks and never emits it", () => {
    const r = run("[fl" + "ex] Dekh bhai, yeh hai pump! Ab teri baari hai bhai.", 2);
    expect(r.gesture).toBe("flex");
    expect(r.sentences).toEqual(["Dekh bhai, yeh hai pump!", "Ab teri baari hai bhai."]);
    expect(r.sentences.join(" ")).not.toContain("[");
  });

  it("starts speaking text without a tag immediately", () => {
    const r = new ReplyStream();
    expect(r.push("Mann ko ghar pe chhod de bhai. ")).toEqual(["Mann ko ghar pe chhod de bhai."]);
    expect(r.gesture).toBe("talk");
  });

  it("drops an unknown leading tag", () => {
    expect(run("[wink] Samajh gaya bhai, chal ab.")).toEqual({
      gesture: "talk",
      sentences: ["Samajh gaya bhai, chal ab."],
    });
  });

  it("does not treat ordinary parentheses as a tag forever", () => {
    const r = run("(ya teen sets bhi chalega bhai, koi tension nahi) chal.");
    expect(r.sentences.join(" ")).toContain("ya teen sets");
  });

  it("strips a stray tag inside a sentence", () => {
    expect(run("[nod] Chal bhai [cheer] aaj toh maza aayega.").sentences).toEqual([
      "Chal bhai aaj toh maza aayega.",
    ]);
  });

  it("a tag-only reply yields no sentences", () => {
    expect(run("[cheer]")).toEqual({ gesture: "cheer", sentences: [] });
  });

  it.each([
    "[flex] Dekh bhai, yeh hai pump! Ab teri baari.",
    "[point] Tu chal mere saath. Mann ko ghar pe chhod. Teesra bhi hai.",
    "[nod] चल भाई। आज gym चलते हैं। फिर chai पीते हैं।",
    "Arre bhai, kya scene hai? Aaj kya maarna hai?",
  ])("matches the non-streaming result at any chunk size: %s", (raw) => {
    const expected = trimForSpeech(parseReplyGesture(raw).text);
    for (const size of [1, 2, 5, 50]) {
      const r = run(raw, size);
      expect(r.gesture).toBe(parseReplyGesture(raw).gesture);
      expect(r.sentences.join(" ")).toBe(expected);
    }
  });
});
