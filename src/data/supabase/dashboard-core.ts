import type { PostgrestError, SupabaseClient } from "@supabase/supabase-js";

import { supabaseSessionKey } from "../../lib/auth-session";
import { creationOrder, loadSupervisorWork, supervisorBatches, supervisorPages, supervisorSessionKey, SUPERVISOR_PAGE_SIZE } from "./supervisor-dashboard-work";
import { recalculateStoreMetrics } from "../../lib/calculations";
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
  isCurrent?: () => boolean;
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
): { goals: Goal[]; tasks: Task[] } {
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
  return recalculateStoreMetrics(
    rawGoals,
    rawTasks,
    dateAtLocalNoon(applicationDate),
  );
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

const MANAGEMENT_WORK_PAGE_SIZE = 1000;

type ManagementPageResult<Row> = QueryResult<Row[]> & { count: number | null };
type ManagementPageQuery<Row> = PromiseLike<ManagementPageResult<Row>> & {
  or(filter: string): PromiseLike<ManagementPageResult<Row>>;
};

async function loadManagementCore({
  client,
  context,
  requireData,
  membershipData,
  dateAtLocalNoon,
  createRoleMismatchError,
}: SupabaseDashboardCoreDependencies): Promise<DashboardCoreSnapshot> {
  async function currentSession() {
    const { data, error } = await client.auth.getSession();
    if (error || !data.session?.access_token || data.session.user.id !== context.currentUser.id ||
        !context.currentUser.isActive || context.isCurrent?.() === false) {
      throw createRoleMismatchError();
    }
    return data.session;
  }

  const session = await currentSession();
  const sessionKey = supabaseSessionKey(session.access_token);
  const controller = new AbortController();

  async function verifyOwner() {
    const current = await currentSession();
    if (supabaseSessionKey(current.access_token) !== sessionKey) throw createRoleMismatchError();
  }

  function scoped<T extends {
    setHeader(name: string, value: string): T;
    abortSignal(signal: AbortSignal): T;
  }>(query: T): T {
    return query.setHeader("Authorization", `Bearer ${session.access_token}`).abortSignal(controller.signal);
  }

  // Two sequential keyset scans run alongside the seven fixed Core sources.
  // PostgreSQL orders ties by the UUID primary key, including microsecond timestamps.
  async function pages<Row extends { created_at: string; id: string }>(
    operation: string,
    select: (options: { count?: "exact" }) => ManagementPageQuery<Row>,
  ): Promise<Row[]> {
    const rows: Row[] = [];
    const ids = new Set<string>();
    let cursor: Row | undefined;
    let expected: number | null = null;
    for (;;) {
      if (cursor) await verifyOwner();
      controller.signal.throwIfAborted();
      const query = select(cursor ? {} : { count: "exact" });
      const result = await (cursor ? query.or(
        `created_at.gt.${cursor.created_at},and(created_at.eq.${cursor.created_at},id.gt.${cursor.id})`,
      ) : query);
      const page = requireData(operation, result);
      if (!cursor) expected = result.count;
      for (const row of page) ids.add(row.id);
      rows.push(...page);
      const last = page.at(-1);
      const countMismatch = expected !== null && (rows.length > expected || (!last && rows.length !== expected));
      if (ids.size !== rows.length || countMismatch) {
        throw new Error("تغيّرت نتائج لوحة الإدارة أثناء التحميل. أعد المحاولة.");
      }
      if (!last || rows.length === expected) return rows;
      cursor = last;
    }
  }

  const [
    profilesResult,
    membershipsResult,
    departmentsResult,
    goalsResult,
    taskRows,
    assigneeRows,
    settingsResult,
    goalApproversResult,
    currentDateResult,
  ] = await Promise.all([
    scoped(client.from("profiles").select("*").order("full_name")),
    scoped(client.from("profile_departments").select("*").order("created_at")),
    scoped(client.from("departments").select("*").order("display_order")),
    scoped(client.from("goals").select("*").order("created_at")),
    pages<TaskRow>("load-dashboard-core-tasks", options =>
      scoped(client.from("tasks").select("*", options).order("created_at").order("id").limit(MANAGEMENT_WORK_PAGE_SIZE).retry(false))),
    pages<TaskAssigneeRow>("load-dashboard-core-task-assignees", options =>
      scoped(client.from("task_assignees").select("*", options).order("created_at").order("id").limit(MANAGEMENT_WORK_PAGE_SIZE).retry(false))),
    scoped(client.from("system_settings").select("*").eq("singleton", true).limit(1)).maybeSingle(),
    scoped(client.from("goal_approvers").select("*").order("created_at")),
    scoped(client.rpc("app_current_date")),
  ]).catch(error => {
    controller.abort();
    throw error;
  });
  await verifyOwner();
  const profileRows = requireData("load-dashboard-core-profiles", profilesResult);
  const membershipRows = membershipData(
    "load-dashboard-core-profile-departments",
    membershipsResult,
  );
  const departmentRows = requireData("load-dashboard-core-departments", departmentsResult);
  const goalRows = requireData("load-dashboard-core-goals", goalsResult);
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
  const primaryDepartmentId = context.currentUser.departmentId;
  const verifiedDepartmentIds = [...new Set(context.currentUser.departmentIds)];
  if (!primaryDepartmentId || !verifiedDepartmentIds.includes(primaryDepartmentId)) {
    throw createRoleMismatchError();
  }

  const readSession = async () => {
    const { data, error } = await client.auth.getSession();
    if (error || !context.currentUser.isActive || !data.session?.access_token ||
        data.session.user.id !== context.currentUser.id) throw createRoleMismatchError();
    return data.session;
  };
  const owner = await readSession();
  function authorized<T extends { setHeader(name: string, value: string): T }>(query: T): T {
    return query.setHeader("Authorization", `Bearer ${owner.access_token}`);
  }

  async function loadSettingsAndGoals() {
    const [settingsResult, approvers] = await Promise.all([
      authorized(client.from("system_settings").select("*").eq("singleton", true).limit(1)).maybeSingle(),
      supervisorPages("load-dashboard-core-goal-approvers", options =>
        authorized(client.from("goal_approvers").select("*", options).order("id").limit(SUPERVISOR_PAGE_SIZE)), requireData),
    ]);
    const settings = mapSystemSettingsRow(requireData("load-dashboard-core-settings", settingsResult),
      approvers.sort(creationOrder).map(row => row.profile_id));
    const allGoals = canCurrentUserApproveGoals(context.currentUser, settings);
    const goalRows = await supervisorPages("load-dashboard-core-goals", options => {
      const query = client.from("goals").select("*", options).order("id").limit(SUPERVISOR_PAGE_SIZE);
      return authorized(allGoals ? query : query.in("department_id", verifiedDepartmentIds));
    }, requireData);
    return { settings, goalRows: goalRows.sort(creationOrder) };
  }
  const [{ taskRows, assigneeRows }, { settings, goalRows }, membershipRows, dateResult] = await Promise.all([
    loadSupervisorWork({ client, context, requireData }, primaryDepartmentId, authorized),
    loadSettingsAndGoals(),
    supervisorBatches(verifiedDepartmentIds, ids => supervisorPages<ProfileDepartmentRow>(
      "load-dashboard-core-profile-departments", options => authorized(client.from("profile_departments")
        .select("*", options).in("department_id", ids).order("id").limit(SUPERVISOR_PAGE_SIZE)), membershipData)),
    authorized(client.rpc("app_current_date")),
  ]);
  membershipRows.sort(creationOrder);
  const applicationDate = requireData("load-dashboard-core-application-date", dateResult);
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
  const [profileRows, departmentRows] = await Promise.all([
    supervisorBatches([...relatedProfileIds], ids => supervisorPages("load-dashboard-core-profiles", options =>
      authorized(client.from("profiles").select("*", options).in("id", ids)
        .order("id").limit(SUPERVISOR_PAGE_SIZE)), requireData)),
    supervisorBatches([...relatedDepartmentIds], ids => supervisorPages("load-dashboard-core-departments", options =>
      authorized(client.from("departments").select("*", options).in("id", ids)
        .order("id").limit(SUPERVISOR_PAGE_SIZE)), requireData)),
  ]);
  profileRows.sort((a, b) => a.full_name.localeCompare(b.full_name, "ar"));
  departmentRows.sort((a, b) => a.display_order - b.display_order);
  const current = await readSession();
  if (supervisorSessionKey(current.access_token) !== supervisorSessionKey(owner.access_token)) {
    throw createRoleMismatchError();
  }
  const work = mapOperationalWork(
    goalRows,
    taskRows,
    assigneeRows,
    applicationDate,
    dateAtLocalNoon,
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
