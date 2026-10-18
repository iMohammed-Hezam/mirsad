"use client";

import type { SupabaseClient } from "@supabase/supabase-js";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  createMockGoalDetailRepository,
  createSupabaseGoalDetailRepository,
  SessionIsolatedGoalDetailRepository,
  type GoalDeletionRelationships,
  type GoalTaskMetricSummary,
} from "@/data/goals";
import { useData } from "@/data/providers/data-provider";
import { getSupabaseBrowserClient } from "@/data/supabase/client";
import type { Database } from "@/data/supabase/database";
import {
  createMockTaskReadRepository,
  createSupabaseTaskReadRepository,
  SessionIsolatedTaskReadRepository,
  type GoalTaskPage,
  type TaskListItem,
} from "@/data/tasks";
import { clampPercentage, deriveGoalStatus } from "@/lib/calculations";
import type { Department, Goal, GoalApprovalEvent, User } from "@/types";

export type GoalDetailSectionStatus = "idle" | "loading" | "loaded" | "error";

export type GoalDetailSection<T> = {
  status: GoalDetailSectionStatus;
  data: T | null;
  error: string | null;
};

const idleSection = <T,>(): GoalDetailSection<T> => ({
  status: "idle",
  data: null,
  error: null,
});

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "تعذر تحميل بيانات هذا القسم.";
}

function errorCode(error: unknown): string | undefined {
  if (!error || typeof error !== "object" || !("code" in error)) return undefined;
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" ? code : undefined;
}

function useTargetedGoalSection<T>({
  enabled,
  key,
  load,
  operation,
}: {
  enabled: boolean;
  key: string;
  load: () => Promise<T>;
  operation: string;
}): GoalDetailSection<T> & { reload: () => void } {
  const [version, setVersion] = useState(0);
  const [state, setState] = useState<GoalDetailSection<T>>(idleSection);
  const sequenceRef = useRef(0);

  useEffect(() => {
    const sequence = ++sequenceRef.current;
    if (!enabled) {
      queueMicrotask(() => {
        if (sequence === sequenceRef.current) setState(idleSection());
      });
      return;
    }
    queueMicrotask(() => {
      if (sequence === sequenceRef.current) {
        setState((current) => ({ status: "loading", data: current.data, error: null }));
      }
    });
    const startedAt = performance.now();
    void load()
      .then((data) => {
        if (sequence !== sequenceRef.current) return;
        console.info("[goal-detail-read]", JSON.stringify({
          activeRoute: typeof window === "undefined" ? "/goals/:id" : window.location.pathname,
          operation,
          durationMs: Math.round(performance.now() - startedAt),
          success: true,
        }));
        setState({ status: "loaded", data, error: null });
      })
      .catch((error: unknown) => {
        if (sequence !== sequenceRef.current) return;
        console.info("[goal-detail-read]", JSON.stringify({
          activeRoute: typeof window === "undefined" ? "/goals/:id" : window.location.pathname,
          operation,
          durationMs: Math.round(performance.now() - startedAt),
          success: false,
          ...(errorCode(error) ? { errorCode: errorCode(error) } : {}),
        }));
        setState({ status: "error", data: null, error: errorMessage(error) });
      });
  }, [enabled, key, load, operation, version]);

  const reload = useCallback(() => setVersion((current) => current + 1), []);
  return { ...state, reload };
}

