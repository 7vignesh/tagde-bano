import { loadStoreConfig, StoreConfigError, type StoreConfig } from "@/lib/config/server-env";
import { createStore, type Store } from "./supabase";

/**
 * Store and config, or undefined when Supabase/session settings are absent.
 * Without them the app still talks; it just has no memory.
 */
export function tryLoadStore(): { config: StoreConfig; store: Store } | undefined {
  try {
    const config = loadStoreConfig();
    return { config, store: createStore(config) };
  } catch (e) {
    if (e instanceof StoreConfigError) return undefined;
    throw e;
  }
}
