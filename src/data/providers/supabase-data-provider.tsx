"use client";

import { usePathname } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  calculateAssigneePerformance,
  calculateDashboardMetrics,
  calculateDepartmentPerformance,
  calculateGoalMetrics,
  getQuarterForMonth,
  getMonthWeekPeriod,
  recalculateStoreMetrics,
} from "@/lib/calculations";
import { logRuntimeDiagnostic } from "@/lib/runtime-diagnostics";
import {
  AuthorizationError,
  assertPermission,
  canApproveGoals,
  canCreateGoalInDepartment,
  canCreateTaskInDepartment,
  canDeletePendingGoal,
  canDeletePendingTask,
  canEditOwnTaskSubmission,
  canEditArchivedData,
  canEditGoal,
  canEditTask,
  canReviewTaskApproval,
  canActivateReturnedTask,
  canReviewTaskRouting,
  canManageUser,
  canManageUserRole,
  canUpdateStaffProfile,
  isGoalLimitOnlyUpdate,
  canSubmitEmployeeTaskInDepartment,
  canViewDeletionAuditLogs,
  canViewGoalWithApproval,
  filterAccessibleDepartments,
  filterAccessibleGoalsWithApproval,
  filterAccessibleTasks,
  filterAccessibleUsers,
} from "@/lib/permissions";
import { getAssignableTaskUsers } from "@/lib/task-assignees";
import type { TaskListItem } from "@/data/tasks";
import {
  canTaskExecutorUpdateStatus,
  getTaskRelatedUserIds,
  isTaskExecutor,
} from "@/lib/employee-tasks";
import { applyCreatedTaskMessage } from "@/lib/task-conversation-state";
import {
  TASK_REMINDER_COOLDOWN_MS,
  canSendTaskReminder,
  getTaskReminderCooldownRemainingMs,
  validateTaskReminderMessage,
  type TaskReminderTarget,
} from "@/lib/task-reminders";
import type {
  CreateDepartmentInput,
  CreateGoalInput,
  CreateTaskInput,
  CreateUserInput,
  DeletePendingGoalInput,
  DeletePendingTaskInput,
  DeletionAuditLogPage,
  DataStore,
  AppNotification,
  Goal,
  GoalApprovalStatus,
  LoginCredentials,
  LoginResult,
  ListDeletionAuditLogsInput,
  SystemSettings,
  SubmitEmployeeTaskInput,
  SubmitCrossDepartmentTaskInput,
  Task,
  ReviewTaskRoutingInput,
  ActivateReturnedTaskInput,
  TaskStatus,
  UpdateDepartmentInput,
  UpdateGoalInput,
  UpdateSystemSettingsInput,
  UpdateTaskInput,
  ReviewTaskApprovalInput,
  TaskActivityEvent,
  UpdateUserInput,
  User,
} from "@/types";
import { createSeedData } from "@/data/mock/seed";
import {
  createSupabaseDataAdapter,
  type DashboardCoreRole,
  type DashboardCoreSnapshot,
  TASK_EXECUTION_ACTIVITY_EVENT_TYPES,
  type MirsadSupabaseClient,
  type PublicBranding,
  type SupabaseDataSnapshot,
} from "@/data/supabase/adapter";
import {
  isDashboardCoreRole,
  isOperationalDashboardCoreRole,
} from "@/data/supabase/dashboard-core";
import { useSupabaseAuth } from "@/data/supabase/auth";
import {
  getSupabaseBrowserClient,
  isSupabaseConfigured,
} from "@/data/supabase/client";
import { subscribeToNotificationInserts } from "@/data/supabase/notification-realtime";
import { DataContext } from "./context";
import {
  DashboardCoreStateProvider,
  type DashboardCoreState,
} from "./dashboard-core-state";
import { DataProviderError, GoalLimitError, ValidationError } from "./errors";
import { applyGoalFilters, applyTaskFilters } from "./filters";
import { TaskListActionsProvider } from "./task-list-actions";
import { TaskDetailActionsProvider } from "./task-detail-actions";
import {
  isExactTargetedTaskListRoute,
  isDirectTargetedTaskDetailRoute,
  isTargetedNewTaskRoute,
  isTargetedTaskEditRoute,
  isDirectTargetedGoalDetailRoute,
  shouldRunLegacySnapshot,
  type LegacySnapshotTrigger,
} from "./snapshot-route-policy";
import type {
  DataContextValue,
  DataFilters,
  DataProviderProps,
  NotificationLoadStatus,
} from "./types";

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "حدث خطأ غير متوقع";
}

function safeErrorCode(error: unknown): string | undefined {
  if (!error || typeof error !== "object" || !("code" in error)) return undefined;
  return typeof error.code === "string" ? error.code : undefined;
}

function logLegacySnapshotMetric(metric: {
  event: "start" | "finish";
  snapshotId: number;
  trigger: LegacySnapshotTrigger;
  activeRoute: string;
  startedAt: string;
  finishedAt?: string;
  durationMs?: number;
  success?: boolean;
  errorCode?: string;
}): void {
  console.info("[legacy-snapshot]", JSON.stringify(metric));
}

function periodKey(
  goal: Pick<Goal, "type" | "year" | "quarter" | "month" | "weekNumber">,
): string {
  switch (goal.type) {
    case "annual":
      return `${goal.year}`;
    case "quarterly":
      return `${goal.year}-Q${goal.quarter ?? "?"}`;
    case "monthly":
      return `${goal.year}-${goal.month ?? "?"}`;
    case "weekly":
      return `${goal.year}-W${goal.weekNumber ?? "?"}`;
  }
}

function normalizedGoalPeriod(
  input: Pick<
    CreateGoalInput,
    "type" | "year" | "startDate" | "quarter" | "month" | "weekNumber"
  >,
): Pick<Goal, "type" | "year" | "quarter" | "month" | "weekNumber"> {
  const startMonth = Number(input.startDate.slice(5, 7));
  const month = input.month ?? startMonth;

  if (input.type === "annual") {
    return { type: input.type, year: input.year, quarter: null, month: null, weekNumber: null };
  }
  if (input.type === "quarterly") {
    return {
      type: input.type,
      year: input.year,
      quarter: input.quarter ?? getQuarterForMonth(startMonth),
      month: null,
      weekNumber: null,
    };
  }
  if (input.type === "monthly") {
    return {
      type: input.type,
      year: input.year,
      quarter: getQuarterForMonth(month),
      month,
      weekNumber: null,
    };
  }
  const period = getMonthWeekPeriod(input.startDate);
  return {
    type: input.type,
    year: period.year,
    quarter: getQuarterForMonth(month),
    month,
    weekNumber: period.weekNumber,
  };
}

interface SupabaseLoadingStateInput {
  authLoading: boolean;
  authUserId: string | null;
  snapshotUserId: string | null;
  loadedUserId: string | null;
  snapshotLoading: boolean;
}

interface DashboardCoreLoadState {
  status: "idle" | "pending" | "ready" | "error";
  userId: string | null;
  role: DashboardCoreRole | null;
  error: string | null;
  operationalStatus: "idle" | "pending" | "ready" | "error";
  operationalError: string | null;
  secondaryStatus: "idle" | "pending" | "ready" | "error";
  secondaryError: string | null;
}

export interface NotificationLoadState {
  status: NotificationLoadStatus;
  userId: string | null;
  notifications: AppNotification[];
  error: string | null;
}

const EMPTY_DASHBOARD_CORE_LOAD_STATE: DashboardCoreLoadState = {
  status: "idle",
  userId: null,
  role: null,
  error: null,
  operationalStatus: "idle",
  operationalError: null,
  secondaryStatus: "idle",
  secondaryError: null,
};

const EMPTY_NOTIFICATION_LOAD_STATE: NotificationLoadState = {
  status: "idle",
  userId: null,
  notifications: [],
  error: null,
};

function createCoreCompatibleStore(
  core: DashboardCoreSnapshot | null,
  fallbackSettings: SystemSettings,
  publicBranding: PublicBranding | null,
): DataStore {
  return {
    schemaVersion: 16,
    users: core?.users ?? [],
    departments: core?.departments ?? [],
    goals: core?.goals ?? [],
    goalApprovalEvents: [],
    notifications: [],
    tasks: core?.tasks ?? [],
    timeEntries: core?.timeEntries ?? [],
    timePauses: core?.timePauses ?? [],
    nonCompletionReports: core?.nonCompletionReports ?? [],
    taskActivityEvents: core?.taskActivityEvents ?? [],
    taskMessages: [],
    taskThreadReads: [],
    taskApprovalEvents: [],
    taskRoutingEvents: [],
    supportAccessSessions: core?.supportAccessSessions ?? [],
    settings:
      core?.settings ??
      (publicBranding
        ? { ...fallbackSettings, ...publicBranding }
        : fallbackSettings),
  };
}

export function getSupabaseLoadingState({
  authLoading,
  authUserId,
  snapshotUserId,
  loadedUserId,
  snapshotLoading,
}: SupabaseLoadingStateInput): {
  authBootstrapReady: boolean;
  fullSnapshotReady: boolean;
  initialLoading: boolean;
  isRefreshing: boolean;
} {
  const hasCurrentSnapshot = Boolean(
    authUserId &&
      snapshotUserId === authUserId &&
      loadedUserId === authUserId,
  );

  return {
    authBootstrapReady: Boolean(authUserId && !authLoading),
    fullSnapshotReady: hasCurrentSnapshot,
    initialLoading: authLoading,
    isRefreshing: snapshotLoading && hasCurrentSnapshot,
  };
}

export function applyRecordedTaskFirstView<
  T extends Pick<SupabaseDataSnapshot, "taskActivityEvents">,
>(state: T, event: TaskActivityEvent): T {
  return {
    ...state,
    taskActivityEvents: [
      ...state.taskActivityEvents.filter((item) => item.id !== event.id),
      event,
    ],
  };
}

function upsertById<T extends { id: string }>(items: T[], item: T): T[] {
  return [...items.filter((candidate) => candidate.id !== item.id), item];
}

type WorkReconciliationState = Pick<
  SupabaseDataSnapshot,
  "tasks" | "goals"
>;

export function applyTaskMutationReconciliation<
  T extends WorkReconciliationState,
>(state: T, task: Task, now = new Date()): T {
  const work = recalculateStoreMetrics(
    state.goals,
    upsertById(state.tasks, task),
    now,
  );
  return { ...state, ...work };
}

export function applyGoalMutationReconciliation<
  T extends WorkReconciliationState,
>(state: T, goal: Goal, now = new Date()): T {
  const work = recalculateStoreMetrics(
    upsertById(state.goals, goal),
    state.tasks,
    now,
  );
  return { ...state, ...work };
}

export function applyTaskTimerMutationReconciliation<
  T extends WorkReconciliationState & Pick<DataStore, "timeEntries">,
>(state: T, task: Task, entry: DataStore["timeEntries"][number], now = new Date()): T {
  return {
    ...applyTaskMutationReconciliation(state, task, now),
    timeEntries: upsertById(state.timeEntries, entry),
  };
}

