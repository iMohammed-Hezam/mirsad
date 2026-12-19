"use client";

import type { SupabaseClient } from "@supabase/supabase-js";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  createMockNewTaskReferenceRepository,
  createSupabaseNewTaskReferenceRepository,
  SessionIsolatedNewTaskReferenceRepository,
  type NewTaskAssigneeQuery,
} from "@/data/tasks";
import { useData } from "@/data/providers/data-provider";
import { getSupabaseBrowserClient } from "@/data/supabase/client";
import type { Database } from "@/data/supabase/database";
import type { Department, Goal, User } from "@/types";

export type NewTaskReferenceStatus = "idle" | "loading" | "loaded" | "error";

export interface NewTaskReferenceSection<T> {
  status: NewTaskReferenceStatus;
  data: T | null;
  error: string | null;
  reload: () => void;
}

function emptySection<T>(): Omit<NewTaskReferenceSection<T>, "reload"> {
  return { status: "idle", data: null, error: null };
}

function errorMessage(error: unknown): string {
  return error instanceof Error
    ? error.message
    : "تعذر تحميل أحد مراجع نموذج المهمة.";
}

function errorCode(error: unknown): string | undefined {
  if (!error || typeof error !== "object" || !("code" in error)) return undefined;
  return typeof error.code === "string" ? error.code : undefined;
}

function logNewTaskReferenceMetric(metric: {
  operation: string;
  durationMs: number;
  rowCount: number;
  success: boolean;
  errorCode?: string;
}): void {
  console.info("[new-task-reference]", JSON.stringify({
    activeRoute: typeof window === "undefined" ? "/tasks/new" : window.location.pathname,
    ...metric,
  }));
}

function useReferenceSection<T>({
  enabled,
  queryKey,
  operation,
  load,
}: {
  enabled: boolean;
  queryKey: string;
  operation: string;
  load: () => Promise<T[]>;
}): NewTaskReferenceSection<T[]> {
  const [version, setVersion] = useState(0);
  const [state, setState] = useState<Omit<NewTaskReferenceSection<T[]>, "reload">>(
    emptySection,
  );
  const sequenceRef = useRef(0);

  useEffect(() => {
    const sequence = ++sequenceRef.current;
    if (!enabled) {
      queueMicrotask(() => {
        if (sequence === sequenceRef.current) setState(emptySection());
      });
      return;
    }

    queueMicrotask(() => {
      if (sequence !== sequenceRef.current) return;
      setState((current) => ({
        status: "loading",
        data: current.data,
        error: null,
      }));
    });
    const startedAt = performance.now();
    void load()
      .then((data) => {
        if (sequence !== sequenceRef.current) return;
        logNewTaskReferenceMetric({
          operation,
          durationMs: Math.round(performance.now() - startedAt),
          rowCount: data.length,
          success: true,
        });
        setState({ status: "loaded", data, error: null });
      })
      .catch((error: unknown) => {
        if (sequence !== sequenceRef.current) return;
        logNewTaskReferenceMetric({
          operation,
          durationMs: Math.round(performance.now() - startedAt),
          rowCount: 0,
          success: false,
          ...(errorCode(error) ? { errorCode: errorCode(error) } : {}),
        });
        setState({ status: "error", data: null, error: errorMessage(error) });
      });
  }, [enabled, load, operation, queryKey, version]);

  const reload = useCallback(() => setVersion((current) => current + 1), []);
  return { ...state, reload };
}

