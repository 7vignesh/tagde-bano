import { z } from "zod";
import type { StoreConfig } from "@/lib/config/server-env";
import type { Plan } from "@/lib/habit/plans";
import type { FetchLike } from "@/lib/sarvam/http";

/**
 * Minimal Supabase Data API (PostgREST) client for the server.
 *
 * The secret key bypasses RLS, so isolation is enforced here: every table
 * request goes through `scoped()`, which always filters by the caller's profile
 * id, and every database function receives that id and checks ownership itself.
 * There is no way to issue an unfiltered query from this module.
 */

export type MemoryCategory = "general" | "health";

export interface Memory {
  id: number;
  content: string;
  category: MemoryCategory;
}

export interface ProfileState {
  timezone: string;
  healthConsent: boolean;
  /** Newest first. */
  memories: Memory[];
  /** YYYY-MM-DD, newest first. */
  visitDates: string[];
  /** Recent and upcoming plans, newest first. */
  plans: Plan[];
}

export class StoreError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "StoreError";
  }
}

export const MAX_MEMORIES = 50;
const MAX_VISITS_LOADED = 400;
const TIMEOUT_MS = 10_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const stateSchema = z.array(
  z.object({
    timezone: z.string(),
    health_consent: z.boolean(),
    memories: z.array(
      z.object({ id: z.number(), content: z.string(), category: z.enum(["general", "health"]) }),
    ),
    gym_visits: z.array(z.object({ visit_date: z.string() })),
    daily_plans: z
      .array(
        z.object({
          plan_date: z.string(),
          kind: z.enum(["workout", "rest"]),
          focus: z.string().nullable(),
          // Postgres returns "HH:MM:SS".
          plan_time: z.string().nullable(),
        }),
      )
      .default([]),
  }),
);

type Table = "profiles" | "memories" | "gym_visits" | "daily_plans";
const MAX_PLANS_LOADED = 30;

