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

  // Consent was read before the reply began. Withdrawing it while the reply was
  // in flight must still win, so re-check it before storing anything health related.
  // An unreadable or deleted profile counts as no consent.
  let healthConsent = turn.state.healthConsent;
  if (healthConsent && extraction.facts.some((f) => f.health)) {
    try {
      healthConsent = (await deps.store.loadState(turn.profileId))?.healthConsent === true;
    } catch {
      healthConsent = false;
    }
  }

  // A correction removes the note it replaces, so stale and corrected facts never coexist.
  const corrected = new Set(extraction.replaces.map((text) => text.trim().toLowerCase()));
  const stale = turn.state.memories
    .filter((m) => corrected.has(m.content.trim().toLowerCase()))
    .map((m) => m.id);
  if (stale.length) await deps.store.deleteMemories(turn.profileId, stale);

  const facts = extraction.facts
    .filter((f) => !f.health || healthConsent)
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
