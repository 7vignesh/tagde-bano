import { z } from "zod";

export interface StoreConfig {
  supabaseUrl: string;
  supabaseSecretKey: string;
  sessionSecret: string;
}

/** Thrown when Supabase or session settings are missing. Names variables, never values. */
export class StoreConfigError extends Error {
  constructor(names: string[]) {
    super(`Missing or invalid environment variables: ${names.join(", ")}`);
    this.name = "StoreConfigError";
  }
}

const blankToUndefined = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);

const schema = z.object({
  SUPABASE_URL: z.preprocess(blankToUndefined, z.url({ protocol: /^https$/ })),
  SUPABASE_SECRET_KEY: z.preprocess(blankToUndefined, z.string().trim().min(20)),
  SESSION_SECRET: z.preprocess(blankToUndefined, z.string().min(32)),
});

/** Server-only. Never import from a client component. */
export function loadStoreConfig(
  env: Record<string, string | undefined> = process.env,
): StoreConfig {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    throw new StoreConfigError([...new Set(parsed.error.issues.map((i) => String(i.path[0])))]);
  }
  return {
    supabaseUrl: parsed.data.SUPABASE_URL.replace(/\/+$/, ""),
    supabaseSecretKey: parsed.data.SUPABASE_SECRET_KEY,
    sessionSecret: parsed.data.SESSION_SECRET,
  };
}
