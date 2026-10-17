import type { PostgrestError, SupabaseClient } from "@supabase/supabase-js";

import { recalculateStoreMetrics } from "../../lib/calculations";
import { isStagingEnvironment } from "../../lib/app-environment";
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
const SNAPSHOT_RUNTIME_DIAGNOSTIC_PREFIX = "[snapshot-runtime]";
let snapshotRuntimeDiagnosticSequence = 0;

type SnapshotRuntimeDiagnosticStatus = "success" | "error";

interface SnapshotRuntimeDiagnosticToken {
  operation: string;
  startedAt: string;
  startedAtMs: number;
}

function runtimeNowMs(): number {
  return typeof performance === "undefined" ? Date.now() : performance.now();
}

function diagnosticErrorCode(error: unknown): string | null {
  if (!error || typeof error !== "object" || !("code" in error)) return null;
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" ? code : null;
}

function createSnapshotRuntimeDiagnostic() {
  const enabled = isStagingEnvironment();
  const snapshotId = `snapshot-${Date.now()}-${++snapshotRuntimeDiagnosticSequence}`;
  const startedAt = new Date().toISOString();
  const startedAtMs = runtimeNowMs();
  const pendingOperations = new Set<string>();
  const navigation = typeof performance === "undefined"
    ? null
    : performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
  const pathname = typeof document === "undefined" ? "unknown" : document.location.pathname;
  const trigger = `${navigation?.type ?? "runtime"}:${pathname}`;

  const emit = (payload: Record<string, unknown>) => {
    if (!enabled) return;
    // Staging-only diagnostic metadata. Never include row contents or credentials.
    console.info(SNAPSHOT_RUNTIME_DIAGNOSTIC_PREFIX, JSON.stringify({ snapshot_id: snapshotId, ...payload }));
  };

  emit({ event: "snapshot_started", trigger, started_at: startedAt });

  return {
    datasetStarted(operation: string): SnapshotRuntimeDiagnosticToken {
      const token = { operation, startedAt: new Date().toISOString(), startedAtMs: runtimeNowMs() };
      pendingOperations.add(operation);
      emit({ event: "dataset_started", operation_name: operation, started_at: token.startedAt });
      return token;
    },
    datasetFinished(
      token: SnapshotRuntimeDiagnosticToken,
      rowCount: number,
      status: SnapshotRuntimeDiagnosticStatus,
      errorCode: string | null = null,
    ): void {
      pendingOperations.delete(token.operation);
      const finishedAt = new Date().toISOString();
      emit({
        event: "dataset_finished",
        operation_name: token.operation,
        started_at: token.startedAt,
        finished_at: finishedAt,
        duration_ms: Math.round(runtimeNowMs() - token.startedAtMs),
        row_count: rowCount,
        status,
        error_code: errorCode,
      });
    },
    pageStarted(operation: string, page: number, from: number, to: number) {
      const token = { operation, startedAt: new Date().toISOString(), startedAtMs: runtimeNowMs() };
      emit({
        event: "page_started",
        operation_name: operation,
        page,
        from,
        to,
        sequential: true,
        started_at: token.startedAt,
      });
      return token;
    },
    pageFinished(
      token: SnapshotRuntimeDiagnosticToken,
      page: number,
      rowCount: number,
      status: SnapshotRuntimeDiagnosticStatus,
      errorCode: string | null = null,
    ): void {
      emit({
        event: "page_finished",
        operation_name: token.operation,
        page,
        started_at: token.startedAt,
        finished_at: new Date().toISOString(),
        duration_ms: Math.round(runtimeNowMs() - token.startedAtMs),
        row_count: rowCount,
        status,
        error_code: errorCode,
        sequential: true,
      });
    },
    snapshotFinished(status: SnapshotRuntimeDiagnosticStatus, error: unknown = null): void {
      emit({
        event: "snapshot_finished",
        trigger,
        started_at: startedAt,
        finished_at: new Date().toISOString(),
        duration_ms: Math.round(runtimeNowMs() - startedAtMs),
        status,
        error_code: diagnosticErrorCode(error),
        pending_operations: [...pendingOperations],
      });
    },
  };
}

