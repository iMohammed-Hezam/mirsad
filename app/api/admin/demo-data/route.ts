import { NextResponse } from "next/server";

import { handleDemoCleanupRequest } from "@/data/supabase/demo-cleanup-api";
import { createSupabaseServerClient } from "@/data/supabase/server";
import {
  createStagingDemoMaintenanceClient,
  runStagingDemoCleanup,
} from "@/data/supabase/service-server";
import { isVerifiedStagingMaintenanceRuntime } from "@/data/supabase/staging-maintenance-environment";
import { populateStagingDemoActivity } from "@/data/supabase/staging-demo-activity";

export const runtime = "nodejs";

export async function POST(request: Request): Promise<NextResponse> {
  const response = await handleDemoCleanupRequest(request, {
    createAuthClient: createSupabaseServerClient,
    createMaintenanceClient: createStagingDemoMaintenanceClient,
    runCleanup: runStagingDemoCleanup,
    isVerifiedStagingRuntime: isVerifiedStagingMaintenanceRuntime,
    populateDemoActivity: populateStagingDemoActivity,
  });

  return NextResponse.json(response.body, {
    status: response.status,
    headers: { "Cache-Control": "no-store" },
  });
}
