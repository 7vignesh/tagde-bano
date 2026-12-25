import { z } from "zod";
import { invalidRequest } from "@/lib/api/respond";
import { isValidTimeZone, localDate } from "@/lib/habit/dates";
import { isCheckInDate, isPlannableDate, MAX_FOCUS_CHARS, TIME } from "@/lib/habit/plans";
import { buildHabit } from "@/lib/habit/summary";
import { ensureSession, setSessionCookie } from "@/lib/session-http";
import { tryLoadStore } from "@/lib/store/context";

/**
 * Daily commitments and check-ins, driven by buttons rather than the model,
 * so they are exact. Every action is scoped to the signed session. Dates are
 * checked against the user's own timezone: plans for today up to 6 days
 * ahead, check-ins and undo for today or yesterday only.
 */

const DATE = /^\d{4}-\d{2}-\d{2}$/;

const actionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("plan"),
    date: z.string().regex(DATE),
    kind: z.enum(["workout", "rest"]),
    focus: z.string().trim().max(MAX_FOCUS_CHARS).optional(),
    time: z.string().regex(TIME).optional(),
  }),
  z.object({ action: z.literal("clear-plan"), date: z.string().regex(DATE) }),
  z.object({ action: z.literal("check-in"), date: z.string().regex(DATE) }),
  z.object({ action: z.literal("undo-check-in"), date: z.string().regex(DATE) }),
]);

const bodySchema = z.object({
  timeZone: z.string().max(64),
  change: actionSchema,
});

const unavailable = () =>
  Response.json(
    { error: { kind: "memory_unavailable", message: "Could not save that right now. Try again." } },
    { status: 503 },
  );

export async function POST(request: Request): Promise<Response> {
  const parsed = bodySchema.safeParse(await request.json().catch(() => undefined));
  if (!parsed.success || !isValidTimeZone(parsed.data.timeZone)) {
    return invalidRequest("Invalid plan request.");
  }
  const { timeZone, change } = parsed.data;
  const ctx = tryLoadStore();
  if (!ctx) return unavailable();

  const now = new Date();
  const today = localDate(now, timeZone);
  const allowed =
    change.action === "plan" || change.action === "clear-plan"
      ? isPlannableDate(change.date, today)
      : isCheckInDate(change.date, today);
  if (!allowed) return invalidRequest("That day can't be changed.");

  // Planning or checking in is how a new visitor starts, so this may create the session.
  const session = ensureSession(request, ctx.config.sessionSecret);
  try {
    await ctx.store.upsertProfile(session.id, timeZone);
    switch (change.action) {
      case "plan":
        await ctx.store.setPlan(session.id, {
          date: change.date,
          kind: change.kind,
          focus: change.kind === "workout" && change.focus ? change.focus : null,
          time: change.kind === "workout" ? (change.time ?? null) : null,
        });
        break;
      case "clear-plan":
        await ctx.store.clearPlan(session.id, change.date);
        break;
      case "check-in":
        await ctx.store.recordVisit(session.id, change.date);
        break;
      case "undo-check-in":
        await ctx.store.removeVisit(session.id, change.date);
        break;
    }
    const state = await ctx.store.loadState(session.id);
    const habit = buildHabit(state?.visitDates ?? [], state?.plans ?? [], now, timeZone);
    const response = Response.json({ habit });
    return session.newToken ? setSessionCookie(response, session.newToken) : response;
  } catch {
    return unavailable();
  }
}