type SnapshotRuntimeDiagnostic = ReturnType<typeof createSnapshotRuntimeDiagnostic>;

function dataRowCount(data: unknown): number {
  if (data == null) return 0;
  return Array.isArray(data) ? data.length : 1;
}

async function measureSnapshotQuery<T>(
  diagnostic: SnapshotRuntimeDiagnostic,
  operation: string,
  request: () => PromiseLike<QueryResult<T>>,
): Promise<QueryResult<T>> {
  const token = diagnostic.datasetStarted(operation);
  try {
    const response = await request();
    diagnostic.datasetFinished(
      token,
      dataRowCount(response.data),
      response.error ? "error" : "success",
      response.error?.code ?? null,
    );
    return response;
  } catch (error) {
    diagnostic.datasetFinished(token, 0, "error", diagnosticErrorCode(error));
    throw error;
  }
}

async function measureSnapshotValue<T>(
  diagnostic: SnapshotRuntimeDiagnostic,
  operation: string,
  request: () => Promise<T>,
  rowCount: (value: T) => number,
): Promise<T> {
  const token = diagnostic.datasetStarted(operation);
  try {
    const value = await request();
    diagnostic.datasetFinished(token, rowCount(value), "success");
    return value;
  } catch (error) {
    diagnostic.datasetFinished(token, 0, "error", diagnosticErrorCode(error));
    throw error;
  }
}

interface SnapshotPageReaderInput<T extends { id: string }> {
  operation: string;
  fetchPage: (
    from: number,
    to: number,
  ) => PromiseLike<QueryResult<T[]>>;
  requireData: <TData>(operation: string, response: QueryResult<TData>) => TData;
  diagnostic: SnapshotRuntimeDiagnostic;
  pageSize?: number;
}