export async function executeConfirmedMutation<T>(
  operation: () => Promise<T>,
  reconcile: (result: T) => void,
): Promise<T> {
  const result = await operation();
  try {
    reconcile(result);
  } catch {
    // The server-confirmed business result remains authoritative. Local
    // reconciliation is a non-critical follow-up and must not create a false
    // mutation failure after the write has already succeeded.
  }
  return result;
}

export function mergeNotificationsPreservingConfirmedReads(
  current: readonly AppNotification[],
  incoming: readonly AppNotification[],
): AppNotification[] {
  const remainingCurrent = new Map(current.map((notification) => [notification.id, notification]));
  const merged = incoming.map((notification) => {
    const existing = remainingCurrent.get(notification.id);
    remainingCurrent.delete(notification.id);
    if (!existing?.readAt || (notification.readAt && notification.readAt >= existing.readAt)) {
      return notification;
    }
    return { ...notification, readAt: existing.readAt };
  });

  return [...merged, ...remainingCurrent.values()].sort((a, b) =>
    b.createdAt.localeCompare(a.createdAt),
  );
}

export function applyNotificationLoadSuccess(
  state: NotificationLoadState,
  userId: string,
  notifications: readonly AppNotification[],
): NotificationLoadState {
  if (state.userId !== userId) return state;
  return {
    status: "ready",
    userId,
    notifications: mergeNotificationsPreservingConfirmedReads(
      state.notifications,
      notifications,
    ),
    error: null,
  };
}

export function applyRealtimeNotificationInsert(
  state: NotificationLoadState,
  userId: string,
  notification: AppNotification,
): NotificationLoadState {
  if (state.userId !== userId || notification.recipientId !== userId) return state;
  return {
    status: "ready",
    userId,
    notifications: mergeNotificationsPreservingConfirmedReads(
      state.notifications,
      [notification],
    ),
    error: null,
  };
}

/**
 * The targeted list row is an authenticated/RLS-filtered precheck source for
 * list actions. Legacy callers keep using the workspace collection, while the
 * mutation endpoint remains the final authorization authority in both cases.
 */
export function resolveTaskActionTarget<
  WorkspaceTask extends { id: string },
  TargetedTask extends { id: string },
>(
  taskId: string,
  workspaceTasks: readonly WorkspaceTask[],
  targetedTask?: TargetedTask,
): WorkspaceTask | TargetedTask | undefined {
  return targetedTask?.id === taskId
    ? targetedTask
    : workspaceTasks.find((task) => task.id === taskId);
}

export function applyReadNotificationLoadReconciliation(
  state: NotificationLoadState,
  userId: string,
  notification: AppNotification,
): NotificationLoadState {
  if (state.userId !== userId || notification.recipientId !== userId) return state;
  return {
    ...state,
    notifications: upsertById(state.notifications, notification),
  };
}

function replaceTaskScopedItems<T extends { taskId: string }>(
  current: readonly T[],
  taskIds: readonly string[],
  items: readonly T[],
): T[] {
  const scopedTaskIds = new Set(taskIds);
  return [
    ...current.filter((item) => !scopedTaskIds.has(item.taskId)),
    ...items,
  ];
}

export function applyCreatedTaskReconciliation<
  T extends Pick<SupabaseDataSnapshot, "tasks" | "goals">,
>(
  state: T,
  createdTask: Task,
  relatedGoal: Goal | null = null,
  parentTask: Task | null = null,
): T {
  const tasks = parentTask
    ? upsertById(upsertById(state.tasks, createdTask), parentTask)
    : upsertById(state.tasks, createdTask);

  return {
    ...state,
    tasks,
    goals: relatedGoal ? upsertById(state.goals, relatedGoal) : state.goals,
  };
}

type TaskScopedDataState = Pick<
  DataStore,
  | "tasks"
  | "timeEntries"
  | "timePauses"
  | "nonCompletionReports"
  | "taskActivityEvents"
  | "taskMessages"
  | "taskThreadReads"
  | "taskApprovalEvents"
  | "taskRoutingEvents"
>;

export function applyDeletedTaskReconciliation<T extends TaskScopedDataState>(
  state: T,
  taskId: string,
): T {
  return {
    ...state,
    tasks: state.tasks.filter((task) => task.id !== taskId),
    timeEntries: state.timeEntries.filter((entry) => entry.taskId !== taskId),
    timePauses: state.timePauses.filter((pause) => pause.taskId !== taskId),
    nonCompletionReports: state.nonCompletionReports.filter(
      (report) => report.taskId !== taskId,
    ),
    taskActivityEvents: state.taskActivityEvents.filter(
      (event) => event.taskId !== taskId,
    ),
    taskMessages: state.taskMessages.filter((message) => message.taskId !== taskId),
    taskThreadReads: state.taskThreadReads.filter((read) => read.taskId !== taskId),
    taskApprovalEvents: state.taskApprovalEvents.filter(
      (event) => event.taskId !== taskId,
    ),
    taskRoutingEvents: state.taskRoutingEvents.filter(
      (event) => event.taskId !== taskId,
    ),
  };
}

export function applyDeletedGoalReconciliation<
  T extends Pick<SupabaseDataSnapshot, "goals">,
>(state: T, goalId: string): T {
  return {
    ...state,
    goals: state.goals.filter((goal) => goal.id !== goalId),
  };
}

export function applyReadNotificationReconciliation<
  T extends Pick<SupabaseDataSnapshot, "notifications">,
>(state: T, notification: AppNotification): T {
  return {
    ...state,
    notifications: upsertById(state.notifications, notification),
  };
}

export function mergeSnapshotPreservingConfirmedNotificationReads(
  current: SupabaseDataSnapshot,
  incoming: SupabaseDataSnapshot,
): SupabaseDataSnapshot {
  if (current.currentUser.id !== incoming.currentUser.id) return incoming;

  const confirmedReadAt = new Map(
    current.notifications
      .filter((notification) => notification.readAt)
      .map((notification) => [notification.id, notification.readAt] as const),
  );
  let preservedReadState = false;
  const notifications = incoming.notifications.map((notification) => {
    if (notification.readAt) return notification;

    const readAt = confirmedReadAt.get(notification.id);
    if (!readAt) return notification;

    preservedReadState = true;
    return { ...notification, readAt };
  });

  return {
    ...incoming,
    notifications: preservedReadState ? notifications : incoming.notifications,
    // Full snapshots intentionally omit activity history. Keep only activity
    // that a targeted consumer has already loaded for this authenticated user.
    taskActivityEvents: current.taskActivityEvents,
  };
}

function sortedActivityEvents(events: TaskActivityEvent[]): TaskActivityEvent[] {
  return [...events].sort((a, b) => a.occurredAt.localeCompare(b.occurredAt));
}

export function replaceTaskActivityEventsForTasks<
  T extends Pick<SupabaseDataSnapshot, "taskActivityEvents">,
>(state: T, taskIds: readonly string[], events: TaskActivityEvent[]): T {
  const scopedTaskIds = new Set(taskIds);
  return {
    ...state,
    taskActivityEvents: sortedActivityEvents([
      ...state.taskActivityEvents.filter((event) => !scopedTaskIds.has(event.taskId)),
      ...events,
    ]),
  };
}

export function replaceTaskExecutionActivityEventsForTasks<
  T extends Pick<SupabaseDataSnapshot, "taskActivityEvents">,
>(state: T, taskIds: readonly string[], events: TaskActivityEvent[]): T {
  const scopedTaskIds = new Set(taskIds);
  const executionTypes = new Set(TASK_EXECUTION_ACTIVITY_EVENT_TYPES);
  return {
    ...state,
    taskActivityEvents: sortedActivityEvents([
      ...state.taskActivityEvents.filter(
        (event) =>
          !scopedTaskIds.has(event.taskId) || !executionTypes.has(event.eventType),
      ),
      ...events,
    ]),
  };
}

export function replaceRecentTaskReminderEventsForTasks<
  T extends Pick<SupabaseDataSnapshot, "taskActivityEvents">,
>(
  state: T,
  taskIds: readonly string[],
  since: string,
  events: TaskActivityEvent[],
): T {
  const scopedTaskIds = new Set(taskIds);
  return {
    ...state,
    taskActivityEvents: sortedActivityEvents([
      ...state.taskActivityEvents.filter(
        (event) =>
          !(
            scopedTaskIds.has(event.taskId) &&
            event.eventType === "reminder_sent" &&
            event.occurredAt >= since
          ),
      ),
      ...events,
    ]),
  };
}

/**
 * مزود الإنتاج. لا ينسخ بيانات Supabase إلى localStorage؛ الجلسة وحدها يديرها
 * عميل Supabase، بينما كل قراءة وكتابة تمر عبر RLS. العمليات المؤكدة تصالح
 * حالتها محليًا، وتبقى دورات Snapshot الدورية مسؤولة عن الاتساق اللاحق.
 */
