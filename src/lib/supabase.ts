import { createClient, type SupabaseClient } from "@supabase/supabase-js";

// The project URL and publishable (anon) key are safe to ship to the browser.
// Set them in .env (see .env.example) or paste them here as fallbacks.
export const SUPABASE_URL: string = (import.meta.env["VITE_SUPABASE_URL"] as string | undefined) ?? "https://oylwlkbgunmwvmdiuyta.supabase.co";
export const SUPABASE_PUBLISHABLE_KEY: string =
  (import.meta.env["VITE_SUPABASE_PUBLISHABLE_KEY"] as string | undefined) ??
  "sb_publishable_wfSylRAaRF28hcRfa4EeLQ_nOmTo7F_";

export const isSupabaseConfigured = SUPABASE_URL !== "" && SUPABASE_PUBLISHABLE_KEY !== "";

let client: SupabaseClient | null = null;

/** Browser-only singleton. Returns null while no Supabase project is configured. */
export function getSupabase(): SupabaseClient | null {
  if (!isSupabaseConfigured || typeof window === "undefined") return null;
  client ??= createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);
  return client;
}
