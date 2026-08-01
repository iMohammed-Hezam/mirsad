"use client";

import {
  createContext,
  useContext,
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
  canEditArchivedData,
  canEditGoal,
  canEditTask,
  canViewGoal,
  filterAccessibleDepartments,
  filterAccessibleGoals,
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
import { isPrimaryTask } from "../../lib/task-hierarchy";
import {
  canTaskExecutorUpdateStatus,
  getTaskRelatedUserIds,
  isTaskExecutor,
} from "../../lib/employee-tasks";
import type {
  CreateDepartmentInput,
  CreateGoalInput,
  CreateTaskInput,
  CreateUserInput,
  DataMode,
  DataStore,
  Department,
  Goal,
  GoalType,
  LoginCredentials,
  LoginResult,
  SystemSettings,
  Task,
  TaskActivityEvent,
  TaskPauseEntry,
  TaskNonCompletionReport,
  TaskTimeEntry,
  TaskStatus,
  UpdateDepartmentInput,
  UpdateGoalInput,
  UpdateSystemSettingsInput,
  UpdateTaskInput,
  UpdateUserInput,
  User,
  UserRole,
} from "../../types";
import { canUseTaskTimer } from "../../lib/task-timer";
import { createSeedData, demoAccounts } from "../mock/seed";
import type { DataContextValue, DataFilters, DataProviderProps } from "./types";

export const DEFAULT_DATA_STORAGE_KEY = "mirsad:demo-data:v1";
export const DEFAULT_SESSION_STORAGE_KEY = "mirsad:demo-session:v1";

const configuredDataMode: DataMode =
  process.env.NEXT_PUBLIC_DATA_MODE === "supabase" ? "supabase" : "mock";

export class DataProviderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DataProviderError";
  }
}

export class ValidationError extends DataProviderError {
  constructor(message: string) {
    super(message);
    this.name = "ValidationError";
  }
}

export class GoalLimitError extends ValidationError {
  readonly limit: number;

