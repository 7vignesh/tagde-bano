import type { SarvamConfig } from "@/lib/config/env";
import { addDays, localDate } from "@/lib/habit/dates";
import type { LanguageCode } from "@/lib/sarvam/languages";
import type { ProfileState, Store } from "@/lib/store/supabase";
import { extractFromTurn } from "./extract";

/**
 * Post-reply bookkeeping: extract facts and gym check-ins from the turn and
 * store them. Health facts are dropped unless the user opted in.
 */
export async function rememberTurn(
  deps: { sarvam: SarvamConfig; store: Store; now?: Date },
  turn: {
    profileId: string;
    state: ProfileState;
    previousReply?: string;
    userText: string;
    reply: string;
    language: LanguageCode;
  },
): Promise<void> {
  const extraction = await extractFromTurn(deps.sarvam, {
    previousReply: turn.previousReply,
    userText: turn.userText,
    reply: turn.reply,
    knownFacts: turn.state.memories.map((m) => m.content),
    language: turn.language,
  });

  const facts = extraction.facts
    .filter((f) => !f.health || turn.state.healthConsent)
    .map((f) => ({
      content: f.content,
      category: f.health ? ("health" as const) : ("general" as const),
    }));
  await deps.store.addMemories(turn.profileId, facts);

  if (extraction.wentToGym !== "none") {
    const today = localDate(deps.now ?? new Date(), turn.state.timezone);
    const date = extraction.wentToGym === "today" ? today : addDays(today, -1);
    await deps.store.recordVisit(turn.profileId, date);
  }
}
