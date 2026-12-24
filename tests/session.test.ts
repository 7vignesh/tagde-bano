import { describe, expect, it } from "vitest";
import { createSessionToken, verifySessionToken } from "@/lib/session";

const SECRET = "s".repeat(48);
const OTHER = "o".repeat(48);
const ID = "3f2b8c1e-9a4d-4c2b-8e7f-1a2b3c4d5e6f";

describe("session tokens", () => {
  it("round-trips a signed id", () => {
    expect(verifySessionToken(createSessionToken(SECRET, ID), SECRET)).toBe(ID);
  });

  it("generates random v4 ids", () => {
    const a = verifySessionToken(createSessionToken(SECRET), SECRET);
    const b = verifySessionToken(createSessionToken(SECRET), SECRET);
    expect(a).toMatch(/^[0-9a-f-]{36}$/);
    expect(a).not.toBe(b);
  });

  it("rejects a forged id with someone else's signature", () => {
    const victim = "11111111-1111-4111-8111-111111111111";
    const mine = createSessionToken(SECRET, ID);
    const forged = `${victim}.${mine.split(".")[1]}`;
    expect(verifySessionToken(forged, SECRET)).toBeUndefined();
  });

  it("rejects tokens signed with a different secret", () => {
    expect(verifySessionToken(createSessionToken(OTHER, ID), SECRET)).toBeUndefined();
  });

  it.each([
    ["missing", undefined],
    ["empty", ""],
    ["no signature", ID],
    ["empty signature", `${ID}.`],
    ["not a uuid", "admin.abc"],
    ["filter injection", "eq.1,id.neq.x.sig"],
    ["truncated signature", createSessionToken(SECRET, ID).slice(0, -2)],
  ])("rejects %s", (_n, token) => {
    expect(verifySessionToken(token, SECRET)).toBeUndefined();
  });
});
