"use client";

import { MockApplicationSeasons } from "@/features/seasons/mock-application";
import { createFakeSeasonsSource } from "@/features/seasons/fake-source";
import { todayInRiyadh } from "@/features/seasons/model";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  calculateAssigneePerformance,
  calculateDashboardMetrics,
  calculateDepartmentPerformance,
  calculateGoalMetrics,
  getQuarterForMonth,
  getMonthWeekDateRange,
  getMonthWeekPeriod,
  getWeekDayFromDate,
  recalculateStoreMetrics,
} from "../../lib/calculations";
import {
  AuthorizationError,
  assertPermission,
  canCreateGoalInDepartment,
  canCreateTaskInDepartment,
  canDeletePendingGoal,
  canDeletePendingTask,
  canApproveGoals,
  canAccessRoute,
  canEditOwnTaskSubmission,
  canEditArchivedData,
  canEditGoal,
  canEditTask,
  canActivateReturnedTask,
  canReviewTaskApproval,
  canReviewTaskRouting,
  canManageUser,
  canManageUserRole,
  canUpdateStaffProfile,
  isGoalLimitOnlyUpdate,
  canSubmitEmployeeTaskInDepartment,
  canViewDeletionAuditLogs,
  canViewGoal,
  filterAccessibleDepartments,
  filterAccessibleGoalsWithApproval,
  filterAccessibleTasks,
  filterAccessibleUsers,
} from "../../lib/permissions";
import {
  isDepartmentScopedRole,
  normalizeUserDepartmentIds,
} from "../../lib/user-departments";
import {
  canAssignUserToTask,
  getAssignableTaskUsers,
} from "../../lib/task-assignees";
import { buildGoalNotificationDrafts } from "../../lib/goal-notifications";
import { buildTaskNotificationDrafts } from "../../lib/task-approval";
import { buildTaskRoutingNotificationDrafts } from "../../lib/task-routing";
import {
  getPendingGoalDeletionReasonError,
  getPendingGoalDeletionRelationshipError,
  normalizePendingGoalDeletionInput,
} from "../../lib/goal-deletion";
import {
  getPendingTaskDeletionReasonError,
  normalizePendingTaskDeletionInput,
} from "../../lib/task-deletion";
import {
  buildTaskCompletionNotifications,
  canAccessTaskConversation,
  canSupervisorRouteDirectly,
  getTaskParticipantIds,
} from "../../lib/task-collaboration";
import {
  canTaskExecutorUpdateStatus,
  getTaskRelatedUserIds,
  isTaskExecutor,
} from "../../lib/employee-tasks";
import {
  canSendTaskReminder,
  getTaskReminderCooldownRemainingMs,
  getTaskReminderRecipients,
  validateTaskReminderMessage,
} from "../../lib/task-reminders";
import type {
  AppNotification,
  ActivateReturnedTaskInput,
  CreateDepartmentInput,
  CreateGoalInput,
  CreateTaskInput,
  CreateUserInput,
  DeletePendingGoalInput,
  DeletePendingTaskInput,
  DeletionAuditLogPage,
  DataMode,
  DataStore,
  Department,
  Goal,
  GoalApprovalEvent,
  GoalApprovalStatus,
  GoalType,
  LoginCredentials,
  LoginResult,
  ListDeletionAuditLogsInput,
  SystemSettings,
  SubmitEmployeeTaskInput,
  SubmitCrossDepartmentTaskInput,
  SupportAccessSession,
  Task,
  TaskActivityEvent,
  TaskMessage,
  TaskThreadRead,
  TaskApprovalEvent,
  TaskRoutingEvent,
  TaskPauseEntry,
  TaskNonCompletionReport,
  TaskTimeEntry,
  TaskStatus,
  UpdateDepartmentInput,
  UpdateGoalInput,
  UpdateSystemSettingsInput,
  UpdateTaskInput,
  ReviewTaskApprovalInput,
  ReviewTaskRoutingInput,
  UpdateUserInput,
  User,
  UserRole,
} from "../../types";
import { canUseTaskTimer } from "../../lib/task-timer";
import { createSeedData, demoAccounts } from "../mock/seed";
import { listMockDeletionAuditLogs } from "../mock/deletion-audit";
import { GoalApprovalAccessContext } from "./goal-approval-access";
import { DataContext } from "./context";
import { DataProviderError, GoalLimitError, ValidationError } from "./errors";
import { applyGoalFilters, applyTaskFilters } from "./filters";
import {
  TaskListActionsProvider,
  type TaskListActions,
} from "./task-list-actions";
import {
  TaskDetailActionsProvider,
  type TaskDetailActions,
} from "./task-detail-actions";
import type { DataContextValue, DataFilters, DataProviderProps } from "./types";

export const DEFAULT_DATA_STORAGE_KEY = "mirsad:demo-data:v1";
export const DEFAULT_SESSION_STORAGE_KEY = "mirsad:demo-session:v1";

const configuredDataMode: DataMode =
  process.env.NEXT_PUBLIC_DATA_MODE === "supabase" ? "supabase" : "mock";

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "حدث خطأ غير متوقع";
}

function isDataStore(value: unknown): value is DataStore {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<DataStore>;
  return (
    Number.isInteger(candidate.schemaVersion) &&
    Number(candidate.schemaVersion) >= 1 &&
    Number(candidate.schemaVersion) <= 16 &&
    Array.isArray(candidate.users) &&
    Array.isArray(candidate.departments) &&
    Array.isArray(candidate.goals) &&
    Array.isArray(candidate.tasks) &&
    Boolean(candidate.settings && typeof candidate.settings === "object")
  );
}

function normalizeStore(store: DataStore, now: Date = new Date()): DataStore {
  const isLegacyAccessModel = store.schemaVersion < 14;
  const normalizedGoals = store.goals.map((goal) => {
    const approvalStatus = goal.approvalStatus ?? "approved";
    const legacyApproved = goal.approvalStatus === undefined;
    const withApproval = {
      ...goal,
      approvalStatus,
      submittedAt: legacyApproved ? goal.createdAt : goal.submittedAt ?? null,
      submittedBy: legacyApproved ? goal.createdBy : goal.submittedBy ?? null,
      approvedAt: approvalStatus === "approved" ? goal.approvedAt ?? goal.createdAt : null,
      approvedBy: approvalStatus === "approved" ? goal.approvedBy ?? goal.createdBy : null,
      approvalNote: goal.approvalNote ?? null,
    };
    if (goal.type !== "weekly") return withApproval;
    try {
      const period = getMonthWeekPeriod(goal.startDate);
      const month = goal.month ?? Number(goal.startDate.slice(5, 7));
      return {
        ...withApproval,
        year: period.year,
        quarter: getQuarterForMonth(month),
        month,
        weekNumber: period.weekNumber,
        startDate: period.startDate,
        endDate: period.endDate,
      };
    } catch {
      return withApproval;
    }
  });
  const normalizedTasks = store.tasks.map((task) => {
    const requestingDepartmentId = task.requestingDepartmentId ?? task.departmentId;
    const executingDepartmentId = task.executingDepartmentId ?? task.departmentId;
    const legacyShared = requestingDepartmentId !== executingDepartmentId;
    return {
    ...task,
    parentTaskId: task.parentTaskId ?? null,
    requestingDepartmentId,
    executingDepartmentId,
    responsibleSupervisorId: task.responsibleSupervisorId ?? null,
    requestedExecutingDepartmentId:
      task.requestedExecutingDepartmentId ?? (legacyShared ? executingDepartmentId : null),
    routingStatus: task.routingStatus ?? (legacyShared ? "routed_external" : "not_required"),
    routingSubmittedAt: task.routingSubmittedAt ?? null,
    routingReviewedAt: task.routingReviewedAt ?? (legacyShared ? task.createdAt : null),
    routingReviewedBy: task.routingReviewedBy ?? (legacyShared ? task.createdBy : null),
    routingNote: task.routingNote ?? null,
    executionMode: task.executionMode ?? "employee",
    progress: task.progress ?? (task.status === "completed" ? 100 : 0),
    detailTaskCount: task.detailTaskCount ?? 0,
    completedDetailTaskCount: task.completedDetailTaskCount ?? 0,
    approvalStatus: task.approvalStatus ?? "approved",
    submittedAt: task.submittedAt ?? task.createdAt,
    reviewedAt: task.reviewedAt ?? task.createdAt,
    reviewedBy: task.reviewedBy ?? task.createdBy,
    approvalNote: task.approvalNote ?? null,
  };
  });
  const recalculated = recalculateStoreMetrics(normalizedGoals, normalizedTasks, now);
  const users: User[] = store.users.map((user) => ({
    ...user,
    ...(isLegacyAccessModel && user.id === "usr-admin"
      ? {
          email: "platform@mirsad.local",
          username: "platform.admin",
          role: "super_admin" as const,
          jobTitle: "مدير المنصة",
        }
      : {}),
    departmentIds: [...new Set(user.departmentIds ?? (user.departmentId ? [user.departmentId] : []))],
    taskTimerEnabled: user.taskTimerEnabled ?? false,
    crossDepartmentRoutingOverride: user.crossDepartmentRoutingOverride ?? "inherit",
    directRoutingDepartmentIds: user.directRoutingDepartmentIds ?? [],
  }));
  if (isLegacyAccessModel) {
    const accessUsers = createSeedData(now).users.filter((user) =>
      ["usr-user-admin", "usr-hr"].includes(user.id),
    );
    for (const user of accessUsers) {
      if (!users.some((candidate) => candidate.id === user.id)) users.push(user);
    }
  }
  return {
    ...store,
    schemaVersion: 16,
    departments: store.departments.map((department) => ({
      ...department,
      supervisionMode: department.supervisionMode ?? "single",
    })),
    users,
    goals: recalculated.goals,
    tasks: recalculated.tasks.map((task) => ({
      ...task,
      timerEnabled: task.timerEnabled ?? false,
      estimatedMinutes: task.estimatedMinutes ?? null,
    })),
    timeEntries: store.timeEntries ?? [],
    timePauses: store.timePauses ?? [],
    nonCompletionReports: store.nonCompletionReports ?? [],
    taskActivityEvents: backfillTaskActivityEvents(store),
    taskMessages: store.taskMessages ?? [],
    taskThreadReads: store.taskThreadReads ?? [],
    supportAccessSessions: store.supportAccessSessions ?? [],
    goalApprovalEvents: store.goalApprovalEvents ?? [],
    taskApprovalEvents: store.taskApprovalEvents ?? [],
    taskRoutingEvents: store.taskRoutingEvents ?? [],
    notifications: (store.notifications ?? []).map((notification) => ({
      ...notification,
      goalId: notification.goalId ?? null,
      taskId: notification.taskId ?? null,
      taskMessageId: notification.taskMessageId ?? null,
    })),
    settings: {
      ...store.settings,
      supervisorAssigneeVisibility:
        store.settings.supervisorAssigneeVisibility ?? "department_only",
      taskTimerEnabled: store.settings.taskTimerEnabled ?? false,
      crossDepartmentRoutingMode:
        store.settings.crossDepartmentRoutingMode ?? "management_approval",
      goalApprovalEnabled: store.settings.goalApprovalEnabled ?? true,
      goalApproverMode: store.settings.goalApproverMode ?? "management",
      goalApproverIds: store.settings.goalApproverIds ?? [],
    },
  };
}

function createId(prefix: string): string {
  const randomPart =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return `${prefix}-${randomPart}`;
}

function createGoalNotifications(
  store: DataStore,
  type: Extract<
    AppNotification["type"],
    | "goal_approval_submitted"
    | "goal_approval_resubmitted"
    | "goal_approved"
    | "goal_changes_requested"
    | "goal_rejected"
  >,
  goal: Goal,
  actor: User,
  createdAt: string,
  note?: string | null,
): AppNotification[] {
  return buildGoalNotificationDrafts({
    type,
    goal,
    actor,
    users: store.users,
    settings: store.settings,
    note,
  }).map((draft) => ({
    id: createId("notification"),
    ...draft,
    readAt: null,
    createdAt,
  }));
}

function createTaskNotifications(
  store: DataStore,
  type: Extract<
    AppNotification["type"],
    | "task_approval_submitted"
    | "task_approval_resubmitted"
    | "task_approved"
    | "task_changes_requested"
    | "task_rejected"
  >,
  task: Task,
  actor: User,
  createdAt: string,
  note?: string | null,
): AppNotification[] {
  return buildTaskNotificationDrafts({ type, task, actor, users: store.users, note }).map(
    (draft) => ({
      id: createId("notification"),
      ...draft,
      readAt: null,
      createdAt,
    }),
  );
}

function createTaskRoutingNotifications(
  store: DataStore,
  type: Extract<
    AppNotification["type"],
    | "task_routing_submitted"
    | "task_routed_external"
    | "task_returned_internal"
    | "task_internal_activated"
    | "task_routed_direct"
  >,
  task: Task,
  actor: User,
  createdAt: string,
  note?: string | null,
): AppNotification[] {
  return buildTaskRoutingNotificationDrafts({
    type,
    task,
    actor,
    users: store.users,
    note,
  }).map((draft) => ({
    id: createId("notification"),
    ...draft,
    readAt: null,
    createdAt,
  }));
}

function nowIso(): string {
  return new Date().toISOString();
}

function findActiveSupportSession(
  sessions: readonly SupportAccessSession[],
  superAdminId: string | null | undefined,
  now = new Date(),
): SupportAccessSession | null {
  if (!superAdminId) return null;
  return sessions
    .filter(
      (session) =>
        session.superAdminId === superAdminId &&
        session.endedAt === null &&
        new Date(session.expiresAt).getTime() > now.getTime(),
    )
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0] ?? null;
}

