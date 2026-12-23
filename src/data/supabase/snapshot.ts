import type { PostgrestError, SupabaseClient } from "@supabase/supabase-js";

import { createReadQueue } from "./bounded-reads";
import { supabaseSessionKey } from "../../lib/auth-session";
import { recalculateStoreMetrics } from "../../lib/calculations";
import type {
  AssigneePerformance,
  DataStore,
  SupportAccessSession,
  User,
} from "../../types";
import type {
  Database,
  ProfileDepartmentRow,
  SupportAccessSessionRow,
} from "./database";
import {
  mapDepartmentRow,
  mapGoalApprovalEventRow,
  mapGoalRow,
  mapProfileRow,
  mapSystemSettingsRow,
  mapTaskApprovalEventRow,
  mapTaskMessageRows,
  mapTaskNonCompletionReportRow,
  mapTaskPauseEntryRow,
  mapTaskRoutingEventRow,
  mapTaskRow,
  mapTaskThreadReadRow,
  mapTaskTimeEntryRow,
} from "./mappers";

export interface SupabaseDataSnapshot extends DataStore {
  currentUser: User;
  hrPerformance: AssigneePerformance[];
}

type QueryResult<T> = {
  data: T | null;
  error: PostgrestError | null;
};

export interface SupabaseSnapshotDependencies {
  completeSupervisor?: boolean;
  client: SupabaseClient<Database>;
  getCurrentProfile: () => Promise<User | null>;
  createAuthenticationError: () => Error;
  requireData: <T>(operation: string, response: QueryResult<T>) => T;
  membershipData: (
    operation: string,
    result: QueryResult<ProfileDepartmentRow[]>,
  ) => ProfileDepartmentRow[];
  dateAtLocalNoon: (value: string) => Date;
  mapSupportAccessSession: (row: SupportAccessSessionRow) => SupportAccessSession;
  setOnHoldDatabaseValue: (value: "on_hold" | "paused") => void;
}

type EmployeeSnapshotPage<Row> = PromiseLike<QueryResult<Row[]> & { count: number | null }> & {
  order(column: string): EmployeeSnapshotPage<Row>;
  range(from: number, to: number): EmployeeSnapshotPage<Row>;
  setHeader(name: string, value: string): EmployeeSnapshotPage<Row>;
};

function incompleteEmployeeSnapshot(): Error {
  return new Error("تغيّرت بيانات مساحة الموظف أثناء التحميل. أعد المحاولة.");
}

type SnapshotPage<Row> = PromiseLike<QueryResult<Row[]> & { count: number | null }> & {
  order(column: string): SnapshotPage<Row>;
  limit(size: number): SnapshotPage<Row>;
  or(filter: string): SnapshotPage<Row>;
  setHeader(name: string, value: string): SnapshotPage<Row>;
};

// Legacy can become the visible store after Core is ready. Read every row of
// the collections they share before publishing a replacement on these roles.
async function snapshotRows<K extends string, Row extends { id: string } & Record<K, string | number>>(
  token: string | undefined,
  order: K,
  select: () => SnapshotPage<Row>,
): Promise<QueryResult<Row[]>> {
  if (!token) return select().order(order);
  const rows: Row[] = [];
  const ids = new Set<string>();
  let last: Row | undefined;
  let expected: number | null = null;
  for (;;) {
    const query = select().setHeader("Authorization", `Bearer ${token}`).order(order).order("id").limit(1000);
    if (!last) query.setHeader("Prefer", "count=exact");
    // Quote PostgREST literals because the first order key can be a display name.
    const value = last && JSON.stringify(String(last[order]));
    const result = await (last ? query.or(
      `${order}.gt.${value},and(${order}.eq.${value},id.gt.${JSON.stringify(last.id)})`,
    ) : query);
    if (result.error || !result.data) return result;
    if (!last) expected = result.count;
    const page = result.data;
    for (const row of page) ids.add(row.id);
    rows.push(...page);
    if (ids.size !== rows.length || (expected !== null &&
        (rows.length > expected || (!page.length && rows.length !== expected)))) {
      throw new Error("تغيّرت بيانات مساحة العمل أثناء التحميل. أعد المحاولة.");
    }
    if (!page.length || rows.length === expected) return { data: rows, error: null };
    last = page[page.length - 1];
  }
}

