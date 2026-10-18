import type { PostgrestError, SupabaseClient } from "@supabase/supabase-js";

import { recalculateStoreMetrics } from "../../lib/calculations";
import { logRuntimeDiagnostic } from "../../lib/runtime-diagnostics";
import type {
  AssigneePerformance,
  Department,
  Goal,
  SupportAccessSession,
  SystemSettings,
  Task,
  TaskActivityEvent,
  TaskNonCompletionReport,
  TaskPauseEntry,
  TaskTimeEntry,
  User,
  UserRole,
} from "../../types";
import type {
  Database,
  GoalRow,
  ProfileDepartmentRow,
  SupportAccessSessionRow,
  TaskAssigneeRow,
  TaskRow,
} from "./database";
import {
  mapDepartmentRow,
  mapGoalRow,
  mapProfileRow,
  mapSystemSettingsRow,
  mapTaskPauseEntryRow,
  mapTaskRow,
  mapTaskTimeEntryRow,
} from "./mappers";

export type LightweightDashboardCoreRole = Extract<
  UserRole,
  "admin" | "hr" | "super_admin"
>;
export type OperationalDashboardCoreRole = Extract<
  UserRole,
  "management" | "department_supervisor" | "employee"
>;
export type DashboardCoreRole =
  | LightweightDashboardCoreRole
  | OperationalDashboardCoreRole;

export interface DashboardCoreContext {
  currentUser: User;
  diagnosticsLoadId?: number;
}

export interface DashboardCoreSnapshot {
  currentUser: User;
  role: DashboardCoreRole;
  users: User[];
  departments: Department[];
  goals: Goal[];
  tasks: Task[];
  timeEntries: TaskTimeEntry[];
  timePauses: TaskPauseEntry[];
  nonCompletionReports: TaskNonCompletionReport[];
  taskActivityEvents: TaskActivityEvent[];
  settings: SystemSettings | null;
  applicationDate: string | null;
  hrPerformance: AssigneePerformance[];
  supportAccessSessions: SupportAccessSession[];
}

type QueryResult<T> = {
  data: T | null;
  error: PostgrestError | null;
};

export interface SupabaseDashboardCoreDependencies {
  client: SupabaseClient<Database>;
  role: DashboardCoreRole;
  context: DashboardCoreContext;
  requireData: <T>(operation: string, response: QueryResult<T>) => T;
  membershipData: (
    operation: string,
    result: QueryResult<ProfileDepartmentRow[]>,
  ) => ProfileDepartmentRow[];
  dateAtLocalNoon: (value: string) => Date;
  mapSupportAccessSession: (row: SupportAccessSessionRow) => SupportAccessSession;
  createRoleMismatchError: () => Error;
}

export function isDashboardCoreRole(role: UserRole): role is DashboardCoreRole {
  return [
    "admin",
    "hr",
    "super_admin",
    "management",
    "department_supervisor",
    "employee",
  ].includes(role);
}

export function isOperationalDashboardCoreRole(
  role: UserRole,
): role is OperationalDashboardCoreRole {
  return role === "management" || role === "department_supervisor" || role === "employee";
}

function mapUsers(
  profileRows: Parameters<typeof mapProfileRow>[0][],
  membershipRows: ProfileDepartmentRow[],
  currentUser: User,
): User[] {
  const departmentsByProfile = new Map<string, string[]>();
  for (const row of membershipRows) {
    const ids = departmentsByProfile.get(row.profile_id) ?? [];
    ids.push(row.department_id);
    departmentsByProfile.set(row.profile_id, ids);
  }

  const users = profileRows.map((row) =>
    row.id === currentUser.id
      ? currentUser
      : mapProfileRow(row, departmentsByProfile.get(row.id)),
  );
  if (!users.some((user) => user.id === currentUser.id)) users.push(currentUser);
  return users;
}

function mapHrPerformance(
  rows: Database["public"]["Functions"]["get_hr_performance_summary"]["Returns"],
): AssigneePerformance[] {
  return rows.map((row) => ({
    userId: row.user_id,
    userName: row.user_name,
    assignedTasks: Number(row.assigned_tasks),
    completedTasks: Number(row.completed_tasks),
    overdueTasks: Number(row.overdue_tasks),
    inProgressTasks: Number(row.in_progress_tasks),
    completionRate: Number(row.completion_rate),
    onTimeRate: Number(row.on_time_rate),
    averageCompletionDays: Number(row.average_completion_days),
    score: Number(row.score),
    rating: row.rating,
  }));
}

