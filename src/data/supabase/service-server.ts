import "server-only";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import { isVerifiedStagingMaintenanceRuntime } from "./staging-maintenance-environment";

const placeholderPattern = /(?:replace|placeholder|example|your[_-]|<|>)/i;

/**
 * Creates the privileged client used only by the audited Staging cleanup API.
 * There is intentionally no Production credential fallback.
 */
export function createStagingDemoMaintenanceClient(): SupabaseClient {
  if (typeof window !== "undefined") {
    throw new Error("Staging maintenance client is server-only.");
  }
  if (!isVerifiedStagingMaintenanceRuntime()) {
    throw new Error("Staging maintenance target is not verified.");
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const secretKey = process.env.STAGING_SUPABASE_SECRET_KEY?.trim();
  if (!url || !secretKey || placeholderPattern.test(secretKey)) {
    throw new Error("Staging maintenance configuration is incomplete.");
  }

  return createClient(url, secretKey, {
    auth: {
      autoRefreshToken: false,
      detectSessionInUrl: false,
      persistSession: false,
    },
  });
}

export async function runStagingDemoCleanup(
  client: SupabaseClient,
  input: {
    actorId: string;
    mode: "clear" | "reset";
    reason: string | null;
  },
): Promise<{ data: unknown; error: { code?: string } | null }> {
  return client.rpc("service_clear_staging_demo_activity", {
    p_actor_id: input.actorId,
    p_requested_cleanup_mode: input.mode,
    p_reason: input.reason,
  });
}
