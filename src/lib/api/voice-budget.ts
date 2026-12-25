import { ensureSession, setSessionCookie } from "@/lib/session-http";
import { tryLoadStore } from "@/lib/store/context";

export const VOICE_BUDGET_ERROR = "voice_budget";

type Lane = "recording" | "reply" | "speech";
type Admission = {
  allowed: boolean;
  session?: ReturnType<typeof ensureSession>;
  withSession(response: Response): Response;
};
const limits: Record<Lane, number> = { recording: 8, reply: 6, speech: 6 };

/** Costs are conservative reservations in thousandths of one credit. */
export const voiceCost = {
  recording: 250, // Up to 30 seconds.
  chat: 1500, // Reply plus optional background memory extraction.
  streamed: 2000, // Chat and memory plus up to 223 synthesized characters.
  speech: (characters: number) => 2 * characters,
};

export async function admitVoice(request: Request, lane: Lane, cost: number): Promise<Admission> {
  const configured = process.env.VOICE_BUDGET_MILLI_CREDITS?.trim();
  if (process.env.NODE_ENV !== "production" && !configured)
    return { allowed: true, withSession: (response) => response };

  const budget = configured ? Number(configured) : 200_000;
  const context = tryLoadStore();
  let withSession: Admission["withSession"] = (response) => response;
  try {
    if (!context || !Number.isSafeInteger(budget) || budget <= 0 || budget > 2_147_483_647)
      return { allowed: false, withSession };
    const session = ensureSession(request, context.config.sessionSecret);
    if (session.newToken) {
      const token = session.newToken;
      withSession = (response) => setSessionCookie(response, token);
    }
    const result = await context.store.reserveVoiceBudget(
      session.id,
      lane,
      cost,
      budget,
      limits[lane],
    );
    return { allowed: result === "ok", session, withSession };
  } catch {
    return { allowed: false, withSession };
  }
}

export function voiceBudgetResponse(admission: Admission): Response {
  return admission.withSession(
    Response.json(
      {
        error: {
          kind: VOICE_BUDGET_ERROR,
          message: "Live voice is unavailable for this demo right now.",
        },
      },
      { status: 429, headers: { "cache-control": "no-store" } },
    ),
  );
}
