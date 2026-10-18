"use client";

import type { SupabaseClient } from "@supabase/supabase-js";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  createMockTaskReadRepository,
  createSupabaseTaskReadRepository,
  SessionIsolatedTaskReadRepository,
  type TaskDetailCore,
  type TaskReadMetric,
} from "@/data/tasks";
import { useData } from "@/data/providers/data-provider";
import { getSupabaseBrowserClient } from "@/data/supabase/client";
import type { Database } from "@/data/supabase/database";

export type TargetedTaskEditStatus = "idle" | "loading" | "loaded" | "error";

function errorMessage(error: unknown): string {
  return error instanceof Error
    ? error.message
    : "تعذر تحميل المهمة المطلوبة.";
}

function logTaskEditMetric(metric: TaskReadMetric): void {
  console.info("[task-edit-read]", JSON.stringify({
    activeRoute: typeof window === "undefined" ? "/tasks/:id/edit" : window.location.pathname,
    ...metric,
  }));
}

export function useTargetedTaskEdit(taskId?: string) {
  const {
    activeSupportSession,
    allGoals,
    allTasks,
    currentUser,
    dataMode,
  } = useData();
  const enabled = Boolean(taskId);
  const supabaseRepository = useMemo(() => {
    if (dataMode !== "supabase") return null;
    const client = getSupabaseBrowserClient() as SupabaseClient<Database> | null;
    if (!client) return null;
    return new SessionIsolatedTaskReadRepository(
      createSupabaseTaskReadRepository(client, { onMetric: logTaskEditMetric }),
    );
  }, [dataMode]);
  const mockRepository = useMemo(() => {
    if (dataMode !== "mock") return null;
    return new SessionIsolatedTaskReadRepository(
      createMockTaskReadRepository({ tasks: allTasks, goals: allGoals }),
    );
  }, [allGoals, allTasks, dataMode]);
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
  const [version, setVersion] = useState(0);
  const [state, setState] = useState<{
    status: TargetedTaskEditStatus;
    data: TaskDetailCore | null;
    error: string | null;
  }>({
    status: "idle",
    data: null,
    error: null,
  });
  const sequenceRef = useRef(0);

  useEffect(() => {
    const sequence = ++sequenceRef.current;
    if (!enabled) {
      queueMicrotask(() => {
        if (sequence === sequenceRef.current) {
          setState({ status: "idle", data: null, error: null });
        }
      });
      return;
    }
    if (!repository || identityKey === "anonymous" || !taskId) {
      queueMicrotask(() => {
        if (sequence === sequenceRef.current) {
          setState({
            status: "error",
            data: null,
            error: "تعذر تجهيز قارئ المهمة المطلوبة.",
          });
        }
      });
      return;
    }
    queueMicrotask(() => {
      if (sequence === sequenceRef.current) {
        setState({ status: "loading", data: null, error: null });
      }
    });
    void repository.getTaskDetailCore(taskId)
      .then((data) => {
        if (sequence !== sequenceRef.current) return;
        setState({ status: "loaded", data, error: null });
      })
      .catch((error: unknown) => {
        if (sequence !== sequenceRef.current) return;
        setState({ status: "error", data: null, error: errorMessage(error) });
      });
  }, [enabled, identityKey, repository, taskId, version]);

  const reload = useCallback(() => setVersion((current) => current + 1), []);
  return {
    status: state.status,
    task: state.data?.task ?? null,
    error: state.error,
    reload,
  };
}
