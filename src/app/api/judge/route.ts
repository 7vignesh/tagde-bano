import { acceptsJudgeCode, setJudgeCookie } from "@/lib/judge-access";
import { loadStoreConfig } from "@/lib/config/server-env";
import { ensureSession, setSessionCookie } from "@/lib/session-http";

export async function POST(request: Request): Promise<Response> {
  const body = await request.json().catch(() => undefined);
  if (typeof body?.code !== "string" || body.code.length > 256 || !acceptsJudgeCode(body.code)) {
    return Response.json({ error: "Access code was not accepted." }, { status: 403 });
  }
  try {
    const { sessionSecret } = loadStoreConfig();
    const session = ensureSession(request, sessionSecret);
    const response = setJudgeCookie(
      Response.json({ enabled: true }, { headers: { "cache-control": "no-store" } }),
      session.id,
      sessionSecret,
    );
    return session.newToken ? setSessionCookie(response, session.newToken) : response;
  } catch {
    return Response.json({ error: "Judge access is unavailable." }, { status: 503 });
  }
}
