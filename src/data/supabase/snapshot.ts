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
} from "./database";
import {
  mapAppNotificationRow,
  mapDepartmentRow,
  mapGoalApprovalEventRow,
  mapGoalRow,
  mapProfileRow,
  mapSystemSettingsRow,
  mapTaskActivityEventRow,
  mapTaskApprovalEventRow,
  mapTaskMessageRows,
  mapTaskNonCompletionReportRow,
  mapTaskPauseEntryRow,
  mapTaskRoutingEventRow,
  mapTaskRow,
  mapTaskThreadReadRow,
  mapTaskTimeEntryRow,
} from "./mappers";
import {
  SNAPSHOT_OPERATIONS,
  withSnapshotOperation,
} from "./snapshot-diagnostics";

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
  const currentUser = await withSnapshotOperation(
    SNAPSHOT_OPERATIONS.currentProfile,
    getCurrentProfile(),
  );
  if (!currentUser) throw createAuthenticationError();

  // تقرير الموارد البشرية مقيد في قاعدة البيانات بدوري HR ومدير المنصة.
  // لا نطلبه لبقية الأدوار حتى لا يؤدي رفض RPC واحد إلى إلغاء تحميل
  // المستخدمين والأقسام المسموح بها لمسؤول النظام أو مساحة العمل.
  const hrPerformanceRequest =
    currentUser.role === "hr" || currentUser.role === "super_admin"
      ? withSnapshotOperation(
          SNAPSHOT_OPERATIONS.hrPerformanceSummary,
          client.rpc("get_hr_performance_summary"),
        )
      : withSnapshotOperation(
          SNAPSHOT_OPERATIONS.hrPerformanceSummary,
          Promise.resolve({ data: [], error: null }),
        );

  const [
    departmentsResult,
    profilesResult,
    profileDepartmentsResult,
    goalsResult,
    goalApprovalEventsResult,
    goalApproversResult,
    notificationsResult,
    tasksResult,
    assigneesResult,
    timeEntriesResult,
    timePausesResult,
    nonCompletionReportsResult,
    taskActivityEventsResult,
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
    withSnapshotOperation(
      SNAPSHOT_OPERATIONS.departments,
      client.from("departments").select("*").order("display_order"),
    ),
    withSnapshotOperation(
      SNAPSHOT_OPERATIONS.profiles,
      client.from("profiles").select("*").order("full_name"),
    ),
    withSnapshotOperation(
      SNAPSHOT_OPERATIONS.profileDepartments,
      client.from("profile_departments").select("*").order("created_at"),
    ),
    withSnapshotOperation(
      SNAPSHOT_OPERATIONS.goals,
      client.from("goals").select("*").order("created_at"),
    ),
    withSnapshotOperation(
      SNAPSHOT_OPERATIONS.goalApprovalEvents,
      client.from("goal_approval_events").select("*").order("created_at"),
    ),
    withSnapshotOperation(
      SNAPSHOT_OPERATIONS.goalApprovers,
      client.from("goal_approvers").select("*").order("created_at"),
    ),
    withSnapshotOperation(
      SNAPSHOT_OPERATIONS.notifications,
      client.from("notifications").select("*").order("created_at"),
    ),
    withSnapshotOperation(
      SNAPSHOT_OPERATIONS.tasks,
      client.from("tasks").select("*").order("created_at"),
    ),
    withSnapshotOperation(
      SNAPSHOT_OPERATIONS.taskAssignees,
      client.from("task_assignees").select("*").order("created_at"),
    ),
    withSnapshotOperation(
      SNAPSHOT_OPERATIONS.taskTimeEntries,
      client.from("task_time_entries").select("*").order("created_at"),
    ),
    withSnapshotOperation(
      SNAPSHOT_OPERATIONS.taskTimePauses,
      client.from("task_time_pauses").select("*").order("created_at"),
    ),
    withSnapshotOperation(
      SNAPSHOT_OPERATIONS.taskNonCompletionReports,
      client.from("task_non_completion_reports").select("*").order("created_at"),
    ),
    withSnapshotOperation(
      SNAPSHOT_OPERATIONS.taskActivityEvents,
      client.from("task_activity_events").select("*").order("occurred_at"),
    ),
    withSnapshotOperation(
      SNAPSHOT_OPERATIONS.taskApprovalEvents,
      client.from("task_approval_events").select("*").order("created_at"),
    ),
    withSnapshotOperation(
      SNAPSHOT_OPERATIONS.taskRoutingEvents,
      client.from("task_routing_events").select("*").order("created_at"),
    ),
    withSnapshotOperation(
      SNAPSHOT_OPERATIONS.taskMessages,
      client.from("task_messages").select("*").order("created_at"),
    ),
    withSnapshotOperation(
      SNAPSHOT_OPERATIONS.taskMessageMentions,
      client.from("task_message_mentions").select("*").order("created_at"),
    ),
    withSnapshotOperation(
      SNAPSHOT_OPERATIONS.taskThreadReads,
      client.from("task_thread_reads").select("*").order("last_read_at"),
    ),
    withSnapshotOperation(
      SNAPSHOT_OPERATIONS.supportAccessSessions,
      client.from("support_access_sessions").select("*").order("started_at"),
    ),
    hrPerformanceRequest,
    withSnapshotOperation(
      SNAPSHOT_OPERATIONS.settings,
      client
        .from("system_settings")
        .select("*")
        .eq("singleton", true)
        .limit(1)
        .maybeSingle(),
    ),
    withSnapshotOperation(
      SNAPSHOT_OPERATIONS.applicationDate,
      client.rpc("app_current_date"),
    ),
  ]);

  const departmentRows = requireData(SNAPSHOT_OPERATIONS.departments, departmentsResult);
  const profileRows = requireData(SNAPSHOT_OPERATIONS.profiles, profilesResult);
  const profileDepartmentRows = membershipData(
    SNAPSHOT_OPERATIONS.profileDepartments,
    profileDepartmentsResult,
  );
  const goalRows = requireData(SNAPSHOT_OPERATIONS.goals, goalsResult);
  const goalApprovalEventRows = requireData(
    SNAPSHOT_OPERATIONS.goalApprovalEvents,
    goalApprovalEventsResult,
  );
  const goalApproverRows = requireData(SNAPSHOT_OPERATIONS.goalApprovers, goalApproversResult);
  const notificationRows = requireData(SNAPSHOT_OPERATIONS.notifications, notificationsResult);
  const taskRows = requireData(SNAPSHOT_OPERATIONS.tasks, tasksResult);
  const assigneeRows = requireData(SNAPSHOT_OPERATIONS.taskAssignees, assigneesResult);
  const timeEntryRows = requireData(SNAPSHOT_OPERATIONS.taskTimeEntries, timeEntriesResult);
  const timePauseRows = requireData(SNAPSHOT_OPERATIONS.taskTimePauses, timePausesResult);
  const nonCompletionReportRows = requireData(
    SNAPSHOT_OPERATIONS.taskNonCompletionReports,
    nonCompletionReportsResult,
  );
  const taskActivityEventRows = requireData(
    SNAPSHOT_OPERATIONS.taskActivityEvents,
    taskActivityEventsResult,
  );
  const taskApprovalEventRows = requireData(
    SNAPSHOT_OPERATIONS.taskApprovalEvents,
    taskApprovalEventsResult,
  );
  const taskRoutingEventRows = requireData(
    SNAPSHOT_OPERATIONS.taskRoutingEvents,
    taskRoutingEventsResult,
  );
  const taskMessageRows = requireData(SNAPSHOT_OPERATIONS.taskMessages, taskMessagesResult);
  const taskMessageMentionRows = requireData(
    SNAPSHOT_OPERATIONS.taskMessageMentions,
    taskMessageMentionsResult,
  );
  const taskThreadReadRows = requireData(
    SNAPSHOT_OPERATIONS.taskThreadReads,
    taskThreadReadsResult,
  );
  const supportAccessSessionRows = requireData(
    SNAPSHOT_OPERATIONS.supportAccessSessions,
    supportAccessSessionsResult,
  );
  const hrPerformanceRows = requireData(
    SNAPSHOT_OPERATIONS.hrPerformanceSummary,
    hrPerformanceResult,
  );
  const settingsRow = requireData(SNAPSHOT_OPERATIONS.settings, settingsResult);
  const applicationNow = dateAtLocalNoon(
    requireData(SNAPSHOT_OPERATIONS.applicationDate, currentDateResult),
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
    notifications: notificationRows.map(mapAppNotificationRow),
    tasks: recalculated.tasks,
    timeEntries: timeEntryRows.map(mapTaskTimeEntryRow),
    timePauses: timePauseRows.map(mapTaskPauseEntryRow),
    nonCompletionReports: nonCompletionReportRows.map(mapTaskNonCompletionReportRow),
    taskActivityEvents: taskActivityEventRows.map(mapTaskActivityEventRow),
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
