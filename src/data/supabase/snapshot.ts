import type { PostgrestError, SupabaseClient } from "@supabase/supabase-js";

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
  TaskAssigneeRow,
  TaskRow,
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

const SNAPSHOT_PAGE_SIZE = 500;

interface SnapshotPageReaderInput<T extends { id: string }> {
  operation: string;
  fetchPage: (
    from: number,
    to: number,
  ) => PromiseLike<QueryResult<T[]>>;
  requireData: <TData>(operation: string, response: QueryResult<TData>) => TData;
  pageSize?: number;
}

async function readAllSnapshotPages<T extends { id: string }>({
  operation,
  fetchPage,
  requireData,
  pageSize = SNAPSHOT_PAGE_SIZE,
}: SnapshotPageReaderInput<T>): Promise<T[]> {
  if (!Number.isInteger(pageSize) || pageSize < 1) {
    throw new Error(`${operation}: invalid snapshot page size`);
  }

  const rows: T[] = [];
  const rowIds = new Set<string>();

  for (let from = 0; ; from += pageSize) {
    const page = requireData(
      operation,
      await fetchPage(from, from + pageSize - 1),
    );

    for (const row of page) {
      if (rowIds.has(row.id)) {
        throw new Error(`${operation}: duplicate row ${row.id}`);
      }
      rowIds.add(row.id);
      rows.push(row);
    }

    if (page.length < pageSize) return rows;
  }
}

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
    taskRows,
    assigneeRows,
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
    client.from("departments").select("*").order("display_order"),
    client.from("profiles").select("*").order("full_name"),
    client.from("profile_departments").select("*").order("created_at"),
    client.from("goals").select("*").order("created_at"),
    client.from("goal_approval_events").select("*").order("created_at"),
    client.from("goal_approvers").select("*").order("created_at"),
    readAllSnapshotPages<TaskRow>({
      operation: "load-tasks",
      requireData,
      fetchPage: (from, to) =>
        client
          .from("tasks")
          .select("*")
          .order("created_at", { ascending: true })
          .order("id", { ascending: true })
          .range(from, to),
    }),
    readAllSnapshotPages<TaskAssigneeRow>({
      operation: "load-task-assignees",
      requireData,
      fetchPage: (from, to) =>
        client
          .from("task_assignees")
          .select("*")
          .order("created_at", { ascending: true })
          .order("id", { ascending: true })
          .range(from, to),
    }),
    client.from("task_time_entries").select("*").order("created_at"),
    client.from("task_time_pauses").select("*").order("created_at"),
    client.from("task_non_completion_reports").select("*").order("created_at"),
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
