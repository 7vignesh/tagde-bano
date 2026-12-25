import { after } from "next/server";
import { z } from "zod";
import { languageSchema } from "@/lib/api/respond";
import { buildConversationPrompt } from "@/lib/character/system-prompt";
import { loadSarvamConfig, type SarvamConfig } from "@/lib/config/env";
import { isValidTimeZone } from "@/lib/habit/dates";
import { buildHabit } from "@/lib/habit/summary";
import { buildMemoryContext } from "@/lib/memory/context";
import { rememberTurn } from "@/lib/memory/turn";
import type { ChatMessage } from "@/lib/sarvam/chat";
import type { LanguageCode } from "@/lib/sarvam/languages";
import { ensureSession, setSessionCookie } from "@/lib/session-http";
import { tryLoadStore } from "@/lib/store/context";
import type { ProfileState } from "@/lib/store/supabase";

/**
 * Shared by /api/chat (one JSON reply) and /api/reply (streamed reply with
 * speech): request validation, session, memory context and the post-reply
 * memory update, so both paths behave the same.
 */

const DEFAULT_TIMEZONE = "Asia/Kolkata";

export const chatBodySchema = z.object({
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

export interface ChatTurn {
  sarvam: SarvamConfig;
  language: LanguageCode;
  messages: ChatMessage[];
  system: string;
  /** Records the finished reply in memory, after the response. Call once. */
  remember(reply: string): void;
  /** Adds the session cookie when this request created a new session. */
  withSession(response: Response): Response;
}

/** Throws (SarvamError) only for a missing Sarvam config. Memory failures are absorbed. */
export async function prepareChatTurn(
  request: Request,
  body: z.infer<typeof chatBodySchema>,
  admittedSession?: ReturnType<typeof ensureSession>,
): Promise<ChatTurn> {
  const { language, messages } = body;
  const timezone =
    body.timeZone && isValidTimeZone(body.timeZone) ? body.timeZone : DEFAULT_TIMEZONE;
  const sarvam = loadSarvamConfig();

  // Memory is best-effort: if the database is unconfigured or down, the
  // character still answers, just without remembering.
  const ctx = tryLoadStore();
  const session = ctx
    ? (admittedSession ?? ensureSession(request, ctx.config.sessionSecret))
    : undefined;
  let state: ProfileState | undefined;
  if (ctx && session) {
    try {
      // Both round trips at once: they were the largest wait before the reply
      // could start. A profile that did not exist yet has no memories, so an
      // empty load just means a fresh state. Awaiting the upsert keeps the
      // profile in place before memory is written after the reply.
      const [, loaded] = await Promise.all([
        ctx.store.upsertProfile(session.id, timezone),
        ctx.store.loadState(session.id),
      ]);
      state = loaded
        ? { ...loaded, timezone }
        : { timezone, healthConsent: false, memories: [], visitDates: [], plans: [] };
    } catch {
      state = undefined;
    }
  }

  const memory = state
    ? buildMemoryContext(
        state.memories,
        buildHabit(state.visitDates, state.plans, new Date(), timezone),
      )
    : undefined;
  const system = buildConversationPrompt(language, messages, memory);

  return {
    sarvam,
    language,
    messages,
    system,
    remember(reply) {
      if (!ctx || !session || !state) return;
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
    },
    withSession(response) {
      return session?.newToken ? setSessionCookie(response, session.newToken) : response;
    },
  };
}