export function useTargetedGoalDetail(goalId: string, taskPage: number, taskPageSize = 10) {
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

  const supabaseRepositories = useMemo(() => {
    if (dataMode !== "supabase") return null;
    const client = getSupabaseBrowserClient() as SupabaseClient<Database> | null;
    if (!client) return null;
    return {
      goal: new SessionIsolatedGoalDetailRepository(
        createSupabaseGoalDetailRepository(client),
      ),
      task: new SessionIsolatedTaskReadRepository(
        createSupabaseTaskReadRepository(client),
      ),
    };
  }, [dataMode]);
  const mockRepositories = useMemo(() => {
    if (dataMode !== "mock") return null;
    return {
      goal: new SessionIsolatedGoalDetailRepository(
        createMockGoalDetailRepository({
          goals: allGoals,
          tasks: allTasks,
          users,
          departments,
          approvalEvents: goalApprovalEvents,
        }),
      ),
      task: new SessionIsolatedTaskReadRepository(
        createMockTaskReadRepository({ tasks: allTasks, goals: allGoals }),
      ),
    };
  }, [allGoals, allTasks, dataMode, departments, goalApprovalEvents, users]);
  const repositories = supabaseRepositories ?? mockRepositories;
  const identity = useMemo(() => currentUser
    ? {
        userId: currentUser.id,
        role: currentUser.role,
        supportAccessActive: currentUser.supportAccessActive,
        supportSessionId: activeSupportSession?.id ?? null,
      }
    : null, [activeSupportSession?.id, currentUser]);
  repositories?.goal.setIdentity(identity);
  repositories?.task.setIdentity(identity);
  const identityKey = identity
    ? [
        identity.userId,
        identity.role,
        identity.supportAccessActive ? "support" : "standard",
        identity.supportSessionId ?? "no-session",
      ].join(":")
    : "anonymous";
  const enabled = identityKey !== "anonymous" && Boolean(repositories);

  const loadGoal = useCallback(
    () => repositories?.goal.getGoal(goalId) ?? Promise.reject(
      new Error("تعذر تجهيز قارئ الهدف المطلوب."),
    ),
    [goalId, repositories],
  );
  const core = useTargetedGoalSection<Goal>({
    enabled,
    key: `${identityKey}:${goalId}:core`,
    load: loadGoal,
    operation: "goal-core",
  });
  const rawGoal = core.data;

  const loadTasks = useCallback(
    () => repositories?.task.listGoalTasks({
      goalId,
      page: taskPage,
      pageSize: taskPageSize,
      sortField: "createdAt",
      sortDirection: "asc",
    }) ?? Promise.reject(new Error("تعذر تجهيز قارئ مهام الهدف.")),
    [goalId, repositories, taskPage, taskPageSize],
  );
  const tasks = useTargetedGoalSection<GoalTaskPage>({
    enabled: Boolean(rawGoal && repositories),
    key: `${identityKey}:${goalId}:tasks:${taskPage}:${taskPageSize}`,
    load: loadTasks,
    operation: "goal-tasks-page",
  });

  const visibleTaskIds = useMemo(
    () => tasks.data?.items.map((task) => task.id) ?? [],
    [tasks.data?.items],
  );
  const visibleTaskKey = visibleTaskIds.join(":");
  const loadChildren = useCallback(
    () => repositories?.task.listTaskChildrenBatch({
      parentTaskIds: visibleTaskIds,
      sortField: "createdAt",
      sortDirection: "asc",
    }) ?? Promise.reject(new Error("تعذر تجهيز قارئ المهام التفصيلية.")),
    [repositories, visibleTaskIds],
  );
  const children = useTargetedGoalSection<TaskListItem[]>({
    enabled: Boolean(tasks.data && visibleTaskIds.length && repositories),
    key: `${identityKey}:${goalId}:children:${visibleTaskKey}`,
    load: loadChildren,
    operation: "goal-task-children",
  });

  const loadMetrics = useCallback(
    () => repositories?.goal.loadGoalTaskMetrics(goalId) ?? Promise.reject(
      new Error("تعذر تجهيز قارئ مؤشرات الهدف."),
    ),
    [goalId, repositories],
  );
  const pageMetrics = useMemo<GoalTaskMetricSummary | null>(() => {
    if (taskPage !== 1 || tasks.status !== "loaded" || !tasks.data || tasks.data.hasNextPage) {
      return null;
    }
    const eligible = tasks.data.items.filter(
      (task) =>
        task.approvalStatus === "approved" &&
        ["not_required", "routed_external"].includes(task.routingStatus),
    );
    return {
      totalTasks: eligible.length,
      completedTasks: eligible.filter((task) => task.status === "completed").length,
    };
  }, [taskPage, tasks.data, tasks.status]);
  const metrics = useTargetedGoalSection<GoalTaskMetricSummary>({
    enabled: Boolean(
      rawGoal &&
      repositories &&
      tasks.status === "loaded" &&
      (taskPage !== 1 || tasks.data?.hasNextPage),
    ),
    key: `${identityKey}:${goalId}:metrics`,
    load: loadMetrics,
    operation: "goal-task-metrics",
  });
  const resolvedMetrics = pageMetrics
    ? { ...metrics, status: "loaded" as const, data: pageMetrics, error: null }
    : metrics;

  const loadParent = useCallback(
    () => repositories?.goal.getOptionalGoal(rawGoal?.parentGoalId ?? null) ?? Promise.reject(
      new Error("تعذر تجهيز قارئ الهدف الأعلى."),
    ),
    [rawGoal?.parentGoalId, repositories],
  );
  const parent = useTargetedGoalSection<Goal | null>({
    enabled: Boolean(rawGoal?.parentGoalId && repositories),
    key: `${identityKey}:${rawGoal?.parentGoalId ?? "none"}:parent`,
    load: loadParent,
    operation: "goal-parent",
  });

  const loadOwner = useCallback(
    () => repositories?.goal.getOwner(rawGoal?.ownerId ?? "") ?? Promise.reject(
      new Error("تعذر تجهيز قارئ مسؤول الهدف."),
    ),
    [rawGoal?.ownerId, repositories],
  );
  const coreOwner = users.find((user) => user.id === rawGoal?.ownerId) ?? null;
  const owner = useTargetedGoalSection<User | null>({
    enabled: Boolean(rawGoal?.ownerId && !coreOwner && repositories),
    key: `${identityKey}:${rawGoal?.ownerId ?? "none"}:owner`,
    load: loadOwner,
    operation: "goal-owner",
  });
  const resolvedOwner = coreOwner
    ? { ...owner, status: "loaded" as const, data: coreOwner, error: null }
    : owner;

  const loadDepartment = useCallback(
    () => repositories?.goal.getDepartment(rawGoal?.departmentId ?? "") ?? Promise.reject(
      new Error("تعذر تجهيز قارئ قسم الهدف."),
    ),
    [rawGoal?.departmentId, repositories],
  );
  const coreDepartment = departments.find(
    (item) => item.id === rawGoal?.departmentId,
  ) ?? null;
  const department = useTargetedGoalSection<Department | null>({
    enabled: Boolean(rawGoal?.departmentId && !coreDepartment && repositories),
    key: `${identityKey}:${rawGoal?.departmentId ?? "none"}:department`,
    load: loadDepartment,
    operation: "goal-department",
  });
  const resolvedDepartment = coreDepartment
    ? { ...department, status: "loaded" as const, data: coreDepartment, error: null }
    : department;

  const loadApprovalEvents = useCallback(
    () => repositories?.goal.listApprovalEvents(goalId) ?? Promise.reject(
      new Error("تعذر تجهيز قارئ سجل اعتماد الهدف."),
    ),
    [goalId, repositories],
  );
  const approval = useTargetedGoalSection<GoalApprovalEvent[]>({
    enabled: Boolean(rawGoal && repositories),
    key: `${identityKey}:${goalId}:approval-events`,
    load: loadApprovalEvents,
    operation: "goal-approval-events",
  });

  const loadRelationships = useCallback(
    () => repositories?.goal.getDeletionRelationships(goalId) ?? Promise.reject(
      new Error("تعذر تجهيز فحص ارتباطات الهدف."),
    ),
    [goalId, repositories],
  );
  const relationships = useTargetedGoalSection<GoalDeletionRelationships>({
    enabled: Boolean(rawGoal && repositories),
    key: `${identityKey}:${goalId}:deletion-relationships`,
    load: loadRelationships,
    operation: "goal-deletion-relationships",
  });

  const goal = useMemo(() => {
    if (!rawGoal || !resolvedMetrics.data) return rawGoal;
    const progress = resolvedMetrics.data.totalTasks === 0
      ? 0
      : clampPercentage(
          (resolvedMetrics.data.completedTasks / resolvedMetrics.data.totalTasks) * 100,
        );
    return {
      ...rawGoal,
      taskCount: resolvedMetrics.data.totalTasks,
      completedTaskCount: resolvedMetrics.data.completedTasks,
      progress,
      status: deriveGoalStatus(rawGoal, progress),
    };
  }, [rawGoal, resolvedMetrics.data]);

  const reloadAll = useCallback(() => {
    core.reload();
    tasks.reload();
    children.reload();
    metrics.reload();
    parent.reload();
    owner.reload();
    department.reload();
    approval.reload();
    relationships.reload();
  }, [approval, children, core, department, metrics, owner, parent, relationships, tasks]);

  return {
    approval,
    children,
    core,
    department: resolvedDepartment,
    goal,
    metrics: resolvedMetrics,
    owner: resolvedOwner,
    parent,
    relationships,
    reloadAll,
    tasks,
  };
}
