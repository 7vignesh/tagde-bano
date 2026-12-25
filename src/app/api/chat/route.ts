import { after } from "next/server";
import { z } from "zod";
import { errorResponse, invalidRequest, languageSchema } from "@/lib/api/respond";
import { parseReplyGesture, type Gesture } from "@/lib/character/gestures";
import { trimForSpeech } from "@/lib/character/reply";
import { buildSystemPrompt } from "@/lib/character/system-prompt";
import { loadSarvamConfig } from "@/lib/config/env";
import { isValidTimeZone, localDate, summarizeVisits } from "@/lib/habit/dates";
import { buildMemoryContext } from "@/lib/memory/context";
import { rememberTurn } from "@/lib/memory/turn";
import { chat } from "@/lib/sarvam/chat";
import { SarvamError } from "@/lib/sarvam/errors";
import { ensureSession, setSessionCookie } from "@/lib/session-http";
import { tryLoadStore } from "@/lib/store/context";
import type { ProfileState } from "@/lib/store/supabase";

const DEFAULT_TIMEZONE = "Asia/Kolkata";

const bodySchema = z.object({
  language: languageSchema,
  timeZone: z.string().max(64).optional(),
  messages: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string().trim().min(1).max(1000),
      }),
    )
    .min(1)
    .max(20)
    .refine((m) => m.at(-1)?.role === "user", "Last message must be from the user."),
});

export async function POST(request: Request): Promise<Response> {
  const body = bodySchema.safeParse(await request.json().catch(() => undefined));
  if (!body.success) return invalidRequest("Invalid chat request.");
  const { language, messages } = body.data;
  const timezone =
    body.data.timeZone && isValidTimeZone(body.data.timeZone)
      ? body.data.timeZone
      : DEFAULT_TIMEZONE;

  let sarvam;
  try {
    sarvam = loadSarvamConfig();
  } catch (e) {
    return errorResponse(e);
  }

  // Memory is best-effort: if the database is unconfigured or down, the
  // character still answers, just without remembering.
  const ctx = tryLoadStore();
  const session = ctx ? ensureSession(request, ctx.config.sessionSecret) : undefined;
  let state: ProfileState | undefined;
  if (ctx && session) {
    try {
      await ctx.store.upsertProfile(session.id, timezone);
      state = await ctx.store.loadState(session.id);
    } catch {
      state = undefined;
    }
  }

  const system = state
    ? buildSystemPrompt(
        language,
        buildMemoryContext(
          state.memories,
          summarizeVisits(state.visitDates, localDate(new Date(), timezone)),
        ),
      )
    : buildSystemPrompt(language);

  let reply: string;
  let gesture: Gesture;
  try {
    const raw = (await chat(sarvam, { language, messages, system }, { signal: request.signal }))
      .reply;
    ({ gesture, text: reply } = parseReplyGesture(raw));
    reply = trimForSpeech(reply);
  } catch (e) {
    return errorResponse(e);
  }
  // A tag-only reply has nothing to say, which the client cannot speak.
  if (!reply)
    return errorResponse(
      new SarvamError({ service: "chat", kind: "invalid_response", message: "Empty reply." }),
    );

  if (ctx && session && state) {
    const turnState = state;
    const userText = messages[messages.length - 1].content;
    const previousReply = messages.findLast((m) => m.role === "assistant")?.content;
    after(() =>
      rememberTurn(
        { sarvam, store: ctx.store },
        { profileId: session.id, state: turnState, previousReply, userText, reply, language },
      ).catch(() => {
        // Best-effort. No user content or details are logged.
        console.warn("Memory update skipped after a failure.");
      }),
    );
  }

  const response = Response.json({ reply, gesture });
  return session?.newToken ? setSessionCookie(response, session.newToken) : response;
}