function emptyOperationalCollections() {
  return {
    goals: [] as Goal[],
    tasks: [] as Task[],
    timeEntries: [] as TaskTimeEntry[],
    timePauses: [] as TaskPauseEntry[],
    nonCompletionReports: [] as TaskNonCompletionReport[],
    taskActivityEvents: [] as TaskActivityEvent[],
    applicationDate: null as string | null,
  };
}

function assigneesForTasks(
  assigneeRows: readonly TaskAssigneeRow[],
  taskIds: ReadonlySet<string>,
): TaskAssigneeRow[] {
  return assigneeRows.filter((row) => taskIds.has(row.task_id));
}

function mapOperationalWork(
  goalRows: readonly GoalRow[],
  taskRows: readonly TaskRow[],
  assigneeRows: readonly TaskAssigneeRow[],
  applicationDate: string,
  dateAtLocalNoon: (value: string) => Date,
  diagnostics?: { loadId: number; activeRole: UserRole },
): { goals: Goal[]; tasks: Task[] } {
  const totalStartedAt = performance.now();
  const mappingStartedAt = performance.now();
  const assigneesByTask = new Map<string, string[]>();
  for (const row of assigneeRows) {
    const ids = assigneesByTask.get(row.task_id) ?? [];
    ids.push(row.profile_id);
    assigneesByTask.set(row.task_id, ids);
  }
  const rawTasks = taskRows.map((row) =>
    mapTaskRow(row, assigneesByTask.get(row.id) ?? []),
  );
  const rawGoals = goalRows.map((row) => mapGoalRow(row));
  const mappingDurationMs = Math.round(performance.now() - mappingStartedAt);
  if (diagnostics) {
    logRuntimeDiagnostic("[dashboard-core-stage]", {
      loadId: diagnostics.loadId,
      operation: "map-operational-work",
      activeRole: diagnostics.activeRole,
      durationMs: mappingDurationMs,
      rowCount: rawGoals.length + rawTasks.length + assigneeRows.length,
      success: true,
    });
  }
  const recalculationStartedAt = performance.now();
  const result = recalculateStoreMetrics(
    rawGoals,
    rawTasks,
    dateAtLocalNoon(applicationDate),
  );
  if (diagnostics) {
    logRuntimeDiagnostic("[dashboard-core-stage]", {
      loadId: diagnostics.loadId,
      operation: "recalculate-store-metrics",
      activeRole: diagnostics.activeRole,
      durationMs: Math.round(performance.now() - recalculationStartedAt),
      rowCount: result.goals.length + result.tasks.length,
      success: true,
    });
    logRuntimeDiagnostic("[dashboard-core-stage]", {
      loadId: diagnostics.loadId,
      operation: "operational-work-total",
      activeRole: diagnostics.activeRole,
      durationMs: Math.round(performance.now() - totalStartedAt),
      rowCount: result.goals.length + result.tasks.length,
      success: true,
    });
  }
  return result;
}

function queryRowCount(data: unknown): number {
  if (Array.isArray(data)) return data.length;
  return data == null ? 0 : 1;
}

function queryErrorCode(error: unknown): string | undefined {
  if (!error || typeof error !== "object" || !("code" in error)) return undefined;
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" ? code : undefined;
}

async function measureSupervisorQuery<T extends QueryResult<unknown>>(
  loadId: number,
  operation: string,
  response: PromiseLike<T>,
): Promise<T> {
  const startedAt = performance.now();
  try {
    const result = await response;
    logRuntimeDiagnostic("[dashboard-core-query]", {
      loadId,
      operation,
      activeRole: "department_supervisor",
      durationMs: Math.round(performance.now() - startedAt),
      rowCount: queryRowCount(result.data),
      success: !result.error,
      errorCode: queryErrorCode(result.error),
    });
    return result;
  } catch (error) {
    logRuntimeDiagnostic("[dashboard-core-query]", {
      loadId,
      operation,
      activeRole: "department_supervisor",
      durationMs: Math.round(performance.now() - startedAt),
      rowCount: 0,
      success: false,
      errorCode: queryErrorCode(error),
    });
    throw error;
  }
}

