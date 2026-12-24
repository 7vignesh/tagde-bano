import { describe, expect, it } from "vitest";
import { chat } from "@/lib/sarvam/chat";
import { config, header, jsonResponse, mockFetch } from "./helpers";

const ok = {
  id: "c1",
  choices: [{ finish_reason: "stop", message: { content: "  Chal bhai, shoes pehen!  " } }],
  usage: { prompt_tokens: 120, completion_tokens: 9, total_tokens: 129 },
};

describe("chat", () => {
  it("builds a JSON request for /v2/chat/completions with the persona prompt", async () => {
    const { fetch, calls } = mockFetch(() => jsonResponse(ok));
    const r = await chat(
      config,
      { language: "hi-IN", messages: [{ role: "user", content: "mann nahi hai" }] },
      { fetch },
    );

    expect(calls[0].url).toBe("https://api.sarvam.ai/v2/chat/completions");
    expect(header(calls[0], "api-subscription-key")).toBe(config.apiKey);
    expect(header(calls[0], "content-type")).toBe("application/json");
    const body = JSON.parse(calls[0].init.body as string);
    expect(body.model).toBe("sarvam-105b-conversations");
    expect(body.stream).toBe(false);
    expect(body.max_tokens).toBe(200);
    expect(body.messages[0].role).toBe("system");
    expect(body.messages[0].content).toContain("Hindi (hi-IN)");
    expect(body.messages.at(-1)).toEqual({ role: "user", content: "mann nahi hai" });

    expect(r.reply).toBe("Chal bhai, shoes pehen!");
    expect(r.usage).toEqual({ promptTokens: 120, completionTokens: 9, totalTokens: 129 });
    expect(r.finishReason).toBe("stop");
  });

  it("works when usage is absent", async () => {
    const { fetch } = mockFetch(() =>
      jsonResponse({ choices: [{ message: { content: "Haan bhai" } }] }),
    );
    const r = await chat(
      config,
      { language: "en-IN", messages: [{ role: "user", content: "hi" }] },
      { fetch },
    );
    expect(r.usage).toBeUndefined();
    expect(r.finishReason).toBe("unknown");
  });

  it.each([
    ["no choices", { choices: [] }],
    ["wrong shape", { reply: "x" }],
    ["empty content", { choices: [{ message: { content: "   " } }] }],
    ["null content", { choices: [{ message: { content: null } }] }],
  ])("rejects a malformed response: %s", async (_name, body) => {
    const { fetch } = mockFetch(() => jsonResponse(body));
    await expect(
      chat(config, { language: "hi-IN", messages: [{ role: "user", content: "x" }] }, { fetch }),
    ).rejects.toMatchObject({ kind: "invalid_response" });
  });
});
