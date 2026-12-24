import { describe, expect, it } from "vitest";
import { loadSarvamConfig } from "@/lib/config/env";
import { SarvamError } from "@/lib/sarvam/errors";

describe("loadSarvamConfig", () => {
  it("throws missing_credentials when the key is absent", () => {
    expect(() => loadSarvamConfig({})).toThrow(SarvamError);
    try {
      loadSarvamConfig({});
    } catch (e) {
      expect((e as SarvamError).kind).toBe("missing_credentials");
    }
  });

  it("treats a blank key as missing", () => {
    expect(() => loadSarvamConfig({ SARVAM_API_KEY: "   " })).toThrow(/SARVAM_API_KEY/);
  });

  it("applies the target models by default", () => {
    const c = loadSarvamConfig({ SARVAM_API_KEY: "k" });
    expect(c).toMatchObject({
      sttModel: "saaras:v4",
      chatModel: "sarvam-105b-conversations",
      ttsModel: "bulbul:v4-flash",
    });
    expect(c.ttsSpeaker).toBeUndefined();
  });

  it("treats blank model variables as unset and honours overrides", () => {
    const c = loadSarvamConfig({
      SARVAM_API_KEY: "k",
      SARVAM_STT_MODEL: "",
      SARVAM_TTS_MODEL: "bulbul:v3",
      SARVAM_TTS_SPEAKER: "shubh",
    });
    expect(c.sttModel).toBe("saaras:v4");
    expect(c.ttsModel).toBe("bulbul:v3");
    expect(c.ttsSpeaker).toBe("shubh");
  });

  it("does not put the key in error messages", () => {
    try {
      loadSarvamConfig({
        SARVAM_API_KEY: "secret-value",
        SARVAM_STT_MODEL: 5 as unknown as string,
      });
    } catch (e) {
      expect((e as Error).message).not.toContain("secret-value");
    }
  });
});
