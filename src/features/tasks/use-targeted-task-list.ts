"use client";

import type { SupabaseClient } from "@supabase/supabase-js";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  createMockTaskReadRepository,
  createSupabaseTaskReadRepository,
  SessionIsolatedTaskReadRepository,
  type TaskListPage,
  type TaskListQuery,
} from "@/data/tasks";
import { useData } from "@/data/providers/data-provider";
import { getSupabaseBrowserClient } from "@/data/supabase/client";
import type { Database } from "@/data/supabase/database";

type TargetedTaskListState = {
  queryKey: string | null;
  data: TaskListPage | null;
  error: string | null;
  loading: boolean;
  refreshing: boolean;
};

const INITIAL_STATE: TargetedTaskListState = {
  queryKey: null,
  data: null,
  error: null,
  loading: true,
  refreshing: false,
};

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "تعذر تحميل قائمة المهام.";
}

function logTaskReadMetric(metric: {
  operation: string;
  durationMs: number;
  rowCount: number;
  success: boolean;
  exactCount?: number;
  errorCode?: string;
}): void {
  console.info("[task-list-read]", JSON.stringify(metric));
}

export function useTargetedTaskList(query: TaskListQuery) {
  const {
    activeSupportSession,
    allTasks,
    currentUser,
    dataMode,
  } = useData();

  const supabaseRepository = useMemo(() => {
    if (dataMode !== "supabase") return null;
    const client = getSupabaseBrowserClient() as SupabaseClient<Database> | null;
    if (!client) return null;
    return new SessionIsolatedTaskReadRepository(
      createSupabaseTaskReadRepository(client, { onMetric: logTaskReadMetric }),
    );
  }, [dataMode]);
  const mockRepository = useMemo(() => {
    if (dataMode !== "mock") return null;
    return new SessionIsolatedTaskReadRepository(
      createMockTaskReadRepository({ tasks: allTasks }),
    );
  }, [allTasks, dataMode]);
  const repository = supabaseRepository ?? mockRepository;

  repository?.setIdentity(currentUser
    ? {
        userId: currentUser.id,
        role: currentUser.role,
        supportAccessActive: currentUser.supportAccessActive,
        supportSessionId: activeSupportSession?.id ?? null,
      }
    : null);
  const identityKey = currentUser
    ? [
        currentUser.id,
        currentUser.role,
        currentUser.supportAccessActive ? "support" : "standard",
        activeSupportSession?.id ?? "no-session",
      ].join(":")
    : "anonymous";

  const queryKey = JSON.stringify(query);
  const previousQueryKeyRef = useRef<string | null>(null);
  const sequenceRef = useRef(0);
  const [reloadVersion, setReloadVersion] = useState(0);
  const [state, setState] = useState<TargetedTaskListState>(INITIAL_STATE);

  useEffect(() => {
    const sequence = ++sequenceRef.current;
    const queryChanged = previousQueryKeyRef.current !== queryKey;
    previousQueryKeyRef.current = queryKey;

    if (identityKey === "anonymous" || !repository) {
      queueMicrotask(() => {
        if (sequence !== sequenceRef.current) return;
        setState({
          queryKey,
          data: null,
          error: "تعذر تجهيز قارئ قائمة المهام.",
          loading: false,
          refreshing: false,
        });
      });
      return;
    }

    queueMicrotask(() => {
      if (sequence !== sequenceRef.current) return;
      setState((current) => queryChanged
        ? { queryKey, data: null, error: null, loading: true, refreshing: false }
        : {
            ...current,
            queryKey,
            error: null,
            loading: current.data === null,
            refreshing: current.data !== null,
          });
    });

    void repository.listTasks(query)
      .then((data) => {
        if (sequence !== sequenceRef.current) return;
        setState({ queryKey, data, error: null, loading: false, refreshing: false });
      })
      .catch((error: unknown) => {
        if (sequence !== sequenceRef.current) return;
        setState((current) => ({
          queryKey,
          data: current.queryKey === queryKey ? current.data : null,
          error: errorMessage(error),
          loading: false,
          refreshing: false,
        }));
      });
  }, [identityKey, query, queryKey, reloadVersion, repository]);

  const reload = useCallback(
    () => setReloadVersion((current) => current + 1),
    [],
  );

  const visibleState = state.queryKey === queryKey
    ? state
    : INITIAL_STATE;

  return {
    ...visibleState,
    reload,
  };
}
