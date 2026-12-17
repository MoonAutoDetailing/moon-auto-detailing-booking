// Shared server helpers for environment variables and the Supabase service-role client.
// Server-only: the service-role key bypasses row level security, so never import this
// from a page or any file served to the browser.
import { createClient } from "@supabase/supabase-js";

// Read a required environment variable, or fail with a clear message.
export function requireEnv(name) {
  const v = process.env[name];
  if (!v) throw new Error(`Missing env ${name}`);
  return v;
}

// A Supabase client using the service-role key (full database access, no RLS).
// Returns a new client on every call, exactly like the inline createClient(...) calls it replaces.
export function getServiceClient() {
  return createClient(requireEnv("SUPABASE_URL"), requireEnv("SUPABASE_SERVICE_ROLE_KEY"));
}
