import type { AuthChangeEvent } from "@supabase/supabase-js";

/**
 * Supabase may emit SIGNED_IN again when an existing tab regains focus, and
 * emits TOKEN_REFRESHED while renewing the same session. Those events should
 * revalidate the profile without replacing the current application screen.
 */
export function shouldRefreshSessionInBackground(
  event: AuthChangeEvent,
  sessionUserId: string | null,
  validatedUserId: string | null,
): boolean {
  return Boolean(
    sessionUserId &&
    sessionUserId === validatedUserId &&
    (event === "SIGNED_IN" || event === "TOKEN_REFRESHED"),
  );
}

export function supabaseSessionKey(token: string | undefined): string | null {
  if (!token) return null;
  // Compare session identity across token renewals. Authorization still comes
  // from the validated profile and the authenticated Supabase client.
  try {
    const payload = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const { session_id } = JSON.parse(atob(payload));
    if (typeof session_id === "string" && session_id) return session_id;
  } catch {
    // An opaque token can only be matched to the exact same credential.
  }
  return token;
}
