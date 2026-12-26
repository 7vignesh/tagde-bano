import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { sessionIdFrom } from "@/lib/session-http";

const COOKIE = "tagde_judge";
const MAX_AGE = 60 * 60;
const mac = (value: string, secret: string) =>
  createHmac("sha256", secret).update(`judge:${value}`).digest("base64url");

export function acceptsJudgeCode(code: string): boolean {
  const expected = process.env.JUDGE_ACCESS_CODE?.trim();
  if (!expected || expected.length < 32) return false;
  return timingSafeEqual(
    createHash("sha256").update(code).digest(),
    createHash("sha256").update(expected).digest(),
  );
}

export function setJudgeCookie(response: Response, id: string, secret: string): Response {
  const value = `${id}.${Date.now() + MAX_AGE * 1000}`;
  response.headers.append(
    "set-cookie",
    `${COOKIE}=${value}.${mac(value, secret)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${MAX_AGE}${process.env.NODE_ENV === "production" ? "; Secure" : ""}`,
  );
  return response;
}

export function hasJudgeAccess(request: Request, secret: string): boolean {
  const cookie = request.headers
    .get("cookie")
    ?.split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${COOKIE}=`))
    ?.slice(COOKIE.length + 1);
  if (!cookie) return false;
  const [id, expiry, signature, extra] = cookie.split(".");
  const expires = Number(expiry);
  if (
    extra ||
    !signature ||
    !Number.isSafeInteger(expires) ||
    expires <= Date.now() ||
    expires > Date.now() + MAX_AGE * 1000 ||
    id !== sessionIdFrom(request, secret)
  )
    return false;
  const actual = Buffer.from(signature);
  const expected = Buffer.from(mac(`${id}.${expiry}`, secret));
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