export async function loadSupabaseSnapshot({
  client,
  completeSupervisor,
  getCurrentProfile,
  createAuthenticationError,
  requireData,
  membershipData,
  dateAtLocalNoon,
  mapSupportAccessSession,
  setOnHoldDatabaseValue,
}: SupabaseSnapshotDependencies): Promise<SupabaseDataSnapshot> {
  const currentUser = await getCurrentProfile();
  if (!currentUser) throw createAuthenticationError();

  const supervisor = currentUser.role === "department_supervisor";
  const readSession = async () => {
    const { data, error } = await client.auth.getSession();
    if (error || !data.session?.access_token || data.session.user.id !== currentUser?.id) {
      throw createAuthenticationError();
    }
    return data.session;
  };
  const employee = currentUser.role === "employee";
  const owner = employee || supervisor || currentUser.role === "management" ? await readSession() : null;
  const token = owner?.access_token;

  const checkOwner = async () => {
    if (owner && supabaseSessionKey((await readSession()).access_token) !== supabaseSessionKey(owner.access_token)) {
      throw createAuthenticationError();
    }
  };
  const schedule: ReturnType<typeof createReadQueue> = employee ? createReadQueue() : async work => await work();

  // Legacy replaces Core on the employee landing route. Its tables include
  // composite primary keys, so keep the original display order and add every
  // primary-key column before paging. Advance by the effective response size.
  function collection<Row>(
    select: () => EmployeeSnapshotPage<Row>, order: string, primaryKey: readonly string[],
    previous: () => PromiseLike<QueryResult<Row[]>>,
  ) {
    if (!employee && !(supervisor && completeSupervisor)) return previous();
    return schedule(async () => {
      const rows: Row[] = [];
      const seen = new Set<string>();
      let expected: number | null = null;
      for (;;) {
        const query = select().setHeader("Authorization", `Bearer ${token}`).order(order);
        for (const column of primaryKey) if (column !== order) query.order(column);
        if (!rows.length) query.setHeader("Prefer", "count=exact");
        const result = await query.range(rows.length, rows.length + 999);
        if (result.error || !result.data) return result;
        if (!rows.length) expected = result.count;
        for (const row of result.data) {
          const key = JSON.stringify(primaryKey.map(column => row[column as keyof Row]));
          if (seen.has(key)) throw incompleteEmployeeSnapshot();
          seen.add(key);
          rows.push(row);
        }
        if (expected !== null && (rows.length > expected || (!result.data.length && rows.length !== expected))) {
          throw incompleteEmployeeSnapshot();
        }
        if (rows.length === expected || !result.data.length) return { data: rows, error: null };
      }
    });
  }

  const readTasks = () => paged("created_at", () => {
    const query = client.from("tasks").select("*");
    // Keep the fresh RLS scan and its count. Only omit JSON properties whose
    // SQL value is NULL on these wide task rows.
    return employee || supervisor
      ? query.setHeader("Accept", "application/vnd.pgrst.array+json;nulls=stripped")
      : query;
  });
  const readAssignees = () => paged("created_at", () => client.from("task_assignees").select("*"));

  function paged<K extends string, Row extends { id: string } & Record<K, string | number>>(
    order: K, select: () => EmployeeSnapshotPage<Row> & SnapshotPage<Row>,
  ) {
    if (employee && order === "full_name") {
      // A text-key cursor could itself exceed the URL budget.
      return collection(select, order, ["id"], () => snapshotRows(token, order, select));
    }
    return schedule(() => snapshotRows(token, order, select));
  }

  function ordered<Row>(order: string, select: () => EmployeeSnapshotPage<Row>, key: string[] = ["id"]) {
    return collection(select, order, key, () => select().order(order));
  }

  // تقرير الموارد البشرية مقيد في قاعدة البيانات بدوري HR ومدير المنصة.
  // لا نطلبه لبقية الأدوار حتى لا يؤدي رفض RPC واحد إلى إلغاء تحميل
  // المستخدمين والأقسام المسموح بها لمسؤول النظام أو مساحة العمل.
  const hrPerformanceRequest =
    currentUser.role === "hr" || currentUser.role === "super_admin"
      ? client.rpc("get_hr_performance_summary")
      : Promise.resolve({ data: [], error: null });

  const [
    departmentsResult,
    profilesResult,
    profileDepartmentsResult,
    goalsResult,
    goalApprovalEventsResult,
    goalApproversResult,
    tasksResult,
    assigneesResult,
    timeEntriesResult,
    timePausesResult,
    nonCompletionReportsResult,
    taskApprovalEventsResult,
    taskRoutingEventsResult,
    taskMessagesResult,
    taskMessageMentionsResult,
    taskThreadReadsResult,
    supportAccessSessionsResult,
    hrPerformanceResult,
    settingsResult,
    currentDateResult,
  ] = await Promise.all([
    paged("display_order", () => client.from("departments").select("*")),
    paged("full_name", () => client.from("profiles").select("*")),
    paged("created_at", () => client.from("profile_departments").select("*")),
    paged("created_at", () => client.from("goals").select("*")),
    ordered("created_at", () => client.from("goal_approval_events").select("*")),
    paged("created_at", () => client.from("goal_approvers").select("*")),
    supervisor ? null : readTasks(),
    supervisor ? null : readAssignees(),
    paged("created_at", () => client.from("task_time_entries").select("*")),
    paged("created_at", () => client.from("task_time_pauses").select("*")),
    paged("created_at", () => client.from("task_non_completion_reports").select("*")),
    ordered("created_at", () => client.from("task_approval_events").select("*")),
    ordered("created_at", () => client.from("task_routing_events").select("*")),
    ordered("created_at", () => client.from("task_messages").select("*")),
    ordered("created_at", () => client.from("task_message_mentions").select("*"), ["message_id", "profile_id"]),
    ordered("last_read_at", () => client.from("task_thread_reads").select("*"), ["task_id", "profile_id"]),
    ordered("started_at", () => client.from("support_access_sessions").select("*")),
    hrPerformanceRequest,
    schedule(() => {
      const query = client.from("system_settings").select("*").eq("singleton", true).limit(1);
      return (employee ? query.setHeader("Authorization", `Bearer ${token}`) : query).maybeSingle();
    }),
    schedule(() => {
      const query = client.rpc("app_current_date");
      return employee ? query.setHeader("Authorization", `Bearer ${token}`) : query;
    }),
  ]);

  await checkOwner();

  const departmentRows = requireData("load-departments", departmentsResult);
  const profileRows = requireData("load-profiles", profilesResult);
  const profileDepartmentRows = membershipData(
    "load-profile-departments",
    profileDepartmentsResult,
  );
  const goalRows = requireData("load-goals", goalsResult);
  const goalApprovalEventRows = requireData(
    "load-goal-approval-events",
    goalApprovalEventsResult,
  );
  const goalApproverRows = requireData("load-goal-approvers", goalApproversResult);
  const timeEntryRows = requireData("load-task-time-entries", timeEntriesResult);
  const timePauseRows = requireData("load-task-time-pauses", timePausesResult);
  const nonCompletionReportRows = requireData(
    "load-task-non-completion-reports",
    nonCompletionReportsResult,
  );
  const taskApprovalEventRows = requireData(
    "load-task-approval-events",
    taskApprovalEventsResult,
  );
  const taskRoutingEventRows = requireData(
    "load-task-routing-events",
    taskRoutingEventsResult,
  );
  const taskMessageRows = requireData("load-task-messages", taskMessagesResult);
  const taskMessageMentionRows = requireData(
    "load-task-message-mentions",
    taskMessageMentionsResult,
  );
  const taskThreadReadRows = requireData("load-task-thread-reads", taskThreadReadsResult);
  const supportAccessSessionRows = requireData(
    "load-support-access-sessions",
    supportAccessSessionsResult,
  );
  const hrPerformanceRows = requireData(
    "load-hr-performance-summary",
    hrPerformanceResult,
  );
  const settingsRow = requireData("load-settings", settingsResult);
  const applicationNow = dateAtLocalNoon(
    requireData("load-application-date", currentDateResult),
  );

  // For supervisors these two RLS scans each need the rest of the snapshot's
  // reads to have drained, including every continuation page.
  const taskRows = requireData("load-tasks", tasksResult ?? await readTasks());
  if (supervisor) await checkOwner();
  const assigneeRows = requireData("load-task-assignees", assigneesResult ?? await readAssignees());
  if (supervisor) await checkOwner();

  return mapSnapshotRows({
    departments: departmentRows,
    profiles: profileRows,
    profile_departments: profileDepartmentRows,
    goals: goalRows,
    goal_approvers: goalApproverRows,
    goal_approval_events: goalApprovalEventRows,
    tasks: taskRows,
    task_assignees: assigneeRows,
    task_time_entries: timeEntryRows,
    task_time_pauses: timePauseRows,
    task_non_completion_reports: nonCompletionReportRows,
    task_approval_events: taskApprovalEventRows,
    task_routing_events: taskRoutingEventRows,
    task_messages: taskMessageRows,
    task_message_mentions: taskMessageMentionRows,
    task_thread_reads: taskThreadReadRows,
    support_access_sessions: supportAccessSessionRows,
    system_settings: [settingsRow],
  }, currentUser, applicationNow, hrPerformanceRows, mapSupportAccessSession, setOnHoldDatabaseValue);
}