function canCurrentUserApproveGoals(
  currentUser: User,
  settings: SystemSettings,
): boolean {
  if (!settings.goalApprovalEnabled) return false;
  const explicitlySelected = settings.goalApproverIds.includes(currentUser.id);
  if (settings.goalApproverMode === "specific_users") return explicitlySelected;
  if (settings.goalApproverMode === "management_and_specific") {
    return currentUser.role === "management" || explicitlySelected;
  }
  return currentUser.role === "management";
}

function inFilterValues(ids: readonly string[]): string {
  return ids.join(",");
}

async function loadManagementCore({
  client,
  context,
  requireData,
  membershipData,
  dateAtLocalNoon,
}: SupabaseDashboardCoreDependencies): Promise<DashboardCoreSnapshot> {
  const [
    profilesResult,
    membershipsResult,
    departmentsResult,
    goalsResult,
    tasksResult,
    assigneesResult,
    settingsResult,
    goalApproversResult,
    currentDateResult,
  ] = await Promise.all([
    client.from("profiles").select("*").order("full_name"),
    client.from("profile_departments").select("*").order("created_at"),
    client.from("departments").select("*").order("display_order"),
    client.from("goals").select("*").order("created_at"),
    client.from("tasks").select("*").order("created_at"),
    client.from("task_assignees").select("*").order("created_at"),
    client
      .from("system_settings")
      .select("*")
      .eq("singleton", true)
      .limit(1)
      .maybeSingle(),
    client.from("goal_approvers").select("*").order("created_at"),
    client.rpc("app_current_date"),
  ]);
  const profileRows = requireData("load-dashboard-core-profiles", profilesResult);
  const membershipRows = membershipData(
    "load-dashboard-core-profile-departments",
    membershipsResult,
  );
  const departmentRows = requireData("load-dashboard-core-departments", departmentsResult);
  const goalRows = requireData("load-dashboard-core-goals", goalsResult);
  const taskRows = requireData("load-dashboard-core-tasks", tasksResult);
  const assigneeRows = requireData("load-dashboard-core-task-assignees", assigneesResult);
  const settingsRow = requireData("load-dashboard-core-settings", settingsResult);
  const goalApproverRows = requireData(
    "load-dashboard-core-goal-approvers",
    goalApproversResult,
  );
  const applicationDate = requireData(
    "load-dashboard-core-application-date",
    currentDateResult,
  );
  const work = mapOperationalWork(
    goalRows,
    taskRows,
    assigneeRows,
    applicationDate,
    dateAtLocalNoon,
  );

  return {
    currentUser: context.currentUser,
    role: "management",
    users: mapUsers(profileRows, membershipRows, context.currentUser),
    departments: departmentRows.map(mapDepartmentRow),
    ...work,
    timeEntries: [],
    timePauses: [],
    nonCompletionReports: [],
    taskActivityEvents: [],
    settings: mapSystemSettingsRow(
      settingsRow,
      goalApproverRows.map((row) => row.profile_id),
    ),
    applicationDate,
    hrPerformance: [],
    supportAccessSessions: [],
  };
}