function backfillTaskActivityEvents(store: DataStore): TaskActivityEvent[] {
  const events = [...(store.taskActivityEvents ?? [])];
  const eventIds = new Set(events.map((event) => event.id));
  const add = (event: TaskActivityEvent) => {
    if (!eventIds.has(event.id)) {
      events.push(event);
      eventIds.add(event.id);
    }
  };

  for (const task of store.tasks) {
    for (const assigneeId of task.assigneeIds) {
      if (!events.some((event) =>
        event.taskId === task.id &&
        event.eventType === "assigned" &&
        event.subjectProfileId === assigneeId
      )) add({
        id: `activity-backfill-assigned-${task.id}-${assigneeId}`,
        taskId: task.id,
        eventType: "assigned",
        actorId: task.createdBy,
        subjectProfileId: assigneeId,
        occurredAt: task.createdAt,
        metadata: { historical: true },
      });
    }
    if (
      task.status === "completed" &&
      task.completedAt &&
      !events.some((event) => event.taskId === task.id && event.eventType === "completed")
    ) {
      add({
        id: `activity-backfill-completed-${task.id}`,
        taskId: task.id,
        eventType: "completed",
        actorId: null,
        subjectProfileId: null,
        occurredAt: task.completedAt,
        metadata: { historical: true },
      });
    }
  }

  const entriesByAssignee = new Map<string, TaskTimeEntry[]>();
  for (const entry of store.timeEntries ?? []) {
    const key = `${entry.taskId}:${entry.profileId}`;
    const entries = entriesByAssignee.get(key) ?? [];
    entries.push(entry);
    entriesByAssignee.set(key, entries);
  }
  for (const entries of entriesByAssignee.values()) {
    entries.sort((a, b) => a.startedAt.localeCompare(b.startedAt));
    entries.forEach((entry, index) => {
      if (events.some((event) => event.metadata.timeEntryId === entry.id)) return;
      add({
        id: `activity-backfill-timer-${entry.id}`,
        taskId: entry.taskId,
        eventType: index === 0 ? "started" : "resumed",
        actorId: entry.profileId,
        subjectProfileId: entry.profileId,
        occurredAt: entry.startedAt,
        metadata: { historical: true, timeEntryId: entry.id },
      });
    });
  }
  for (const pause of store.timePauses ?? []) {
    if (events.some((event) => event.metadata.pauseId === pause.id)) continue;
    add({
      id: `activity-backfill-pause-${pause.id}`,
      taskId: pause.taskId,
      eventType: "paused",
      actorId: pause.profileId,
      subjectProfileId: pause.profileId,
      occurredAt: pause.startedAt,
      metadata: { historical: true, pauseId: pause.id },
    });
  }
  for (const report of store.nonCompletionReports ?? []) {
    if (!events.some((event) =>
      event.eventType === "not_completed" && event.metadata.reportId === report.id
    )) add({
      id: `activity-backfill-not-completed-${report.id}`,
      taskId: report.taskId,
      eventType: "not_completed",
      actorId: report.profileId,
      subjectProfileId: report.profileId,
      occurredAt: report.createdAt,
      metadata: { historical: true, reportId: report.id },
    });
    if (
      report.resolvedAt &&
      !events.some((event) =>
        event.eventType === "reopened" && event.metadata.reportId === report.id
      )
    ) {
      add({
        id: `activity-backfill-reopened-${report.id}`,
        taskId: report.taskId,
        eventType: "reopened",
        actorId: null,
        subjectProfileId: null,
        occurredAt: report.resolvedAt,
        metadata: { historical: true, reportId: report.id },
      });
    }
  }

  return events.sort((a, b) => a.occurredAt.localeCompare(b.occurredAt));
}

function createTaskActivityEvent(
  taskId: string,
  eventType: TaskActivityEvent["eventType"],
  actorId: string | null,
  subjectProfileId: string | null,
  occurredAt: string,
  metadata: TaskActivityEvent["metadata"] = {},
): TaskActivityEvent {
  return {
    id: createId("activity"),
    taskId,
    eventType,
    actorId,
    subjectProfileId,
    occurredAt,
    metadata,
  };
}

function createTaskApprovalEvent(
  taskId: string,
  eventType: TaskApprovalEvent["eventType"],
  actorId: string,
  note: string | null,
  createdAt: string,
): TaskApprovalEvent {
  return {
    id: createId("task-approval"),
    taskId,
    eventType,
    actorId,
    note,
    createdAt,
  };
}

function createTaskRoutingEvent(
  taskId: string,
  eventType: TaskRoutingEvent["eventType"],
  actorId: string,
  requestedDepartmentId: string,
  decidedDepartmentId: string | null,
  note: string | null,
  createdAt: string,
): TaskRoutingEvent {
  return {
    id: createId("task-routing"),
    taskId,
    eventType,
    actorId,
    requestedDepartmentId,
    decidedDepartmentId,
    note,
    createdAt,
  };
}

function closeRunningEntries(
  entries: readonly TaskTimeEntry[],
  predicate: (entry: TaskTimeEntry) => boolean,
  stoppedAt: string,
): TaskTimeEntry[] {
  return entries.map((entry) =>
    !entry.stoppedAt && predicate(entry)
      ? {
          ...entry,
          stoppedAt,
          durationSeconds: Math.max(
            0,
            Math.floor(
              (new Date(stoppedAt).getTime() - new Date(entry.startedAt).getTime()) /
                1000,
            ),
          ),
        }
      : entry,
  );
}

function closeRunningPauses(
  pauses: readonly TaskPauseEntry[],
  predicate: (pause: TaskPauseEntry) => boolean,
  endedAt: string,
): TaskPauseEntry[] {
  return pauses.map((pause) =>
    !pause.endedAt && predicate(pause)
      ? {
          ...pause,
          endedAt,
          durationSeconds: Math.max(
            0,
            Math.floor(
              (new Date(endedAt).getTime() - new Date(pause.startedAt).getTime()) /
                1000,
            ),
          ),
        }
      : pause,
  );
}

function datePart(value: string): string {
  return value.slice(0, 10);
}

function validateDateRange(startDate: string, endDate: string): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(datePart(startDate))) {
    throw new ValidationError("تاريخ البداية غير صالح");
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(datePart(endDate))) {
    throw new ValidationError("تاريخ النهاية غير صالح");
  }
  if (datePart(endDate) < datePart(startDate)) {
    throw new ValidationError("تاريخ النهاية يجب أن يكون بعد تاريخ البداية");
  }
}

function slugify(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "-")
    .replace(/[^a-z0-9\u0600-\u06ff-]/g, "")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