export function SupabaseDataProvider({ children }: DataProviderProps) {
  const pathname = usePathname();
  const pathnameRef = useRef(pathname);
  pathnameRef.current = pathname;
  const fallbackSettings = useMemo<SystemSettings>(() => createSeedData().settings, []);
  const auth = useSupabaseAuth();
  const authUserRef = useRef(auth.user);
  const authUserId = auth.user?.id ?? null;
  const authUserRole = auth.user?.role ?? null;
  const [snapshot, setSnapshot] = useState<SupabaseDataSnapshot | null>(null);
  const [snapshotLoading, setSnapshotLoading] = useState(false);
  const [loadedUserId, setLoadedUserId] = useState<string | null>(null);
  const [operationError, setOperationError] = useState<string | null>(null);
  const [publicBranding, setPublicBranding] = useState<PublicBranding | null>(null);
  const [dashboardCore, setDashboardCore] = useState<DashboardCoreSnapshot | null>(null);
  const [dashboardCoreLoad, setDashboardCoreLoad] =
    useState<DashboardCoreLoadState>(EMPTY_DASHBOARD_CORE_LOAD_STATE);
  const [notificationLoad, setNotificationLoad] =
    useState<NotificationLoadState>(EMPTY_NOTIFICATION_LOAD_STATE);
  const notificationLoadRef = useRef<NotificationLoadState>(EMPTY_NOTIFICATION_LOAD_STATE);
  const loadSequence = useRef(0);
  const dashboardCoreSequence = useRef(0);
  const supervisorOperationalSequence = useRef(0);
  const supervisorCoreMetricSequence = useRef(0);
  const notificationLoadSequence = useRef(0);
  const notificationRealtimeGeneration = useRef(0);
  const legacySnapshotMetricSequence = useRef(0);

  useEffect(() => {
    authUserRef.current = auth.user;
  }, [auth.user]);

  const updateNotificationLoad = useCallback((
    updater:
      | NotificationLoadState
      | ((current: NotificationLoadState) => NotificationLoadState),
  ) => {
    const next = typeof updater === "function"
      ? updater(notificationLoadRef.current)
      : updater;
    notificationLoadRef.current = next;
    setNotificationLoad(next);
  }, []);

  const adapterResult = useMemo(() => {
    try {
      const client = getSupabaseBrowserClient();
      return {
        client: client as MirsadSupabaseClient | null,
        adapter: client
          ? createSupabaseDataAdapter(client as MirsadSupabaseClient)
          : null,
        error: null,
      };
    } catch (error) {
      return { client: null, adapter: null, error: errorMessage(error) };
    }
  }, []);
  const adapter = adapterResult.adapter;

  useEffect(() => {
    if (!adapter) return;
    let active = true;
    void adapter
      .getPublicBranding()
      .then((branding) => {
        if (active) setPublicBranding(branding);
      })
      // The login form must remain usable while an older database migration is
      // being upgraded; the local default is a safe fallback.
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [adapter]);

  const loadNotificationsForUser = useCallback(async (
    userId: string,
    options: { background?: boolean } = {},
  ): Promise<void> => {
    const sequence = ++notificationLoadSequence.current;
    updateNotificationLoad((current) =>
      options.background && current.userId === userId
        ? current
        : {
            status: "pending",
            userId,
            notifications: current.userId === userId ? current.notifications : [],
            error: null,
          },
    );

    if (!adapter) {
      if (sequence === notificationLoadSequence.current) {
        updateNotificationLoad({
          status: "error",
          userId,
          notifications: [],
          error: adapterResult.error ?? "إعداد الاتصال بقاعدة البيانات غير مكتمل",
        });
      }
      return;
    }

    try {
      const next = await adapter.loadNotifications();
      if (
        sequence !== notificationLoadSequence.current ||
        authUserRef.current?.id !== userId
      ) return;
      const scopedNotifications = next.filter(
        (notification) => notification.recipientId === userId,
      );
      updateNotificationLoad((current) =>
        applyNotificationLoadSuccess(current, userId, scopedNotifications),
      );
    } catch (error) {
      if (
        sequence !== notificationLoadSequence.current ||
        authUserRef.current?.id !== userId
      ) return;
      updateNotificationLoad((current) =>
        options.background && current.userId === userId && current.status === "ready"
          ? current
          : current.userId === userId
          ? { ...current, status: "error", error: errorMessage(error) }
          : current,
      );
    }
  }, [adapter, adapterResult.error, updateNotificationLoad]);

  const refreshSnapshot = useCallback(async (
    options: {
      background?: boolean;
      recordError?: boolean;
      trigger?: LegacySnapshotTrigger;
    } = {},
  ): Promise<SupabaseDataSnapshot> => {
    if (!adapter) {
      throw new DataProviderError(
        adapterResult.error ?? "إعداد الاتصال بقاعدة البيانات غير مكتمل",
      );
    }

    const sequence = ++loadSequence.current;
    const snapshotId = ++legacySnapshotMetricSequence.current;
    const trigger = options.trigger ?? "mutation";
    const activeRoute = pathnameRef.current;
    const startedAtMs = Date.now();
    const startedAt = new Date(startedAtMs).toISOString();
    let success = false;
    let errorCode: string | undefined;
    logLegacySnapshotMetric({
      event: "start",
      snapshotId,
      trigger,
      activeRoute,
      startedAt,
    });
    if (!options.background) setSnapshotLoading(true);
    try {
      const next = await adapter.loadSnapshot();
      if (sequence === loadSequence.current) {
        const notificationState = notificationLoadRef.current;
        const compatibleNext =
          notificationState.userId === next.currentUser.id
            ? {
                ...next,
                notifications: mergeNotificationsPreservingConfirmedReads(
                  notificationState.notifications,
                  next.notifications,
                ),
              }
            : next;
        if (authUserRef.current?.id === next.currentUser.id) {
          updateNotificationLoad((current) =>
            current.userId === next.currentUser.id
              ? {
                  ...current,
                  notifications: mergeNotificationsPreservingConfirmedReads(
                    current.notifications,
                    next.notifications,
                  ),
                }
              : current,
          );
        }
        setSnapshot((current) =>
          current
            ? mergeSnapshotPreservingConfirmedNotificationReads(current, compatibleNext)
            : compatibleNext,
        );
        setLoadedUserId(next.currentUser.id);
        setOperationError(null);
      }
      success = true;
      return next;
    } catch (error) {
      errorCode = safeErrorCode(error);
      if (sequence === loadSequence.current) {
        setLoadedUserId(auth.user?.id ?? null);
        if (!options.background || options.recordError) {
          setOperationError(errorMessage(error));
        }
      }
      throw error;
    } finally {
      if (sequence === loadSequence.current && !options.background) setSnapshotLoading(false);
      const finishedAtMs = Date.now();
      logLegacySnapshotMetric({
        event: "finish",
        snapshotId,
        trigger,
        activeRoute,
        startedAt,
        finishedAt: new Date(finishedAtMs).toISOString(),
        durationMs: Math.max(0, finishedAtMs - startedAtMs),
        success,
        ...(errorCode ? { errorCode } : {}),
      });
    }
  }, [adapter, adapterResult.error, auth.user?.id, updateNotificationLoad]);

  const loadDashboardSecondary = useCallback(async (
    core: DashboardCoreSnapshot,
    sequence: number,
  ): Promise<void> => {
    if (
      !adapter ||
      (core.role !== "management" && core.role !== "department_supervisor")
    ) return;
    const taskIds = core.tasks.map((task) => task.id);
    setDashboardCoreLoad((current) =>
      current.userId === core.currentUser.id && current.role === core.role
        ? {
            ...current,
            secondaryStatus: "pending",
            secondaryError: null,
          }
        : current,
    );
    try {
      const reports = await adapter.getTaskNonCompletionReports(taskIds);
      if (sequence !== dashboardCoreSequence.current) return;
      setDashboardCore((current) =>
        current?.currentUser.id === core.currentUser.id && current.role === core.role
          ? { ...current, nonCompletionReports: reports }
          : current,
      );
      setDashboardCoreLoad((current) =>
        current.userId === core.currentUser.id && current.role === core.role
          ? {
              ...current,
              secondaryStatus: "ready",
              secondaryError: null,
            }
          : current,
      );
    } catch (error) {
      if (sequence !== dashboardCoreSequence.current) return;
      setDashboardCoreLoad((current) =>
        current.userId === core.currentUser.id && current.role === core.role
          ? {
              ...current,
              secondaryStatus: "error",
              secondaryError: errorMessage(error),
            }
          : current,
      );
    }
  }, [adapter]);

  const loadDashboardCore = useCallback(async (user: User): Promise<void> => {
    if (!adapter) {
      setDashboardCore(null);
      setDashboardCoreLoad({
        status: "error",
        userId: user.id,
        role: isDashboardCoreRole(user.role) ? user.role : null,
        error: adapterResult.error ?? "إعداد الاتصال بقاعدة البيانات غير مكتمل",
        operationalStatus: "idle",
        operationalError: null,
        secondaryStatus: "idle",
        secondaryError: null,
      });
      return;
    }
    if (!isDashboardCoreRole(user.role)) return;

    const sequence = ++dashboardCoreSequence.current;
    const metricId = user.role === "department_supervisor"
      ? ++supervisorCoreMetricSequence.current
      : 0;
    const startedAt = performance.now();
    if (metricId) {
      logRuntimeDiagnostic("[supervisor-bootstrap]", {
        metricId,
        event: "start",
        durationMs: 0,
        success: true,
      });
    }
    setDashboardCore(null);
    setDashboardCoreLoad({
      status: "pending",
      userId: user.id,
      role: user.role,
      error: null,
      operationalStatus: "idle",
      operationalError: null,
      secondaryStatus: "idle",
      secondaryError: null,
    });
    try {
      const next = await adapter.loadDashboardCore(user.role, { currentUser: user });
      if (sequence !== dashboardCoreSequence.current) return;
      setDashboardCore(next);
      setDashboardCoreLoad({
        status: "ready",
        userId: user.id,
        role: user.role,
        error: null,
        operationalStatus:
          user.role === "department_supervisor" ? "idle" : "ready",
        operationalError: null,
        secondaryStatus:
          user.role === "management"
            ? "pending"
            : isOperationalDashboardCoreRole(user.role)
              ? "ready"
              : "idle",
        secondaryError: null,
      });
      setOperationError(null);
      if (user.role === "management") {
        void loadDashboardSecondary(next, sequence);
      }
      if (metricId) {
        logRuntimeDiagnostic("[supervisor-bootstrap]", {
          metricId,
          event: "finish",
          durationMs: Math.round(performance.now() - startedAt),
          rowCount: next.users.length + next.departments.length,
          success: true,
        });
      }
    } catch (error) {
      if (sequence !== dashboardCoreSequence.current) return;
      setDashboardCore(null);
      setDashboardCoreLoad({
        status: "error",
        userId: user.id,
        role: user.role,
        error: errorMessage(error),
        operationalStatus: "idle",
        operationalError: null,
        secondaryStatus: "idle",
        secondaryError: null,
      });
      if (metricId) {
        logRuntimeDiagnostic("[supervisor-bootstrap]", {
          metricId,
          event: "finish",
          durationMs: Math.round(performance.now() - startedAt),
          rowCount: 0,
          success: false,
          errorCode: safeErrorCode(error),
        });
      }
    }
  }, [adapter, adapterResult.error, loadDashboardSecondary]);

  const loadSupervisorOperationalData = useCallback(async (
    user: User,
  ): Promise<void> => {
    if (!adapter || user.role !== "department_supervisor") return;
    const sequence = ++supervisorOperationalSequence.current;
    const coreSequence = dashboardCoreSequence.current;
    const metricId = ++supervisorCoreMetricSequence.current;
    const startedAt = performance.now();
    logRuntimeDiagnostic("[supervisor-operational]", {
      metricId,
      event: "start",
      durationMs: 0,
      success: true,
    });
    setDashboardCoreLoad((current) =>
      current.status === "ready" &&
      current.userId === user.id &&
      current.role === user.role
        ? {
            ...current,
            operationalStatus: "pending",
            operationalError: null,
            secondaryStatus: "idle",
            secondaryError: null,
          }
        : current,
    );
    try {
      const next = await adapter.loadSupervisorOperationalDashboard({
        currentUser: user,
      });
      if (
        sequence !== supervisorOperationalSequence.current ||
        coreSequence !== dashboardCoreSequence.current ||
        authUserRef.current?.id !== user.id
      ) return;
      setDashboardCore(next);
      setDashboardCoreLoad((current) =>
        current.userId === user.id && current.role === user.role
          ? {
              ...current,
              operationalStatus: "ready",
              operationalError: null,
              secondaryStatus: "pending",
              secondaryError: null,
            }
          : current,
      );
      void loadDashboardSecondary(next, coreSequence);
      logRuntimeDiagnostic("[supervisor-operational]", {
        metricId,
        event: "finish",
        durationMs: Math.round(performance.now() - startedAt),
        rowCount: next.tasks.length + next.goals.length + next.users.length,
        success: true,
      });
    } catch (error) {
      if (
        sequence !== supervisorOperationalSequence.current ||
        coreSequence !== dashboardCoreSequence.current
      ) return;
      setDashboardCoreLoad((current) =>
        current.userId === user.id && current.role === user.role
          ? {
              ...current,
              operationalStatus: "error",
              operationalError: errorMessage(error),
              secondaryStatus: "idle",
              secondaryError: null,
            }
          : current,
      );
      logRuntimeDiagnostic("[supervisor-operational]", {
        metricId,
        event: "finish",
        durationMs: Math.round(performance.now() - startedAt),
        rowCount: 0,
        success: false,
        errorCode: safeErrorCode(error),
      });
    }
  }, [adapter, loadDashboardSecondary]);

  useEffect(() => {
    const authUser = authUserRef.current;
    if (!authUser || !isDashboardCoreRole(authUser.role)) {
      dashboardCoreSequence.current += 1;
      supervisorOperationalSequence.current += 1;
      queueMicrotask(() => {
        setDashboardCore(null);
        setDashboardCoreLoad(EMPTY_DASHBOARD_CORE_LOAD_STATE);
      });
      return;
    }

    const timer = window.setTimeout(() => {
      void loadDashboardCore(authUser);
    }, 0);
    return () => {
      window.clearTimeout(timer);
      dashboardCoreSequence.current += 1;
      supervisorOperationalSequence.current += 1;
    };
  }, [authUserId, authUserRole, loadDashboardCore]);

  useEffect(() => {
    const authUser = authUserRef.current;
    if (
      pathname !== "/department" ||
      authUser?.role !== "department_supervisor" ||
      dashboardCoreLoad.status !== "ready" ||
      dashboardCoreLoad.userId !== authUser.id ||
      dashboardCoreLoad.operationalStatus !== "idle"
    ) return;
    const timer = window.setTimeout(() => {
      void loadSupervisorOperationalData(authUser);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [
    authUserId,
    authUserRole,
    dashboardCoreLoad.operationalStatus,
    dashboardCoreLoad.status,
    dashboardCoreLoad.userId,
    loadSupervisorOperationalData,
    pathname,
  ]);

  const exactTargetedTaskListRoute = isExactTargetedTaskListRoute(pathname);
  const directTargetedTaskDetailRoute = isDirectTargetedTaskDetailRoute(pathname);
  const targetedNewTaskRoute = isTargetedNewTaskRoute(pathname);
  const targetedTaskEditRoute = isTargetedTaskEditRoute(pathname);
  const targetedGoalDetailRoute = isDirectTargetedGoalDetailRoute(pathname);
  const suppressLegacyTaskSnapshot =
    exactTargetedTaskListRoute ||
    directTargetedTaskDetailRoute ||
    targetedNewTaskRoute ||
    targetedTaskEditRoute ||
    targetedGoalDetailRoute;

  useEffect(() => {
    const authUser = authUserRef.current;
    if (
      !authUser ||
      !isDashboardCoreRole(authUser.role) ||
      dashboardCoreLoad.status !== "ready" ||
      dashboardCoreLoad.userId !== authUser.id ||
      (authUser.role === "department_supervisor" && pathname === "/department") ||
      suppressLegacyTaskSnapshot
    ) return;

    const timer = window.setTimeout(() => {
      void refreshSnapshot({
        background: true,
        recordError: true,
        trigger: "initial",
      }).catch(() => undefined);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [
    authUserId,
    authUserRole,
    dashboardCoreLoad.status,
    dashboardCoreLoad.userId,
    pathname,
    suppressLegacyTaskSnapshot,
    refreshSnapshot,
  ]);

  useEffect(() => {
    if (!authUserId) {
      notificationLoadSequence.current += 1;
      queueMicrotask(() => updateNotificationLoad(EMPTY_NOTIFICATION_LOAD_STATE));
      return;
    }

    const timer = window.setTimeout(() => {
      void loadNotificationsForUser(authUserId);
    }, 0);
    return () => {
      window.clearTimeout(timer);
      notificationLoadSequence.current += 1;
    };
  }, [authUserId, loadNotificationsForUser, updateNotificationLoad]);

  useEffect(() => {
    const user = authUserRef.current;
    const client = adapterResult.client;
    const generation = ++notificationRealtimeGeneration.current;
    if (!client || !user?.isActive || user.id !== authUserId) return;

    const userId = user.id;
    let active = true;
    let subscribedOnce = false;
    let connectionInterrupted = false;
    let catchUpInFlight = false;
    let catchUpQueued = false;

    const isCurrentSubscription = () =>
      active &&
      generation === notificationRealtimeGeneration.current &&
      authUserRef.current?.id === userId;

    const requestCatchUp = () => {
      if (!isCurrentSubscription()) return;
      if (catchUpInFlight) {
        catchUpQueued = true;
        return;
      }
      catchUpInFlight = true;
      void loadNotificationsForUser(userId, { background: true }).finally(() => {
        catchUpInFlight = false;
        if (!isCurrentSubscription() || !catchUpQueued) return;
        catchUpQueued = false;
        requestCatchUp();
      });
    };

    const subscription = subscribeToNotificationInserts({
      client,
      userId,
      onInsert: (notification) => {
        if (!isCurrentSubscription() || notification.recipientId !== userId) return;
        updateNotificationLoad((current) =>
          applyRealtimeNotificationInsert(current, userId, notification),
        );
      },
      onStatus: (status) => {
        if (!isCurrentSubscription()) return;
        if (status === "SUBSCRIBED") {
          if (!subscribedOnce || connectionInterrupted) requestCatchUp();
          subscribedOnce = true;
          connectionInterrupted = false;
          return;
        }
        if (
          status === "TIMED_OUT" ||
          status === "CLOSED" ||
          status === "CHANNEL_ERROR"
        ) {
          connectionInterrupted = subscribedOnce;
        }
      },
    });

    return () => {
      active = false;
      notificationRealtimeGeneration.current += 1;
      void subscription.unsubscribe();
    };
  }, [adapterResult.client, authUserId, loadNotificationsForUser, updateNotificationLoad]);

  useEffect(() => {
    const authUser = authUserRef.current;
    if (!authUser) {
      loadSequence.current += 1;
      queueMicrotask(() => {
        setSnapshot(null);
        setLoadedUserId(null);
        setSnapshotLoading(false);
      });
      return;
    }

    if (
      isDashboardCoreRole(authUser.role) ||
      !shouldRunLegacySnapshot(pathname, "initial")
    ) return;

    const timer = window.setTimeout(() => {
      void refreshSnapshot({ trigger: "initial" }).catch(() => undefined);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [authUserId, authUserRole, pathname, refreshSnapshot]);

  const currentSnapshot = useMemo(
    () => auth.user && snapshot?.currentUser.id === auth.user.id ? snapshot : null,
    [auth.user, snapshot],
  );

  const currentDashboardCore = useMemo(
    () =>
      auth.user &&
      dashboardCore?.currentUser.id === auth.user.id &&
      dashboardCore.role === auth.user.role
        ? dashboardCore
        : null,
    [auth.user, dashboardCore],
  );

  const currentUser = useMemo(() => {
    if (!auth.user) return null;
    return (
      currentSnapshot?.currentUser ??
      currentSnapshot?.users.find((user) => user.id === auth.user?.id && user.isActive) ??
      auth.user
    );
  }, [auth.user, currentSnapshot]);

  const currentNotificationLoad =
    currentUser && notificationLoad.userId === currentUser.id
      ? notificationLoad
      : EMPTY_NOTIFICATION_LOAD_STATE;

  useEffect(() => {
    if (
      !auth.user ||
      !currentUser ||
      loadedUserId !== auth.user.id ||
      suppressLegacyTaskSnapshot
    ) return;

    const refreshInBackground = () => {
      if (document.visibilityState !== "visible") return;
      void refreshSnapshot({ background: true, trigger: "poll" }).catch(() => undefined);
    };
    const refreshSnapshotOnFocus = () => {
      if (document.visibilityState !== "visible") return;
      void refreshSnapshot({ background: true, trigger: "focus" }).catch(() => undefined);
    };
    const interval = window.setInterval(refreshInBackground, 30_000);
    window.addEventListener("focus", refreshSnapshotOnFocus);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("focus", refreshSnapshotOnFocus);
    };
  }, [
    auth.user,
    currentUser,
    suppressLegacyTaskSnapshot,
    loadedUserId,
    refreshSnapshot,
  ]);

  useEffect(() => {
    if (!auth.user || !currentUser) return;
    const focusUserId = auth.user.id;
    const catchUpOnFocus = () => {
      if (document.visibilityState !== "visible") return;
      void loadNotificationsForUser(focusUserId, { background: true });
    };
    window.addEventListener("focus", catchUpOnFocus);
    return () => {
      window.removeEventListener("focus", catchUpOnFocus);
    };
  }, [auth.user, currentUser, loadNotificationsForUser]);

  const source: DataStore = currentSnapshot
    ? currentDashboardCore?.taskActivityEvents.length
      ? replaceTaskActivityEventsForTasks(
          currentSnapshot,
          currentDashboardCore.taskActivityEvents.map((event) => event.taskId),
          currentDashboardCore.taskActivityEvents,
        )
      : currentSnapshot
    : createCoreCompatibleStore(
        currentDashboardCore,
        fallbackSettings,
        publicBranding,
      );
  const activeSupportSession = currentUser?.role === "super_admin"
    ? source.supportAccessSessions
        .filter(
          (session) =>
            currentUser.supportAccessActive &&
            session.superAdminId === currentUser.id &&
            session.endedAt === null,
        )
        .sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0] ?? null
    : null;

  const currentUserCanApproveGoals = canApproveGoals(currentUser, source.settings);
  const allGoals = filterAccessibleGoalsWithApproval(currentUser, source.goals, source.settings).filter(
    (goal) => goal.deletedAt === null,
  );
  const allTasks = filterAccessibleTasks(currentUser, source.tasks).filter(
    (task) => task.deletedAt === null,
  );
  const assignedTaskDepartmentIds = new Set(
    currentUser?.role === "department_supervisor"
      ? allTasks
          .filter((task) => task.assigneeIds.includes(currentUser.id))
          .map((task) => task.departmentId)
      : [],
  );
  const allDepartments = (
    currentUserCanApproveGoals
      ? source.departments
      : currentUser?.role === "department_supervisor"
      ? source.departments.filter(
          (department) =>
            department.isActive ||
            department.id === currentUser.departmentId ||
            assignedTaskDepartmentIds.has(department.id),
        )
      : filterAccessibleDepartments(currentUser, source.departments)
  ).sort((a, b) => a.displayOrder - b.displayOrder);
  const accessibleTaskIds = new Set(allTasks.map((task) => task.id));
  const canReadAllTaskExecution = (taskId: string) => {
    if (!currentUser) return false;
    if (
      (currentUser.role === "super_admin" && currentUser.supportAccessActive) ||
      currentUser.role === "management"
    ) return true;
    const task = allTasks.find((candidate) => candidate.id === taskId);
    return Boolean(
      currentUser.role === "department_supervisor" &&
        (task?.departmentId === currentUser.departmentId ||
          task?.requestingDepartmentId === currentUser.departmentId),
    );
  };
  const timeEntries = source.timeEntries.filter(
    (entry) =>
      accessibleTaskIds.has(entry.taskId) &&
      (canReadAllTaskExecution(entry.taskId) || entry.profileId === currentUser?.id),
  );
  const timePauses = source.timePauses.filter(
    (pause) =>
      accessibleTaskIds.has(pause.taskId) &&
      (canReadAllTaskExecution(pause.taskId) || pause.profileId === currentUser?.id),
  );
  const nonCompletionReports = source.nonCompletionReports.filter(
    (report) =>
      accessibleTaskIds.has(report.taskId) &&
      (canReadAllTaskExecution(report.taskId) || report.profileId === currentUser?.id),
  );
  const taskActivityEvents = source.taskActivityEvents.filter(
    (event) =>
      accessibleTaskIds.has(event.taskId) &&
      (canReadAllTaskExecution(event.taskId) ||
        event.actorId === currentUser?.id ||
        event.subjectProfileId === currentUser?.id ||
        event.eventType === "reopened" ||
        (event.actorId === null &&
          ["completed", "not_completed"].includes(event.eventType))),
  );
  const taskMessages = source.taskMessages.filter((message) =>
    accessibleTaskIds.has(message.taskId),
  );
  const taskThreadReads = source.taskThreadReads.filter(
    (read) => read.profileId === currentUser?.id && accessibleTaskIds.has(read.taskId),
  );
  const taskApprovalEvents = source.taskApprovalEvents.filter((event) =>
    accessibleTaskIds.has(event.taskId),
  );
  const taskRoutingEvents = source.taskRoutingEvents.filter((event) =>
    accessibleTaskIds.has(event.taskId),
  );
  const accessibleGoalIds = new Set(allGoals.map((goal) => goal.id));
  const goalApprovalEvents = source.goalApprovalEvents.filter((event) =>
    accessibleGoalIds.has(event.goalId),
  );
  const notificationSource = currentNotificationLoad.status === "ready"
    ? currentNotificationLoad.notifications
    : source.notifications;
  const notifications = notificationSource
    .filter((notification) => notification.recipientId === currentUser?.id)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const unreadNotificationCount = notifications.filter((notification) => !notification.readAt).length;
  const relatedTaskUserIds = getTaskRelatedUserIds(allTasks);
  const relatedGoalApprovalUserIds = new Set([
    ...goalApprovalEvents.map((event) => event.actorId),
    ...notifications.flatMap((notification) => notification.actorId ? [notification.actorId] : []),
  ]);
  const allUsers = currentUserCanApproveGoals
    ? source.users
    : currentUser?.role === "employee"
      ? source.users.filter(
          (user) => user.id === currentUser.id || relatedTaskUserIds.has(user.id) || relatedGoalApprovalUserIds.has(user.id),
        )
      : currentUser?.role === "department_supervisor"
        ? source.users.filter((user) =>
            relatedTaskUserIds.has(user.id) ||
            relatedGoalApprovalUserIds.has(user.id) ||
            filterAccessibleUsers(
              currentUser,
              [user],
              source.settings.supervisorAssigneeVisibility,
            ).length > 0,
          )
        : filterAccessibleUsers(
            currentUser,
            source.users,
            source.settings.supervisorAssigneeVisibility,
          );
  const users = allUsers;
  const departments = allDepartments;
  const goals = allGoals.filter((goal) => !goal.archivedAt && goal.status !== "archived");
  const tasks = allTasks.filter(
    (task) =>
      task.approvalStatus === "approved" &&
      ["not_required", "routed_external"].includes(task.routingStatus) &&
      !task.archivedAt,
  );
  const archivedGoals = allGoals.filter(
    (goal) => Boolean(goal.archivedAt) || goal.status === "archived",
  );
  const archivedTasks = allTasks.filter((task) => Boolean(task.archivedAt));

  function requireActor(): User {
    if (!currentUser?.isActive) throw new AuthorizationError("يرجى تسجيل الدخول أولًا");
    return currentUser;
  }

  function requireAdapter() {
    if (!adapter) {
      throw new DataProviderError(
        adapterResult.error ?? "إعداد الاتصال بقاعدة البيانات غير مكتمل",
      );
    }
    return adapter;
  }

  async function mutate<T>(operation: () => Promise<T>): Promise<T> {
    try {
      setOperationError(null);
      const result = await operation();
      await refreshSnapshot();
      return result;
    } catch (error) {
      setOperationError(errorMessage(error));
      throw error;
    }
  }

  function reconcileTaskMutation(task: Task): void {
    setSnapshot((current) =>
      current ? applyTaskMutationReconciliation(current, task) : current,
    );
    setDashboardCore((current) =>
      current ? applyTaskMutationReconciliation(current, task) : current,
    );
  }

  function reconcileGoalMutation(goal: Goal): void {
    setSnapshot((current) =>
      current ? applyGoalMutationReconciliation(current, goal) : current,
    );
    setDashboardCore((current) =>
      current ? applyGoalMutationReconciliation(current, goal) : current,
    );
  }

  function reconcileTaskTimerMutation(
    task: Task,
    entry: DataStore["timeEntries"][number],
  ): void {
    setSnapshot((current) =>
      current
        ? applyTaskTimerMutationReconciliation(current, task, entry)
        : current,
    );
    setDashboardCore((current) =>
      current
        ? applyTaskTimerMutationReconciliation(current, task, entry)
        : current,
    );
  }

  async function mutateWithLocalReconciliation<T>(
    operation: () => Promise<T>,
    reconcile: (result: T) => void,
  ): Promise<T> {
    setOperationError(null);
    try {
      return await executeConfirmedMutation(operation, reconcile);
    } catch (error) {
      setOperationError(errorMessage(error));
      throw error;
    }
  }

  function assertGoalLimit(
    candidate: Pick<Goal, "departmentId" | "type" | "year" | "quarter" | "month" | "weekNumber">,
    excludeId?: string,
  ): void {
    const count = source.goals.filter(
      (goal) =>
        goal.id !== excludeId &&
        goal.deletedAt === null &&
        goal.status !== "cancelled" &&
        !["draft", "rejected"].includes(goal.approvalStatus) &&
        goal.departmentId === candidate.departmentId &&
        goal.type === candidate.type &&
        periodKey(goal) === periodKey(candidate),
    ).length;
    if (count >= source.settings.goalLimitPerPeriod) {
      throw new GoalLimitError(source.settings.goalLimitPerPeriod);
    }
  }

  async function login(
    credentialsOrEmail: LoginCredentials | string,
    password?: string,
  ): Promise<LoginResult | false> {
    setOperationError(null);
    const credentials =
      typeof credentialsOrEmail === "string"
        ? { email: credentialsOrEmail, password: password ?? "" }
        : credentialsOrEmail;
    try {
      const result = await auth.signInWithPassword(credentials.email, credentials.password);
      return { user: result.user };
    } catch (error) {
      setOperationError(errorMessage(error));
      throw error;
    }
  }

  async function loginAsDemo(): Promise<LoginResult> {
    throw new ValidationError("الحسابات التجريبية غير متاحة في وضع Supabase");
  }

  async function logout(): Promise<void> {
    dashboardCoreSequence.current += 1;
    supervisorOperationalSequence.current += 1;
    notificationLoadSequence.current += 1;
    setDashboardCore(null);
    setDashboardCoreLoad(EMPTY_DASHBOARD_CORE_LOAD_STATE);
    updateNotificationLoad(EMPTY_NOTIFICATION_LOAD_STATE);
    try {
      await auth.signOut();
    } finally {
      loadSequence.current += 1;
      setSnapshot(null);
      setLoadedUserId(null);
      setOperationError(null);
    }
  }

  function getGoalById(id: string) {
    return allGoals.find((goal) => goal.id === id);
  }

  function getTaskById(id: string) {
    return allTasks.find((task) => task.id === id);
  }

  async function loadTaskActivityEvents(taskId: string): Promise<TaskActivityEvent[]> {
    const events = await requireAdapter().getTaskActivityEvents(taskId);
    setSnapshot((current) =>
      current
        ? replaceTaskActivityEventsForTasks(current, [taskId], events)
        : current,
    );
    return events;
  }

  async function loadTaskExecutionActivityEvents(
    taskIds: readonly string[],
  ): Promise<TaskActivityEvent[]> {
    const scopedTaskIds = [...new Set(taskIds.filter(Boolean))];
    if (scopedTaskIds.length === 0) return [];
    const dataAdapter = requireAdapter();
    const [events, entries, pauses] = await Promise.all([
      dataAdapter.getTaskExecutionActivityEvents(scopedTaskIds),
      dataAdapter.getTaskExecutionTimeEntries(scopedTaskIds),
      dataAdapter.getTaskExecutionTimePauses(scopedTaskIds),
    ]);
    setDashboardCore((current) =>
      current && isOperationalDashboardCoreRole(current.role)
        ? {
            ...replaceTaskExecutionActivityEventsForTasks(
              current,
              scopedTaskIds,
              events,
            ),
            timeEntries: replaceTaskScopedItems(
              current.timeEntries,
              scopedTaskIds,
              entries,
            ),
            timePauses: replaceTaskScopedItems(
              current.timePauses,
              scopedTaskIds,
              pauses,
            ),
          }
        : current,
    );
    setSnapshot((current) =>
      current
        ? {
            ...replaceTaskExecutionActivityEventsForTasks(
              current,
              scopedTaskIds,
              events,
            ),
            timeEntries: replaceTaskScopedItems(
              current.timeEntries,
              scopedTaskIds,
              entries,
            ),
            timePauses: replaceTaskScopedItems(
              current.timePauses,
              scopedTaskIds,
              pauses,
            ),
          }
        : current,
    );
    return events;
  }

  async function loadRecentTaskReminderEvents(
    taskIds: readonly string[],
  ): Promise<TaskActivityEvent[]> {
    const scopedTaskIds = [...new Set(taskIds.filter(Boolean))];
    if (scopedTaskIds.length === 0) return [];
    const since = new Date(Date.now() - TASK_REMINDER_COOLDOWN_MS).toISOString();
    const events = await requireAdapter().getRecentTaskReminderEvents(
      scopedTaskIds,
      since,
    );
    setDashboardCore((current) =>
      current
        ? replaceRecentTaskReminderEventsForTasks(
            current,
            scopedTaskIds,
            since,
            events,
          )
        : current,
    );
    setSnapshot((current) =>
      current
        ? replaceRecentTaskReminderEventsForTasks(
            current,
            scopedTaskIds,
            since,
            events,
          )
        : current,
    );
    return events;
  }

  async function mutateWithTargetedTaskActivity<T>(
    taskId: string,
    operation: () => Promise<T>,
    reconcile: (result: T) => void,
  ): Promise<T> {
    const result = await mutateWithLocalReconciliation(operation, reconcile);
    // Activity reconciliation is deliberately detached from mutation success.
    // A local timeline failure must never turn a successful database mutation
    // into a false operation error for the user.
    void loadTaskActivityEvents(taskId).catch(() => undefined);
    return result;
  }

  function getUserById(id: string) {
    return allUsers.find((user) => user.id === id);
  }

  function getDepartmentById(id: string) {
    return allDepartments.find((department) => department.id === id);
  }

  function getUsersForDepartment(departmentId: string): User[] {
    const actor = requireActor();
    if (
      actor.role === "department_supervisor" &&
      !actor.departmentIds.includes(departmentId)
    ) {
      throw new AuthorizationError();
    }
    return allUsers.filter(
      (user) => user.departmentIds.includes(departmentId) && user.isActive,
    );
  }

  function getAssignableUsers(
    departmentId: string,
    existingAssigneeIds: readonly string[] = [],
  ): User[] {
    const actor = requireActor();
    return getAssignableTaskUsers(
      actor,
      allUsers,
      departmentId,
      source.settings.supervisorAssigneeVisibility,
      existingAssigneeIds,
    );
  }

  function getGoalMetrics(goalId: string) {
    const actor = requireActor();
    const goal = allGoals.find((candidate) => candidate.id === goalId);
    if (!goal || !canViewGoalWithApproval(actor, goal, source.settings)) throw new DataProviderError("الهدف غير موجود");
    return calculateGoalMetrics(goal, allTasks);
  }

  function getDashboardMetrics(filters: DataFilters = {}) {
    return calculateDashboardMetrics(
      applyGoalFilters(allGoals, filters),
      applyTaskFilters(allTasks, filters),
    );
  }

  async function listDeletionAuditLogs(
    input: ListDeletionAuditLogsInput,
  ): Promise<DeletionAuditLogPage> {
    const actor = requireActor();
    if (!canViewDeletionAuditLogs(actor)) throw new AuthorizationError();
    return requireAdapter().listDeletionAuditLogs(input);
  }

  function getDepartmentPerformance(filters: DataFilters = {}) {
    return calculateDepartmentPerformance(
      departments.filter((department) => department.isActive),
      applyGoalFilters(allGoals, filters),
      applyTaskFilters(allTasks, filters),
    );
  }

  function getAssigneePerformance(filters: DataFilters = {}) {
    if (currentUser?.role === "hr") {
      return currentSnapshot?.hrPerformance ?? currentDashboardCore?.hrPerformance ?? [];
    }
    return calculateAssigneePerformance(users, applyTaskFilters(allTasks, filters));
  }

  async function startSupportAccess(reason: string, durationMinutes = 60) {
    const actor = requireActor();
    if (actor.role !== "super_admin") throw new AuthorizationError("وضع الدعم متاح لمدير المنصة فقط");
    const normalizedReason = reason.trim();
    if (normalizedReason.length < 10) throw new ValidationError("اكتب سببًا واضحًا لا يقل عن 10 أحرف");
    if (durationMinutes < 15 || durationMinutes > 120) throw new ValidationError("مدة الدعم يجب أن تكون بين 15 و120 دقيقة");
    return mutate(() => requireAdapter().startSupportAccess(normalizedReason, durationMinutes));
  }

  async function endSupportAccess() {
    const actor = requireActor();
    if (actor.role !== "super_admin") throw new AuthorizationError("وضع الدعم متاح لمدير المنصة فقط");
    return mutate(() => requireAdapter().endSupportAccess());
  }

  async function createGoal(input: CreateGoalInput): Promise<Goal> {
    const actor = requireActor();
    if (!canCreateGoalInDepartment(actor, input.departmentId)) throw new AuthorizationError();
    if (!source.settings.goalApprovalEnabled) {
      assertGoalLimit({ departmentId: input.departmentId, ...normalizedGoalPeriod(input) });
    }
    return mutate(() => requireAdapter().createGoal(input));
  }

  async function updateGoal(id: string, input: UpdateGoalInput): Promise<Goal> {
    const actor = requireActor();
    const existing = allGoals.find((goal) => goal.id === id);
    if (!existing || !canEditGoal(actor, existing)) throw new AuthorizationError();
    const merged = { ...existing, ...input };
    assertGoalLimit(
      {
        departmentId: merged.departmentId,
        ...normalizedGoalPeriod({
          type: merged.type,
          year: merged.year,
          startDate: merged.startDate,
          quarter: merged.quarter,
          month: merged.month,
          weekNumber: merged.weekNumber,
        }),
      },
      id,
    );
    return mutate(() => requireAdapter().updateGoal(id, input));
  }

  async function deletePendingGoal(input: DeletePendingGoalInput): Promise<void> {
    const actor = requireActor();
    const existing = allGoals.find((goal) => goal.id === input.goalId) ??
      await requireAdapter().getGoal(input.goalId);
    if (!existing || !canDeletePendingGoal(actor, existing)) {
      throw new AuthorizationError("ليس لديك صلاحية حذف هذا الهدف.");
    }

    try {
      setOperationError(null);
      await requireAdapter().deletePendingGoal(input);
      setSnapshot((current) =>
        current ? applyDeletedGoalReconciliation(current, input.goalId) : current,
      );
      setDashboardCore((current) =>
        current ? applyDeletedGoalReconciliation(current, input.goalId) : current,
      );
      void loadNotificationsForUser(actor.id);
    } catch (error) {
      setOperationError(errorMessage(error));
      throw error;
    }
  }

  async function archiveGoal(id: string): Promise<Goal> {
    const actor = requireActor();
    const existing = allGoals.find((goal) => goal.id === id) ??
      await requireAdapter().getGoal(id);
    if (!existing || !canEditGoal(actor, existing)) throw new AuthorizationError();
    return mutateWithLocalReconciliation(
      () => requireAdapter().archiveGoal(id),
      reconcileGoalMutation,
    );
  }

  async function restoreGoal(id: string): Promise<Goal> {
    const actor = requireActor();
    if (!canEditArchivedData(actor)) throw new AuthorizationError();
    if (!archivedGoals.some((goal) => goal.id === id)) {
      throw new DataProviderError("الهدف المؤرشف غير موجود");
    }
    return mutate(() => requireAdapter().restoreGoal(id));
  }

  async function cancelGoal(id: string): Promise<Goal> {
    const actor = requireActor();
    const existing = allGoals.find((goal) => goal.id === id);
    if (!existing || !canEditGoal(actor, existing)) throw new AuthorizationError();
    return mutate(() => requireAdapter().cancelGoal(id));
  }

  async function submitGoalForApproval(id: string): Promise<Goal> {
    const actor = requireActor();
    const existing = allGoals.find((goal) => goal.id === id) ??
      await requireAdapter().getGoal(id);
    if (!existing || !canEditGoal(actor, existing)) throw new AuthorizationError();
    return mutateWithLocalReconciliation(
      () => requireAdapter().submitGoalForApproval(id),
      reconcileGoalMutation,
    );
  }

  async function withdrawGoalApproval(id: string): Promise<Goal> {
    const actor = requireActor();
    const existing = allGoals.find((goal) => goal.id === id) ??
      await requireAdapter().getGoal(id);
    if (!existing || existing.approvalStatus !== "pending") throw new AuthorizationError();
    if (actor.role !== "super_admin" && existing.createdBy !== actor.id) throw new AuthorizationError();
    return mutateWithLocalReconciliation(
      () => requireAdapter().withdrawGoalApproval(id),
      reconcileGoalMutation,
    );
  }

  async function reviewGoalApproval(
    id: string,
    decision: Extract<GoalApprovalStatus, "approved" | "changes_requested" | "rejected">,
    note = "",
  ): Promise<Goal> {
    const actor = requireActor();
    if (!canApproveGoals(actor, source.settings)) throw new AuthorizationError();
    return mutateWithLocalReconciliation(
      () => requireAdapter().reviewGoalApproval(id, decision, note),
      reconcileGoalMutation,
    );
  }

  async function markNotificationRead(id: string) {
    const actor = requireActor();
    const notification = notifications.find((item) => item.id === id);
    if (!notification || notification.recipientId !== actor.id) throw new AuthorizationError();
    if (notification.readAt) return notification;
    try {
      setOperationError(null);
      const updatedNotification = await requireAdapter().markNotificationRead(id);
      updateNotificationLoad((current) =>
        applyReadNotificationLoadReconciliation(current, actor.id, updatedNotification),
      );
      setSnapshot((current) =>
        current
          ? applyReadNotificationReconciliation(current, updatedNotification)
          : current,
      );
      return updatedNotification;
    } catch (error) {
      setOperationError(errorMessage(error));
      throw error;
    }
  }

  async function markAllNotificationsRead(): Promise<void> {
    const actor = requireActor();
    try {
      setOperationError(null);
      const updatedNotifications = await requireAdapter().markAllNotificationsRead();
      updateNotificationLoad((current) =>
        current.userId === actor.id
          ? {
              ...current,
              notifications: mergeNotificationsPreservingConfirmedReads(
                current.notifications,
                updatedNotifications,
              ),
              error: null,
            }
          : current,
      );
    } catch (error) {
      setOperationError(errorMessage(error));
      throw error;
    }
  }

  async function createTaskMessage(
    taskId: string,
    body: string,
    mentionedUserIds: string[] = [],
  ) {
    try {
      const actor = requireActor();
      setOperationError(null);
      const message = await requireAdapter().createTaskMessage(
        taskId,
        body,
        mentionedUserIds,
      );
      setSnapshot((current) =>
        current ? applyCreatedTaskMessage(current, message, actor.id) : current,
      );
      return message;
    } catch (error) {
      setOperationError(errorMessage(error));
      throw error;
    }
  }

  async function markTaskThreadRead(taskId: string) {
    try {
      setOperationError(null);
      const read = await requireAdapter().markTaskThreadRead(taskId);
      setSnapshot((current) => current ? {
        ...current,
        taskThreadReads: [
          ...current.taskThreadReads.filter(
            (item) => !(item.taskId === read.taskId && item.profileId === read.profileId),
          ),
          read,
        ],
      } : current);
      return read;
    } catch (error) {
      setOperationError(errorMessage(error));
      throw error;
    }
  }

  async function createTask(input: CreateTaskInput, targetedParent?: Task) {
    const actor = requireActor();
    const parent = input.parentTaskId
      ? resolveTaskActionTarget(input.parentTaskId, allTasks, targetedParent)
      : null;
    const canCreateDetail = Boolean(
      parent &&
        actor.role === "department_supervisor" &&
        parent.responsibleSupervisorId === actor.id &&
        actor.departmentId === parent.executingDepartmentId &&
        input.departmentId === actor.departmentId,
    );
    if (!canCreateDetail && !canCreateTaskInDepartment(actor, input.departmentId)) {
      throw new AuthorizationError();
    }
    try {
      setOperationError(null);
      const dataAdapter = requireAdapter();
      const createdTask = await dataAdapter.createTask(input);
      const [relatedGoal, parentTask] = await Promise.all([
        createdTask.goalId
          ? dataAdapter.getGoal(createdTask.goalId).catch(() => null)
          : Promise.resolve(null),
        createdTask.parentTaskId
          ? dataAdapter.getTask(createdTask.parentTaskId).catch(() => null)
          : Promise.resolve(null),
      ]);
      setSnapshot((current) =>
        current
          ? applyCreatedTaskReconciliation(
              current,
              createdTask,
              relatedGoal,
              parentTask,
            )
          : current,
      );
      return createdTask;
    } catch (error) {
      setOperationError(errorMessage(error));
      throw error;
    }
  }

  async function updateTask(id: string, input: UpdateTaskInput, targetedTask?: Task) {
    const actor = requireActor();
    const existing = resolveTaskActionTarget(id, allTasks, targetedTask);
    if (!existing || !canEditTask(actor, existing)) throw new AuthorizationError();
    return mutateWithTargetedTaskActivity(
      id,
      () => requireAdapter().updateTask(id, input),
      reconcileTaskMutation,
    );
  }

  async function deletePendingTask(
    input: DeletePendingTaskInput,
    targetedTask?: TaskListItem,
  ): Promise<void> {
    const actor = requireActor();
    const existing = resolveTaskActionTarget(
      input.taskId,
      allTasks,
      targetedTask,
    );
    if (!existing || !canDeletePendingTask(actor, existing)) {
      throw new AuthorizationError("ليس لديك صلاحية حذف هذه المهمة.");
    }

    try {
      setOperationError(null);
      await requireAdapter().deletePendingTask(input);
      setSnapshot((current) =>
        current ? applyDeletedTaskReconciliation(current, input.taskId) : current,
      );
      setDashboardCore((current) => current ? {
        ...current,
        tasks: current.tasks.filter((task) => task.id !== input.taskId),
        timeEntries: current.timeEntries.filter((entry) => entry.taskId !== input.taskId),
        timePauses: current.timePauses.filter((pause) => pause.taskId !== input.taskId),
        nonCompletionReports: current.nonCompletionReports.filter(
          (report) => report.taskId !== input.taskId,
        ),
        taskActivityEvents: current.taskActivityEvents.filter(
          (event) => event.taskId !== input.taskId,
        ),
      } : current);
      void loadNotificationsForUser(actor.id);
    } catch (error) {
      setOperationError(errorMessage(error));
      throw error;
    }
  }

  async function archiveTask(id: string, targetedTask?: TaskListItem) {
    const actor = requireActor();
    const usesTargetedTask = targetedTask?.id === id;
    const existing = resolveTaskActionTarget(
      id,
      allTasks,
      targetedTask,
    );
    if (!existing || !canEditTask(actor, existing)) throw new AuthorizationError();
    if (usesTargetedTask) {
      return mutateWithLocalReconciliation(
        () => requireAdapter().archiveTask(id),
        reconcileTaskMutation,
      );
    }
    return mutate(() => requireAdapter().archiveTask(id));
  }

  async function restoreTask(id: string) {
    const actor = requireActor();
    if (!canEditArchivedData(actor)) throw new AuthorizationError();
    if (!archivedTasks.some((task) => task.id === id)) {
      throw new DataProviderError("المهمة المؤرشفة غير موجودة");
    }
    return mutate(() => requireAdapter().restoreTask(id));
  }

  async function cancelTask(id: string) {
    const actor = requireActor();
    const existing = allTasks.find((task) => task.id === id);
    if (!existing || !canEditTask(actor, existing)) throw new AuthorizationError();
    return mutate(() => requireAdapter().cancelTask(id));
  }

  async function setTaskStatus(id: string, status: TaskStatus, targetedTask?: Task) {
    const actor = requireActor();
    const existing = resolveTaskActionTarget(id, allTasks, targetedTask);
    if (!existing || existing.approvalStatus !== "approved") throw new AuthorizationError();
    const assignedExecutor = isTaskExecutor(actor) && existing.assigneeIds.includes(actor.id);
    if (assignedExecutor) {
      if (!canTaskExecutorUpdateStatus(actor, existing, status)) {
        throw new AuthorizationError();
      }
      return mutateWithTargetedTaskActivity(id, () =>
        requireAdapter().setEmployeeTaskStatus(id, status),
        (task) => reconcileTaskMutation({ ...task, assigneeIds: existing.assigneeIds }),
      );
    }
    if (!canEditTask(actor, existing)) throw new AuthorizationError();
    return mutateWithTargetedTaskActivity(id, () =>
      requireAdapter().setTaskStatus(id, status),
      reconcileTaskMutation,
    );
  }

  async function toggleTaskCompletion(id: string, targetedTask?: TaskListItem) {
    const actor = requireActor();
    const existing = resolveTaskActionTarget(
      id,
      allTasks,
      targetedTask,
    );
    if (!existing || !canEditTask(actor, existing)) throw new AuthorizationError();
    return mutateWithTargetedTaskActivity(id, () =>
      requireAdapter().toggleTaskCompletion(id),
      reconcileTaskMutation,
    );
  }

  async function startTaskTimer(taskId: string, targetedTask?: Task) {
    const actor = requireActor();
    const existing = resolveTaskActionTarget(taskId, allTasks, targetedTask);
    if (!existing || existing.approvalStatus !== "approved" || !isTaskExecutor(actor) || !existing.assigneeIds.includes(actor.id)) {
      throw new AuthorizationError();
    }
    return mutateWithTargetedTaskActivity(
      taskId,
      () => requireAdapter().startTaskTimer(taskId),
      (entry) => reconcileTaskTimerMutation(
        {
          ...existing,
          status: "in_progress",
          completedAt: null,
          updatedAt: entry.startedAt,
        },
        entry,
      ),
    );
  }

  async function pauseTaskTimer(taskId: string, targetedTask?: Task) {
    const actor = requireActor();
    const existing = resolveTaskActionTarget(taskId, allTasks, targetedTask);
    if (!existing || existing.approvalStatus !== "approved" || !isTaskExecutor(actor) || !existing.assigneeIds.includes(actor.id)) {
      throw new AuthorizationError();
    }
    return mutateWithTargetedTaskActivity(
      taskId,
      () => requireAdapter().pauseTaskTimer(taskId),
      (entry) => reconcileTaskTimerMutation(
        {
          ...existing,
          status: existing.status === "overdue" ? "overdue" : "on_hold",
          updatedAt: entry.stoppedAt ?? existing.updatedAt,
        },
        entry,
      ),
    );
  }

  async function markTaskNotCompleted(
    taskId: string,
    reason: string,
    targetedTask?: Task,
  ) {
    const actor = requireActor();
    const existing = resolveTaskActionTarget(taskId, allTasks, targetedTask);
    if (
      !existing ||
      existing.approvalStatus !== "approved" ||
      !isTaskExecutor(actor) ||
      !existing.assigneeIds.includes(actor.id)
    ) {
      throw new AuthorizationError();
    }
    return mutateWithTargetedTaskActivity(
      taskId,
      () => requireAdapter().markTaskNotCompleted(taskId, reason),
      (task) => reconcileTaskMutation({ ...task, assigneeIds: existing.assigneeIds }),
    );
  }

  async function recordTaskFirstView(taskId: string, targetedTask?: Task) {
    const actor = requireActor();
    const existing = resolveTaskActionTarget(taskId, allTasks, targetedTask);
    if (!existing || existing.approvalStatus !== "approved" || !isTaskExecutor(actor) || !existing.assigneeIds.includes(actor.id)) {
      throw new AuthorizationError();
    }
    const recorded = taskActivityEvents.find(
      (event) =>
        event.taskId === taskId &&
        event.eventType === "first_viewed" &&
        event.actorId === actor.id,
    );
    if (recorded) return recorded;
    try {
      setOperationError(null);
      const event = await requireAdapter().recordTaskFirstView(taskId);
      setSnapshot((current) =>
        current ? applyRecordedTaskFirstView(current, event) : current,
      );
      return event;
    } catch (error) {
      setOperationError(errorMessage(error));
      throw error;
    }
  }

  async function sendTaskReminder(
    taskId: string,
    rawMessage: string,
    targetedTask?: TaskReminderTarget,
  ) {
    try {
      const actor = requireActor();
      const task = resolveTaskActionTarget(
        taskId,
        allTasks,
        targetedTask,
      );
      if (!task || !canSendTaskReminder(actor, task, allUsers)) {
        throw new AuthorizationError();
      }
      if (getTaskReminderCooldownRemainingMs(taskId, taskActivityEvents) > 0) {
        throw new ValidationError("أُرسل تنبيه لهذه المهمة مؤخرًا. يمكنك الإرسال مجددًا بعد ساعتين.");
      }
      const message = validateTaskReminderMessage(rawMessage);
      setOperationError(null);
      const events = await requireAdapter().sendTaskReminder(taskId, message);
      setDashboardCore((current) => current ? {
        ...current,
        taskActivityEvents: [
          ...current.taskActivityEvents.filter(
            (event) => !events.some((created) => created.id === event.id),
          ),
          ...events,
        ],
      } : current);
      setSnapshot((current) => current ? {
        ...current,
        taskActivityEvents: [
          ...current.taskActivityEvents.filter(
            (event) => !events.some((created) => created.id === event.id),
          ),
          ...events,
        ],
      } : current);
      if (shouldRunLegacySnapshot(pathnameRef.current, "reminder")) {
        void refreshSnapshot({ background: true, trigger: "reminder" }).catch(
          () => undefined,
        );
      }
      return events;
    } catch (error) {
      setOperationError(errorMessage(error));
      throw error;
    }
  }

  async function submitEmployeeTask(input: SubmitEmployeeTaskInput) {
    const actor = requireActor();
    if (!canSubmitEmployeeTaskInDepartment(actor, input.departmentId)) {
      throw new AuthorizationError();
    }
    return mutateWithLocalReconciliation(
      () => requireAdapter().submitEmployeeTask(input),
      reconcileTaskMutation,
    );
  }

  async function resubmitEmployeeTask(
    id: string,
    input: SubmitEmployeeTaskInput,
    targetedTask?: Task,
  ) {
    const actor = requireActor();
    const existing = resolveTaskActionTarget(id, allTasks, targetedTask);
    if (!existing || !canEditOwnTaskSubmission(actor, existing)) {
      throw new AuthorizationError();
    }
    return mutateWithLocalReconciliation(
      () => requireAdapter().resubmitEmployeeTask(id, input),
      reconcileTaskMutation,
    );
  }

  async function reviewTaskApproval(id: string, input: ReviewTaskApprovalInput) {
    const actor = requireActor();
    const existing = allTasks.find((task) => task.id === id);
    if (!existing || !canReviewTaskApproval(actor, existing)) {
      throw new AuthorizationError();
    }
    return mutateWithLocalReconciliation(
      () => requireAdapter().reviewTaskApproval(id, input),
      reconcileTaskMutation,
    );
  }

  async function submitCrossDepartmentTask(input: SubmitCrossDepartmentTaskInput) {
    const actor = requireActor();
    if (actor.role !== "department_supervisor" || actor.departmentId !== input.departmentId) {
      throw new AuthorizationError();
    }
    return mutateWithLocalReconciliation(
      () => requireAdapter().submitCrossDepartmentTask(input),
      reconcileTaskMutation,
    );
  }

  async function reviewTaskRouting(id: string, input: ReviewTaskRoutingInput) {
    const actor = requireActor();
    const existing = allTasks.find((task) => task.id === id);
    if (!existing || !canReviewTaskRouting(actor, existing)) {
      throw new AuthorizationError();
    }
    return mutateWithLocalReconciliation(
      () => requireAdapter().reviewTaskRouting(id, input),
      reconcileTaskMutation,
    );
  }

  async function activateReturnedTask(
    id: string,
    input: ActivateReturnedTaskInput,
    targetedTask?: Task,
  ) {
    const actor = requireActor();
    const existing = resolveTaskActionTarget(id, allTasks, targetedTask);
    if (!existing || !canActivateReturnedTask(actor, existing)) {
      throw new AuthorizationError();
    }
    return mutateWithTargetedTaskActivity(
      id,
      () => requireAdapter().activateReturnedTask(id, input),
      reconcileTaskMutation,
    );
  }

  async function createUser(input: CreateUserInput) {
    const actor = requireActor();
    assertPermission(actor, "users:manage");
    if (
      actor.role !== "super_admin" &&
      (
        (input.crossDepartmentRoutingOverride ?? "inherit") !== "inherit" ||
        (input.directRoutingDepartmentIds?.length ?? 0) > 0
      )
    ) {
      throw new AuthorizationError("سياسة التوجيه الخاصة بالمشرف يديرها مدير المنصة فقط");
    }
    if (!canManageUserRole(actor, input.role)) {
      throw new AuthorizationError("لا يمكنك إنشاء حساب بهذا الدور");
    }
    return mutate(() => requireAdapter().createUser(input));
  }

  async function updateUser(id: string, input: UpdateUserInput) {
    const actor = requireActor();
    const existing = source.users.find((user) => user.id === id);
    if (!existing) throw new DataProviderError("المستخدم غير موجود");
    if (
      actor.role !== "super_admin" &&
      (
        input.crossDepartmentRoutingOverride !== undefined ||
        input.directRoutingDepartmentIds !== undefined
      )
    ) {
      throw new AuthorizationError("سياسة التوجيه الخاصة بالمشرف يديرها مدير المنصة فقط");
    }
    const hrUpdate = canUpdateStaffProfile(actor, existing);
    if (!canManageUser(actor, existing) && !hrUpdate) throw new AuthorizationError();
    if (hrUpdate && Object.keys(input).some((key) => !["fullName", "jobTitle", "departmentId", "departmentIds"].includes(key))) {
      throw new AuthorizationError("الموارد البشرية تعدّل البيانات الوظيفية فقط");
    }
    if (!hrUpdate && input.role && !canManageUserRole(actor, input.role)) {
      throw new AuthorizationError("لا يمكنك منح هذا الدور");
    }
    return mutate(() => requireAdapter().updateUser(id, input));
  }

  async function setUserActive(id: string, isActive: boolean) {
    const actor = requireActor();
    const existing = source.users.find((user) => user.id === id);
    if (!existing || !canManageUser(actor, existing)) throw new AuthorizationError();
    return mutate(() => requireAdapter().setUserActive(id, isActive));
  }

  async function createDepartment(input: CreateDepartmentInput) {
    assertPermission(requireActor(), "departments:manage");
    return mutate(() => requireAdapter().createDepartment(input));
  }

  async function updateDepartment(id: string, input: UpdateDepartmentInput) {
    assertPermission(requireActor(), "departments:manage");
    return mutate(() => requireAdapter().updateDepartment(id, input));
  }

  async function setDepartmentActive(id: string, isActive: boolean) {
    assertPermission(requireActor(), "departments:manage");
    return mutate(() => requireAdapter().setDepartmentActive(id, isActive));
  }

  async function reorderDepartments(orderedIds: string[]) {
    assertPermission(requireActor(), "departments:manage");
    return mutate(() => requireAdapter().reorderDepartments(orderedIds));
  }

  async function updateSettings(input: UpdateSystemSettingsInput) {
    assertPermission(
      requireActor(),
      isGoalLimitOnlyUpdate(input) ? "goal_limits:manage" : "settings:manage",
    );
    return mutate(async () => {
      const updated = await requireAdapter().updateSettings(input);
      setPublicBranding({
        systemName: updated.systemName,
        companyName: updated.companyName,
      });
      return updated;
    });
  }

  const loadingState = getSupabaseLoadingState({
    authLoading: auth.isLoading,
    authUserId: auth.user?.id ?? null,
    snapshotUserId: currentSnapshot?.currentUser.id ?? null,
    loadedUserId,
    snapshotLoading,
  });
  const retryDashboardCore = useCallback(() => {
    const user = authUserRef.current;
    if (user && isDashboardCoreRole(user.role)) {
      void loadDashboardCore(user);
    }
  }, [loadDashboardCore]);
  const retryDashboardSecondary = useCallback(() => {
    if (currentDashboardCore) {
      void loadDashboardSecondary(
        currentDashboardCore,
        dashboardCoreSequence.current,
      );
    }
  }, [currentDashboardCore, loadDashboardSecondary]);
  const retrySupervisorOperational = useCallback(() => {
    const user = authUserRef.current;
    if (user?.role === "department_supervisor") {
      void loadSupervisorOperationalData(user);
    }
  }, [loadSupervisorOperationalData]);
  const retryNotifications = useCallback(() => {
    const userId = authUserRef.current?.id;
    if (userId) void loadNotificationsForUser(userId);
  }, [loadNotificationsForUser]);
  const dashboardCoreState = useMemo<DashboardCoreState>(() => ({
    enabled: Boolean(authUserRole && isDashboardCoreRole(authUserRole)),
    status: dashboardCoreLoad.status,
    userId: dashboardCoreLoad.userId,
    role: dashboardCoreLoad.role,
    error: dashboardCoreLoad.error,
    operationalStatus: dashboardCoreLoad.operationalStatus,
    operationalError: dashboardCoreLoad.operationalError,
    secondaryStatus: dashboardCoreLoad.secondaryStatus,
    secondaryError: dashboardCoreLoad.secondaryError,
    retry: retryDashboardCore,
    retryOperational: retrySupervisorOperational,
    retrySecondary: retryDashboardSecondary,
  }), [
    authUserRole,
    dashboardCoreLoad,
    retryDashboardCore,
    retrySupervisorOperational,
    retryDashboardSecondary,
  ]);
  const isLoading = loadingState.initialLoading;
  const combinedError = operationError ?? auth.error ?? adapterResult.error;
  const connectionStatus = !isSupabaseConfigured()
    ? "not_configured"
    : combinedError && !currentUser
      ? "error"
      : "connected";

  const value: DataContextValue = {
    isLoading,
    isHydrated: loadingState.fullSnapshotReady,
    error: combinedError,
    dataMode: "supabase",
    connectionStatus,
    currentUser,
    isAuthenticated: Boolean(currentUser),
    users,
    departments,
    goals,
    tasks,
    timeEntries,
    timePauses,
    nonCompletionReports,
    taskActivityEvents,
    taskMessages,
    taskThreadReads,
    taskApprovalEvents,
    taskRoutingEvents,
    goalApprovalEvents,
    notifications,
    unreadNotificationCount,
    notificationLoadStatus: currentNotificationLoad.status,
    notificationLoadError: currentNotificationLoad.error,
    retryNotifications,
    archivedGoals,
    archivedTasks,
    allUsers,
    allDepartments,
    allGoals,
    allTasks,
    settings: source.settings,
    activeSupportSession,
    supportAccessSessions: currentUser?.role === "super_admin" ? source.supportAccessSessions : [],
    login,
    loginAsDemo,
    logout,
    resetDemoData: async () => {
      throw new ValidationError("إعادة البيانات التجريبية غير متاحة في وضع Supabase");
    },
    clearError: () => {
      setOperationError(null);
      auth.clearError();
    },
    startSupportAccess,
    endSupportAccess,
    getGoalById,
    getTaskById,
    loadTaskActivityEvents,
    loadTaskExecutionActivityEvents,
    loadRecentTaskReminderEvents,
    getUserById,
    getDepartmentById,
    getUsersForDepartment,
    getAssignableUsers,
    getGoalMetrics,
    getDashboardMetrics,
    getDepartmentPerformance,
    getAssigneePerformance,
    createGoal,
    addGoal: createGoal,
    updateGoal,
    deletePendingGoal,
    archiveGoal,
    restoreGoal,
    cancelGoal,
    submitGoalForApproval,
    withdrawGoalApproval,
    reviewGoalApproval,
    markNotificationRead,
    markAllNotificationsRead,
    listDeletionAuditLogs,
    createTaskMessage,
    markTaskThreadRead,
    createTask,
    addTask: createTask,
    updateTask,
    deletePendingTask,
    archiveTask,
    restoreTask,
    cancelTask,
    setTaskStatus,
    toggleTaskCompletion,
    startTaskTimer,
    pauseTaskTimer,
    markTaskNotCompleted,
    recordTaskFirstView,
    sendTaskReminder,
    submitEmployeeTask,
    resubmitEmployeeTask,
    reviewTaskApproval,
    submitCrossDepartmentTask,
    reviewTaskRouting,
    activateReturnedTask,
    createUser,
    addUser: createUser,
    updateUser,
    setUserActive,
    createDepartment,
    addDepartment: createDepartment,
    updateDepartment,
    setDepartmentActive,
    reorderDepartments,
    updateSettings,
  };

  const taskListActions = {
    deletePendingTask: (
      input: DeletePendingTaskInput,
      task: Task | TaskListItem,
    ) => deletePendingTask(input, task),
    archiveTask: (task: TaskListItem) => archiveTask(task.id, task),
    toggleTaskCompletion: (task: TaskListItem) =>
      toggleTaskCompletion(task.id, task),
    sendTaskReminder: (task: TaskReminderTarget, message: string) =>
      sendTaskReminder(task.id, message, task),
  };

  const taskDetailActions = {
    archiveTask: (task: Task | TaskListItem) => archiveTask(task.id, task),
    createDetailTask: (parent: Task, input: CreateTaskInput) =>
      createTask(input, parent),
    createTaskMessage,
    deletePendingTask: (input: DeletePendingTaskInput, task: Task) =>
      deletePendingTask(input, task),
    markTaskNotCompleted: (task: Task, reason: string) =>
      markTaskNotCompleted(task.id, reason, task),
    markTaskThreadRead,
    pauseTaskTimer: (task: Task) => pauseTaskTimer(task.id, task),
    recordTaskFirstView: (task: Task) => recordTaskFirstView(task.id, task),
    setTaskStatus: (task: Task, status: TaskStatus) =>
      setTaskStatus(task.id, status, task),
    startTaskTimer: (task: Task) => startTaskTimer(task.id, task),
    toggleTaskCompletion: (task: Task | TaskListItem) =>
      toggleTaskCompletion(task.id, task),
  };

  return (
    <DashboardCoreStateProvider value={dashboardCoreState}>
      <TaskListActionsProvider value={taskListActions}>
        <TaskDetailActionsProvider value={taskDetailActions}>
          <DataContext.Provider value={value}>{children}</DataContext.Provider>
        </TaskDetailActionsProvider>
      </TaskListActionsProvider>
    </DashboardCoreStateProvider>
  );
}