async function loadSupervisorCore({
  client,
  context,
  requireData,
  membershipData,
  dateAtLocalNoon,
  createRoleMismatchError,
}: SupabaseDashboardCoreDependencies): Promise<DashboardCoreSnapshot> {
  const loadId = context.diagnosticsLoadId ?? 0;
  const primaryDepartmentId = context.currentUser.departmentId;
  const verifiedDepartmentIds = [...new Set(context.currentUser.departmentIds)];
  if (!primaryDepartmentId || !verifiedDepartmentIds.includes(primaryDepartmentId)) {
    throw createRoleMismatchError();
  }

  // RLS restricts this collection to readable tasks. Reuse one scoped result
  // to discover personal cross-department assignments and map assignees.
  const [assigneesResult, settingsResult, goalApproversResult, currentDateResult] =
    await Promise.all([
      measureSupervisorQuery(
        loadId,
        "task-assignees",
        client.from("task_assignees").select("*").order("created_at"),
      ),
      measureSupervisorQuery(
        loadId,
        "system-settings",
        client
          .from("system_settings")
          .select("*")
          .eq("singleton", true)
          .limit(1)
          .maybeSingle(),
      ),
      measureSupervisorQuery(
        loadId,
        "goal-approvers",
        client.from("goal_approvers").select("*").order("created_at"),
      ),
      measureSupervisorQuery(loadId, "app-current-date", client.rpc("app_current_date")),
    ]);
  const visibleAssigneeRows = requireData(
    "load-dashboard-core-task-assignees",
    assigneesResult,
  );
  const settingsRow = requireData("load-dashboard-core-settings", settingsResult);
  const goalApproverRows = requireData(
    "load-dashboard-core-goal-approvers",
    goalApproversResult,
  );
  const settings = mapSystemSettingsRow(
    settingsRow,
    goalApproverRows.map((row) => row.profile_id),
  );
  const applicationDate = requireData(
    "load-dashboard-core-application-date",
    currentDateResult,
  );
  const personallyAssignedTaskIds = visibleAssigneeRows
    .filter((row) => row.profile_id === context.currentUser.id)
    .map((row) => row.task_id);
  const taskVisibilityFilter = [
    `department_id.eq.${primaryDepartmentId}`,
    `requesting_department_id.eq.${primaryDepartmentId}`,
    ...(personallyAssignedTaskIds.length
      ? [`id.in.(${inFilterValues(personallyAssignedTaskIds)})`]
      : []),
  ].join(",");
  const goalsQuery = client.from("goals").select("*").order("created_at");

  const [membershipsResult, goalsResult, tasksResult] = await Promise.all([
    measureSupervisorQuery(
      loadId,
      "profile-departments",
      client
        .from("profile_departments")
        .select("*")
        .in("department_id", verifiedDepartmentIds)
        .order("created_at"),
    ),
    measureSupervisorQuery(
      loadId,
      "goals",
      canCurrentUserApproveGoals(context.currentUser, settings)
        ? goalsQuery
        : goalsQuery.in("department_id", verifiedDepartmentIds),
    ),
    measureSupervisorQuery(
      loadId,
      "tasks",
      client
        .from("tasks")
        .select("*")
        .or(taskVisibilityFilter)
        .order("created_at"),
    ),
  ]);
  const membershipRows = membershipData(
    "load-dashboard-core-profile-departments",
    membershipsResult,
  );
  const goalRows = requireData("load-dashboard-core-goals", goalsResult);
  const taskRows = requireData("load-dashboard-core-tasks", tasksResult);
  const taskIds = new Set(taskRows.map((row) => row.id));
  const assigneeRows = assigneesForTasks(visibleAssigneeRows, taskIds);
  const relatedProfileIds = new Set<string>([
    context.currentUser.id,
    ...membershipRows.map((row) => row.profile_id),
    ...assigneeRows.map((row) => row.profile_id),
    ...taskRows.map((row) => row.created_by),
    ...taskRows.flatMap((row) =>
      row.responsible_supervisor_id ? [row.responsible_supervisor_id] : [],
    ),
  ]);
  const relatedDepartmentIds = new Set<string>([
    ...verifiedDepartmentIds,
    ...taskRows.flatMap((row) => [
      row.department_id,
      row.requesting_department_id,
      row.executing_department_id,
    ]),
  ]);
  const [profilesResult, departmentsResult] = await Promise.all([
    measureSupervisorQuery(
      loadId,
      "profiles",
      client
        .from("profiles")
        .select("*")
        .in("id", [...relatedProfileIds])
        .order("full_name"),
    ),
    measureSupervisorQuery(
      loadId,
      "departments",
      client
        .from("departments")
        .select("*")
        .in("id", [...relatedDepartmentIds])
        .order("display_order"),
    ),
  ]);
  const profileRows = requireData("load-dashboard-core-profiles", profilesResult);
  const departmentRows = requireData("load-dashboard-core-departments", departmentsResult);
  const work = mapOperationalWork(
    goalRows,
    taskRows,
    assigneeRows,
    applicationDate,
    dateAtLocalNoon,
    { loadId, activeRole: "department_supervisor" },
  );

  return {
    currentUser: context.currentUser,
    role: "department_supervisor",
    users: mapUsers(profileRows, membershipRows, context.currentUser),
    departments: departmentRows.map(mapDepartmentRow),
    ...work,
    timeEntries: [],
    timePauses: [],
    nonCompletionReports: [],
    taskActivityEvents: [],
    settings,
    applicationDate,
    hrPerformance: [],
    supportAccessSessions: [],
  };
}

