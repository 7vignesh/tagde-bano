import { describe, expect, it } from "vitest";
import { GESTURES, isGesture, parseReplyGesture } from "@/lib/character/gestures";

describe("parseReplyGesture", () => {
  it("reads a leading tag and strips it", () => {
    expect(parseReplyGesture("[flex] Dekh bhai, yeh hai pump!")).toEqual({
      gesture: "flex",
      text: "Dekh bhai, yeh hai pump!",
    });
  });

  it.each([
    ["<cheer> Shabaash!", "cheer"],
    ["(nod) Haan bhai.", "nod"],
    ["*laugh* Arre bhai.", "laugh"],
    ["[ SQUAT ] Neeche jao.", "squat"],
  ])("accepts tag variants: %s", (raw, gesture) => {
    const r = parseReplyGesture(raw);
    expect(r.gesture).toBe(gesture);
    expect(r.text).not.toMatch(/[[<(*]/);
  });

  it("strips tags anywhere, keeps the first, and tidies spacing", () => {
    expect(parseReplyGesture("Chal bhai [point] tu aa ja [cheer] .")).toEqual({
      gesture: "point",
      text: "Chal bhai tu aa ja.",
    });
  });

  it("works with Devanagari text and the danda", () => {
    expect(parseReplyGesture("[nod] चल भाई, आज gym चलते हैं ।")).toEqual({
      gesture: "nod",
      text: "चल भाई, आज gym चलते हैं।",
    });
  });

  it("defaults to talk when there is no tag", () => {
    expect(parseReplyGesture("Mann ko ghar pe chhod de bhai.")).toEqual({
      gesture: "talk",
      text: "Mann ko ghar pe chhod de bhai.",
    });
  });

  it("removes an invented leading tag so it is never spoken", () => {
    expect(parseReplyGesture("[wink] Samajh gaya.")).toEqual({
      gesture: "talk",
      text: "Samajh gaya.",
    });
  });

  it("keeps ordinary parentheses in the middle of a sentence", () => {
    expect(parseReplyGesture("[talk] Do sets (ya teen) maar.").text).toBe(
      "Do sets (ya teen) maar.",
    );
  });

  it("returns empty text for a tag-only reply", () => {
    expect(parseReplyGesture("[flex]")).toEqual({ gesture: "flex", text: "" });
  });
});

describe("isGesture", () => {
  it("accepts only known gestures", () => {
    for (const g of GESTURES) expect(isGesture(g)).toBe(true);
    expect(isGesture("dance")).toBe(false);
    expect(isGesture(undefined)).toBe(false);
  });
});
