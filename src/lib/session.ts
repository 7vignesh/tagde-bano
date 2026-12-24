import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";

export const SESSION_COOKIE = "tb_session";
/** One year. The cookie is the only link between a browser and its data. */
export const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 365;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function sign(id: string, secret: string): string {
  return createHmac("sha256", secret).update(`session:v1:${id}`).digest("base64url");
}

/** `<uuid>.<hmac>`. The id is random; the HMAC stops clients choosing someone else's id. */
export function createSessionToken(secret: string, id: string = randomUUID()): string {
  return `${id}.${sign(id, secret)}`;
}

/** Returns the profile id if the token is well formed and correctly signed, else undefined. */
export function verifySessionToken(token: string | undefined, secret: string): string | undefined {
  if (!token) return undefined;
  const dot = token.indexOf(".");
  if (dot < 0) return undefined;
  const id = token.slice(0, dot);
  const mac = token.slice(dot + 1);
  if (!UUID.test(id)) return undefined;
  const expected = Buffer.from(sign(id, secret));
  const actual = Buffer.from(mac);
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return undefined;
  return id;
}

export function sessionCookieOptions(secure: boolean) {
  return {
    httpOnly: true,
    secure,
    sameSite: "lax" as const,
    path: "/",
    maxAge: SESSION_MAX_AGE_SECONDS,
  };
}
