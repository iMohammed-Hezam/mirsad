"use client";

import { useEffect, useState } from "react";
import { getSupabaseBrowserClient } from "@/data/supabase/client";
import type { Database } from "@/data/supabase/database";
import type { SupabaseClient } from "@supabase/supabase-js";
import { readSupervisorFormResources, type SupervisorFormResources } from "@/data/tasks/supervisor-form-resources";
import type { User } from "@/types";

// The route keys this component by the verified session, access scope and task.
export function useSupervisorFormResources(user: User | null, enabled: boolean) {
  const [owner] = useState(user);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<SupervisorFormResources | "error" | null>(null);
  useEffect(() => {
    if (!enabled || !owner) return;
    const controller = new AbortController();
    const client = getSupabaseBrowserClient() as SupabaseClient<Database>;
    void readSupervisorFormResources(client, owner, controller.signal)
      .then(resources => { if (!controller.signal.aborted) setResult(resources); })
      .catch(() => { if (!controller.signal.aborted) setResult("error"); });
    return () => controller.abort();
  }, [attempt, enabled, owner]);
  return {
    loading: enabled && result === null,
    error: enabled && result === "error",
    data: enabled && result !== "error" ? result : null,
    retry() { setResult(null); setAttempt(value => value + 1); },
  };
}