function goalPeriodKey(goal: Pick<Goal, "type" | "year" | "quarter" | "month" | "weekNumber">): string {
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

function normalizeGoalPeriod<T extends {
  type: GoalType;
  year: number;
  quarter?: 1 | 2 | 3 | 4 | null;
  month?: number | null;
  weekNumber?: number | null;
  startDate: string;
}>(goal: T): T & {
  quarter: 1 | 2 | 3 | 4 | null;
  month: number | null;
  weekNumber: number | null;
} {
  const startMonth = Number(datePart(goal.startDate).slice(5, 7));
  const month = goal.month ?? startMonth;
  const quarter = goal.quarter ?? getQuarterForMonth(month);

  if (goal.type === "annual") {
    return { ...goal, quarter: null, month: null, weekNumber: null };
  }
  if (goal.type === "quarterly") {
    return { ...goal, quarter, month: null, weekNumber: null };
  }
  if (goal.type === "monthly") {
    return { ...goal, quarter: getQuarterForMonth(month), month, weekNumber: null };
  }
  const period = getMonthWeekPeriod(goal.startDate);
  return {
    ...goal,
    year: period.year,
    quarter: getQuarterForMonth(month),
    month,
    weekNumber: period.weekNumber,
  };
}

export function DataProvider({
  children: content,
  storageKey = DEFAULT_DATA_STORAGE_KEY,
  sessionStorageKey = DEFAULT_SESSION_STORAGE_KEY,
}: DataProviderProps) {
  const initialStore = useMemo(() => normalizeStore(createSeedData()), []);
  const [store, setStore] = useState<DataStore>(initialStore);
  const [restoreFailed, setRestoreFailed] = useState(false);
  const [sessionUserId, setSessionUserId] = useState<string | null>(null);
  const [isHydrated, setIsHydrated] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const storeRef = useRef(store);
  const sessionUserIdRef = useRef(sessionUserId);
  const [loginGeneration, setLoginGeneration] = useState(0);
  const [seasons] = useState(() => createFakeSeasonsSource(todayInRiyadh(), () => ({
    departments: storeRef.current.departments.filter(d => d.isActive).map(d => ({ id: d.id, name: d.name })),
    employees: storeRef.current.users.filter(u => u.role === "employee" && u.isActive).map(u => ({ id: u.id, name: u.fullName })),
  })));

  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      try {
        const saved = window.localStorage.getItem(storageKey);
        const parsed: unknown = saved ? JSON.parse(saved) : null;
        const nextStore = isDataStore(parsed)
          ? normalizeStore(parsed)
          : normalizeStore(createSeedData());
        const savedSessionId = window.localStorage.getItem(sessionStorageKey);
        const sessionIsValid = nextStore.users.some(
          (user) => user.id === savedSessionId && user.isActive,
        );

        storeRef.current = nextStore;
        setStore(nextStore);
        sessionUserIdRef.current = sessionIsValid ? savedSessionId : null;
        setSessionUserId(sessionIsValid ? savedSessionId : null);
        if (!sessionIsValid) window.localStorage.removeItem(sessionStorageKey);
      } catch (caughtError) {
        const fallback = normalizeStore(createSeedData());
        storeRef.current = fallback;
        setStore(fallback);
        setRestoreFailed(true);
        setError(`تعذر تحميل البيانات المحلية: ${errorMessage(caughtError)}`);
      } finally {
        setIsHydrated(true);
        setIsLoading(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [sessionStorageKey, storageKey]);

  useEffect(() => {
    if (!isHydrated || restoreFailed) return;
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(store));
    } catch (caughtError) {
      queueMicrotask(() =>
        setError(`تعذر حفظ البيانات المحلية: ${errorMessage(caughtError)}`),
      );
    }
  }, [isHydrated, restoreFailed, storageKey, store]);

  const baseCurrentUser =
    store.users.find((user) => user.id === sessionUserId && user.isActive) ?? null;
  const activeSupportSession = findActiveSupportSession(
    store.supportAccessSessions,
    baseCurrentUser?.role === "super_admin" ? baseCurrentUser.id : null,
  );
  const currentUser = baseCurrentUser
    ? {
        ...baseCurrentUser,
        supportAccessActive:
          baseCurrentUser.role === "super_admin" && Boolean(activeSupportSession),
      }
    : null;

  function mutate(operation: (current: DataStore) => DataStore): DataStore {
    try {
      setError(null);
      const next = normalizeStore(operation(storeRef.current));
      storeRef.current = next;
      setStore(next);
      return next;
    } catch (caughtError) {
      setError(errorMessage(caughtError));
      throw caughtError;
    }
  }

  function requireCurrentUser(): User {
    const actor = storeRef.current.users.find(
      (user) => user.id === sessionUserIdRef.current && user.isActive,
    );
    if (!actor) throw new AuthorizationError("يرجى تسجيل الدخول أولًا");
    return {
      ...actor,
      supportAccessActive:
        actor.role === "super_admin" &&
        Boolean(findActiveSupportSession(storeRef.current.supportAccessSessions, actor.id)),
    };
  }

  function persistSession(userId: string | null): void {
    setLoginGeneration(n => n + 1);
    sessionUserIdRef.current = userId;
    setSessionUserId(userId);
    if (userId) window.localStorage.setItem(sessionStorageKey, userId);
    else window.localStorage.removeItem(sessionStorageKey);
  }

  async function login(
    credentialsOrEmail: LoginCredentials | string,
    password?: string,
  ): Promise<LoginResult | false> {
    try {
      setError(null);
      const credentials =
        typeof credentialsOrEmail === "string"
          ? { email: credentialsOrEmail, password: password ?? "" }
          : credentialsOrEmail;
      const email = credentials.email.trim().toLowerCase();
      const account = demoAccounts.find(
        (candidate) =>
          candidate.email.toLowerCase() === email && candidate.password === credentials.password,
      );
      if (!account) {
        setError("البريد الإلكتروني أو كلمة المرور غير صحيحة");
        return false;
      }

      const existing = storeRef.current.users.find((user) => user.id === account.userId);
      if (!existing) throw new ValidationError("الحساب التجريبي غير موجود");
      if (!existing.isActive) throw new AuthorizationError("هذا الحساب معطل، تواصل مع مدير النظام");

      const timestamp = nowIso();
      const next = mutate((current) => ({
        ...current,
        users: current.users.map((user) =>
          user.id === existing.id
            ? { ...user, lastLoginAt: timestamp, updatedAt: timestamp }
            : user,
        ),
      }));
      const signedInUser = next.users.find((user) => user.id === existing.id) as User;
      persistSession(signedInUser.id);
      return { user: signedInUser };
    } catch (caughtError) {
      setError(errorMessage(caughtError));
      throw caughtError;
    }
  }

  async function loginAsDemo(role: UserRole): Promise<LoginResult> {
    const account = demoAccounts.find((candidate) => candidate.role === role);
    if (!account) throw new ValidationError("لا يوجد حساب تجريبي لهذا الدور");
    const result = await login({ email: account.email, password: account.password });
    if (!result) throw new ValidationError("تعذر تسجيل الدخول بالحساب التجريبي");
    return result;
  }

  function logout(): void {
    persistSession(null);
    setError(null);
  }

  function resetDemoData(): void {
    const next = normalizeStore(createSeedData());
    storeRef.current = next;
    setStore(next);
    setError(null);
    if (!next.users.some((user) => user.id === sessionUserIdRef.current && user.isActive)) {
      persistSession(null);
    }
  }

  function startSupportAccess(reason: string, durationMinutes = 60): SupportAccessSession {
    const actor = requireCurrentUser();
    if (actor.role !== "super_admin") {
      throw new AuthorizationError("وضع الدعم متاح لمدير المنصة فقط");
    }
    const normalizedReason = reason.trim();
    if (normalizedReason.length < 10) {
      throw new ValidationError("اكتب سببًا واضحًا لا يقل عن 10 أحرف");
    }
    if (normalizedReason.length > 500) {
      throw new ValidationError("سبب الدخول أطول من الحد المسموح");
    }
    if (!Number.isInteger(durationMinutes) || durationMinutes < 15 || durationMinutes > 120) {
      throw new ValidationError("مدة الدعم يجب أن تكون بين 15 و120 دقيقة");
    }
    if (findActiveSupportSession(storeRef.current.supportAccessSessions, actor.id)) {
      throw new ValidationError("وضع الدعم مفعل بالفعل");
    }
    const startedAt = nowIso();
    const session: SupportAccessSession = {
      id: createId("support"),
      superAdminId: actor.id,
      reason: normalizedReason,
      startedAt,
      expiresAt: new Date(
        new Date(startedAt).getTime() + durationMinutes * 60_000,
      ).toISOString(),
      endedAt: null,
    };
    const next = mutate((current) => ({
      ...current,
      supportAccessSessions: [...current.supportAccessSessions, session],
    }));
    return next.supportAccessSessions.find((candidate) => candidate.id === session.id) as SupportAccessSession;
  }

  function endSupportAccess(): SupportAccessSession {
    const actor = requireCurrentUser();
    if (actor.role !== "super_admin") {
      throw new AuthorizationError("وضع الدعم متاح لمدير المنصة فقط");
    }
    const active = findActiveSupportSession(storeRef.current.supportAccessSessions, actor.id);
    if (!active) throw new ValidationError("لا توجد جلسة دعم نشطة");
    const endedAt = nowIso();
    const next = mutate((current) => ({
      ...current,
      supportAccessSessions: current.supportAccessSessions.map((session) =>
        session.id === active.id ? { ...session, endedAt } : session,
      ),
    }));
    return next.supportAccessSessions.find((candidate) => candidate.id === active.id) as SupportAccessSession;
  }

  const currentUserCanApproveGoals = canApproveGoals(currentUser, store.settings);
  const accessibleGoals = filterAccessibleGoalsWithApproval(currentUser, store.goals, store.settings).filter(
    (goal) => goal.deletedAt === null,
  );
  const accessibleTasks = filterAccessibleTasks(currentUser, store.tasks).filter(
    (task) => task.deletedAt === null,
  );
  const assignedTaskDepartmentIds = new Set(
    currentUser?.role === "department_supervisor"
      ? accessibleTasks
          .filter((task) => task.assigneeIds.includes(currentUser.id))
          .map((task) => task.departmentId)
      : [],
  );
  const accessibleDepartments = currentUserCanApproveGoals
    ? store.departments
    : currentUser?.role === "department_supervisor"
    ? store.departments.filter(
        (department) =>
          department.isActive ||
          department.id === currentUser.departmentId ||
          assignedTaskDepartmentIds.has(department.id),
      )
    : filterAccessibleDepartments(currentUser, store.departments);
  const relatedTaskUserIds = getTaskRelatedUserIds(accessibleTasks);
  const accessibleGoalIdsForActors = new Set(accessibleGoals.map((goal) => goal.id));
  const relatedGoalApprovalUserIds = new Set([
    ...store.goalApprovalEvents
      .filter((event) => accessibleGoalIdsForActors.has(event.goalId))
      .map((event) => event.actorId),
    ...store.notifications
      .filter((notification) => notification.recipientId === currentUser?.id)
      .flatMap((notification) => notification.actorId ? [notification.actorId] : []),
  ]);
  const accessibleUsers = currentUserCanApproveGoals
    ? store.users
    : currentUser?.role === "employee"
      ? store.users.filter(
          (user) => user.id === currentUser.id || relatedTaskUserIds.has(user.id) || relatedGoalApprovalUserIds.has(user.id),
        )
      : currentUser?.role === "department_supervisor"
        ? store.users.filter((user) =>
            relatedTaskUserIds.has(user.id) ||
            relatedGoalApprovalUserIds.has(user.id) ||
            filterAccessibleUsers(
              currentUser,
              [user],
              store.settings.supervisorAssigneeVisibility,
            ).length > 0,
          )
        : filterAccessibleUsers(
            currentUser,
            store.users,
            store.settings.supervisorAssigneeVisibility,
          );
  const allUsers = accessibleUsers;
  const allDepartments = accessibleDepartments.slice().sort((a, b) => a.displayOrder - b.displayOrder);
  const allGoals = accessibleGoals;
  const allTasks = accessibleTasks;
  const taskApprovalEvents = store.taskApprovalEvents.filter((event) =>
    accessibleTasks.some((task) => task.id === event.taskId),
  );
  const taskRoutingEvents = store.taskRoutingEvents.filter((event) =>
    accessibleTasks.some((task) => task.id === event.taskId),
  );
  const accessibleTaskIds = new Set(accessibleTasks.map((task) => task.id));
  const canReadAllTaskExecution = (taskId: string) => {
    if (!currentUser) return false;
    if (
      (currentUser.role === "super_admin" && currentUser.supportAccessActive) ||
      currentUser.role === "management"
    ) return true;
    const task = accessibleTasks.find((candidate) => candidate.id === taskId);
    return Boolean(
      currentUser.role === "department_supervisor" &&
        (task?.departmentId === currentUser.departmentId ||
          task?.requestingDepartmentId === currentUser.departmentId),
    );
  };
  const timeEntries = store.timeEntries.filter(
    (entry) =>
      accessibleTaskIds.has(entry.taskId) &&
      (canReadAllTaskExecution(entry.taskId) || entry.profileId === currentUser?.id),
  );
  const timePauses = store.timePauses.filter(
    (pause) =>
      accessibleTaskIds.has(pause.taskId) &&
      (canReadAllTaskExecution(pause.taskId) || pause.profileId === currentUser?.id),
  );
  const nonCompletionReports = store.nonCompletionReports.filter(
    (report) =>
      accessibleTaskIds.has(report.taskId) &&
      (canReadAllTaskExecution(report.taskId) || report.profileId === currentUser?.id),
  );
  const taskActivityEvents = store.taskActivityEvents.filter(
    (event) =>
      accessibleTaskIds.has(event.taskId) &&
      (canReadAllTaskExecution(event.taskId) ||
        event.actorId === currentUser?.id ||
        event.subjectProfileId === currentUser?.id ||
        event.eventType === "reopened" ||
        (event.actorId === null &&
          ["completed", "not_completed"].includes(event.eventType))),
  );
  const taskMessages = store.taskMessages.filter((message) =>
    accessibleTaskIds.has(message.taskId),
  );
  const taskThreadReads = store.taskThreadReads.filter(
    (read) => read.profileId === currentUser?.id && accessibleTaskIds.has(read.taskId),
  );
  const accessibleGoalIds = new Set(accessibleGoals.map((goal) => goal.id));
  const goalApprovalEvents = store.goalApprovalEvents.filter((event) =>
    accessibleGoalIds.has(event.goalId),
  );
  const notifications = store.notifications
    .filter((notification) => notification.recipientId === currentUser?.id)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const unreadNotificationCount = notifications.filter((notification) => !notification.readAt).length;
  // تبقى الجهات والمستخدمون المعطلون ظاهرين لعرض السجل التاريخي؛
  // getUsersForDepartment وحده يعيد الفعالين لأغراض الإسناد.
  const users = accessibleUsers;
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

  function getGoalById(id: string): Goal | undefined {
    return allGoals.find((goal) => goal.id === id);
  }

  function getTaskById(id: string): Task | undefined {
    return allTasks.find((task) => task.id === id);
  }

  function loadTaskActivityEvents(taskId: string): TaskActivityEvent[] {
    return taskActivityEvents
      .filter((event) => event.taskId === taskId)
      .sort((a, b) => a.occurredAt.localeCompare(b.occurredAt));
  }

  function loadTaskExecutionActivityEvents(
    taskIds: readonly string[],
  ): TaskActivityEvent[] {
    const scopedTaskIds = new Set(taskIds);
    const executionTypes = new Set<TaskActivityEvent["eventType"]>([
      "started",
      "paused",
      "resumed",
      "completed",
      "not_completed",
      "reopened",
    ]);
    return taskActivityEvents
      .filter(
        (event) =>
          scopedTaskIds.has(event.taskId) && executionTypes.has(event.eventType),
      )
      .sort((a, b) => a.occurredAt.localeCompare(b.occurredAt));
  }

  function loadRecentTaskReminderEvents(
    taskIds: readonly string[],
  ): TaskActivityEvent[] {
    const scopedTaskIds = new Set(taskIds);
    return taskActivityEvents
      .filter(
        (event) =>
          scopedTaskIds.has(event.taskId) && event.eventType === "reminder_sent",
      )
      .sort((a, b) => a.occurredAt.localeCompare(b.occurredAt));
  }

  function getUserById(id: string): User | undefined {
    return allUsers.find((user) => user.id === id);
  }

  function getDepartmentById(id: string): Department | undefined {
    return allDepartments.find((department) => department.id === id);
  }

  function getUsersForDepartment(departmentId: string): User[] {
    const actor = requireCurrentUser();
    if (
      actor.role === "department_supervisor" &&
      !actor.departmentIds.includes(departmentId)
    ) {
      throw new AuthorizationError();
    }
    return storeRef.current.users.filter(
      (user) => user.departmentIds.includes(departmentId) && user.isActive,
    );
  }

  function getAssignableUsers(
    departmentId: string,
    existingAssigneeIds: readonly string[] = [],
  ): User[] {
    const actor = requireCurrentUser();
    return getAssignableTaskUsers(
      actor,
      storeRef.current.users,
      departmentId,
      storeRef.current.settings.supervisorAssigneeVisibility,
      existingAssigneeIds,
    );
  }

  function getGoalMetrics(goalId: string) {
    const actor = requireCurrentUser();
    const goal = storeRef.current.goals.find(
      (candidate) => candidate.id === goalId && candidate.deletedAt === null,
    );
    if (!goal || !canViewGoal(actor, goal)) throw new DataProviderError("الهدف غير موجود");
    return calculateGoalMetrics(goal, storeRef.current.tasks);
  }

  function getDashboardMetrics(filters: DataFilters = {}) {
    return calculateDashboardMetrics(
      applyGoalFilters(allGoals, filters),
      applyTaskFilters(allTasks, filters),
    );
  }

  function listDeletionAuditLogs(
    input: ListDeletionAuditLogsInput,
  ): DeletionAuditLogPage {
    const actor = requireCurrentUser();
    if (!canViewDeletionAuditLogs(actor)) throw new AuthorizationError();
    return listMockDeletionAuditLogs(
      input,
      storeRef.current.departments,
      storeRef.current.users,
    );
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
      return calculateAssigneePerformance(
        storeRef.current.users.filter((user) =>
          ["management", "department_supervisor", "employee"].includes(user.role),
        ),
        applyTaskFilters(storeRef.current.tasks, filters),
      );
    }
    return calculateAssigneePerformance(
      users,
      applyTaskFilters(allTasks, filters),
    );
  }

  function validateGoalReferences(
    candidate: Pick<
      Goal,
      "id" | "departmentId" | "ownerId" | "parentGoalId" | "type" | "year" | "quarter" | "month" | "weekNumber" | "startDate" | "endDate"
    >,
    actor: User,
    requireActiveOwner = true,
  ): void {
    validateDateRange(candidate.startDate, candidate.endDate);
    if (candidate.type === "weekly") {
      if (!candidate.month || !candidate.weekNumber) {
        throw new ValidationError("اختر الشهر والأسبوع السنوي");
      }
      const period = getMonthWeekDateRange(
        candidate.year,
        candidate.month,
        candidate.weekNumber,
      );
      if (
        candidate.year !== period.year ||
        candidate.quarter !== getQuarterForMonth(candidate.month) ||
        candidate.weekNumber !== period.weekNumber ||
        candidate.startDate !== period.startDate ||
        candidate.endDate !== period.endDate
      ) {
        throw new ValidationError("فترة الهدف الأسبوعي يجب أن تطابق الأسبوع السنوي المحدد");
      }
    }
    const department = storeRef.current.departments.find(
      (item) => item.id === candidate.departmentId && item.isActive,
    );
    if (!department) throw new ValidationError("القسم المحدد غير موجود أو معطل");

    const owner = storeRef.current.users.find(
      (user) =>
        user.id === candidate.ownerId && (!requireActiveOwner || user.isActive),
    );
    if (!owner || !owner.departmentIds.includes(candidate.departmentId)) {
      throw new ValidationError("يجب اختيار مسؤول فعال من القسم نفسه");
    }

    if (candidate.parentGoalId) {
      const parent = storeRef.current.goals.find(
        (goal) => goal.id === candidate.parentGoalId && goal.deletedAt === null,
      );
      if (!parent || parent.departmentId !== candidate.departmentId) {
        throw new ValidationError("الهدف الأعلى يجب أن يكون من القسم نفسه");
      }
      if (parent.id === candidate.id) {
        throw new ValidationError("لا يمكن ربط الهدف بنفسه");
      }
    }

    if (
      !canCreateGoalInDepartment(actor, candidate.departmentId) &&
      !(actor.role === "super_admin" && actor.supportAccessActive)
    ) {
      throw new AuthorizationError();
    }
  }

  function assertWithinGoalLimit(candidate: Goal, excludeId?: string): void {
    if (["draft", "rejected"].includes(candidate.approvalStatus)) return;
    const count = storeRef.current.goals.filter(
      (goal) =>
        goal.id !== excludeId &&
        goal.deletedAt === null &&
        goal.status !== "cancelled" &&
        !["draft", "rejected"].includes(goal.approvalStatus) &&
        goal.departmentId === candidate.departmentId &&
        goal.type === candidate.type &&
        goalPeriodKey(goal) === goalPeriodKey(candidate),
    ).length;
    if (count >= storeRef.current.settings.goalLimitPerPeriod) {
      throw new GoalLimitError(storeRef.current.settings.goalLimitPerPeriod);
    }
  }

  function createGoal(input: CreateGoalInput): Goal {
    const actor = requireCurrentUser();
    if (!input.title.trim()) throw new ValidationError("اسم الهدف مطلوب");
    const timestamp = nowIso();
    const normalized = normalizeGoalPeriod({
      ...input,
      quarter: input.quarter ?? null,
      month: input.month ?? null,
      weekNumber: input.weekNumber ?? null,
      startDate: datePart(input.startDate),
      endDate: datePart(input.endDate),
    });
    const goal: Goal = {
      id: createId("goal"),
      title: input.title.trim(),
      description: input.description.trim(),
      type: normalized.type,
      year: normalized.year,
      quarter: normalized.quarter,
      month: normalized.month,
      weekNumber: normalized.weekNumber,
      departmentId: normalized.departmentId,
      ownerId: normalized.ownerId,
      parentGoalId: normalized.parentGoalId ?? null,
      startDate: normalized.startDate,
      endDate: normalized.endDate,
      status: input.status ?? "in_progress",
      approvalStatus: storeRef.current.settings.goalApprovalEnabled ? "draft" : "approved",
      submittedAt: storeRef.current.settings.goalApprovalEnabled ? null : timestamp,
      submittedBy: storeRef.current.settings.goalApprovalEnabled ? null : actor.id,
      approvedAt: storeRef.current.settings.goalApprovalEnabled ? null : timestamp,
      approvedBy: storeRef.current.settings.goalApprovalEnabled ? null : actor.id,
      approvalNote: null,
      taskCount: 0,
      completedTaskCount: 0,
      progress: 0,
      archivedAt: null,
      deletedAt: null,
      createdBy: actor.id,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    validateGoalReferences(goal, actor);
    const next = mutate((current) => ({ ...current, goals: [...current.goals, goal] }));
    return next.goals.find((item) => item.id === goal.id) as Goal;
  }

  function updateGoal(id: string, input: UpdateGoalInput): Goal {
    const actor = requireCurrentUser();
    const existing = storeRef.current.goals.find((goal) => goal.id === id);
    if (!existing || !canEditGoal(actor, existing)) throw new AuthorizationError();
    const normalized = normalizeGoalPeriod({
      ...existing,
      ...input,
      title: input.title?.trim() ?? existing.title,
      description: input.description?.trim() ?? existing.description,
      startDate: datePart(input.startDate ?? existing.startDate),
      endDate: datePart(input.endDate ?? existing.endDate),
    });
    if (!normalized.title) throw new ValidationError("اسم الهدف مطلوب");
    const timestamp = nowIso();
    const substantiveFields: (keyof Goal)[] = [
      "title", "description", "type", "year", "quarter", "month", "weekNumber",
      "departmentId", "ownerId", "parentGoalId", "startDate", "endDate",
    ];
    const requiresReapproval =
      storeRef.current.settings.goalApprovalEnabled &&
      !(actor.role === "super_admin" && actor.supportAccessActive) &&
      existing.approvalStatus === "approved" &&
      substantiveFields.some((field) => normalized[field] !== existing[field]);
    const updated: Goal = {
      ...normalized,
      id: existing.id,
      approvalStatus: requiresReapproval ? "pending" : existing.approvalStatus,
      submittedAt: requiresReapproval ? timestamp : existing.submittedAt,
      submittedBy: requiresReapproval ? actor.id : existing.submittedBy,
      approvedAt: requiresReapproval ? null : existing.approvedAt,
      approvedBy: requiresReapproval ? null : existing.approvedBy,
      approvalNote: requiresReapproval ? null : existing.approvalNote,
      updatedAt: timestamp,
    };
    validateGoalReferences(
      updated,
      actor,
      input.ownerId !== undefined || input.departmentId !== undefined,
    );
    assertWithinGoalLimit(updated, existing.id);
    const next = mutate((current) => ({
      ...current,
      goals: current.goals.map((goal) => (goal.id === id ? updated : goal)),
      goalApprovalEvents: requiresReapproval
        ? [
            ...current.goalApprovalEvents,
            {
              id: createId("goal-approval"),
              goalId: id,
              eventType: "submitted",
              actorId: actor.id,
              note: "طلب اعتماد التعديلات على الهدف",
              createdAt: timestamp,
            },
          ]
        : current.goalApprovalEvents,
      notifications: requiresReapproval
        ? [
            ...current.notifications,
            ...createGoalNotifications(
              current,
              "goal_approval_resubmitted",
              updated,
              actor,
              timestamp,
            ),
          ]
        : current.notifications,
    }));
    return next.goals.find((goal) => goal.id === id) as Goal;
  }

  function deletePendingGoal(input: DeletePendingGoalInput): void {
    const actor = requireCurrentUser();
    const existing = storeRef.current.goals.find(
      (goal) => goal.id === input.goalId,
    );
    if (!existing || !canDeletePendingGoal(actor, existing)) {
      throw new AuthorizationError("ليس لديك صلاحية حذف هذا الهدف.");
    }
    const normalized = normalizePendingGoalDeletionInput(input);
    const reasonError = getPendingGoalDeletionReasonError(normalized);
    if (reasonError) throw new ValidationError(reasonError);
    const relationshipError = getPendingGoalDeletionRelationshipError(
      input.goalId,
      storeRef.current.goals,
      storeRef.current.tasks,
    );
    if (relationshipError) throw new ValidationError(relationshipError);
    const timestamp = nowIso();
    mutate((current) => ({
      ...current,
      goals: current.goals.map((goal) =>
        goal.id === input.goalId
          ? { ...goal, deletedAt: timestamp, updatedAt: timestamp }
          : goal,
      ),
      notifications: current.notifications.map((notification) =>
        notification.goalId === input.goalId &&
        notification.readAt === null &&
        ["goal_approval_submitted", "goal_approval_resubmitted"].includes(
          notification.type,
        )
          ? { ...notification, readAt: timestamp }
          : notification,
      ),
    }));
  }

  function archiveGoal(id: string): Goal {
    const actor = requireCurrentUser();
    const existing = storeRef.current.goals.find((goal) => goal.id === id);
    if (!existing || !canEditGoal(actor, existing)) throw new AuthorizationError();
    const timestamp = nowIso();
    const next = mutate((current) => ({
      ...current,
      goals: current.goals.map((goal) =>
        goal.id === id
          ? { ...goal, archivedAt: timestamp, status: "archived", updatedAt: timestamp }
          : goal,
      ),
    }));
    return next.goals.find((goal) => goal.id === id) as Goal;
  }

  function restoreGoal(id: string): Goal {
    const actor = requireCurrentUser();
    if (!canEditArchivedData(actor)) throw new AuthorizationError();
    const existing = storeRef.current.goals.find((goal) => goal.id === id && goal.archivedAt);
    if (!existing) throw new DataProviderError("الهدف المؤرشف غير موجود");
    const next = mutate((current) => ({
      ...current,
      goals: current.goals.map((goal) =>
        goal.id === id
          ? { ...goal, archivedAt: null, status: "in_progress", updatedAt: nowIso() }
          : goal,
      ),
    }));
    return next.goals.find((goal) => goal.id === id) as Goal;
  }

  function cancelGoal(id: string): Goal {
    return updateGoal(id, { status: "cancelled" });
  }

  function createGoalApprovalEvent(
    goalId: string,
    eventType: GoalApprovalEvent["eventType"],
    actorId: string,
    note: string | null,
    createdAt: string,
  ): GoalApprovalEvent {
    return { id: createId("goal-approval"), goalId, eventType, actorId, note, createdAt };
  }

  function submitGoalForApproval(id: string): Goal {
    const actor = requireCurrentUser();
    const existing = storeRef.current.goals.find((goal) => goal.id === id && !goal.deletedAt);
    if (!existing || !canEditGoal(actor, existing)) throw new AuthorizationError();
    if (!["draft", "changes_requested"].includes(existing.approvalStatus)) {
      throw new ValidationError("لا يمكن إرسال الهدف من حالته الحالية");
    }
    const timestamp = nowIso();
    const approvalStatus: GoalApprovalStatus = storeRef.current.settings.goalApprovalEnabled
      ? "pending"
      : "approved";
    assertWithinGoalLimit({ ...existing, approvalStatus });
    const next = mutate((current) => ({
      ...current,
      goals: current.goals.map((goal) => goal.id === id ? {
        ...goal,
        approvalStatus,
        submittedAt: timestamp,
        submittedBy: actor.id,
        approvedAt: approvalStatus === "approved" ? timestamp : null,
        approvedBy: approvalStatus === "approved" ? actor.id : null,
        approvalNote: null,
        updatedAt: timestamp,
      } : goal),
      goalApprovalEvents: [
        ...current.goalApprovalEvents,
        createGoalApprovalEvent(id, approvalStatus === "approved" ? "approved" : "submitted", actor.id, null, timestamp),
      ],
      notifications: approvalStatus === "pending"
        ? [
            ...current.notifications,
            ...createGoalNotifications(
              current,
              existing.approvalStatus === "changes_requested"
                ? "goal_approval_resubmitted"
                : "goal_approval_submitted",
              { ...existing, approvalStatus, submittedAt: timestamp, submittedBy: actor.id },
              actor,
              timestamp,
            ),
          ]
        : current.notifications,
    }));
    return next.goals.find((goal) => goal.id === id) as Goal;
  }

  function withdrawGoalApproval(id: string): Goal {
    const actor = requireCurrentUser();
    const existing = storeRef.current.goals.find((goal) => goal.id === id && !goal.deletedAt);
    if (!existing || existing.approvalStatus !== "pending") {
      throw new ValidationError("الهدف ليس بانتظار الاعتماد");
    }
    if (!(actor.role === "super_admin" && actor.supportAccessActive) && existing.createdBy !== actor.id) throw new AuthorizationError();
    const timestamp = nowIso();
    const next = mutate((current) => ({
      ...current,
      goals: current.goals.map((goal) => goal.id === id ? {
        ...goal,
        approvalStatus: "draft",
        submittedAt: null,
        submittedBy: null,
        approvalNote: null,
        updatedAt: timestamp,
      } : goal),
      goalApprovalEvents: [
        ...current.goalApprovalEvents,
        createGoalApprovalEvent(id, "withdrawn", actor.id, null, timestamp),
      ],
    }));
    return next.goals.find((goal) => goal.id === id) as Goal;
  }

  function reviewGoalApproval(
    id: string,
    decision: Extract<GoalApprovalStatus, "approved" | "changes_requested" | "rejected">,
    note = "",
  ): Goal {
    const actor = requireCurrentUser();
    if (!canApproveGoals(actor, storeRef.current.settings)) throw new AuthorizationError();
    const existing = storeRef.current.goals.find((goal) => goal.id === id && !goal.deletedAt);
    if (!existing || existing.approvalStatus !== "pending") {
      throw new ValidationError("الهدف ليس بانتظار الاعتماد");
    }
    if (!(actor.role === "super_admin" && actor.supportAccessActive) && existing.createdBy === actor.id) {
      throw new AuthorizationError("لا يمكنك اعتماد هدف أنشأته بنفسك");
    }
    const normalizedNote = note.trim();
    if (decision !== "approved" && normalizedNote.length < 3) {
      throw new ValidationError("اكتب سبب الإرجاع أو الرفض");
    }
    const timestamp = nowIso();
    const next = mutate((current) => ({
      ...current,
      goals: current.goals.map((goal) => goal.id === id ? {
        ...goal,
        approvalStatus: decision,
        approvedAt: decision === "approved" ? timestamp : null,
        approvedBy: decision === "approved" ? actor.id : null,
        approvalNote: normalizedNote || null,
        updatedAt: timestamp,
      } : goal),
      goalApprovalEvents: [
        ...current.goalApprovalEvents,
        createGoalApprovalEvent(id, decision, actor.id, normalizedNote || null, timestamp),
      ],
      notifications: [
        ...current.notifications,
        ...createGoalNotifications(
          current,
          decision === "approved"
            ? "goal_approved"
            : decision === "changes_requested"
              ? "goal_changes_requested"
              : "goal_rejected",
          { ...existing, approvalStatus: decision, approvalNote: normalizedNote || null },
          actor,
          timestamp,
          normalizedNote,
        ),
      ],
    }));
    return next.goals.find((goal) => goal.id === id) as Goal;
  }

  function markNotificationRead(id: string): AppNotification {
    const actor = requireCurrentUser();
    const existing = storeRef.current.notifications.find(
      (notification) => notification.id === id && notification.recipientId === actor.id,
    );
    if (!existing) throw new AuthorizationError("الإشعار غير موجود أو غير متاح");
    if (existing.readAt) return existing;
    const timestamp = nowIso();
    const next = mutate((current) => ({
      ...current,
      notifications: current.notifications.map((notification) =>
        notification.id === id ? { ...notification, readAt: timestamp } : notification,
      ),
    }));
    return next.notifications.find((notification) => notification.id === id) as AppNotification;
  }

  function markAllNotificationsRead(): void {
    const actor = requireCurrentUser();
    const timestamp = nowIso();
    mutate((current) => ({
      ...current,
      notifications: current.notifications.map((notification) =>
        notification.recipientId === actor.id && !notification.readAt
          ? { ...notification, readAt: timestamp }
          : notification,
      ),
    }));
  }

  function createTaskMessage(
    taskId: string,
    rawBody: string,
    rawMentionedUserIds: string[] = [],
  ): TaskMessage {
    const actor = requireCurrentUser();
    const task = storeRef.current.tasks.find(
      (candidate) => candidate.id === taskId && !candidate.deletedAt,
    );
    if (!task || !canAccessTaskConversation(actor, task)) throw new AuthorizationError();
    const body = rawBody.trim();
    if (!body) throw new ValidationError("اكتب ملاحظة قبل الإرسال");
    if (body.length > 2000) throw new ValidationError("الملاحظة أطول من 2000 حرف");

    const participantIds = new Set(getTaskParticipantIds(task, storeRef.current.users));
    const mentionedUserIds = [...new Set(rawMentionedUserIds)].filter(
      (userId) => userId !== actor.id && participantIds.has(userId),
    );
    if (mentionedUserIds.length !== new Set(rawMentionedUserIds.filter((id) => id !== actor.id)).size) {
      throw new ValidationError("أحد المستخدمين المشار إليهم غير مشارك في المهمة");
    }

    const timestamp = nowIso();
    const message: TaskMessage = {
      id: createId("task-message"),
      taskId,
      authorId: actor.id,
      body,
      mentionedUserIds,
      createdAt: timestamp,
    };

    const passiveRecipientIds = new Set<string>();
    for (const user of storeRef.current.users) {
      if (!user.isActive || user.id === actor.id || mentionedUserIds.includes(user.id)) continue;
      if (task.assigneeIds.includes(user.id) || user.id === task.responsibleSupervisorId) {
        passiveRecipientIds.add(user.id);
      }
      if (
        user.role === "department_supervisor" &&
        (user.departmentIds.includes(task.requestingDepartmentId) ||
          user.departmentIds.includes(task.executingDepartmentId))
      ) {
        passiveRecipientIds.add(user.id);
      }
    }
    const notifications: AppNotification[] = [
      ...mentionedUserIds.map((recipientId) => ({
        id: createId("notification"),
        type: "task_mentioned" as const,
        recipientId,
        actorId: actor.id,
        goalId: null,
        taskId,
        taskMessageId: message.id,
        title: "تمت الإشارة إليك في ملاحظة",
        message: `${actor.fullName} أشار إليك في مهمة «${task.title}».`,
        readAt: null,
        createdAt: timestamp,
      })),
      ...[...passiveRecipientIds].map((recipientId) => ({
        id: createId("notification"),
        type: "task_message_created" as const,
        recipientId,
        actorId: actor.id,
        goalId: null,
        taskId,
        taskMessageId: message.id,
        title: "ملاحظة جديدة على المهمة",
        message: `أضاف ${actor.fullName} ملاحظة على مهمة «${task.title}».`,
        readAt: null,
        createdAt: timestamp,
      })),
    ];

    const next = mutate((current) => ({
      ...current,
      taskMessages: [...current.taskMessages, message],
      taskThreadReads: [
        ...current.taskThreadReads.filter(
          (read) => !(read.taskId === taskId && read.profileId === actor.id),
        ),
        { taskId, profileId: actor.id, lastReadAt: timestamp },
      ],
      notifications: [...current.notifications, ...notifications],
    }));
    return next.taskMessages.find((candidate) => candidate.id === message.id) as TaskMessage;
  }

  function markTaskThreadRead(taskId: string): TaskThreadRead {
    const actor = requireCurrentUser();
    const task = storeRef.current.tasks.find((candidate) => candidate.id === taskId);
    if (!task || !canAccessTaskConversation(actor, task)) throw new AuthorizationError();
    const read: TaskThreadRead = { taskId, profileId: actor.id, lastReadAt: nowIso() };
    const next = mutate((current) => ({
      ...current,
      taskThreadReads: [
        ...current.taskThreadReads.filter(
          (candidate) => !(candidate.taskId === taskId && candidate.profileId === actor.id),
        ),
        read,
      ],
    }));
    return next.taskThreadReads.find(
      (candidate) => candidate.taskId === taskId && candidate.profileId === actor.id,
    ) as TaskThreadRead;
  }

  function validateTaskReferences(
    candidate: Pick<Task, "departmentId" | "parentTaskId" | "requestingDepartmentId" | "executingDepartmentId" | "responsibleSupervisorId" | "goalId" | "assigneeIds" | "plannedDate" | "dueDate">,
    actor: User,
    requireActiveAssignees = true,
  ): void {
    validateDateRange(candidate.plannedDate, candidate.dueDate);
    const department = storeRef.current.departments.find(
      (item) => item.id === candidate.departmentId && item.isActive,
    );
    if (!department) throw new ValidationError("القسم المحدد غير موجود أو معطل");
    const parent = candidate.parentTaskId
      ? storeRef.current.tasks.find(
          (task) => task.id === candidate.parentTaskId && task.deletedAt === null,
        )
      : null;
    if (candidate.parentTaskId && !parent) {
      throw new ValidationError("المهمة الرئيسية غير موجودة");
    }
    const canCreateDetail = Boolean(
      parent &&
        actor.role === "department_supervisor" &&
        parent.responsibleSupervisorId === actor.id &&
        actor.departmentId === parent.executingDepartmentId &&
        candidate.departmentId === actor.departmentId,
    );
    if (
      !canCreateDetail &&
      !canCreateTaskInDepartment(actor, candidate.departmentId) &&
      !(actor.role === "super_admin" && actor.supportAccessActive)
    ) {
      throw new AuthorizationError();
    }
    if (parent) {
      if (candidate.goalId) {
        throw new ValidationError("المهام التفصيلية لا ترتبط بالهدف مباشرة");
      }
      if (
        candidate.requestingDepartmentId !== parent.requestingDepartmentId ||
        candidate.executingDepartmentId !== parent.executingDepartmentId
      ) {
        throw new ValidationError("نطاق المهمة التفصيلية لا يطابق المهمة الرئيسية");
      }
    }

    if (candidate.goalId) {
      const goal = storeRef.current.goals.find(
        (item) => item.id === candidate.goalId && item.deletedAt === null,
      );
      if (!goal || goal.departmentId !== candidate.departmentId) {
        throw new ValidationError("الهدف المرتبط يجب أن يكون من القسم نفسه");
      }
      if (goal.approvalStatus !== "approved") {
        throw new ValidationError("لا يمكن ربط مهمة بهدف غير معتمد");
      }
    }

    if (candidate.assigneeIds.length === 0) {
      throw new ValidationError("اختر مسؤولًا واحدًا على الأقل للمهمة");
    }
    const uniqueAssignees = new Set(candidate.assigneeIds);
    if (uniqueAssignees.size !== candidate.assigneeIds.length) {
      throw new ValidationError("لا يمكن تكرار المسؤول عن المهمة");
    }
    const assigneesAreValid = candidate.assigneeIds.every((id) => {
      const assignee = storeRef.current.users.find((user) => user.id === id);
      if (!assignee) return false;
      if (!requireActiveAssignees) return true;
      return canAssignUserToTask(
        actor,
        assignee,
        candidate.departmentId,
        storeRef.current.settings.supervisorAssigneeVisibility,
      );
    });
    if (!assigneesAreValid) {
      throw new ValidationError("أحد المسؤولين غير فعال أو خارج نطاق الإسناد المسموح");
    }
  }

  function createTask(input: CreateTaskInput): Task {
    const actor = requireCurrentUser();
    if (!input.title.trim()) throw new ValidationError("اسم المهمة مطلوب");
    const timestamp = nowIso();
    const status = input.status ?? "not_started";
    const task: Task = {
      id: createId("task"),
      title: input.title.trim(),
      notes: input.notes?.trim() ?? "",
      day: getWeekDayFromDate(input.plannedDate),
      plannedDate: datePart(input.plannedDate),
      dueDate: datePart(input.dueDate),
      departmentId: input.departmentId,
      parentTaskId: input.parentTaskId ?? null,
      requestingDepartmentId: input.requestingDepartmentId ?? input.departmentId,
      executingDepartmentId: input.executingDepartmentId ?? input.departmentId,
      responsibleSupervisorId: input.responsibleSupervisorId ?? null,
      requestedExecutingDepartmentId: null,
      routingStatus: "not_required",
      routingSubmittedAt: null,
      routingReviewedAt: null,
      routingReviewedBy: null,
      routingNote: null,
      executionMode: input.executionMode ?? "employee",
      progress: status === "completed" ? 100 : 0,
      detailTaskCount: 0,
      completedDetailTaskCount: 0,
      goalId: input.parentTaskId ? null : input.goalId ?? null,
      assigneeIds: [...new Set(input.assigneeIds)],
      priority: input.priority,
      status,
      approvalStatus: "approved",
      submittedAt: timestamp,
      reviewedAt: timestamp,
      reviewedBy: actor.id,
      approvalNote: null,
      completedAt: status === "completed" ? (input.completedAt ?? timestamp) : null,
      timerEnabled: input.timerEnabled ?? false,
      estimatedMinutes: input.estimatedMinutes ?? null,
      delayDays: 0,
      archivedAt: null,
      deletedAt: null,
      createdBy: actor.id,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    validateTaskReferences(task, actor);
    const activityEvents = task.assigneeIds.map((assigneeId) =>
      createTaskActivityEvent(task.id, "assigned", actor.id, assigneeId, timestamp),
    );
    if (task.status === "completed") {
      activityEvents.push(
        createTaskActivityEvent(task.id, "completed", actor.id, null, timestamp),
      );
    }
    const next = mutate((current) => ({
      ...current,
      tasks: [...current.tasks, task],
      taskActivityEvents: [...current.taskActivityEvents, ...activityEvents],
    }));
    return next.tasks.find((item) => item.id === task.id) as Task;
  }

  function submitEmployeeTask(input: SubmitEmployeeTaskInput): Task {
    const actor = requireCurrentUser();
    if (!canSubmitEmployeeTaskInDepartment(actor, input.departmentId)) {
      throw new AuthorizationError();
    }
    if (!input.title.trim()) throw new ValidationError("اسم المهمة مطلوب");
    validateDateRange(input.plannedDate, input.dueDate);
    const department = storeRef.current.departments.find(
      (item) => item.id === input.departmentId && item.isActive,
    );
    if (!department) throw new ValidationError("القسم المحدد غير موجود أو معطل");
    const supervisors = storeRef.current.users.filter(
      (user) =>
        user.isActive &&
        user.role === "department_supervisor" &&
        user.departmentIds.includes(input.departmentId),
    );
    if (supervisors.length === 0) {
      throw new ValidationError("لا يوجد مشرف فعال لهذا القسم. تواصل مع مدير النظام قبل إرسال المهمة");
    }

    const timestamp = nowIso();
    const task: Task = {
      id: createId("task"),
      title: input.title.trim(),
      notes: input.notes?.trim() ?? "",
      day: getWeekDayFromDate(input.plannedDate),
      plannedDate: datePart(input.plannedDate),
      dueDate: datePart(input.dueDate),
      departmentId: input.departmentId,
      parentTaskId: null,
      requestingDepartmentId: input.departmentId,
      executingDepartmentId: input.departmentId,
      responsibleSupervisorId: null,
      requestedExecutingDepartmentId: null,
      routingStatus: "not_required",
      routingSubmittedAt: null,
      routingReviewedAt: null,
      routingReviewedBy: null,
      routingNote: null,
      executionMode: "employee",
      progress: 0,
      detailTaskCount: 0,
      completedDetailTaskCount: 0,
      goalId: null,
      assigneeIds: [actor.id],
      priority: input.priority,
      status: "not_started",
      approvalStatus: "pending",
      submittedAt: timestamp,
      reviewedAt: null,
      reviewedBy: null,
      approvalNote: null,
      completedAt: null,
      timerEnabled: false,
      estimatedMinutes: null,
      delayDays: 0,
      archivedAt: null,
      deletedAt: null,
      createdBy: actor.id,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    const next = mutate((current) => ({
      ...current,
      tasks: [...current.tasks, task],
      taskApprovalEvents: [
        ...current.taskApprovalEvents,
        createTaskApprovalEvent(task.id, "submitted", actor.id, null, timestamp),
      ],
      notifications: [
        ...current.notifications,
        ...createTaskNotifications(
          current,
          "task_approval_submitted",
          task,
          actor,
          timestamp,
        ),
      ],
    }));
    return next.tasks.find((item) => item.id === task.id) as Task;
  }

  function resubmitEmployeeTask(id: string, input: SubmitEmployeeTaskInput): Task {
    const actor = requireCurrentUser();
    const existing = storeRef.current.tasks.find((task) => task.id === id);
    if (!existing || !canEditOwnTaskSubmission(actor, existing)) {
      throw new AuthorizationError();
    }
    if (input.departmentId !== existing.departmentId) {
      throw new ValidationError("لا يمكن تغيير قسم المهمة بعد إعادتها للتعديل");
    }
    if (!input.title.trim()) throw new ValidationError("اسم المهمة مطلوب");
    validateDateRange(input.plannedDate, input.dueDate);
    const timestamp = nowIso();
    const updated: Task = {
      ...existing,
      title: input.title.trim(),
      notes: input.notes?.trim() ?? "",
      plannedDate: datePart(input.plannedDate),
      dueDate: datePart(input.dueDate),
      day: getWeekDayFromDate(input.plannedDate),
      priority: input.priority,
      approvalStatus: "pending",
      submittedAt: timestamp,
      reviewedAt: null,
      reviewedBy: null,
      approvalNote: null,
      updatedAt: timestamp,
    };
    const next = mutate((current) => ({
      ...current,
      tasks: current.tasks.map((task) => (task.id === id ? updated : task)),
      taskApprovalEvents: [
        ...current.taskApprovalEvents,
        createTaskApprovalEvent(id, "submitted", actor.id, null, timestamp),
      ],
      notifications: [
        ...current.notifications,
        ...createTaskNotifications(
          current,
          "task_approval_resubmitted",
          updated,
          actor,
          timestamp,
        ),
      ],
    }));
    return next.tasks.find((task) => task.id === id) as Task;
  }

  function reviewTaskApproval(id: string, input: ReviewTaskApprovalInput): Task {
    const actor = requireCurrentUser();
    const existing = storeRef.current.tasks.find((task) => task.id === id);
    if (!existing || !canReviewTaskApproval(actor, existing)) {
      throw new AuthorizationError();
    }
    const note = input.note?.trim() ?? "";
    if (input.decision !== "approved" && note.length < 5) {
      throw new ValidationError("اكتب سببًا واضحًا لا يقل عن 5 أحرف");
    }
    const timestamp = nowIso();
    const supervisor = actor.role === "department_supervisor"
      ? actor
      : storeRef.current.users.find(
          (user) =>
            user.isActive &&
            user.role === "department_supervisor" &&
            user.departmentIds.includes(existing.departmentId),
        );
    const candidate: Task = {
      ...existing,
      ...(input.updates ?? {}),
      title: input.updates?.title?.trim() ?? existing.title,
      notes: input.updates?.notes?.trim() ?? existing.notes,
      plannedDate: datePart(input.updates?.plannedDate ?? existing.plannedDate),
      dueDate: datePart(input.updates?.dueDate ?? existing.dueDate),
      day: getWeekDayFromDate(input.updates?.plannedDate ?? existing.plannedDate),
      assigneeIds: [...new Set(input.updates?.assigneeIds ?? existing.assigneeIds)],
      responsibleSupervisorId: supervisor?.id ?? existing.responsibleSupervisorId,
      status: "not_started",
      completedAt: null,
      approvalStatus: input.decision,
      reviewedAt: timestamp,
      reviewedBy: actor.id,
      approvalNote: note || null,
      updatedAt: timestamp,
    };
    if (!candidate.title) throw new ValidationError("اسم المهمة مطلوب");
    if (input.decision === "approved") validateTaskReferences(candidate, actor, true);
    const activityEvents = input.decision === "approved"
      ? candidate.assigneeIds.map((assigneeId) =>
          createTaskActivityEvent(id, "assigned", actor.id, assigneeId, timestamp),
        )
      : [];
    const notificationType = input.decision === "approved"
      ? "task_approved"
      : input.decision === "changes_requested"
        ? "task_changes_requested"
        : "task_rejected";
    const next = mutate((current) => ({
      ...current,
      tasks: current.tasks.map((task) => (task.id === id ? candidate : task)),
      taskApprovalEvents: [
        ...current.taskApprovalEvents,
        createTaskApprovalEvent(id, input.decision, actor.id, note || null, timestamp),
      ],
      taskActivityEvents: [...current.taskActivityEvents, ...activityEvents],
      notifications: [
        ...current.notifications,
        ...createTaskNotifications(
          current,
          notificationType,
          candidate,
          actor,
          timestamp,
          note,
        ),
      ],
    }));
    return next.tasks.find((task) => task.id === id) as Task;
  }

  function submitCrossDepartmentTask(input: SubmitCrossDepartmentTaskInput): Task {
    const actor = requireCurrentUser();
    if (
      actor.role !== "department_supervisor" ||
      actor.departmentId !== input.departmentId
    ) {
      throw new AuthorizationError();
    }
    if (!input.title.trim()) throw new ValidationError("اسم المهمة مطلوب");
    validateDateRange(input.plannedDate, input.dueDate);
    const requestedDepartmentId = input.requestedExecutingDepartmentId;
    if (!requestedDepartmentId || requestedDepartmentId === input.departmentId) {
      throw new ValidationError("اختر قسمًا آخر مطلوبًا لتنفيذ المهمة");
    }
    const requestedDepartment = storeRef.current.departments.find(
      (department) => department.id === requestedDepartmentId && department.isActive,
    );
    if (!requestedDepartment) {
      throw new ValidationError("القسم المطلوب غير موجود أو معطل");
    }
    if (input.goalId) {
      const goal = storeRef.current.goals.find(
        (candidate) =>
          candidate.id === input.goalId &&
          candidate.departmentId === input.departmentId &&
          candidate.approvalStatus === "approved" &&
          !candidate.deletedAt,
      );
      if (!goal) throw new ValidationError("الهدف المرتبط غير متاح أو غير معتمد");
    }
    const directRouting = canSupervisorRouteDirectly(
      storeRef.current.settings,
      actor,
      requestedDepartmentId,
    );
    const targetSupervisors = storeRef.current.users.filter(
      (user) =>
        user.isActive &&
        user.role === "department_supervisor" &&
        user.departmentIds.includes(requestedDepartmentId),
    );
    let responsibleSupervisorId: string | null = null;
    if (directRouting) {
      const selected = input.responsibleSupervisorId
        ? targetSupervisors.find((user) => user.id === input.responsibleSupervisorId)
        : targetSupervisors.length === 1
          ? targetSupervisors[0]
          : undefined;
      if (!selected) {
        throw new ValidationError(
          targetSupervisors.length === 0
            ? "لا يوجد مشرف فعال في القسم المنفذ"
            : "اختر المشرف المستلم للمهمة",
        );
      }
      responsibleSupervisorId = selected.id;
    } else {
      const managementExists = storeRef.current.users.some(
        (user) => user.isActive && user.role === "management",
      );
      if (!managementExists) {
        throw new ValidationError("لا توجد جهة إدارة فعالة لتوجيه المهمة");
      }
    }

    const timestamp = nowIso();
    const task: Task = {
      id: createId("task"),
      title: input.title.trim(),
      notes: input.notes?.trim() ?? "",
      day: getWeekDayFromDate(input.plannedDate),
      plannedDate: datePart(input.plannedDate),
      dueDate: datePart(input.dueDate),
      departmentId: input.departmentId,
      parentTaskId: null,
      requestingDepartmentId: input.departmentId,
      executingDepartmentId: requestedDepartmentId,
      responsibleSupervisorId,
      requestedExecutingDepartmentId: requestedDepartmentId,
      routingStatus: directRouting ? "routed_external" : "pending_management",
      routingSubmittedAt: timestamp,
      routingReviewedAt: directRouting ? timestamp : null,
      routingReviewedBy: directRouting ? actor.id : null,
      routingNote: directRouting ? "توجيه مباشر وفق سياسة النظام" : null,
      executionMode: "supervisor",
      progress: 0,
      detailTaskCount: 0,
      completedDetailTaskCount: 0,
      goalId: input.goalId ?? null,
      assigneeIds: responsibleSupervisorId ? [responsibleSupervisorId] : [],
      priority: input.priority,
      status: "not_started",
      approvalStatus: "approved",
      submittedAt: timestamp,
      reviewedAt: timestamp,
      reviewedBy: actor.id,
      approvalNote: null,
      completedAt: null,
      timerEnabled: false,
      estimatedMinutes: null,
      delayDays: 0,
      archivedAt: null,
      deletedAt: null,
      createdBy: actor.id,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    const next = mutate((current) => ({
      ...current,
      tasks: [...current.tasks, task],
      taskRoutingEvents: [
        ...current.taskRoutingEvents,
        createTaskRoutingEvent(
          task.id,
          directRouting ? "routed_external" : "submitted",
          actor.id,
          requestedDepartmentId,
          directRouting ? requestedDepartmentId : null,
          directRouting ? "توجيه مباشر وفق سياسة النظام" : null,
          timestamp,
        ),
      ],
      notifications: [
        ...current.notifications,
        ...createTaskRoutingNotifications(
          current,
          directRouting ? "task_routed_direct" : "task_routing_submitted",
          task,
          actor,
          timestamp,
        ),
      ],
      taskActivityEvents: responsibleSupervisorId
        ? [
            ...current.taskActivityEvents,
            createTaskActivityEvent(
              task.id,
              "assigned",
              actor.id,
              responsibleSupervisorId,
              timestamp,
            ),
          ]
        : current.taskActivityEvents,
    }));
    return next.tasks.find((candidate) => candidate.id === task.id) as Task;
  }

  function reviewTaskRouting(id: string, input: ReviewTaskRoutingInput): Task {
    const actor = requireCurrentUser();
    const existing = storeRef.current.tasks.find((task) => task.id === id);
    if (!existing || !canReviewTaskRouting(actor, existing)) {
      throw new AuthorizationError();
    }
    const requestedDepartmentId = existing.requestedExecutingDepartmentId;
    if (!requestedDepartmentId) {
      throw new ValidationError("القسم المطلوب غير محفوظ في المهمة");
    }
    const note = input.note?.trim() ?? "";
    if (input.decision === "returned_internal" && note.length < 5) {
      throw new ValidationError("سبب الإعادة إلزامي ويجب ألا يقل عن 5 أحرف");
    }
    const timestamp = nowIso();
    let responsibleSupervisorId: string | null = null;
    let assigneeIds: string[] = [];
    let executingDepartmentId = existing.requestingDepartmentId;

    if (input.decision === "routed_external") {
      const supervisors = storeRef.current.users.filter(
        (user) =>
          user.isActive &&
          user.role === "department_supervisor" &&
          user.departmentIds.includes(requestedDepartmentId),
      );
      if (supervisors.length === 0) {
        throw new ValidationError("لا يوجد مشرف فعال في القسم المطلوب");
      }
      const selected = input.responsibleSupervisorId
        ? supervisors.find((user) => user.id === input.responsibleSupervisorId)
        : supervisors.length === 1
          ? supervisors[0]
          : undefined;
      if (!selected) {
        throw new ValidationError("اختر المشرف المستلم للقسم المطلوب");
      }
      responsibleSupervisorId = selected.id;
      assigneeIds = [selected.id];
      executingDepartmentId = requestedDepartmentId;
    }

    const updated: Task = {
      ...existing,
      executingDepartmentId,
      responsibleSupervisorId,
      assigneeIds,
      routingStatus: input.decision,
      routingReviewedAt: timestamp,
      routingReviewedBy: actor.id,
      routingNote: note || null,
      updatedAt: timestamp,
    };
    const eventType = input.decision === "routed_external"
      ? "routed_external"
      : "returned_internal";
    const notificationType = input.decision === "routed_external"
      ? "task_routed_external"
      : "task_returned_internal";
    const next = mutate((current) => ({
      ...current,
      tasks: current.tasks.map((task) => (task.id === id ? updated : task)),
      taskRoutingEvents: [
        ...current.taskRoutingEvents,
        createTaskRoutingEvent(
          id,
          eventType,
          actor.id,
          requestedDepartmentId,
          executingDepartmentId,
          note || null,
          timestamp,
        ),
      ],
      taskActivityEvents: input.decision === "routed_external" && responsibleSupervisorId
        ? [
            ...current.taskActivityEvents,
            createTaskActivityEvent(
              id,
              "assigned",
              actor.id,
              responsibleSupervisorId,
              timestamp,
            ),
          ]
        : current.taskActivityEvents,
      notifications: [
        ...current.notifications,
        ...createTaskRoutingNotifications(
          current,
          notificationType,
          updated,
          actor,
          timestamp,
          note,
        ),
      ],
    }));
    return next.tasks.find((task) => task.id === id) as Task;
  }

  function activateReturnedTask(id: string, input: ActivateReturnedTaskInput): Task {
    const actor = requireCurrentUser();
    const existing = storeRef.current.tasks.find((task) => task.id === id);
    if (!existing || !canActivateReturnedTask(actor, existing)) {
      throw new AuthorizationError();
    }
    const timestamp = nowIso();
    const updated: Task = {
      ...existing,
      ...input,
      title: input.title?.trim() ?? existing.title,
      notes: input.notes?.trim() ?? existing.notes,
      plannedDate: datePart(input.plannedDate ?? existing.plannedDate),
      dueDate: datePart(input.dueDate ?? existing.dueDate),
      day: getWeekDayFromDate(input.plannedDate ?? existing.plannedDate),
      executingDepartmentId: existing.requestingDepartmentId,
      responsibleSupervisorId: actor.id,
      assigneeIds: [...new Set(input.assigneeIds)],
      routingStatus: "not_required",
      status: "not_started",
      completedAt: null,
      updatedAt: timestamp,
    };
    validateTaskReferences(updated, actor, true);
    const next = mutate((current) => ({
      ...current,
      tasks: current.tasks.map((task) => (task.id === id ? updated : task)),
      taskRoutingEvents: [
        ...current.taskRoutingEvents,
        createTaskRoutingEvent(
          id,
          "activated_internal",
          actor.id,
          existing.requestedExecutingDepartmentId ?? existing.executingDepartmentId,
          existing.requestingDepartmentId,
          existing.routingNote,
          timestamp,
        ),
      ],
      taskActivityEvents: [
        ...current.taskActivityEvents,
        ...updated.assigneeIds.map((assigneeId) =>
          createTaskActivityEvent(id, "assigned", actor.id, assigneeId, timestamp),
        ),
      ],
      notifications: [
        ...current.notifications,
        ...createTaskRoutingNotifications(
          current,
          "task_internal_activated",
          updated,
          actor,
          timestamp,
        ),
      ],
    }));
    return next.tasks.find((task) => task.id === id) as Task;
  }

  function updateTask(id: string, input: UpdateTaskInput): Task {
    const actor = requireCurrentUser();
    const existing = storeRef.current.tasks.find((task) => task.id === id);
    if (!existing || !canEditTask(actor, existing)) throw new AuthorizationError();
    const nextStatus = input.status ?? existing.status;
    const completedAt =
      nextStatus === "completed"
        ? (input.completedAt ?? existing.completedAt ?? nowIso())
        : null;
    const updated: Task = {
      ...existing,
      ...input,
      title: input.title?.trim() ?? existing.title,
      notes: input.notes?.trim() ?? existing.notes,
      plannedDate: datePart(input.plannedDate ?? existing.plannedDate),
      dueDate: datePart(input.dueDate ?? existing.dueDate),
      day: getWeekDayFromDate(input.plannedDate ?? existing.plannedDate),
      goalId: input.goalId === undefined ? existing.goalId : input.goalId,
      assigneeIds: input.assigneeIds ? [...new Set(input.assigneeIds)] : existing.assigneeIds,
      status: nextStatus,
      completedAt,
      updatedAt: nowIso(),
    };
    if (!updated.title) throw new ValidationError("اسم المهمة مطلوب");
    validateTaskReferences(
      updated,
      actor,
      input.assigneeIds !== undefined || input.departmentId !== undefined,
    );
    const terminal = ["completed", "not_completed", "cancelled"].includes(updated.status);
    const closeTimer = terminal || !updated.timerEnabled || Boolean(updated.archivedAt || updated.deletedAt);
    const activityEvents: TaskActivityEvent[] = [];
    const previousAssignees = new Set(existing.assigneeIds);
    const nextAssignees = new Set(updated.assigneeIds);
    for (const assigneeId of updated.assigneeIds) {
      if (!previousAssignees.has(assigneeId)) {
        activityEvents.push(
          createTaskActivityEvent(id, "assigned", actor.id, assigneeId, updated.updatedAt),
        );
      }
    }
    for (const assigneeId of existing.assigneeIds) {
      if (!nextAssignees.has(assigneeId)) {
        activityEvents.push(
          createTaskActivityEvent(id, "unassigned", actor.id, assigneeId, updated.updatedAt),
        );
      }
    }
    if (existing.status !== updated.status) {
      const wasTerminal = ["completed", "not_completed", "cancelled"].includes(existing.status);
      const isTerminal = ["completed", "not_completed", "cancelled"].includes(updated.status);
      let eventType: TaskActivityEvent["eventType"] | null = null;
      if (wasTerminal && !isTerminal) eventType = "reopened";
      else if (updated.status === "completed") eventType = "completed";
      else if (updated.status === "not_completed") eventType = "not_completed";
      else if (updated.status === "in_progress") {
        eventType = existing.status === "on_hold" ? "resumed" : "started";
      } else if (updated.status === "on_hold") eventType = "paused";
      if (eventType) {
        const reopenedReport = eventType === "reopened"
          ? storeRef.current.nonCompletionReports.find(
              (report) => report.taskId === id && !report.resolvedAt,
            )
          : undefined;
        activityEvents.push(
          createTaskActivityEvent(
            id,
            eventType,
            actor.id,
            null,
            updated.updatedAt,
            reopenedReport ? { reportId: reopenedReport.id } : {},
          ),
        );
      }
    }
    const next = mutate((current) => ({
      ...current,
      tasks: current.tasks.map((task) => (task.id === id ? updated : task)),
      timeEntries: closeTimer
        ? closeRunningEntries(current.timeEntries, (entry) => entry.taskId === id, updated.updatedAt)
        : current.timeEntries,
      timePauses: closeTimer
        ? closeRunningPauses(current.timePauses, (pause) => pause.taskId === id, updated.updatedAt)
        : current.timePauses,
      nonCompletionReports:
        existing.status === "not_completed" && updated.status !== "not_completed"
          ? current.nonCompletionReports.map((report) =>
              report.taskId === id && !report.resolvedAt
                ? { ...report, resolvedAt: updated.updatedAt }
                : report,
            )
          : current.nonCompletionReports,
      taskActivityEvents: [...current.taskActivityEvents, ...activityEvents],
      notifications:
        existing.status !== "completed" && updated.status === "completed"
          ? [
              ...current.notifications,
              ...buildTaskCompletionNotifications({
                task: updated,
                actor,
                users: current.users,
                createdAt: updated.updatedAt,
                createId: () => createId("notification"),
              }),
            ]
          : current.notifications,
    }));
    return next.tasks.find((task) => task.id === id) as Task;
  }

  function deletePendingTask(input: DeletePendingTaskInput): void {
    const actor = requireCurrentUser();
    const existing = storeRef.current.tasks.find((task) => task.id === input.taskId);
    if (!existing || !canDeletePendingTask(actor, existing)) {
      throw new AuthorizationError("ليس لديك صلاحية حذف هذه المهمة.");
    }
    const normalized = normalizePendingTaskDeletionInput(input);
    const reasonError = getPendingTaskDeletionReasonError(normalized);
    if (reasonError) throw new ValidationError(reasonError);
    const timestamp = nowIso();
    mutate((current) => ({
      ...current,
      tasks: current.tasks.map((task) =>
        task.id === input.taskId
          ? { ...task, deletedAt: timestamp, updatedAt: timestamp }
          : task,
      ),
      timeEntries: current.timeEntries.filter(
        (entry) => entry.taskId !== input.taskId,
      ),
      timePauses: current.timePauses.filter(
        (pause) => pause.taskId !== input.taskId,
      ),
      nonCompletionReports: current.nonCompletionReports.filter(
        (report) => report.taskId !== input.taskId,
      ),
      taskActivityEvents: current.taskActivityEvents.filter(
        (event) => event.taskId !== input.taskId,
      ),
      taskMessages: current.taskMessages.filter(
        (message) => message.taskId !== input.taskId,
      ),
      taskThreadReads: current.taskThreadReads.filter(
        (read) => read.taskId !== input.taskId,
      ),
      taskApprovalEvents: current.taskApprovalEvents.filter(
        (event) => event.taskId !== input.taskId,
      ),
      taskRoutingEvents: current.taskRoutingEvents.filter(
        (event) => event.taskId !== input.taskId,
      ),
      notifications: current.notifications.map((notification) =>
        notification.taskId === input.taskId &&
        notification.readAt === null &&
        ["task_approval_submitted", "task_approval_resubmitted"].includes(
          notification.type,
        )
          ? { ...notification, readAt: timestamp }
          : notification,
      ),
    }));
  }

  function archiveTask(id: string): Task {
    const actor = requireCurrentUser();
    const existing = storeRef.current.tasks.find((task) => task.id === id);
    if (!existing || !canEditTask(actor, existing)) throw new AuthorizationError();
    const timestamp = nowIso();
    const next = mutate((current) => ({
      ...current,
      tasks: current.tasks.map((task) =>
        task.id === id ? { ...task, archivedAt: timestamp, updatedAt: timestamp } : task,
      ),
      timeEntries: closeRunningEntries(
        current.timeEntries,
        (entry) => entry.taskId === id,
        timestamp,
      ),
      timePauses: closeRunningPauses(
        current.timePauses,
        (pause) => pause.taskId === id,
        timestamp,
      ),
    }));
    return next.tasks.find((task) => task.id === id) as Task;
  }

  function restoreTask(id: string): Task {
    const actor = requireCurrentUser();
    if (!canEditArchivedData(actor)) throw new AuthorizationError();
    const existing = storeRef.current.tasks.find((task) => task.id === id && task.archivedAt);
    if (!existing) throw new DataProviderError("المهمة المؤرشفة غير موجودة");
    const next = mutate((current) => ({
      ...current,
      tasks: current.tasks.map((task) =>
        task.id === id ? { ...task, archivedAt: null, updatedAt: nowIso() } : task,
      ),
    }));
    return next.tasks.find((task) => task.id === id) as Task;
  }

  function cancelTask(id: string): Task {
    return updateTask(id, { status: "cancelled", completedAt: null });
  }

  function setTaskStatus(id: string, status: TaskStatus): Task {
    const actor = requireCurrentUser();
    const task = storeRef.current.tasks.find((candidate) => candidate.id === id);
    if (!task) throw new DataProviderError("المهمة غير موجودة");
    if (task.approvalStatus !== "approved") throw new AuthorizationError();
    const assignedExecutor = isTaskExecutor(actor) && task.assigneeIds.includes(actor.id);
    if (!assignedExecutor) return updateTask(id, { status });
    if (!canTaskExecutorUpdateStatus(actor, task, status)) throw new AuthorizationError();
    if (
      canUseTaskTimer(storeRef.current.settings, actor, task) &&
      (status === "in_progress" || status === "on_hold")
    ) {
      throw new ValidationError(
        status === "in_progress"
          ? "ابدأ المهمة من زر البدء حتى يُسجل وقت التنفيذ"
          : "علّق المهمة من زر الإيقاف حتى تُسجل مدة التوقف",
      );
    }

    const timestamp = nowIso();
    const updated: Task = {
      ...task,
      status,
      completedAt: status === "completed" ? timestamp : null,
      updatedAt: timestamp,
    };
    const next = mutate((current) => ({
      ...current,
      tasks: current.tasks.map((candidate) =>
        candidate.id === id ? updated : candidate,
      ),
      timeEntries: status === "completed"
        ? closeRunningEntries(
            current.timeEntries,
            (entry) => entry.taskId === id,
            timestamp,
          )
        : current.timeEntries,
      timePauses: status === "completed"
        ? closeRunningPauses(
            current.timePauses,
            (pause) => pause.taskId === id,
            timestamp,
          )
        : current.timePauses,
      taskActivityEvents: [
        ...current.taskActivityEvents,
        createTaskActivityEvent(
          id,
          status === "completed"
            ? "completed"
            : status === "on_hold"
              ? "paused"
              : task.status === "on_hold"
                ? "resumed"
                : "started",
          actor.id,
          actor.id,
          timestamp,
        ),
      ],
      notifications:
        task.status !== "completed" && status === "completed"
          ? [
              ...current.notifications,
              ...buildTaskCompletionNotifications({
                task: updated,
                actor,
                users: current.users,
                createdAt: timestamp,
                createId: () => createId("notification"),
              }),
            ]
          : current.notifications,
    }));
    return next.tasks.find((candidate) => candidate.id === id) as Task;
  }

  function toggleTaskCompletion(id: string): Task {
    const actor = requireCurrentUser();
    const task = storeRef.current.tasks.find((candidate) => candidate.id === id);
    if (!task || !canEditTask(actor, task)) throw new AuthorizationError();
    return updateTask(id, {
      status: ["completed", "not_completed"].includes(task.status) ? "in_progress" : "completed",
      completedAt: ["completed", "not_completed"].includes(task.status) ? null : nowIso(),
    });
  }

  function markTaskNotCompleted(taskId: string, rawReason: string): Task {
    const actor = requireCurrentUser();
    const task = storeRef.current.tasks.find((candidate) => candidate.id === taskId);
    const reason = rawReason.trim();
    if (
      !task ||
      task.approvalStatus !== "approved" ||
      !isTaskExecutor(actor) ||
      !task.assigneeIds.includes(actor.id) ||
      task.deletedAt ||
      task.archivedAt ||
      ["completed", "not_completed", "cancelled"].includes(task.status)
    ) {
      throw new AuthorizationError();
    }
    if (reason.length < 5) throw new ValidationError("اكتب سببًا واضحًا لا يقل عن 5 أحرف");
    if (reason.length > 1000) throw new ValidationError("سبب عدم الإنجاز يجب ألا يتجاوز 1000 حرف");

    const timestamp = nowIso();
    const report: TaskNonCompletionReport = {
      id: createId("not-completed"),
      taskId,
      profileId: actor.id,
      reason,
      createdAt: timestamp,
      resolvedAt: null,
    };
    const next = mutate((current) => ({
      ...current,
      tasks: current.tasks.map((candidate) =>
        candidate.id === taskId
          ? { ...candidate, status: "not_completed", completedAt: null, updatedAt: timestamp }
          : candidate,
      ),
      nonCompletionReports: [...current.nonCompletionReports, report],
      taskActivityEvents: [
        ...current.taskActivityEvents,
        createTaskActivityEvent(
          taskId,
          "not_completed",
          actor.id,
          actor.id,
          timestamp,
          { reportId: report.id },
        ),
      ],
      timeEntries: closeRunningEntries(
        current.timeEntries,
        (entry) => entry.taskId === taskId,
        timestamp,
      ),
      timePauses: closeRunningPauses(
        current.timePauses,
        (pause) => pause.taskId === taskId,
        timestamp,
      ),
    }));
    return next.tasks.find((candidate) => candidate.id === taskId) as Task;
  }

  function startTaskTimer(taskId: string): TaskTimeEntry {
    const actor = requireCurrentUser();
    const task = storeRef.current.tasks.find((candidate) => candidate.id === taskId);
    if (
      !task ||
      task.approvalStatus !== "approved" ||
      !canUseTaskTimer(storeRef.current.settings, actor, task)
    ) {
      throw new AuthorizationError("المؤقت غير متاح لهذا الحساب أو المهمة");
    }
    if (
      storeRef.current.timeEntries.some(
        (entry) => entry.profileId === actor.id && !entry.stoppedAt,
      )
    ) {
      throw new ValidationError("لديك مؤقت يعمل حاليًا. أوقفه قبل بدء مهمة أخرى");
    }
    const timestamp = nowIso();
    const entry: TaskTimeEntry = {
      id: createId("timer"),
      taskId,
      profileId: actor.id,
      startedAt: timestamp,
      stoppedAt: null,
      durationSeconds: 0,
      createdAt: timestamp,
    };
    const eventType: TaskActivityEvent["eventType"] = storeRef.current.timeEntries.some(
      (candidate) => candidate.taskId === taskId && candidate.profileId === actor.id,
    )
      ? "resumed"
      : "started";
    const next = mutate((current) => ({
      ...current,
      timeEntries: [...current.timeEntries, entry],
      timePauses: closeRunningPauses(
        current.timePauses,
        (pause) => pause.taskId === taskId && pause.profileId === actor.id,
        timestamp,
      ),
      tasks: current.tasks.map((candidate) =>
        candidate.id === taskId && ["not_started", "on_hold"].includes(candidate.status)
          ? { ...candidate, status: "in_progress", updatedAt: timestamp }
          : candidate,
      ),
      taskActivityEvents: [
        ...current.taskActivityEvents,
        createTaskActivityEvent(
          taskId,
          eventType,
          actor.id,
          actor.id,
          timestamp,
          { timeEntryId: entry.id },
        ),
      ],
    }));
    return next.timeEntries.find((candidate) => candidate.id === entry.id) as TaskTimeEntry;
  }

  function pauseTaskTimer(taskId: string): TaskTimeEntry {
    const actor = requireCurrentUser();
    const task = storeRef.current.tasks.find((candidate) => candidate.id === taskId);
    if (
      !task ||
      task.approvalStatus !== "approved" ||
      !canUseTaskTimer(storeRef.current.settings, actor, task)
    ) {
      throw new AuthorizationError("المؤقت غير متاح لهذا الحساب أو المهمة");
    }
    const running = storeRef.current.timeEntries.find(
      (entry) =>
        entry.taskId === taskId && entry.profileId === actor.id && !entry.stoppedAt,
    );
    if (!running) throw new ValidationError("لا يوجد مؤقت يعمل لهذه المهمة");
    const timestamp = nowIso();
    const stopped: TaskTimeEntry = {
      ...running,
      stoppedAt: timestamp,
      durationSeconds: Math.max(
        0,
        Math.floor(
          (new Date(timestamp).getTime() - new Date(running.startedAt).getTime()) / 1000,
        ),
      ),
    };
    const pause: TaskPauseEntry = {
      id: createId("pause"),
      taskId,
      profileId: actor.id,
      startedAt: timestamp,
      endedAt: null,
      durationSeconds: 0,
      createdAt: timestamp,
    };
    const next = mutate((current) => {
      const timeEntries = current.timeEntries.map((entry) =>
        entry.id === running.id ? stopped : entry,
      );
      const anotherAssigneeIsWorking = timeEntries.some(
        (entry) => entry.taskId === taskId && entry.profileId !== actor.id && !entry.stoppedAt,
      );
      return {
        ...current,
        timeEntries,
        timePauses: [...current.timePauses, pause],
        tasks: current.tasks.map((candidate) =>
          candidate.id === taskId && !anotherAssigneeIsWorking
            ? { ...candidate, status: "on_hold", updatedAt: timestamp }
            : candidate,
        ),
        taskActivityEvents: [
          ...current.taskActivityEvents,
          createTaskActivityEvent(
            taskId,
            "paused",
            actor.id,
            actor.id,
            timestamp,
            { pauseId: pause.id },
          ),
        ],
      };
    });
    return next.timeEntries.find((candidate) => candidate.id === running.id) as TaskTimeEntry;
  }

  function recordTaskFirstView(taskId: string): TaskActivityEvent {
    const actor = requireCurrentUser();
    const task = storeRef.current.tasks.find((candidate) => candidate.id === taskId);
    if (
      !task ||
      !isTaskExecutor(actor) ||
      !task.assigneeIds.includes(actor.id) ||
      task.deletedAt
    ) {
      throw new AuthorizationError();
    }
    const existing = storeRef.current.taskActivityEvents.find(
      (event) =>
        event.taskId === taskId &&
        event.eventType === "first_viewed" &&
        event.actorId === actor.id,
    );
    if (existing) return existing;
    const event = createTaskActivityEvent(
      taskId,
      "first_viewed",
      actor.id,
      actor.id,
      nowIso(),
    );
    const next = mutate((current) => ({
      ...current,
      taskActivityEvents: [...current.taskActivityEvents, event],
    }));
    return next.taskActivityEvents.find((candidate) => candidate.id === event.id) as TaskActivityEvent;
  }

  function sendTaskReminder(taskId: string, rawMessage: string): TaskActivityEvent[] {
    const actor = requireCurrentUser();
    const task = storeRef.current.tasks.find((candidate) => candidate.id === taskId);
    if (!task || !canSendTaskReminder(actor, task, storeRef.current.users)) {
      throw new AuthorizationError();
    }
    if (getTaskReminderCooldownRemainingMs(taskId, storeRef.current.taskActivityEvents) > 0) {
      throw new ValidationError("أُرسل تنبيه لهذه المهمة مؤخرًا. يمكنك الإرسال مجددًا بعد ساعتين.");
    }

    const message = validateTaskReminderMessage(rawMessage);
    const recipients = getTaskReminderRecipients(task, storeRef.current.users);
    const timestamp = nowIso();
    const events = recipients.map((recipient) =>
      createTaskActivityEvent(
        task.id,
        "reminder_sent",
        actor.id,
        recipient.id,
        timestamp,
        { message },
      ),
    );
    const notifications: AppNotification[] = recipients.map((recipient) => ({
      id: createId("notification"),
      type: "task_reminder",
      recipientId: recipient.id,
      actorId: actor.id,
      goalId: null,
      taskId: task.id,
      taskMessageId: null,
      title: "تنبيه لمتابعة المهمة",
      message: `${actor.fullName}: ${message}`,
      readAt: null,
      createdAt: timestamp,
    }));
    const next = mutate((current) => ({
      ...current,
      taskActivityEvents: [...current.taskActivityEvents, ...events],
      notifications: [...current.notifications, ...notifications],
    }));
    return next.taskActivityEvents.filter((event) => events.some((item) => item.id === event.id));
  }

  function validateUser(input: CreateUserInput | (UpdateUserInput & { id?: string }), excludeId?: string): void {
    const email = input.email?.trim().toLowerCase();
    const username = input.username?.trim().toLowerCase();
    if (email && !/^\S+@\S+\.\S+$/.test(email)) throw new ValidationError("البريد الإلكتروني غير صالح");
    if (
      email &&
      storeRef.current.users.some(
        (user) => user.id !== excludeId && user.email.toLowerCase() === email,
      )
    ) {
      throw new ValidationError("البريد الإلكتروني مستخدم بالفعل");
    }
    if (
      username &&
      storeRef.current.users.some(
        (user) => user.id !== excludeId && user.username.toLowerCase() === username,
      )
    ) {
      throw new ValidationError("اسم المستخدم مستخدم بالفعل");
    }
    if (input.role && isDepartmentScopedRole(input.role)) {
      if (!input.departmentId) {
        throw new ValidationError("يجب اختيار قسم أساسي فعال للمشرف أو الموظف");
      }
      const departmentIds = normalizeUserDepartmentIds(
        input.role,
        input.departmentId,
        input.departmentIds,
      );
      const existingMembershipIds = new Set(
        excludeId
          ? storeRef.current.users.find((user) => user.id === excludeId)?.departmentIds ?? []
          : [],
      );
      const selectableDepartmentIds = new Set(
        storeRef.current.departments
          .filter((item) => item.isActive || existingMembershipIds.has(item.id))
          .map((item) => item.id),
      );
      if (departmentIds.some((departmentId) => !selectableDepartmentIds.has(departmentId))) {
        throw new ValidationError("أحد الأقسام المختارة غير موجود أو غير فعال");
      }
    }
  }

  function createUser(input: CreateUserInput): User {
    const actor = requireCurrentUser();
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
    if (!input.fullName.trim()) throw new ValidationError("اسم المستخدم مطلوب");
    validateUser(input);
    const timestamp = nowIso();
    const user: User = {
      id: createId("usr"),
      fullName: input.fullName.trim(),
      email: input.email.trim().toLowerCase(),
      username: input.username.trim().toLowerCase(),
      role: input.role,
      departmentId: isDepartmentScopedRole(input.role) ? input.departmentId : null,
      departmentIds: normalizeUserDepartmentIds(
        input.role,
        input.departmentId,
        input.departmentIds,
      ),
      jobTitle: input.jobTitle?.trim(),
      avatarUrl: input.avatarUrl ?? null,
      taskTimerEnabled:
        input.role === "employee" || input.role === "department_supervisor"
          ? input.taskTimerEnabled ?? false
          : false,
      crossDepartmentRoutingOverride:
        input.role === "department_supervisor"
          ? input.crossDepartmentRoutingOverride ?? "inherit"
          : "inherit",
      directRoutingDepartmentIds:
        input.role === "department_supervisor"
          ? [...new Set(input.directRoutingDepartmentIds ?? [])]
          : [],
      isActive: input.isActive ?? true,
      lastLoginAt: null,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    const next = mutate((current) => ({ ...current, users: [...current.users, user] }));
    return next.users.find((item) => item.id === user.id) as User;
  }

  function updateUser(id: string, input: UpdateUserInput): User {
    const actor = requireCurrentUser();
    const existing = storeRef.current.users.find((user) => user.id === id);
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
    if (!canManageUser(actor, existing) && !hrUpdate) {
      throw new AuthorizationError("ليس لديك صلاحية تعديل هذا المستخدم");
    }
    if (hrUpdate) {
      const disallowedFields = Object.keys(input).filter(
        (key) => !["fullName", "jobTitle", "departmentId", "departmentIds"].includes(key),
      );
      if (disallowedFields.length > 0) {
        throw new AuthorizationError("الموارد البشرية تعدّل البيانات الوظيفية فقط");
      }
    }
    const role = input.role ?? existing.role;
    if (!hrUpdate && !canManageUserRole(actor, role)) {
      throw new AuthorizationError("لا يمكنك منح هذا الدور");
    }
    const updated: User = {
      ...existing,
      ...input,
      fullName: input.fullName?.trim() ?? existing.fullName,
      email: input.email?.trim().toLowerCase() ?? existing.email,
      username: input.username?.trim().toLowerCase() ?? existing.username,
      role,
      departmentId: isDepartmentScopedRole(role)
        ? (input.departmentId ?? existing.departmentId)
        : null,
      departmentIds: normalizeUserDepartmentIds(
        role,
        input.departmentId ?? existing.departmentId,
        input.departmentIds ?? existing.departmentIds,
      ),
      jobTitle: input.jobTitle?.trim() ?? existing.jobTitle,
      taskTimerEnabled:
        role === "employee" || role === "department_supervisor"
          ? input.taskTimerEnabled ?? existing.taskTimerEnabled
          : false,
      crossDepartmentRoutingOverride:
        role === "department_supervisor"
          ? input.crossDepartmentRoutingOverride ?? existing.crossDepartmentRoutingOverride
          : "inherit",
      directRoutingDepartmentIds:
        role === "department_supervisor"
          ? [...new Set(input.directRoutingDepartmentIds ?? existing.directRoutingDepartmentIds ?? [])]
          : [],
      updatedAt: nowIso(),
    };
    if (!updated.fullName) throw new ValidationError("اسم المستخدم مطلوب");
    validateUser(updated, existing.id);
    if (updated.id === actor.id && !updated.isActive) {
      throw new ValidationError("لا يمكنك تعطيل حسابك الحالي");
    }
    if (
      existing.role === "super_admin" &&
      (updated.role !== "super_admin" || !updated.isActive) &&
      storeRef.current.users.filter(
        (user) => user.role === "super_admin" && user.isActive && user.id !== existing.id,
      ).length === 0
    ) {
      throw new ValidationError("يجب أن يبقى مدير منصة نشط واحد على الأقل");
    }
    const next = mutate((current) => ({
      ...current,
      users: current.users.map((user) => (user.id === id ? updated : user)),
      timeEntries:
        !updated.isActive || !updated.taskTimerEnabled
          ? closeRunningEntries(
              current.timeEntries,
              (entry) => entry.profileId === id,
              updated.updatedAt,
            )
          : current.timeEntries,
      timePauses:
        !updated.isActive || !updated.taskTimerEnabled
          ? closeRunningPauses(
              current.timePauses,
              (pause) => pause.profileId === id,
              updated.updatedAt,
            )
          : current.timePauses,
    }));
    return next.users.find((user) => user.id === id) as User;
  }

  function setUserActive(id: string, isActive: boolean): User {
    return updateUser(id, { isActive });
  }

  function createDepartment(input: CreateDepartmentInput): Department {
    const actor = requireCurrentUser();
    assertPermission(actor, "departments:manage");
    const name = input.name.trim();
    const slug = slugify(input.slug ?? name);
    if (!name) throw new ValidationError("اسم القسم مطلوب");
    if (!slug) throw new ValidationError("المعرّف المختصر للقسم غير صالح");
    if (
      storeRef.current.departments.some(
        (department) =>
          department.name.toLowerCase() === name.toLowerCase() || department.slug === slug,
      )
    ) {
      throw new ValidationError("يوجد قسم بالاسم أو المعرّف نفسه");
    }
    const timestamp = nowIso();
    const department: Department = {
      id: createId("dept"),
      name,
      slug,
      description: input.description?.trim(),
      color: input.color ?? "#2F80ED",
      supervisionMode: input.supervisionMode ?? "single",
      isActive: input.isActive ?? true,
      displayOrder:
        input.displayOrder ??
        Math.max(0, ...storeRef.current.departments.map((item) => item.displayOrder)) + 1,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    const next = mutate((current) => ({
      ...current,
      departments: [...current.departments, department],
    }));
    return next.departments.find((item) => item.id === department.id) as Department;
  }

  function updateDepartment(id: string, input: UpdateDepartmentInput): Department {
    const actor = requireCurrentUser();
    assertPermission(actor, "departments:manage");
    const existing = storeRef.current.departments.find((department) => department.id === id);
    if (!existing) throw new DataProviderError("القسم غير موجود");
    const name = input.name?.trim() ?? existing.name;
    const slug = input.slug === undefined ? existing.slug : slugify(input.slug);
    if (!name || !slug) throw new ValidationError("اسم القسم ومعرّفه مطلوبان");
    if (
      storeRef.current.departments.some(
        (department) =>
          department.id !== id &&
          (department.name.toLowerCase() === name.toLowerCase() || department.slug === slug),
      )
    ) {
      throw new ValidationError("يوجد قسم بالاسم أو المعرّف نفسه");
    }
    const updated: Department = {
      ...existing,
      ...input,
      name,
      slug,
      description: input.description?.trim() ?? existing.description,
      updatedAt: nowIso(),
    };
    const next = mutate((current) => ({
      ...current,
      departments: current.departments.map((department) =>
        department.id === id ? updated : department,
      ),
    }));
    return next.departments.find((department) => department.id === id) as Department;
  }

  function setDepartmentActive(id: string, isActive: boolean): Department {
    return updateDepartment(id, { isActive });
  }

  function reorderDepartments(orderedIds: string[]): Department[] {
    const actor = requireCurrentUser();
    assertPermission(actor, "departments:manage");
    const knownIds = new Set(storeRef.current.departments.map((department) => department.id));
    if (orderedIds.some((id) => !knownIds.has(id)) || new Set(orderedIds).size !== orderedIds.length) {
      throw new ValidationError("ترتيب الأقسام يحتوي على قيم غير صالحة");
    }
    const remainingIds = storeRef.current.departments
      .slice()
      .sort((a, b) => a.displayOrder - b.displayOrder)
      .map((department) => department.id)
      .filter((id) => !orderedIds.includes(id));
    const finalOrder = [...orderedIds, ...remainingIds];
    const timestamp = nowIso();
    const next = mutate((current) => ({
      ...current,
      departments: current.departments.map((department) => ({
        ...department,
        displayOrder: finalOrder.indexOf(department.id) + 1,
        updatedAt: timestamp,
      })),
    }));
    return next.departments.slice().sort((a, b) => a.displayOrder - b.displayOrder);
  }

  function updateSettings(input: UpdateSystemSettingsInput): SystemSettings {
    const actor = requireCurrentUser();
    assertPermission(
      actor,
      isGoalLimitOnlyUpdate(input) ? "goal_limits:manage" : "settings:manage",
    );
    const current = storeRef.current.settings;
    const updated: SystemSettings = {
      ...current,
      ...input,
      archive: { ...current.archive, ...input.archive },
      slackNotifications: {
        ...current.slackNotifications,
        ...input.slackNotifications,
      },
      updatedAt: nowIso(),
    };
    if (!updated.systemName.trim()) throw new ValidationError("اسم النظام مطلوب");
    if (!updated.companyName.trim()) throw new ValidationError("اسم الشركة مطلوب");
    if (
      !Number.isInteger(updated.goalLimitPerPeriod) ||
      updated.goalLimitPerPeriod < 1 ||
      updated.goalLimitPerPeriod > 100
    ) {
      throw new ValidationError("الحد الأعلى للأهداف يجب أن يكون بين 1 و100");
    }
    updated.goalApproverIds = [...new Set(updated.goalApproverIds)].filter((id) =>
      storeRef.current.users.some((user) => user.id === id && user.isActive),
    );
    if (
      updated.goalApprovalEnabled &&
      updated.goalApproverMode !== "management" &&
      updated.goalApproverIds.length === 0
    ) {
      throw new ValidationError("اختر مستخدمًا واحدًا على الأقل لاعتماد الأهداف");
    }
    const approvalWasDisabled = current.goalApprovalEnabled && !updated.goalApprovalEnabled;
    const approvalTimestamp = nowIso();
    const next = mutate((data) => ({
      ...data,
      settings: updated,
      goals: approvalWasDisabled
        ? data.goals.map((goal) =>
            ["draft", "pending", "changes_requested"].includes(goal.approvalStatus)
              ? {
                  ...goal,
                  approvalStatus: "approved" as const,
                  submittedAt: goal.submittedAt ?? approvalTimestamp,
                  submittedBy: goal.submittedBy ?? actor.id,
                  approvedAt: approvalTimestamp,
                  approvedBy: actor.id,
                  approvalNote: "اعتماد تلقائي بعد إيقاف دورة الاعتماد",
                  updatedAt: approvalTimestamp,
                }
              : goal,
          )
        : data.goals,
      goalApprovalEvents: approvalWasDisabled
        ? [
            ...data.goalApprovalEvents,
            ...data.goals
              .filter((goal) => ["draft", "pending", "changes_requested"].includes(goal.approvalStatus))
              .map((goal) => createGoalApprovalEvent(
                goal.id,
                "approved",
                actor.id,
                "اعتماد تلقائي بعد تعطيل اشتراط الاعتماد من إعدادات النظام",
                approvalTimestamp,
              )),
          ]
        : data.goalApprovalEvents,
      timeEntries:
        current.taskTimerEnabled && !updated.taskTimerEnabled
          ? closeRunningEntries(data.timeEntries, () => true, updated.updatedAt)
          : data.timeEntries,
      timePauses:
        current.taskTimerEnabled && !updated.taskTimerEnabled
          ? closeRunningPauses(data.timePauses, () => true, updated.updatedAt)
          : data.timePauses,
    }));
    return next.settings;
  }

  const connectionStatus =
    configuredDataMode === "mock"
      ? "local"
      : process.env.NEXT_PUBLIC_SUPABASE_URL &&
          (process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
            process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY)
        ? "connected"
        : "not_configured";

  const value: DataContextValue = {
    isLoading,
    isHydrated,
    error,
    dataMode: configuredDataMode,
    connectionStatus,
    currentUser,
    sessionAccess: {
      status: isLoading ? "pending" : restoreFailed ? "error" : currentUser ? "allowed" : "unauthenticated",
      user: currentUser, retry: () => window.location.reload(),
    },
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
    notificationLoadStatus: isHydrated ? "ready" : "pending",
    notificationLoadError: null,
    retryNotifications: () => undefined,
    archivedGoals,
    archivedTasks,
    allUsers,
    allDepartments,
    allGoals,
    allTasks,
    settings: store.settings,
    activeSupportSession,
    supportAccessSessions:
      currentUser?.role === "super_admin" ? store.supportAccessSessions : [],
    login,
    loginAsDemo,
    logout,
    resetDemoData,
    clearError: () => setError(null),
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

  const taskListActions: TaskListActions = {
    deletePendingTask: async (input) => {
      deletePendingTask(input);
    },
    archiveTask: async (task) => archiveTask(task.id),
    toggleTaskCompletion: async (task) => toggleTaskCompletion(task.id),
    sendTaskReminder: async (task, message) =>
      sendTaskReminder(task.id, message),
  };

  const children = <MockApplicationSeasons storageKey={storageKey} users={store.users}
    currentActor={() => storeRef.current.users.find(u => u.id === sessionUserIdRef.current) ?? null} user={currentUser} loginId={String(loginGeneration)}
    support={activeSupportSession} source={seasons.source}>{content}</MockApplicationSeasons>;

  const taskDetailActions: TaskDetailActions = {
    archiveTask: async (task) => archiveTask(task.id),
    createDetailTask: async (_parent, input) => createTask(input),
    createTaskMessage: async (taskId, body, mentionedUserIds) =>
      createTaskMessage(taskId, body, mentionedUserIds),
    deletePendingTask: async (input) => {
      deletePendingTask(input);
    },
    markTaskNotCompleted: async (task, reason) =>
      markTaskNotCompleted(task.id, reason),
    markTaskThreadRead: async (taskId) => markTaskThreadRead(taskId),
    pauseTaskTimer: async (task) => pauseTaskTimer(task.id),
    recordTaskFirstView: async (task) => recordTaskFirstView(task.id),
    setTaskStatus: async (task, status) => setTaskStatus(task.id, status),
    startTaskTimer: async (task) => startTaskTimer(task.id),
    toggleTaskCompletion: async (task) => toggleTaskCompletion(task.id),
  };

  return (
    <TaskListActionsProvider value={taskListActions}>
      <TaskDetailActionsProvider value={taskDetailActions}>
        <GoalApprovalAccessContext.Provider value={{ status: currentUserCanApproveGoals && canAccessRoute(currentUser, "/goal-approvals") ? "allowed" : "denied" }}>
          <DataContext.Provider value={value}>{children}</DataContext.Provider>
        </GoalApprovalAccessContext.Provider>
      </TaskDetailActionsProvider>
    </TaskListActionsProvider>
  );
}

export { DataContext, useData } from "./context";
export { DataProviderError, ValidationError, GoalLimitError } from "./errors";
export { applyGoalFilters, applyTaskFilters } from "./filters";
