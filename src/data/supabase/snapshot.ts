import type { PostgrestError, SupabaseClient } from "@supabase/supabase-js";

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
  const owner = supervisor || currentUser.role === "management" ? await readSession() : null;
  const token = owner?.access_token;

  const checkOwner = async () => {
    if (owner && supabaseSessionKey((await readSession()).access_token) !== supabaseSessionKey(owner.access_token)) {
      throw createAuthenticationError();
    }
  };
  const readTasks = () => snapshotRows(token, "created_at", () => client.from("tasks").select("*"));
  const readAssignees = () => snapshotRows(token, "created_at", () => client.from("task_assignees").select("*"));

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
    snapshotRows(token, "display_order", () => client.from("departments").select("*")),
    snapshotRows(token, "full_name", () => client.from("profiles").select("*")),
    snapshotRows(token, "created_at", () => client.from("profile_departments").select("*")),
    snapshotRows(token, "created_at", () => client.from("goals").select("*")),
    client.from("goal_approval_events").select("*").order("created_at"),
    snapshotRows(token, "created_at", () => client.from("goal_approvers").select("*")),
    supervisor ? null : readTasks(),
    supervisor ? null : readAssignees(),
    snapshotRows(token, "created_at", () => client.from("task_time_entries").select("*")),
    snapshotRows(token, "created_at", () => client.from("task_time_pauses").select("*")),
    snapshotRows(token, "created_at", () => client.from("task_non_completion_reports").select("*")),
    client.from("task_approval_events").select("*").order("created_at"),
    client.from("task_routing_events").select("*").order("created_at"),
    client.from("task_messages").select("*").order("created_at"),
    client.from("task_message_mentions").select("*").order("created_at"),
    client.from("task_thread_reads").select("*").order("last_read_at"),
    client.from("support_access_sessions").select("*").order("started_at"),
    hrPerformanceRequest,
    client
      .from("system_settings")
      .select("*")
      .eq("singleton", true)
      .limit(1)
      .maybeSingle(),
    client.rpc("app_current_date"),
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