async function loadEmployeeCore({
  client,
  context,
  requireData,
  dateAtLocalNoon,
  createRoleMismatchError,
}: SupabaseDashboardCoreDependencies): Promise<DashboardCoreSnapshot> {
  if (!context.currentUser.departmentId || context.currentUser.departmentIds.length === 0) {
    throw createRoleMismatchError();
  }

  // RLS restricts this collection to readable task assignments. Reuse one
  // result for assigned task discovery and exact assignee mapping.
  const [assigneesResult, settingsResult, currentDateResult] = await Promise.all([
    client.from("task_assignees").select("*").order("created_at"),
    client
      .from("system_settings")
      .select("*")
      .eq("singleton", true)
      .limit(1)
      .maybeSingle(),
    client.rpc("app_current_date"),
  ]);
  const visibleAssigneeRows = requireData(
    "load-dashboard-core-task-assignees",
    assigneesResult,
  );
  const assignedTaskIds = visibleAssigneeRows
    .filter((row) => row.profile_id === context.currentUser.id)
    .map((row) => row.task_id);
  const taskScope = [
    `created_by.eq.${context.currentUser.id}`,
    ...(assignedTaskIds.length ? [`id.in.(${inFilterValues(assignedTaskIds)})`] : []),
  ].join(",");
  const tasksResult = await client
    .from("tasks")
    .select("*")
    .or(taskScope)
    .order("created_at");
  const taskRows = requireData("load-dashboard-core-tasks", tasksResult);
  const taskIds = new Set(taskRows.map((row) => row.id));
  const assigneeRows = assigneesForTasks(visibleAssigneeRows, taskIds);
  const relatedProfileIds = new Set<string>([
    context.currentUser.id,
    ...assigneeRows.map((row) => row.profile_id),
    ...taskRows.map((row) => row.created_by),
  ]);
  const relatedDepartmentIds = new Set<string>([
    ...context.currentUser.departmentIds,
    ...taskRows.flatMap((row) => [
      row.department_id,
      row.requesting_department_id,
      row.executing_department_id,
    ]),
  ]);
  const taskIdList = [...taskIds];
  const emptyRows = Promise.resolve({ data: [], error: null });
  const [profilesResult, departmentsResult, timeEntriesResult, timePausesResult] =
    await Promise.all([
      client
        .from("profiles")
        .select("*")
        .in("id", [...relatedProfileIds])
        .order("full_name"),
      client
        .from("departments")
        .select("*")
        .in("id", [...relatedDepartmentIds])
        .order("display_order"),
      taskIdList.length
        ? client
            .from("task_time_entries")
            .select("*")
            .in("task_id", taskIdList)
            .eq("profile_id", context.currentUser.id)
            .order("created_at")
        : emptyRows,
      taskIdList.length
        ? client
            .from("task_time_pauses")
            .select("*")
            .in("task_id", taskIdList)
            .eq("profile_id", context.currentUser.id)
            .order("created_at")
        : emptyRows,
    ]);
  const profileRows = requireData("load-dashboard-core-profiles", profilesResult);
  const departmentRows = requireData("load-dashboard-core-departments", departmentsResult);
  const timeEntryRows = requireData(
    "load-dashboard-core-task-time-entries",
    timeEntriesResult,
  );
  const timePauseRows = requireData(
    "load-dashboard-core-task-time-pauses",
    timePausesResult,
  );
  const settingsRow = requireData("load-dashboard-core-settings", settingsResult);
  const applicationDate = requireData(
    "load-dashboard-core-application-date",
    currentDateResult,
  );
  const work = mapOperationalWork(
    [],
    taskRows,
    assigneeRows,
    applicationDate,
    dateAtLocalNoon,
  );

  return {
    currentUser: context.currentUser,
    role: "employee",
    users: mapUsers(profileRows, [], context.currentUser),
    departments: departmentRows.map(mapDepartmentRow),
    ...work,
    timeEntries: timeEntryRows.map(mapTaskTimeEntryRow),
    timePauses: timePauseRows.map(mapTaskPauseEntryRow),
    nonCompletionReports: [],
    taskActivityEvents: [],
    settings: mapSystemSettingsRow(settingsRow),
    applicationDate,
    hrPerformance: [],
    supportAccessSessions: [],
  };
}

