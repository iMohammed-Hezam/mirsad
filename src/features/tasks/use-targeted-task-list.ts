"use client";

import type { SupabaseClient } from "@supabase/supabase-js";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  createMockTaskReadRepository,
  createSupabaseTaskReadRepository,
  reconcileArchivedTaskListPage,
  SessionIsolatedTaskReadRepository,
  type TaskListPage,
  type TaskListQuery,
} from "@/data/tasks";
import { useDashboardCoreState } from "@/data/providers/dashboard-core-state";
import { useData } from "@/data/providers/data-provider";
import { getSupabaseBrowserClient } from "@/data/supabase/client";
import type { Database } from "@/data/supabase/database";

type TargetedTaskListState = {
  queryKey: string | null;
  data: TaskListPage | null;
  error: string | null;
  loading: boolean;
  refreshing: boolean;
  reconciliationRequested: boolean;
};

const INITIAL_STATE: TargetedTaskListState = {
  queryKey: null,
  data: null,
  error: null,
  loading: true,
  refreshing: false,
  reconciliationRequested: false,
};

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "تعذر تحميل قائمة المهام.";
}

function logTaskReadMetric(metric: {
  operation: string;
  durationMs: number;
  rowCount: number;
  probeRowCount?: number;
  success: boolean;
  hasNextPage?: boolean;
  errorCode?: string;
}): void {
  console.info("[task-list-read]", JSON.stringify({
    activeRoute: typeof window === "undefined" ? "/tasks" : window.location.pathname,
    ...metric,
  }));
}

export function useTargetedTaskList(query: TaskListQuery) {
  const verifyScope = useDashboardCoreState().supervisorList?.check;
  const paginateListAssignees = Boolean(verifyScope);
  const {
    activeSupportSession,
    allGoals,
    allTasks,
    currentUser,
    dataMode,
  } = useData();

  const supabaseRepository = useMemo(() => {
    if (dataMode !== "supabase") return null;
    const client = getSupabaseBrowserClient() as SupabaseClient<Database> | null;
    if (!client) return null;
    return new SessionIsolatedTaskReadRepository(
      createSupabaseTaskReadRepository(client, { onMetric: logTaskReadMetric, paginateListAssignees }),
    );
  }, [dataMode, paginateListAssignees]);
  const mockRepository = useMemo(() => {
    if (dataMode !== "mock") return null;
    return new SessionIsolatedTaskReadRepository(
      createMockTaskReadRepository({ tasks: allTasks, goals: allGoals }),
    );
  }, [allGoals, allTasks, dataMode]);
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
  const reconciliationRequestedRef = useRef(false);
  const sequenceRef = useRef(0);
  const [reloadVersion, setReloadVersion] = useState(0);
  const [state, setState] = useState<TargetedTaskListState>(INITIAL_STATE);

  useEffect(() => {
    const sequence = ++sequenceRef.current;
    const queryChanged = previousQueryKeyRef.current !== queryKey;
    const reconciliationRequested = !queryChanged && reconciliationRequestedRef.current;
    reconciliationRequestedRef.current = false;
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
          reconciliationRequested: false,
        });
      });
      return;
    }

    queueMicrotask(() => {
      if (sequence !== sequenceRef.current) return;
      setState((current) => queryChanged
        ? {
            queryKey,
            data: null,
            error: null,
            loading: true,
            refreshing: false,
            reconciliationRequested: false,
          }
        : {
            ...current,
            queryKey,
            error: null,
            loading: current.data === null,
            refreshing: current.data !== null,
            reconciliationRequested,
          });
    });

    void repository.listTasks(query)
      .then(async (data) => {
        if (sequence !== sequenceRef.current) return;
        if (verifyScope) await verifyScope(data.items.map(task => task.id));
        if (sequence !== sequenceRef.current) return;
        setState({
          queryKey,
          data,
          error: null,
          loading: false,
          refreshing: false,
          reconciliationRequested,
        });
      })
      .catch((error: unknown) => {
        if (sequence !== sequenceRef.current) return;
        setState((current) => ({
          queryKey,
          data: !verifyScope && current.queryKey === queryKey ? current.data : null,
          error: errorMessage(error),
          loading: false,
          refreshing: false,
          reconciliationRequested,
        }));
      });
    return () => { sequenceRef.current++; };
  }, [identityKey, query, queryKey, reloadVersion, repository, verifyScope]);

  const reload = useCallback(
    () => setReloadVersion((current) => current + 1),
    [],
  );
  const reconcile = useCallback(() => {
    reconciliationRequestedRef.current = true;
    setReloadVersion((current) => current + 1);
  }, []);
  const reconcileArchived = useCallback((taskId: string) => {
    sequenceRef.current += 1;
    reconciliationRequestedRef.current = true;
    repository?.invalidateList(query);
    setState((current) => {
      if (current.queryKey !== queryKey || !current.data) return current;
      return {
        ...current,
        data: reconcileArchivedTaskListPage(current.data, taskId),
        error: null,
        loading: false,
        refreshing: true,
        reconciliationRequested: true,
      };
    });
    setReloadVersion((current) => current + 1);
  }, [query, queryKey, repository]);

  const visibleState = state.queryKey === queryKey
    ? state
    : INITIAL_STATE;

  return {
    ...visibleState,
    reconcile,
    reconcileArchived,
    reload,
  };
}
