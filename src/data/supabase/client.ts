import {
  createClient,
  type SupabaseClient,
} from "@supabase/supabase-js";

export type DataMode = "mock" | "supabase";

let browserClient: SupabaseClient | null = null;

export function getDataMode(): DataMode {
  return process.env.NEXT_PUBLIC_DATA_MODE?.toLowerCase() === "supabase"
    ? "supabase"
    : "mock";
}

export function isSupabaseConfigured(): boolean {
  return Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL &&
      (process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY),
  );
}

/**
 * Returns null in Demo Mode so importing this module never makes Supabase a
 * runtime requirement. In Supabase Mode, a missing public URL/key is treated as
 * a deployment configuration error.
 */
export function getSupabaseBrowserClient(): SupabaseClient | null {
  if (getDataMode() !== "supabase") {
    return null;
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const publishableKey =
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!url || !publishableKey) {
    throw new Error(
      "Supabase Mode requires NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY.",
    );
  }

  browserClient ??= createClient(url, publishableKey, {
    auth: {
      autoRefreshToken: true,
      // Auth callbacks are handled explicitly by AuthCallbackPage. Leaving
      // automatic URL detection enabled here can consume the same one-time
      // invite/PKCE code before the callback page exchanges it, producing a
      // misleading `otp_expired` error even though the user was signed in.
      detectSessionInUrl: false,
      persistSession: true,
    },
  });

  return browserClient;
}
