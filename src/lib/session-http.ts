import {
  SESSION_COOKIE,
  createSessionToken,
  sessionCookieOptions,
  verifySessionToken,
} from "./session";

function readCookie(request: Request, name: string): string | undefined {
  const header = request.headers.get("cookie");
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq > 0 && part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return undefined;
}

/** Profile id from a validly signed session cookie, or undefined. */
export function sessionIdFrom(request: Request, secret: string): string | undefined {
  return verifySessionToken(readCookie(request, SESSION_COOKIE), secret);
}

/** Existing session id, or a fresh one plus the token to set. */
export function ensureSession(request: Request, secret: string): { id: string; newToken?: string } {
  const id = sessionIdFrom(request, secret);
  if (id) return { id };
  const token = createSessionToken(secret);
  return { id: token.slice(0, token.indexOf(".")), newToken: token };
}

const secure = () => process.env.NODE_ENV === "production";

function serialize(name: string, value: string, maxAge: number): string {
  const o = sessionCookieOptions(secure());
  return [
    `${name}=${value}`,
    `Path=${o.path}`,
    `Max-Age=${maxAge}`,
    "HttpOnly",
    "SameSite=Lax",
    o.secure ? "Secure" : undefined,
  ]
    .filter(Boolean)
    .join("; ");
}

export function setSessionCookie(response: Response, token: string): Response {
  response.headers.append(
    "set-cookie",
    serialize(SESSION_COOKIE, token, sessionCookieOptions(false).maxAge),
  );
  return response;
}

export function clearSessionCookie(response: Response): Response {
  response.headers.append("set-cookie", serialize(SESSION_COOKIE, "", 0));
  return response;
}
