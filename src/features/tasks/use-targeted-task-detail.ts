"use client";

import type { SupabaseClient } from "@supabase/supabase-js";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  createMockTaskDetailSectionsRepository,
  createMockTaskReadRepository,
  createSupabaseTaskDetailSectionsRepository,
  createSupabaseTaskReadRepository,
  SessionIsolatedTaskDetailSectionsRepository,
  SessionIsolatedTaskReadRepository,
  type TaskChildrenPage,
  type TaskConversationDetail,
  type TaskDetailCore,
} from "@/data/tasks";
import type { TaskTimerOverview } from "@/data/tasks/detail-sections";
import { useData } from "@/data/providers/data-provider";
import { getSupabaseBrowserClient } from "@/data/supabase/client";
import type { Database } from "@/data/supabase/database";
import type {
  Goal,
  Task,
  TaskApprovalEvent,
  TaskNonCompletionReport,
  TaskRoutingEvent,
} from "@/types";

export type TaskDetailSectionStatus = "idle" | "loading" | "loaded" | "error";

export type TaskDetailSection<T> = {
  status: TaskDetailSectionStatus;
  data: T | null;
  error: string | null;
};

const idleSection = <T,>(): TaskDetailSection<T> => ({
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

function logTaskDetailMetric(metric: {
  operation: string;
  durationMs: number;
  success: boolean;
  rowCount?: number;
  errorCode?: string;
}): void {
  console.info("[task-detail-read]", JSON.stringify({
    activeRoute: typeof window === "undefined" ? "/tasks/:id" : window.location.pathname,
    ...metric,
  }));
}

const countOne = () => 1;
const countNullableGoal = (data: Goal | null) => data ? 1 : 0;
const countChildren = (data: TaskChildrenPage) => data.items.length;
const countExecution = (data: TaskTimerOverview) => data.summary
  ? data.summary.entry_count + data.summary.pause_count
  : ("timeEntries" in data ? data.timeEntries.length + data.timePauses.length : 0);
const countItems = (data: readonly unknown[]) => data.length;
const countConversation = (data: TaskConversationDetail) =>
  data.messages.length + data.threadReads.length;

function useTargetedSection<T>({
  enabled,
  key,
  load,
  operation,
  rowCount,
}: {
  enabled: boolean;
  key: string;
  load: () => Promise<T>;
  operation: string;
  rowCount?: (data: T) => number;
}): TaskDetailSection<T> & { reload: () => void } {
  const [version, setVersion] = useState(0);
  const [state, setState] = useState<TaskDetailSection<T> & { key?: string; version?: number }>(idleSection);
  const sequenceRef = useRef(0);

  useEffect(() => {
    const sequence = ++sequenceRef.current;
    let disposed = false;
    if (!enabled) {
      queueMicrotask(() => {
        if (!disposed && sequence === sequenceRef.current) setState(idleSection());
      });
      return;
    }

    queueMicrotask(() => {
      if (!disposed && sequence === sequenceRef.current) {
        setState(() => ({
          status: "loading",
          data: null,
          key, version,
          error: null,
        }));
      }
    });
    const startedAt = performance.now();
    void load()
      .then((data) => {
        if (disposed || sequence !== sequenceRef.current) return;
        logTaskDetailMetric({
          operation,
          durationMs: Math.round(performance.now() - startedAt),
          success: true,
          ...(rowCount ? { rowCount: rowCount(data) } : {}),
        });
        setState({ key, version, status: "loaded", data, error: null });
      })
      .catch((error: unknown) => {
        if (disposed || sequence !== sequenceRef.current) return;
        logTaskDetailMetric({
          operation,
          durationMs: Math.round(performance.now() - startedAt),
          success: false,
          ...(errorCode(error) ? { errorCode: errorCode(error) } : {}),
        });
        setState({ key, version, status: "error", data: null, error: errorMessage(error) });
      });
    return () => { disposed = true; };
  }, [enabled, key, load, operation, rowCount, version]);

  const reload = useCallback(() => setVersion((current) => current + 1), []);
  return { ...(enabled && state.key === key && state.version === version ? state : idleSection<T>()), reload };
}

export function useTargetedTaskDetail(taskId: string) {
  const {
    activeSupportSession,
    sessionAccess,
    allGoals,
    allTasks,
    currentUser,
    dataMode,
    goals,
    nonCompletionReports,
    taskApprovalEvents,
    taskMessages,
    taskRoutingEvents,
    taskThreadReads,
    timeEntries,
    timePauses,
  } = useData();

  const supabaseRepositories = useMemo(() => {
    if (dataMode !== "supabase") return null;
    const client = getSupabaseBrowserClient() as SupabaseClient<Database> | null;
    if (!client) return null;
    return {
      core: new SessionIsolatedTaskReadRepository(createSupabaseTaskReadRepository(client)),
      sections: new SessionIsolatedTaskDetailSectionsRepository(
        createSupabaseTaskDetailSectionsRepository(client),
      ),
    };
  }, [dataMode]);
  const mockRepositories = useMemo(() => {
    if (dataMode !== "mock") return null;
    return {
      core: new SessionIsolatedTaskReadRepository(
        createMockTaskReadRepository({ tasks: allTasks, goals: allGoals }),
      ),
      sections: new SessionIsolatedTaskDetailSectionsRepository(
        createMockTaskDetailSectionsRepository({
          goals,
          timeEntries,
          timePauses,
          nonCompletionReports,
          approvalEvents: taskApprovalEvents,
          routingEvents: taskRoutingEvents,
          messages: taskMessages,
          threadReads: taskThreadReads,
        }),
      ),
    };
  }, [
    allGoals,
    allTasks,
    dataMode,
    goals,
    nonCompletionReports,
    taskApprovalEvents,
    taskMessages,
    taskRoutingEvents,
    taskThreadReads,
    timeEntries,
    timePauses,
  ]);
  const repositories = supabaseRepositories ?? mockRepositories;
  useEffect(() => () => repositories?.sections.invalidateExecution(), [repositories]);
  // A completed workspace refresh can reveal an assignment change without changing
  // the signed session. Recheck the targeted read when an observed scope changes.
  // The first workspace arrival is independent of the initial detail read.
  const workspaceTask = allTasks.find(item => item.id === taskId);
  const grant = workspaceTask ? JSON.stringify([
    workspaceTask.departmentId, workspaceTask.executingDepartmentId,
    workspaceTask.requestingDepartmentId, workspaceTask.createdBy,
    [...workspaceTask.assigneeIds].sort(), workspaceTask.archivedAt,
  ]) : null;
  const visit = JSON.stringify([taskId, currentUser?.id, sessionAccess.generation]);
  const [observation, setObservation] = useState({ visit, grant, seen: grant !== null, revision: 0 });
  if (observation.visit !== visit) {
    setObservation({ visit, grant, seen: grant !== null, revision: 0 });
  } else if (observation.grant !== grant) {
    setObservation({ visit, grant, seen: true, revision: observation.revision + Number(observation.seen) });
  }
  const identity = useMemo(() => currentUser && sessionAccess.status === "allowed"
    ? {
        workspaceId: JSON.stringify([taskId, observation.revision, sessionAccess.generation, currentUser.departmentId, currentUser.departmentIds, currentUser.isActive]),
        userId: currentUser.id,
        role: currentUser.role,
        supportAccessActive: currentUser.supportAccessActive,
        supportSessionId: activeSupportSession?.id ?? null,
      }
    : null, [activeSupportSession?.id, currentUser, sessionAccess.status, sessionAccess.generation, taskId, observation.revision]);
  repositories?.core.setIdentity(identity);
  repositories?.sections.setIdentity(identity);
  const identityKey = identity
    ? [
        identity.workspaceId, identity.userId,
        identity.role,
        identity.supportAccessActive ? "support" : "standard",
        identity.supportSessionId ?? "no-session",
      ].join(":")
    : "anonymous";

  const loadCore = useCallback(
    () => repositories?.core.getTaskDetailCore(taskId) ?? Promise.reject(
      new Error("تعذر تجهيز قارئ تفاصيل المهمة."),
    ),
    [repositories, taskId],
  );
  const core = useTargetedSection<TaskDetailCore>({
    enabled: identityKey !== "anonymous" && Boolean(repositories),
    key: `${identityKey}:${taskId}:core`,
    load: loadCore,
    operation: "task-core",
    rowCount: countOne,
  });
  const task = core.data?.task ?? null;

  const loadParent = useCallback(
    () => repositories?.core.getTaskDetailCore(task?.parentTaskId ?? "").then((data) => data.task) ??
      Promise.reject(new Error("تعذر تجهيز قارئ المهمة الرئيسية.")),
    [repositories, task?.parentTaskId],
  );
  const parent = useTargetedSection<Task>({
    enabled: Boolean(task?.parentTaskId && repositories),
    key: `${identityKey}:${task?.parentTaskId ?? "none"}:parent`,
    load: loadParent,
    operation: "parent",
    rowCount: countOne,
  });

  const loadChildren = useCallback(
    () => repositories?.core.listTaskChildren({
      parentTaskId: taskId,
      page: 1,
      pageSize: 100,
      sortField: "dueDate",
      sortDirection: "asc",
    }) ?? Promise.reject(new Error("تعذر تجهيز قارئ المهام التفصيلية.")),
    [repositories, taskId],
  );
  const children = useTargetedSection<TaskChildrenPage>({
    enabled: Boolean(task && task.parentTaskId === null && repositories),
    key: `${identityKey}:${taskId}:children`,
    load: loadChildren,
    operation: "children",
    rowCount: countChildren,
  });

  const loadGoal = useCallback(
    () => repositories?.sections.getGoal(task?.goalId ?? "") ??
      Promise.reject(new Error("تعذر تجهيز قارئ الهدف.")),
    [repositories, task?.goalId],
  );
  const goal = useTargetedSection<Goal | null>({
    enabled: Boolean(task?.goalId && repositories),
    key: `${identityKey}:${task?.goalId ?? "none"}:goal`,
    load: loadGoal,
    operation: "goal",
    rowCount: countNullableGoal,
  });

  const loadExecution = useCallback(
    () => repositories?.sections.getExecutionOverview(taskId) ??
      Promise.reject(new Error("تعذر تجهيز قارئ بيانات التنفيذ.")),
    [repositories, taskId],
  );
  const execution = useTargetedSection<TaskTimerOverview>({
    enabled: Boolean(task && repositories),
    key: `${identityKey}:${taskId}:execution`,
    load: loadExecution,
    operation: "execution",
    rowCount: countExecution,
  });

  const loadReports = useCallback(
    () => repositories?.sections.getNonCompletionReports(taskId) ??
      Promise.reject(new Error("تعذر تجهيز قارئ تقارير عدم الإنجاز.")),
    [repositories, taskId],
  );
  const reports = useTargetedSection<TaskNonCompletionReport[]>({
    enabled: Boolean(task && repositories),
    key: `${identityKey}:${taskId}:reports`,
    load: loadReports,
    operation: "reports",
    rowCount: countItems,
  });

  const loadApproval = useCallback(
    () => repositories?.sections.getApprovalEvents(taskId) ??
      Promise.reject(new Error("تعذر تجهيز قارئ سجل الاعتماد.")),
    [repositories, taskId],
  );
  const approval = useTargetedSection<TaskApprovalEvent[]>({
    enabled: Boolean(task && task.approvalStatus !== "approved" && repositories),
    key: `${identityKey}:${taskId}:approval`,
    load: loadApproval,
    operation: "approval",
    rowCount: countItems,
  });

  const loadRouting = useCallback(
    () => repositories?.sections.getRoutingEvents(taskId) ??
      Promise.reject(new Error("تعذر تجهيز قارئ سجل التوجيه.")),
    [repositories, taskId],
  );
  const routing = useTargetedSection<TaskRoutingEvent[]>({
    enabled: Boolean(task && task.routingStatus !== "not_required" && repositories),
    key: `${identityKey}:${taskId}:routing`,
    load: loadRouting,
    operation: "routing",
    rowCount: countItems,
  });

  const conversationTaskIds = useMemo(() => {
    if (!task) return [];
    if (task.parentTaskId !== null) return [task.id];
    if (children.status === "loading" || children.status === "idle") return [];
    return [task.id, ...(children.data?.items.map((child) => child.id) ?? [])];
  }, [children.data?.items, children.status, task]);
  const conversationKey = conversationTaskIds.join(":");
  const loadConversation = useCallback(
    () => repositories?.sections.getConversation(
      conversationTaskIds,
      currentUser?.id ?? "",
    ) ?? Promise.reject(new Error("تعذر تجهيز قارئ المحادثة.")),
    [conversationTaskIds, currentUser?.id, repositories],
  );
  const conversation = useTargetedSection<TaskConversationDetail>({
    enabled: Boolean(task && currentUser && conversationTaskIds.length && repositories),
    key: `${identityKey}:${conversationKey}:conversation`,
    load: loadConversation,
    operation: "conversation",
    rowCount: countConversation,
  });

  return {
    approval,
    children,
    conversation,
    core,
    execution: { ...execution, reload: () => { repositories?.sections.invalidateExecution(); execution.reload(); } },
    goal,
    parent,
    reports,
    routing,
    task,
  };
}