export function createStore(config: StoreConfig, fetchImpl?: FetchLike) {
  const doFetch: FetchLike = fetchImpl ?? ((url, init) => fetch(url, init));

  async function scoped(
    method: "GET" | "POST" | "PATCH" | "DELETE",
    table: Table,
    profileId: string,
    opts: { query?: Record<string, string>; body?: unknown; prefer?: string } = {},
  ): Promise<unknown> {
    if (!UUID.test(profileId)) throw new StoreError("Invalid profile id.");
    const params = new URLSearchParams(opts.query);
    // POST bodies carry the id themselves; every other method is filtered here.
    if (method !== "POST")
      params.set(table === "profiles" ? "id" : "profile_id", `eq.${profileId}`);
    const headers: Record<string, string> = { apikey: config.supabaseSecretKey };
    if (opts.body !== undefined) headers["content-type"] = "application/json";
    if (opts.prefer) headers.prefer = opts.prefer;

    let res: Response;
    try {
      res = await doFetch(`${config.supabaseUrl}/rest/v1/${table}?${params}`, {
        method,
        headers,
        body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
        signal: AbortSignal.timeout(TIMEOUT_MS),
        cache: "no-store",
      });
    } catch {
      throw new StoreError("Could not reach the database.");
    }
    if (!res.ok) throw new StoreError(`Database request failed (HTTP ${res.status}).`, res.status);
    const text = await res.text();
    return text ? JSON.parse(text) : undefined;
  }

  const forProfile = <T extends Record<string, unknown>>(profileId: string, rows: T[]) =>
    rows.map((r) => ({ ...r, profile_id: profileId }));

  /** Calls a database function for one profile. The function itself checks ownership. */
  async function rpc(name: string, profileId: string, args: Record<string, unknown>) {
    if (!UUID.test(profileId)) throw new StoreError("Invalid profile id.");
    let res: Response;
    try {
      res = await doFetch(`${config.supabaseUrl}/rest/v1/rpc/${name}`, {
        method: "POST",
        headers: { apikey: config.supabaseSecretKey, "content-type": "application/json" },
        body: JSON.stringify({ p_profile_id: profileId, ...args }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
        cache: "no-store",
      });
    } catch {
      throw new StoreError("Could not reach the database.");
    }
    if (!res.ok) throw new StoreError(`Database request failed (HTTP ${res.status}).`, res.status);
    const text = await res.text();
    return text ? JSON.parse(text) : undefined;
  }

  return {
    async reserveVoiceBudget(
      profileId: string,
      lane: "recording" | "reply" | "speech",
      cost: number,
      budget: number,
      limit: number,
    ) {
      if (!UUID.test(profileId)) throw new StoreError("Invalid profile id.");
      const res = await doFetch(`${config.supabaseUrl}/rest/v1/rpc/reserve_voice_budget`, {
        method: "POST",
        headers: { apikey: config.supabaseSecretKey, "content-type": "application/json" },
        body: JSON.stringify({
          p_profile_id: profileId,
          p_lane: lane,
          p_cost: cost,
          p_budget: budget,
          p_limit: limit,
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
        cache: "no-store",
      });
      if (!res.ok) throw new StoreError("Could not reserve voice budget.", res.status);
      return z.enum(["ok", "budget", "session"]).parse(await res.json());
    },

    /** Creates the profile if needed and records the browser's timezone. */
    async upsertProfile(profileId: string, timezone: string): Promise<void> {
      await scoped("POST", "profiles", profileId, {
        query: { on_conflict: "id" },
        body: { id: profileId, timezone, updated_at: new Date().toISOString() },
        prefer: "resolution=merge-duplicates,return=minimal",
      });
    },

    /** Profile, memories and recent visits in one request. Undefined if the profile is gone. */
    async loadState(profileId: string): Promise<ProfileState | undefined> {
      const json = await scoped("GET", "profiles", profileId, {
        query: {
          select:
            "timezone,health_consent,memories(id,content,category),gym_visits(visit_date),daily_plans(plan_date,kind,focus,plan_time)",
          "memories.order": "created_at.desc",
          "memories.limit": String(MAX_MEMORIES),
          "daily_plans.order": "plan_date.desc",
          "daily_plans.limit": String(MAX_PLANS_LOADED),
          "gym_visits.order": "visit_date.desc",
          "gym_visits.limit": String(MAX_VISITS_LOADED),
        },
      });
      const parsed = stateSchema.safeParse(json);
      if (!parsed.success) throw new StoreError("Unexpected database response.");
      const row = parsed.data[0];
      if (!row) return undefined;
      return {
        timezone: row.timezone,
        healthConsent: row.health_consent,
        memories: row.memories,
        visitDates: row.gym_visits.map((v) => v.visit_date),
        plans: row.daily_plans.map((p) => ({
          date: p.plan_date,
          kind: p.kind,
          focus: p.focus,
          time: p.plan_time ? p.plan_time.slice(0, 5) : null,
        })),
      };
    },

    /** Turning consent off deletes health notes in the same database transaction. */
    async setHealthConsent(profileId: string, consent: boolean): Promise<void> {
      await rpc("set_health_consent", profileId, { p_consent: consent });
    },

    /**
     * Replaces the given notes and adds new ones in one transaction: a failure
     * keeps the original notes. The database rejects notes owned by another
     * profile, skips duplicates (ignoring case and spacing) and drops health
     * notes unless the profile has consent at that moment.
     * Returns "missing" when the profile was deleted, in which case nothing is written.
     */
    async saveMemories(
      profileId: string,
      update: { replaceIds: number[]; facts: { content: string; category: MemoryCategory }[] },
    ): Promise<"ok" | "missing"> {
      const replaceIds = [...new Set(update.replaceIds)].filter(
        (id) => Number.isSafeInteger(id) && id > 0,
      );
      if (replaceIds.length === 0 && update.facts.length === 0) return "ok";
      const result = await rpc("save_memories", profileId, {
        p_replace_ids: replaceIds,
        p_facts: update.facts,
      });
      return z.enum(["ok", "missing"]).parse(result);
    },

    async clearMemories(profileId: string): Promise<void> {
      await scoped("DELETE", "memories", profileId);
    },

    async updateMemory(
      profileId: string,
      id: number,
      content: string,
      category: MemoryCategory,
    ): Promise<void> {
      await scoped("PATCH", "memories", profileId, {
        query: { id: `eq.${id}` },
        body: { content, category },
        prefer: "return=minimal",
      });
    },

    /** One visit per local date: a second call for the same date is a no-op. */
    /** Sets the plan for a date, replacing any earlier one (rescheduling). */
    async setPlan(profileId: string, plan: Plan): Promise<void> {
      const rest = plan.kind === "rest";
      await scoped("POST", "daily_plans", profileId, {
        query: { on_conflict: "profile_id,plan_date" },
        body: forProfile(profileId, [
          {
            plan_date: plan.date,
            kind: plan.kind,
            focus: rest ? null : plan.focus,
            plan_time: rest ? null : plan.time,
            updated_at: new Date().toISOString(),
          },
        ]),
        prefer: "resolution=merge-duplicates,return=minimal",
      });
    },

    async clearPlan(profileId: string, date: string): Promise<void> {
      await scoped("DELETE", "daily_plans", profileId, { query: { plan_date: `eq.${date}` } });
    },

    /** Undo for a mistaken check-in. */
    async removeVisit(profileId: string, visitDate: string): Promise<void> {
      await scoped("DELETE", "gym_visits", profileId, { query: { visit_date: `eq.${visitDate}` } });
    },

    async recordVisit(profileId: string, visitDate: string): Promise<void> {
      await scoped("POST", "gym_visits", profileId, {
        query: { on_conflict: "profile_id,visit_date" },
        body: forProfile(profileId, [{ visit_date: visitDate }]),
        prefer: "resolution=ignore-duplicates,return=minimal",
      });
    },

    /** Deletes the profile; memories and visits go with it (ON DELETE CASCADE). */
    async deleteProfile(profileId: string): Promise<void> {
      await scoped("DELETE", "profiles", profileId);
    },
  };
}

export type Store = ReturnType<typeof createStore>;
