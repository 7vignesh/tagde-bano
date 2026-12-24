import { describe, expect, it } from "vitest";
import { extensionFor, recentTurns } from "@/lib/voice/client";

describe("voice client helpers", () => {
  it("picks a file extension from the recorder MIME type", () => {
    expect(extensionFor("audio/webm;codecs=opus")).toBe("webm");
    expect(extensionFor("audio/mp4")).toBe("mp4");
    expect(extensionFor("audio/ogg;codecs=opus")).toBe("ogg");
    expect(extensionFor("")).toBe("webm");
  });

  it("keeps only the most recent turns", () => {
    const turns = Array.from({ length: 15 }, (_, i) => ({
      role: "user" as const,
      content: `${i}`,
    }));
    const out = recentTurns(turns, 10);
    expect(out).toHaveLength(10);
    expect(out[0].content).toBe("5");
  });
});