export function useTargetedNewTaskReferences({
  enabled: routeEnabled,
  departmentId,
  executingDepartmentId,
  includeWorkspaceReferences,
  includeGoals = includeWorkspaceReferences,
  includeAssignees = includeWorkspaceReferences,
  preferredGoalId,
  preservePreferredGoal = false,
  preservedAssigneeIds,
}: {
  enabled: boolean;
  departmentId: string;
  executingDepartmentId?: string;
  includeWorkspaceReferences: boolean;
  includeGoals?: boolean;
  includeAssignees?: boolean;
  preferredGoalId?: string;
  preservePreferredGoal?: boolean;
  preservedAssigneeIds?: readonly string[];
}) {
  const {
    activeSupportSession,
    allDepartments,
    allGoals,
    allUsers,
    currentUser,
    dataMode,
  } = useData();

  const supabaseRepository = useMemo(() => {
    if (dataMode !== "supabase") return null;
    const client = getSupabaseBrowserClient() as SupabaseClient<Database> | null;
    if (!client) return null;
    return new SessionIsolatedNewTaskReferenceRepository(
      createSupabaseNewTaskReferenceRepository(client),
    );
  }, [dataMode]);
  const mockRepository = useMemo(() => {
    if (dataMode !== "mock") return null;
    return new SessionIsolatedNewTaskReferenceRepository(
      createMockNewTaskReferenceRepository({
        departments: allDepartments,
        goals: allGoals,
        users: allUsers,
      }),
    );
  }, [allDepartments, allGoals, allUsers, dataMode]);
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
  const enabled = routeEnabled && identityKey !== "anonymous" && Boolean(repository);
  const assigneeScope: NewTaskAssigneeQuery["scope"] =
    currentUser?.role === "super_admin" && currentUser.supportAccessActive
      ? "all-active"
      : "department";
  const preservedAssigneeKey = [...new Set(preservedAssigneeIds ?? [])]
    .sort()
    .join(",");

  const loadDepartments = useCallback(
    () => repository?.listDepartments() ?? Promise.reject(
      new Error("تعذر تجهيز قارئ أقسام نموذج المهمة."),
    ),
    [repository],
  );
  const departments = useReferenceSection<Department>({
    enabled,
    queryKey: `${identityKey}:departments`,
    operation: "departments",
    load: loadDepartments,
  });

  const loadGoals = useCallback(
    () => repository?.listEligibleGoals(
      departmentId,
      preferredGoalId,
      preservePreferredGoal,
    ) ?? Promise.reject(
      new Error("تعذر تجهيز قارئ أهداف نموذج المهمة."),
    ),
    [departmentId, preferredGoalId, preservePreferredGoal, repository],
  );
  const goals = useReferenceSection<Goal>({
    enabled: enabled && includeGoals && Boolean(departmentId),
    queryKey: `${identityKey}:goals:${departmentId}:${preferredGoalId ?? "none"}:${preservePreferredGoal ? "preserve" : "eligible"}`,
    operation: "goals",
    load: loadGoals,
  });

  const primaryAssigneeQuery = useMemo<NewTaskAssigneeQuery>(() => ({
    departmentId,
    scope: assigneeScope,
    preservedProfileIds: preservedAssigneeKey ? preservedAssigneeKey.split(",") : [],
  }), [assigneeScope, departmentId, preservedAssigneeKey]);
  const loadAssignees = useCallback(
    () => repository?.listAssignableUsers(primaryAssigneeQuery) ?? Promise.reject(
      new Error("تعذر تجهيز قارئ منفذي نموذج المهمة."),
    ),
    [primaryAssigneeQuery, repository],
  );
  const assignees = useReferenceSection<User>({
    enabled: enabled && includeAssignees && Boolean(departmentId),
    queryKey: `${identityKey}:assignees:${assigneeScope}:${departmentId}:${primaryAssigneeQuery.preservedProfileIds?.join(",") ?? "none"}`,
    operation: "assignees",
    load: loadAssignees,
  });

  const targetDepartmentId = executingDepartmentId ?? "";
  const targetAssigneeQuery = useMemo<NewTaskAssigneeQuery>(() => ({
    departmentId: targetDepartmentId,
    scope: "department",
  }), [targetDepartmentId]);
  const loadTargetAssignees = useCallback(
    () => repository?.listAssignableUsers(targetAssigneeQuery) ?? Promise.reject(
      new Error("تعذر تجهيز قارئ مشرفي القسم المنفذ."),
    ),
    [repository, targetAssigneeQuery],
  );
  const targetDepartmentUsers = useReferenceSection<User>({
    enabled:
      enabled &&
      includeWorkspaceReferences &&
      Boolean(targetDepartmentId) &&
      targetDepartmentId !== departmentId,
    queryKey: `${identityKey}:target-assignees:${targetDepartmentId}`,
    operation: "target-department-users",
    load: loadTargetAssignees,
  });

  return {
    assignees,
    departments,
    goals,
    targetDepartmentUsers,
  };
}