async function readAllSnapshotPages<T extends { id: string }>({
  operation,
  fetchPage,
  requireData,
  diagnostic,
  pageSize = SNAPSHOT_PAGE_SIZE,
}: SnapshotPageReaderInput<T>): Promise<T[]> {
  if (!Number.isInteger(pageSize) || pageSize < 1) {
    throw new Error(`${operation}: invalid snapshot page size`);
  }

  const rows: T[] = [];
  const rowIds = new Set<string>();

  for (let from = 0, pageNumber = 1; ; from += pageSize, pageNumber += 1) {
    const pageToken = diagnostic.pageStarted(
      operation,
      pageNumber,
      from,
      from + pageSize - 1,
    );
    let pageResponse: QueryResult<T[]>;
    try {
      pageResponse = await fetchPage(from, from + pageSize - 1);
      diagnostic.pageFinished(
        pageToken,
        pageNumber,
        dataRowCount(pageResponse.data),
        pageResponse.error ? "error" : "success",
        pageResponse.error?.code ?? null,
      );
    } catch (error) {
      diagnostic.pageFinished(
        pageToken,
        pageNumber,
        0,
        "error",
        diagnosticErrorCode(error),
      );
      throw error;
    }
    const page = requireData(operation, pageResponse);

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
  const diagnostic = createSnapshotRuntimeDiagnostic();
  try {
  const currentProfileToken = diagnostic.datasetStarted("load-current-profile");
  const currentUser = await getCurrentProfile();
  diagnostic.datasetFinished(
    currentProfileToken,
    currentUser ? 1 : 0,
    "success",
  );
  if (!currentUser) throw createAuthenticationError();

  // تقرير الموارد البشرية مقيد في قاعدة البيانات بدوري HR ومدير المنصة.
  // لا نطلبه لبقية الأدوار حتى لا يؤدي رفض RPC واحد إلى إلغاء تحميل
  // المستخدمين والأقسام المسموح بها لمسؤول النظام أو مساحة العمل.
  const hrPerformanceRequest =
    currentUser.role === "hr" || currentUser.role === "super_admin"
      ? measureSnapshotQuery(
          diagnostic,
          "load-hr-performance-summary",
          () => client.rpc("get_hr_performance_summary"),
        )
      : measureSnapshotQuery(
          diagnostic,
          "load-hr-performance-summary",
          () => Promise.resolve({ data: [], error: null }),
        );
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
    measureSnapshotQuery(
      diagnostic,
      "load-departments",
      () => client.from("departments").select("*").order("display_order"),
    ),
    measureSnapshotQuery(
      diagnostic,
      "load-profiles",
      () => client.from("profiles").select("*").order("full_name"),
    ),
    measureSnapshotQuery(
      diagnostic,
      "load-profile-departments",
      () => client.from("profile_departments").select("*").order("created_at"),
    ),
    measureSnapshotQuery(
      diagnostic,
      "load-goals",
      () => client.from("goals").select("*").order("created_at"),
    ),
    measureSnapshotQuery(
      diagnostic,
      "load-goal-approval-events",
      () => client.from("goal_approval_events").select("*").order("created_at"),
    ),
    measureSnapshotQuery(
      diagnostic,
      "load-goal-approvers",
      () => client.from("goal_approvers").select("*").order("created_at"),
    ),
    measureSnapshotValue(
      diagnostic,
      "load-tasks",
      () => readAllSnapshotPages<TaskRow>({
        operation: "load-tasks",
        requireData,
        diagnostic,
        fetchPage: (from, to) =>
          client
            .from("tasks")
            .select("*")
            .order("created_at", { ascending: true })
            .order("id", { ascending: true })
            .range(from, to),
      }),
      (rows) => rows.length,
    ),
    measureSnapshotValue(
      diagnostic,
      "load-task-assignees",
      () => readAllSnapshotPages<TaskAssigneeRow>({
        operation: "load-task-assignees",
        requireData,
        diagnostic,
        fetchPage: (from, to) =>
          client
            .from("task_assignees")
            .select("*")
            .order("created_at", { ascending: true })
            .order("id", { ascending: true })
            .range(from, to),
      }),
      (rows) => rows.length,
    ),
    measureSnapshotQuery(
      diagnostic,
      "load-task-time-entries",
      () => client.from("task_time_entries").select("*").order("created_at"),
    ),
    measureSnapshotQuery(
      diagnostic,
      "load-task-time-pauses",
      () => client.from("task_time_pauses").select("*").order("created_at"),
    ),
    measureSnapshotQuery(
      diagnostic,
      "load-task-non-completion-reports",
      () => client.from("task_non_completion_reports").select("*").order("created_at"),
    ),
    measureSnapshotQuery(
      diagnostic,
      "load-task-approval-events",
      () => client.from("task_approval_events").select("*").order("created_at"),
    ),
    measureSnapshotQuery(
      diagnostic,
      "load-task-routing-events",
      () => client.from("task_routing_events").select("*").order("created_at"),
    ),
    measureSnapshotQuery(
      diagnostic,
      "load-task-messages",
      () => client.from("task_messages").select("*").order("created_at"),
    ),
    measureSnapshotQuery(
      diagnostic,
      "load-task-message-mentions",
      () => client.from("task_message_mentions").select("*").order("created_at"),
    ),
    measureSnapshotQuery(
      diagnostic,
      "load-task-thread-reads",
      () => client.from("task_thread_reads").select("*").order("last_read_at"),
    ),
    measureSnapshotQuery(
      diagnostic,
      "load-support-access-sessions",
      () => client.from("support_access_sessions").select("*").order("started_at"),
    ),
    hrPerformanceRequest,
    measureSnapshotQuery<Database["public"]["Tables"]["system_settings"]["Row"]>(
      diagnostic,
      "load-settings",
      () => client
        .from("system_settings")
        .select("*")
        .eq("singleton", true)
        .limit(1)
        .maybeSingle(),
    ),
    measureSnapshotQuery(
      diagnostic,
      "load-application-date",
      () => client.rpc("app_current_date"),
    ),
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

  const snapshot = {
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
  diagnostic.snapshotFinished("success");
  return snapshot;
  } catch (error) {
    diagnostic.snapshotFinished("error", error);
    throw error;
  }
}
