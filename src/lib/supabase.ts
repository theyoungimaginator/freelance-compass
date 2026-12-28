import { createClient, type SupabaseClient } from "@supabase/supabase-js";

// Read strictly from Vite env vars (.env — ignored by git; see .env.example).
export const SUPABASE_URL: string = (import.meta.env["VITE_SUPABASE_URL"] as string | undefined) ?? "";
export const SUPABASE_PUBLISHABLE_KEY: string =
  (import.meta.env["VITE_SUPABASE_PUBLISHABLE_KEY"] as string | undefined) ?? "";

export const isSupabaseConfigured = SUPABASE_URL !== "" && SUPABASE_PUBLISHABLE_KEY !== "";

let client: SupabaseClient | null = null;

/** Browser-only singleton. Returns null while no Supabase project is configured. */
export function getSupabase(): SupabaseClient | null {
  if (!isSupabaseConfigured || typeof window === "undefined") return null;
  client ??= createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);
  return client;
}