export async function loadSupabaseDashboardCore(
  dependencies: SupabaseDashboardCoreDependencies,
): Promise<DashboardCoreSnapshot> {
  const {
    client,
    role,
    context,
    requireData,
    membershipData,
    mapSupportAccessSession,
    createRoleMismatchError,
  } = dependencies;
  if (context.currentUser.role !== role) throw createRoleMismatchError();

  if (role === "management") return loadManagementCore(dependencies);
  if (role === "department_supervisor") return loadSupervisorCore(dependencies);
  if (role === "employee") return loadEmployeeCore(dependencies);

  if (role === "admin") {
    const [
      profilesResult,
      membershipsResult,
      departmentsResult,
      settingsResult,
      goalApproversResult,
    ] = await Promise.all([
      client.from("profiles").select("*").order("full_name"),
      client.from("profile_departments").select("*").order("created_at"),
      client.from("departments").select("*").order("display_order"),
      client
        .from("system_settings")
        .select("*")
        .eq("singleton", true)
        .limit(1)
        .maybeSingle(),
      client.from("goal_approvers").select("*").order("created_at"),
    ]);
    const profileRows = requireData("load-dashboard-core-profiles", profilesResult);
    const membershipRows = membershipData(
      "load-dashboard-core-profile-departments",
      membershipsResult,
    );
    const departmentRows = requireData(
      "load-dashboard-core-departments",
      departmentsResult,
    );
    const settingsRow = requireData("load-dashboard-core-settings", settingsResult);
    const goalApproverRows = requireData(
      "load-dashboard-core-goal-approvers",
      goalApproversResult,
    );

    return {
      currentUser: context.currentUser,
      role,
      users: mapUsers(profileRows, membershipRows, context.currentUser),
      departments: departmentRows.map(mapDepartmentRow),
      ...emptyOperationalCollections(),
      settings: mapSystemSettingsRow(
        settingsRow,
        goalApproverRows.map((row) => row.profile_id),
      ),
      hrPerformance: [],
      supportAccessSessions: [],
    };
  }

  if (role === "hr") {
    const [profilesResult, membershipsResult, departmentsResult, performanceResult] =
      await Promise.all([
        client.from("profiles").select("*").order("full_name"),
        client.from("profile_departments").select("*").order("created_at"),
        client.from("departments").select("*").order("display_order"),
        client.rpc("get_hr_performance_summary"),
      ]);
    const profileRows = requireData("load-dashboard-core-profiles", profilesResult);
    const membershipRows = membershipData(
      "load-dashboard-core-profile-departments",
      membershipsResult,
    );
    const departmentRows = requireData(
      "load-dashboard-core-departments",
      departmentsResult,
    );
    const performanceRows = requireData(
      "load-dashboard-core-hr-performance-summary",
      performanceResult,
    );

    return {
      currentUser: context.currentUser,
      role,
      users: mapUsers(profileRows, membershipRows, context.currentUser),
      departments: departmentRows.map(mapDepartmentRow),
      ...emptyOperationalCollections(),
      settings: null,
      hrPerformance: mapHrPerformance(performanceRows),
      supportAccessSessions: [],
    };
  }

  const [profilesResult, departmentsResult, supportSessionsResult] = await Promise.all([
    client.from("profiles").select("*").order("full_name"),
    client.from("departments").select("*").order("display_order"),
    client.from("support_access_sessions").select("*").order("started_at"),
  ]);
  const profileRows = requireData("load-dashboard-core-profiles", profilesResult);
  const departmentRows = requireData(
    "load-dashboard-core-departments",
    departmentsResult,
  );
  const supportSessionRows = requireData(
    "load-dashboard-core-support-access-sessions",
    supportSessionsResult,
  );

  return {
    currentUser: context.currentUser,
    role,
    users: mapUsers(profileRows, [], context.currentUser),
    departments: departmentRows.map(mapDepartmentRow),
    ...emptyOperationalCollections(),
    settings: null,
    hrPerformance: [],
    supportAccessSessions: supportSessionRows.map(mapSupportAccessSession),
  };
}