  constructor(limit: number) {
    super(`تم الوصول إلى الحد الأعلى وهو ${limit} هدفًا لهذا القسم والفترة`);
    this.name = "GoalLimitError";
    this.limit = limit;
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "حدث خطأ غير متوقع";
}

function isDataStore(value: unknown): value is DataStore {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<DataStore>;
  return (
    (candidate.schemaVersion === 1 || candidate.schemaVersion === 2 || candidate.schemaVersion === 3 || candidate.schemaVersion === 4 || candidate.schemaVersion === 5 || candidate.schemaVersion === 6 || candidate.schemaVersion === 7 || candidate.schemaVersion === 8 || candidate.schemaVersion === 9) &&
    Array.isArray(candidate.users) &&
    Array.isArray(candidate.departments) &&
    Array.isArray(candidate.goals) &&
    Array.isArray(candidate.tasks) &&
    Boolean(candidate.settings && typeof candidate.settings === "object")
  );
}

function normalizeStore(store: DataStore, now: Date = new Date()): DataStore {
  const normalizedGoals = store.goals.map((goal) => {
    if (goal.type !== "weekly" || !goal.month || !goal.weekNumber) return goal;
    try {
      const period = getMonthWeekDateRange(goal.year, goal.month, goal.weekNumber);
      return {
        ...goal,
        quarter: getQuarterForMonth(period.month),
        startDate: period.startDate,
        endDate: period.endDate,
      };
    } catch {
      return goal;
    }
  });
  const normalizedTasks = store.tasks.map((task) => ({
    ...task,
    parentTaskId: task.parentTaskId ?? null,
    requestingDepartmentId: task.requestingDepartmentId ?? task.departmentId,
    executingDepartmentId: task.executingDepartmentId ?? task.departmentId,
    responsibleSupervisorId: task.responsibleSupervisorId ?? null,
    executionMode: task.executionMode ?? "employee",
    progress: task.progress ?? (task.status === "completed" ? 100 : 0),
    detailTaskCount: task.detailTaskCount ?? 0,
    completedDetailTaskCount: task.completedDetailTaskCount ?? 0,
  }));
  const recalculated = recalculateStoreMetrics(normalizedGoals, normalizedTasks, now);
  const users = store.users.map((user) => ({
    ...user,
    departmentIds: [...new Set(user.departmentIds ?? (user.departmentId ? [user.departmentId] : []))],
    taskTimerEnabled: user.taskTimerEnabled ?? false,
  }));
  return {
    ...store,
    schemaVersion: 9,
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
    settings: {
      ...store.settings,
      supervisorAssigneeVisibility:
        store.settings.supervisorAssigneeVisibility ?? "department_only",
      taskTimerEnabled: store.settings.taskTimerEnabled ?? false,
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

function nowIso(): string {
  return new Date().toISOString();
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
      return `${goal.year}-${goal.month ?? "?"}-W${goal.weekNumber ?? "?"}`;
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
    quarter: getQuarterForMonth(period.month),
    month: period.month,
    weekNumber: period.weekNumber,
  };
}

export function applyGoalFilters(goals: readonly Goal[], filters: DataFilters = {}): Goal[] {
  return goals.filter((goal) => {
    if (!filters.includeArchived && goal.archivedAt) return false;
    if (filters.year !== undefined && goal.year !== filters.year) return false;
    if (filters.quarter !== undefined && goal.quarter !== filters.quarter) return false;
    if (filters.month !== undefined && goal.month !== filters.month) return false;
    if (filters.weekNumber !== undefined && goal.weekNumber !== filters.weekNumber) return false;
    if (filters.departmentId && goal.departmentId !== filters.departmentId) return false;
    if (filters.ownerId && goal.ownerId !== filters.ownerId) return false;
    if (filters.goalStatus && goal.status !== filters.goalStatus) return false;
    if (filters.goalType && goal.type !== filters.goalType) return false;
    return true;
  });
}

export function applyTaskFilters(tasks: readonly Task[], filters: DataFilters = {}): Task[] {
  return tasks.filter((task) => {
    if (!filters.includeArchived && task.archivedAt) return false;
    const plannedYear = Number(task.plannedDate.slice(0, 4));
    const plannedMonth = Number(task.plannedDate.slice(5, 7));
    const weekPeriod = filters.weekNumber !== undefined
      ? getMonthWeekPeriod(task.plannedDate)
      : null;
    const periodYear = weekPeriod?.year ?? plannedYear;
    const periodMonth = weekPeriod?.month ?? plannedMonth;
    if (filters.year !== undefined && periodYear !== filters.year) return false;
    if (
      filters.quarter !== undefined &&
      getQuarterForMonth(periodMonth) !== filters.quarter
    ) {
      return false;
    }
    if (filters.month !== undefined && periodMonth !== filters.month) return false;
    if (weekPeriod && weekPeriod.weekNumber !== filters.weekNumber) return false;
    if (filters.departmentId) {
      const related = isPrimaryTask(task)
        ? task.requestingDepartmentId === filters.departmentId ||
          task.executingDepartmentId === filters.departmentId
        : task.departmentId === filters.departmentId;
      if (!related) return false;
    }
    const responsibleId = filters.assigneeId ?? filters.ownerId;
    if (responsibleId && !task.assigneeIds.includes(responsibleId)) return false;
    if (filters.taskStatus && task.status !== filters.taskStatus) return false;
    if (filters.priority && task.priority !== filters.priority) return false;
    return true;
  });
}

const DataContext = createContext<DataContextValue | undefined>(undefined);

export function DataProvider({
  children,
  storageKey = DEFAULT_DATA_STORAGE_KEY,
  sessionStorageKey = DEFAULT_SESSION_STORAGE_KEY,
}: DataProviderProps) {
  const initialStore = useMemo(() => normalizeStore(createSeedData()), []);
  const [store, setStore] = useState<DataStore>(initialStore);
  const [sessionUserId, setSessionUserId] = useState<string | null>(null);
  const [isHydrated, setIsHydrated] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const storeRef = useRef(store);
  const sessionUserIdRef = useRef(sessionUserId);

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
    if (!isHydrated) return;
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(store));
    } catch (caughtError) {
      queueMicrotask(() =>
        setError(`تعذر حفظ البيانات المحلية: ${errorMessage(caughtError)}`),
      );
    }
  }, [isHydrated, storageKey, store]);

  const currentUser =
    store.users.find((user) => user.id === sessionUserId && user.isActive) ?? null;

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
    return actor;
  }

  function persistSession(userId: string | null): void {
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

  const accessibleGoals = filterAccessibleGoals(currentUser, store.goals).filter(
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
  const accessibleDepartments = currentUser?.role === "department_supervisor"
    ? store.departments.filter(
        (department) =>
          department.isActive ||
          department.id === currentUser.departmentId ||
          assignedTaskDepartmentIds.has(department.id),
      )
    : filterAccessibleDepartments(currentUser, store.departments);
  const relatedTaskUserIds = getTaskRelatedUserIds(accessibleTasks);
  const accessibleUsers =
    currentUser?.role === "employee"
      ? store.users.filter(
          (user) => user.id === currentUser.id || relatedTaskUserIds.has(user.id),
        )
      : currentUser?.role === "department_supervisor"
        ? store.users.filter((user) =>
            relatedTaskUserIds.has(user.id) ||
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
  const accessibleTaskIds = new Set(accessibleTasks.map((task) => task.id));
  const canReadAllTaskExecution = (taskId: string) => {
    if (!currentUser) return false;
    if (currentUser.role === "admin" || currentUser.role === "management") return true;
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
  // تبقى الجهات والمستخدمون المعطلون ظاهرين لعرض السجل التاريخي؛
  // getUsersForDepartment وحده يعيد الفعالين لأغراض الإسناد.
  const users = accessibleUsers;
  const departments = allDepartments;
  const goals = allGoals.filter((goal) => !goal.archivedAt && goal.status !== "archived");
  const tasks = allTasks.filter((task) => !task.archivedAt);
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
      actor.departmentId !== departmentId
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

  function getDepartmentPerformance(filters: DataFilters = {}) {
    return calculateDepartmentPerformance(
      departments.filter((department) => department.isActive),
      applyGoalFilters(allGoals, filters),
      applyTaskFilters(allTasks, filters),
    );
  }

  function getAssigneePerformance(filters: DataFilters = {}) {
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
      const period = getMonthWeekPeriod(candidate.startDate);
      if (
        candidate.year !== period.year ||
        candidate.month !== period.month ||
        candidate.quarter !== getQuarterForMonth(period.month) ||
        candidate.weekNumber !== period.weekNumber ||
        candidate.startDate !== period.startDate ||
        candidate.endDate !== period.endDate
      ) {
        throw new ValidationError("فترة الهدف الأسبوعي يجب أن تطابق أسبوع الشهر المحدد");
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

    if (!canCreateGoalInDepartment(actor, candidate.departmentId) && actor.role !== "admin") {
      throw new AuthorizationError();
    }
  }

  function assertWithinGoalLimit(candidate: Goal, excludeId?: string): void {
    const count = storeRef.current.goals.filter(
      (goal) =>
        goal.id !== excludeId &&
        goal.deletedAt === null &&
        goal.status !== "cancelled" &&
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
    assertWithinGoalLimit(goal);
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
    const updated: Goal = { ...normalized, id: existing.id, updatedAt: nowIso() };
    validateGoalReferences(
      updated,
      actor,
      input.ownerId !== undefined || input.departmentId !== undefined,
    );
    assertWithinGoalLimit(updated, existing.id);
    const next = mutate((current) => ({
      ...current,
      goals: current.goals.map((goal) => (goal.id === id ? updated : goal)),
    }));
    return next.goals.find((goal) => goal.id === id) as Goal;
  }

  function deleteGoal(id: string): void {
    const actor = requireCurrentUser();
    const existing = storeRef.current.goals.find((goal) => goal.id === id);
    if (!existing || !canEditGoal(actor, existing)) throw new AuthorizationError();
    const timestamp = nowIso();
    mutate((current) => ({
      ...current,
      goals: current.goals.map((goal) =>
        goal.id === id ? { ...goal, deletedAt: timestamp, updatedAt: timestamp } : goal,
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
      actor.role !== "admin"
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
      executionMode: input.executionMode ?? "employee",
      progress: status === "completed" ? 100 : 0,
      detailTaskCount: 0,
      completedDetailTaskCount: 0,
      goalId: input.parentTaskId ? null : input.goalId ?? null,
      assigneeIds: [...new Set(input.assigneeIds)],
      priority: input.priority,
      status,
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
    }));
    return next.tasks.find((task) => task.id === id) as Task;
  }

  function deleteTask(id: string): void {
    const actor = requireCurrentUser();
    const existing = storeRef.current.tasks.find((task) => task.id === id);
    if (!existing || !canEditTask(actor, existing)) throw new AuthorizationError();
    const timestamp = nowIso();
    mutate((current) => ({
      ...current,
      tasks: current.tasks.map((task) =>
        task.id === id ? { ...task, deletedAt: timestamp, updatedAt: timestamp } : task,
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
    if (!task || !canUseTaskTimer(storeRef.current.settings, actor, task)) {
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
    if (!task || !canUseTaskTimer(storeRef.current.settings, actor, task)) {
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
    assertPermission(actor, "users:manage");
    const existing = storeRef.current.users.find((user) => user.id === id);
    if (!existing) throw new DataProviderError("المستخدم غير موجود");
    const role = input.role ?? existing.role;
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
      updatedAt: nowIso(),
    };
    if (!updated.fullName) throw new ValidationError("اسم المستخدم مطلوب");
    validateUser(updated, existing.id);
    if (updated.id === actor.id && !updated.isActive) {
      throw new ValidationError("لا يمكنك تعطيل حسابك الحالي");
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
    assertPermission(actor, "settings:manage");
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
    const next = mutate((data) => ({
      ...data,
      settings: updated,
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
    isAuthenticated: Boolean(currentUser),
    users,
    departments,
    goals,
    tasks,
    timeEntries,
    timePauses,
    nonCompletionReports,
    taskActivityEvents,
    archivedGoals,
    archivedTasks,
    allUsers,
    allDepartments,
    allGoals,
    allTasks,
    settings: store.settings,
    login,
    loginAsDemo,
    logout,
    resetDemoData,
    clearError: () => setError(null),
    getGoalById,
    getTaskById,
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
    deleteGoal,
    archiveGoal,
    restoreGoal,
    cancelGoal,
    createTask,
    addTask: createTask,
    updateTask,
    deleteTask,
    archiveTask,
    restoreTask,
    cancelTask,
    setTaskStatus,
    toggleTaskCompletion,
    startTaskTimer,
    pauseTaskTimer,
    markTaskNotCompleted,
    recordTaskFirstView,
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

  return <DataContext.Provider value={value}>{children}</DataContext.Provider>;
}

export function useData(): DataContextValue {
  const context = useContext(DataContext);
  if (!context) throw new Error("يجب استخدام useData داخل DataProvider");
  return context;
}

export { DataContext };
