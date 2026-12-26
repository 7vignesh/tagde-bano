import type { SarvamConfig } from "@/lib/config/env";
import { addDays, localDate } from "@/lib/habit/dates";
import type { LanguageCode } from "@/lib/sarvam/languages";
import type { ProfileState, Store } from "@/lib/store/supabase";
import { extractFromTurn } from "./extract";

/**
 * Post-reply bookkeeping: extract facts and gym check-ins from the turn and
 * store them. Health facts are stored only while the user has opted in.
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

  // A correction replaces the note it contradicts. Ids come only from this
  // profile's loaded notes; the database checks ownership again.
  const corrected = new Set(extraction.replaces.map((text) => text.trim().toLowerCase()));
  const replaceIds = turn.state.memories
    .filter((m) => corrected.has(m.content.trim().toLowerCase()))
    .map((m) => m.id);

  // Health facts are skipped early when consent was off at the start of the
  // turn. Consent can change while the reply runs, so the database makes the
  // final decision in the same transaction as the write.
  const facts = extraction.facts
    .filter((f) => !f.health || turn.state.healthConsent)
    .map((f) => ({
      content: f.content,
      category: f.health ? ("health" as const) : ("general" as const),
    }));
  // Replacement and insertion are one transaction: a failure keeps the old notes.
  const saved = await deps.store.saveMemories(turn.profileId, { replaceIds, facts });
  if (saved === "missing") return; // Forgotten mid-turn: record nothing else either.

  if (extraction.wentToGym !== "none") {
    const today = localDate(deps.now ?? new Date(), turn.state.timezone);
    const date = extraction.wentToGym === "today" ? today : addDays(today, -1);
    await deps.store.recordVisit(turn.profileId, date);
  }
}
