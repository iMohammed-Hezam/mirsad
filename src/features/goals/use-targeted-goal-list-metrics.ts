"use client";

import type { SupabaseClient } from "@supabase/supabase-js";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  createMockGoalDetailRepository,
  createSupabaseGoalDetailRepository,
  SessionIsolatedGoalDetailRepository,
  type GoalTaskMetricsByGoalId,
} from "@/data/goals";
import { useData } from "@/data/providers/data-provider";
import { getSupabaseBrowserClient } from "@/data/supabase/client";
import type { Database } from "@/data/supabase/database";

export type GoalListMetricStatus = "idle" | "loading" | "loaded" | "error";

type GoalListMetricState = {
  status: GoalListMetricStatus;
  data: GoalTaskMetricsByGoalId;
  error: string | null;
};

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "تعذر تحميل تقدم الأهداف.";
}

function errorCode(error: unknown): string | undefined {
  if (!error || typeof error !== "object" || !("code" in error)) return undefined;
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" ? code : undefined;
}

export function useTargetedGoalListMetrics(goalIds: readonly string[]) {
  const {
    activeSupportSession,
    allGoals,
    allTasks,
    currentUser,
    dataMode,
    departments,
    goalApprovalEvents,
    users,
  } = useData();
  const normalizedGoalIds = useMemo(() => [...new Set(goalIds)].sort(), [goalIds]);
  const goalIdsKey = normalizedGoalIds.join(":");
  const supabaseRepository = useMemo(() => {
    if (dataMode !== "supabase") return null;
    const client = getSupabaseBrowserClient() as SupabaseClient<Database> | null;
    return client
      ? new SessionIsolatedGoalDetailRepository(createSupabaseGoalDetailRepository(client))
      : null;
  }, [dataMode]);
  const mockRepository = useMemo(() => {
    if (dataMode !== "mock") return null;
    return new SessionIsolatedGoalDetailRepository(
      createMockGoalDetailRepository({
        goals: allGoals,
        tasks: allTasks,
        users,
        departments,
        approvalEvents: goalApprovalEvents,
      }),
    );
  }, [allGoals, allTasks, dataMode, departments, goalApprovalEvents, users]);
  const repository = supabaseRepository ?? mockRepository;
  const identity = useMemo(() => currentUser
    ? {
        userId: currentUser.id,
        role: currentUser.role,
        supportAccessActive: currentUser.supportAccessActive,
        supportSessionId: activeSupportSession?.id ?? null,
      }
    : null, [activeSupportSession?.id, currentUser]);
  repository?.setIdentity(identity);
  const identityKey = identity
    ? [
        identity.userId,
        identity.role,
        identity.supportAccessActive ? "support" : "standard",
        identity.supportSessionId ?? "no-session",
      ].join(":")
    : "anonymous";
  const enabled = identityKey !== "anonymous" && Boolean(repository);
  const [version, setVersion] = useState(0);
  const [state, setState] = useState<GoalListMetricState>({
    status: "idle",
    data: {},
    error: null,
  });
  const sequenceRef = useRef(0);
  const load = useCallback(
    () => repository?.loadGoalTaskMetricsBatch(normalizedGoalIds) ?? Promise.reject(
      new Error("تعذر تجهيز قارئ تقدم الأهداف."),
    ),
    [normalizedGoalIds, repository],
  );

  useEffect(() => {
    const sequence = ++sequenceRef.current;
    if (!enabled) {
      queueMicrotask(() => {
        if (sequence === sequenceRef.current) {
          setState({ status: "idle", data: {}, error: null });
        }
      });
      return;
    }
    if (normalizedGoalIds.length === 0) {
      queueMicrotask(() => {
        if (sequence === sequenceRef.current) {
          setState({ status: "loaded", data: {}, error: null });
        }
      });
      return;
    }
    queueMicrotask(() => {
      if (sequence === sequenceRef.current) {
        setState((current) => ({ ...current, status: "loading", error: null }));
      }
    });
    const startedAt = performance.now();
    void load()
      .then((data) => {
        if (sequence !== sequenceRef.current) return;
        console.info("[goal-list-metrics]", JSON.stringify({
          activeRoute: "/goals",
          operation: "goal-task-metrics-batch",
          goalCount: normalizedGoalIds.length,
          durationMs: Math.round(performance.now() - startedAt),
          success: true,
        }));
        setState({ status: "loaded", data, error: null });
      })
      .catch((error: unknown) => {
        if (sequence !== sequenceRef.current) return;
        console.info("[goal-list-metrics]", JSON.stringify({
          activeRoute: "/goals",
          operation: "goal-task-metrics-batch",
          goalCount: normalizedGoalIds.length,
          durationMs: Math.round(performance.now() - startedAt),
          success: false,
          ...(errorCode(error) ? { errorCode: errorCode(error) } : {}),
        }));
        setState((current) => ({
          status: "error",
          data: current.data,
          error: errorMessage(error),
        }));
      });
  }, [enabled, goalIdsKey, load, normalizedGoalIds.length, version]);

  const reload = useCallback(() => setVersion((current) => current + 1), []);
  return { ...state, reload };
}
