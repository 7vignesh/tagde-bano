import { describe, expect, it } from "vitest";
import { buildSystemPrompt } from "@/lib/character/system-prompt";

describe("buildSystemPrompt", () => {
  it("targets the selected language and keeps replies short and speakable", () => {
    const p = buildSystemPrompt("ta-IN");
    expect(p).toContain("Tamil (ta-IN)");
    expect(p).toMatch(/one or two short sentences/);
    expect(p).toMatch(/Rest days/);
  });
});
