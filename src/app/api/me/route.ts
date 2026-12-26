import { z } from "zod";
import { invalidRequest } from "@/lib/api/respond";
import { isValidTimeZone } from "@/lib/habit/dates";
import { buildHabit } from "@/lib/habit/summary";
import { clearSessionCookie, sessionIdFrom } from "@/lib/session-http";
import { tryLoadStore } from "@/lib/store/context";
import { looksHealthRelated } from "@/lib/memory/health";

const unavailable = () =>
  Response.json(
    { error: { kind: "memory_unavailable", message: "Memory is not available right now." } },
    { status: 503 },
  );

const EMPTY = {
  enabled: true,
  healthConsent: false,
  memories: [] as { id: number; content: string; category: string }[],
  habit: null,
};

/** What the character remembers about this browser. Never creates a profile. */
export async function GET(request: Request): Promise<Response> {
  const ctx = tryLoadStore();
  if (!ctx) return Response.json({ ...EMPTY, enabled: false });
  const id = sessionIdFrom(request, ctx.config.sessionSecret);
  if (!id) return Response.json(EMPTY);
  const tzParam = new URL(request.url).searchParams.get("tz") ?? "";
  try {
    const state = await ctx.store.loadState(id);
    if (!state) return Response.json(EMPTY);
    const tz = isValidTimeZone(tzParam) ? tzParam : state.timezone;
    return Response.json({
      enabled: true,
      healthConsent: state.healthConsent,
      memories: state.memories,
      habit: buildHabit(state.visitDates, state.plans, new Date(), tz),
    });
  } catch {
    return unavailable();
  }
}

const patchSchema = z.union([
  z.object({ healthConsent: z.boolean() }).strict(),
  z
    .object({ memoryId: z.number().int().positive(), content: z.string().trim().min(1).max(200) })
    .strict(),
]);

/** Health consent is opt-in. Turning it off deletes stored health notes. */
export async function PATCH(request: Request): Promise<Response> {
  const body = patchSchema.safeParse(await request.json().catch(() => undefined));
  if (!body.success) return invalidRequest("Invalid settings.");
  const ctx = tryLoadStore();
  if (!ctx) return unavailable();
  const id = sessionIdFrom(request, ctx.config.sessionSecret);
  if (!id) return invalidRequest("No conversation yet. Talk to Tagde Bano first.");
  try {
    if ("healthConsent" in body.data) {
      await ctx.store.setHealthConsent(id, body.data.healthConsent);
      return Response.json({ healthConsent: body.data.healthConsent });
    }
    const { memoryId, content } = body.data;
    const state = await ctx.store.loadState(id);
    const note = state?.memories.find((memory) => memory.id === memoryId);
    if (!state || !note) return invalidRequest("That note is unavailable.");
    const health = note.category === "health" || looksHealthRelated(content);
    if (health && !state.healthConsent)
      return invalidRequest("Enable health memory before saving health details.");
    await ctx.store.updateMemory(id, note.id, content, health ? "health" : "general");
    return Response.json({ updated: true });
  } catch {
    return unavailable();
  }
}

/** Forget everything: profile, memories and visits, then drop the cookie. */
export async function DELETE(request: Request): Promise<Response> {
  const ctx = tryLoadStore();
  if (!ctx) return unavailable();
  const id = sessionIdFrom(request, ctx.config.sessionSecret);
  if (id) {
    try {
      await ctx.store.deleteProfile(id);
    } catch {
      return unavailable();
    }
  }
  return clearSessionCookie(Response.json({ forgotten: true }));
}