export type WorkspaceRows = {
  [K in keyof typeof import("./supervisor-workspace-schema").workspaceRowSchemas]: Database["public"]["Tables"][K]["Row"][];
};

export function mapSnapshotRows(
  rows: WorkspaceRows, currentUser: User, applicationNow: Date,
  hrPerformanceRows: Database["public"]["Functions"]["get_hr_performance_summary"]["Returns"],
  mapSupportAccessSession: SupabaseSnapshotDependencies["mapSupportAccessSession"],
  setOnHoldDatabaseValue: SupabaseSnapshotDependencies["setOnHoldDatabaseValue"],
): SupabaseDataSnapshot {
  const {
    departments: departmentRows,
    profiles: profileRows,
    profile_departments: profileDepartmentRows,
    goals: goalRows,
    goal_approvers: goalApproverRows,
    goal_approval_events: goalApprovalEventRows,
    tasks: taskRows,
    task_assignees: assigneeRows,
    task_time_entries: timeEntryRows,
    task_time_pauses: timePauseRows,
    task_non_completion_reports: nonCompletionReportRows,
    task_approval_events: taskApprovalEventRows,
    task_routing_events: taskRoutingEventRows,
    task_messages: taskMessageRows,
    task_message_mentions: taskMessageMentionRows,
    task_thread_reads: taskThreadReadRows,
    support_access_sessions: supportAccessSessionRows,
    system_settings: [settingsRow],
  } = rows;
  if (taskRows.some((row) => row.status === "paused")) {
    setOnHoldDatabaseValue("paused");
  } else if (taskRows.some((row) => row.status === "on_hold")) {
    setOnHoldDatabaseValue("on_hold");
  }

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
  const recalculated = recalculateStoreMetrics(rawGoals, rawTasks, applicationNow);
  const departmentsByProfile = new Map<string, string[]>();
  for (const row of profileDepartmentRows) {
    const ids = departmentsByProfile.get(row.profile_id) ?? [];
    ids.push(row.department_id);
    departmentsByProfile.set(row.profile_id, ids);
  }
  const users = profileRows.map((row) =>
    mapProfileRow(row, departmentsByProfile.get(row.id)),
  );

  if (!users.some((user) => user.id === currentUser.id)) users.push(currentUser);

  return {
    schemaVersion: 16,
    currentUser,
    hrPerformance: hrPerformanceRows.map((row) => ({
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
    })),
    users,
    departments: departmentRows.map(mapDepartmentRow),
    goals: recalculated.goals,
    goalApprovalEvents: goalApprovalEventRows.map(mapGoalApprovalEventRow),
    // Compatibility boundary: notifications have an independent loader and
    // realtime lifecycle, so workspace snapshots never poll notification rows.
    notifications: [],
    tasks: recalculated.tasks,
    timeEntries: timeEntryRows.map(mapTaskTimeEntryRow),
    timePauses: timePauseRows.map(mapTaskPauseEntryRow),
    nonCompletionReports: nonCompletionReportRows.map(mapTaskNonCompletionReportRow),
    // Compatibility boundary: activity history is loaded by the consumer that
    // needs it, never as part of the critical workspace snapshot.
    taskActivityEvents: [],
    taskApprovalEvents: taskApprovalEventRows.map(mapTaskApprovalEventRow),
    taskRoutingEvents: taskRoutingEventRows.map(mapTaskRoutingEventRow),
    taskMessages: mapTaskMessageRows(taskMessageRows, taskMessageMentionRows),
    taskThreadReads: taskThreadReadRows.map(mapTaskThreadReadRow),
    supportAccessSessions: supportAccessSessionRows.map(mapSupportAccessSession),
    settings: mapSystemSettingsRow(
      settingsRow,
      goalApproverRows.map((row) => row.profile_id),
    ),
  };
}
