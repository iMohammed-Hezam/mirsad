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
