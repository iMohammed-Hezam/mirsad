import type { Session } from "@supabase/supabase-js";

// The SDK session and its RLS-validated profile supply identity. The claim only
// distinguishes login instances; it never grants a role or a permission.
export function supabaseLoginId(session: Session | null | undefined): string | null {
  if (!session) return null;
  try {
    const payload = session.access_token.split(".")[1];
    const claims = JSON.parse(atob(payload.replace(/-/g, "+").replace(/_/g, "/")));
    return claims.sub === session.user.id && typeof claims.session_id === "string" && claims.session_id
      ? claims.session_id : null;
  } catch {
    return null;
  }
}
