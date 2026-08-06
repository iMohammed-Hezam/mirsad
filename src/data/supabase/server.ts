import {
  createClient,
  type SupabaseClient,
} from "@supabase/supabase-js";

function assertServerOnly(): void {
  if (typeof window !== "undefined") {
    throw new Error("This Supabase helper can only be used on the server.");
  }
}

function requirePublicSupabaseEnvironment(): {
  url: string;
  publishableKey: string;
} {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const publishableKey =
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!url || !publishableKey) {
    throw new Error(
      "Missing NEXT_PUBLIC_SUPABASE_URL or NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY.",
    );
  }

  return { url, publishableKey };
}

/** Creates a stateless server client, optionally acting on a caller's JWT. */
export function createSupabaseServerClient(
  accessToken?: string,
): SupabaseClient {
  assertServerOnly();
  const { url, publishableKey } = requirePublicSupabaseEnvironment();

  return createClient(url, publishableKey, {
    auth: {
      autoRefreshToken: false,
      detectSessionInUrl: false,
      persistSession: false,
    },
    global: accessToken
      ? { headers: { Authorization: `Bearer ${accessToken}` } }
      : undefined,
  });
}

/**
 * Creates a privileged client for server-only administrative operations.
 * Never import or call this helper from a Client Component.
 */
export function createSupabaseAdminClient(): SupabaseClient {
  assertServerOnly();

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const appEnvironment = process.env.NEXT_PUBLIC_APP_ENV?.toLowerCase();
  const isStaging = appEnvironment === "staging";
  const serviceRoleKey = isStaging
    ? process.env.STAGING_SUPABASE_SECRET_KEY
    : process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (isStaging) {
    const stagingProjectRef = process.env.STAGING_SUPABASE_PROJECT_REF;
    if (!stagingProjectRef || !url?.includes(stagingProjectRef)) {
      throw new Error(
        "Blocked: the Staging server client is not targeting the verified Staging project.",
      );
    }
  }

  if (!url || !serviceRoleKey) {
    throw new Error(
      isStaging
        ? "Missing Staging Supabase URL or server-only STAGING_SUPABASE_SECRET_KEY."
        : "Missing NEXT_PUBLIC_SUPABASE_URL or server-only SUPABASE_SECRET_KEY.",
    );
  }

  return createClient(url, serviceRoleKey, {
    auth: {
      autoRefreshToken: false,
      detectSessionInUrl: false,
      persistSession: false,
    },
  });
}
