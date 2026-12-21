import type {
  PostgrestError,
  SupabaseClient,
} from "@supabase/supabase-js";

import {
  getQuarterForMonth,
  getMonthWeekDateRange,
  getMonthWeekPeriod,
  recalculateStoreMetrics,
} from "../../lib/calculations";
import {
  isDepartmentScopedRole,
  normalizeUserDepartmentIds,
} from "../../lib/user-departments";
import { supabaseSessionKey } from "../../lib/auth-session";
import { isGoalLimitOnlyUpdate } from "../../lib/permissions";
import {
  getPendingGoalDeletionReasonError,
  normalizePendingGoalDeletionInput,
} from "../../lib/goal-deletion";
import {
  getPendingTaskDeletionReasonError,
  normalizePendingTaskDeletionInput,
} from "../../lib/task-deletion";
import type {
  AppNotification,
  CreateDepartmentInput,
  CreateGoalInput,
  CreateTaskInput,
  CreateUserInput,
  DeletePendingGoalInput,
  DeletePendingTaskInput,
  DeletionAuditLogPage,
  Department,
  Goal,
  GoalApprovalStatus,
  GoalType,
  ListDeletionAuditLogsInput,
  SystemSettings,
  SubmitEmployeeTaskInput,
  SubmitCrossDepartmentTaskInput,
  SupportAccessSession,
  ReviewTaskRoutingInput,
  ActivateReturnedTaskInput,
  Task,
  TaskActivityEvent,
  TaskActivityEventType,
  TaskMessage,
  TaskNonCompletionReport,
  TaskPauseEntry,
  TaskThreadRead,
  TaskTimeEntry,
  TaskStatus,
  ReviewTaskApprovalInput,
  UpdateDepartmentInput,
  UpdateGoalInput,
  UpdateSystemSettingsInput,
  UpdateTaskInput,
  UpdateUserInput,
  User,
} from "../../types";
import type {
  Database,
  GoalInsert,
  GoalApproverInsert,
  GoalRow,
  GoalUpdate,
  Json,
  ProfileDepartmentInsert,
  ProfileDepartmentRow,
  ProfileUpdate,
  SystemSettingsUpdate,
  SupportAccessSessionRow,
  TaskAssigneeInsert,
  TaskActivityEventRow,
  TaskRow,
  TaskUpdate,
  TaskTimeEntryRow,
  TaskPauseEntryRow,
  TaskNonCompletionReportRow,
} from "./database";
import {
  mapGoalRow,
  mapProfileRow,
  mapSystemSettingsRow,
  mapTaskRow,
  mapTaskActivityEventRow,
  mapTaskMessageRows,
  mapTaskNonCompletionReportRow,
  mapTaskPauseEntryRow,
  mapTaskTimeEntryRow,
  mapTaskThreadReadRow,
  mapTaskStatusToDatabase,
} from "./mappers";
import {
  loadSupabaseSnapshot,
  type SupabaseDataSnapshot,
} from "./snapshot";
import {
  loadSupabaseDashboardCore,
  type DashboardCoreContext,
  type DashboardCoreRole,
  type DashboardCoreSnapshot,
} from "./dashboard-core";
import { consumeValidatedSupabaseIdentity } from "./auth";
import {
  createSupabaseDepartmentOperations,
  type SupabaseDepartmentOperations,
} from "./departments";
import {
  createSupabaseNotificationOperations,
  type SupabaseNotificationOperations,
} from "./notifications";
import {
  createSupabaseDeletionAuditOperations,
  type SupabaseDeletionAuditOperations,
} from "./deletion-audit";

export type { SupabaseDataSnapshot } from "./snapshot";
export type {
  DashboardCoreContext,
  DashboardCoreRole,
  DashboardCoreSnapshot,
} from "./dashboard-core";

export type MirsadSupabaseClient = SupabaseClient<Database>;

export interface PublicBranding {
  systemName: string;
  companyName: string;
}

export type SupabaseAdapterFetch = (
  input: RequestInfo | URL,
  init?: RequestInit,
) => Promise<Response>;

export interface SupabaseAdapterOptions {
  inviteEndpoint?: string;
  fetcher?: SupabaseAdapterFetch;
  now?: () => Date;
}

function mapSupportAccessSession(row: SupportAccessSessionRow): SupportAccessSession {
  return {
    id: row.id,
    superAdminId: row.super_admin_id,
    reason: row.reason,
    startedAt: row.started_at,
    expiresAt: row.expires_at,
    endedAt: row.ended_at,
  };
}

export class SupabaseAdapterError extends Error {
  readonly operation: string;
  readonly code?: string;
  readonly details?: string;
  readonly hint?: string;
  readonly cause?: unknown;

  constructor(
    operation: string,
    message: string,
    metadata: {
      code?: string;
      details?: string;
      hint?: string;
      cause?: unknown;
    } = {},
  ) {
    super(message);
    this.name = "SupabaseAdapterError";
    this.operation = operation;
    this.code = metadata.code;
    this.details = metadata.details;
    this.hint = metadata.hint;
    this.cause = metadata.cause;
  }
}

export class SupabaseAuthenticationError extends SupabaseAdapterError {
  constructor(message = "يلزم تسجيل الدخول للمتابعة.", cause?: unknown) {
    super("authenticate", message, { cause });
    this.name = "SupabaseAuthenticationError";
  }
}

export class SupabaseNotFoundError extends SupabaseAdapterError {
  constructor(operation: string, entity: string) {
    super(operation, `${entity} غير موجود أو لا تملك صلاحية الوصول إليه.`, {
      code: "NOT_FOUND",
    });
    this.name = "SupabaseNotFoundError";
  }
}

export class SupabaseValidationError extends SupabaseAdapterError {
  constructor(operation: string, message: string) {
    super(operation, message, { code: "VALIDATION_ERROR" });
    this.name = "SupabaseValidationError";
  }
}

function adapterError(operation: string, error: PostgrestError): SupabaseAdapterError {
  let message = "تعذر تنفيذ العملية في قاعدة البيانات.";

  if (/\p{Script=Arabic}/u.test(error.message)) message = error.message;
  else if (error.code === "42501") message = "ليس لديك صلاحية لتنفيذ هذه العملية.";
  else if (error.code === "23505") message = "توجد قيمة مكررة مسجلة مسبقًا.";
  else if (error.code === "23503") message = "لا يمكن تنفيذ العملية لارتباط السجل ببيانات أخرى.";
  else if (error.code === "23514") message = "إحدى القيم لا تطابق قواعد النظام.";
  else if (error.code === "42804") message = "إحدى قيم العملية لا تطابق نوعها في قاعدة البيانات.";
  else if (error.code === "PGRST116") message = "السجل غير موجود أو غير متاح.";

  return new SupabaseAdapterError(operation, message, {
    code: error.code,
    details: error.details,
    hint: error.hint,
    cause: error,
  });
}

function pendingTaskDeletionError(error: PostgrestError): SupabaseAdapterError {
  const metadata = {
    code: error.code,
    details: error.details,
    hint: error.hint,
    cause: error,
  };

  if (error.code === "P0002") {
    return new SupabaseNotFoundError("delete-pending-task", "المهمة");
  }
  if (error.code === "42501") {
    const message = error.message.includes("جلسة دعم")
      ? "يتطلب هذا الإجراء جلسة دعم فعالة."
      : "ليس لديك صلاحية حذف هذه المهمة.";
    return new SupabaseAdapterError("delete-pending-task", message, metadata);
  }
  if (error.code === "22023") {
    return new SupabaseAdapterError(
      "delete-pending-task",
      "يرجى تحديد سبب حذف صحيح.",
      metadata,
    );
  }
  if (error.code === "23514") {
    const message = error.message.includes("سجل تنفيذ") || error.message.includes("بدأ تنفيذها")
      ? "لا يمكن حذف مهمة بدأ تنفيذها."
      : error.message.includes("مهام تفصيلية")
        ? "لا يمكن حذف مهمة لديها مهام مرتبطة."
        : "لا يمكن حذف هذه المهمة في حالتها الحالية.";
    return new SupabaseAdapterError("delete-pending-task", message, metadata);
  }
  return new SupabaseAdapterError(
    "delete-pending-task",
    "تعذر حذف المهمة. حاول مرة أخرى.",
    metadata,
  );
}

function pendingGoalDeletionError(error: PostgrestError): SupabaseAdapterError {
  const metadata = {
    code: error.code,
    details: error.details,
    hint: error.hint,
    cause: error,
  };

  if (error.code === "42501") {
    const message = error.message.includes("جلسة دعم")
      ? "يتطلب هذا الإجراء جلسة دعم فعالة."
      : "ليس لديك صلاحية حذف هذا الهدف.";
    return new SupabaseAdapterError("delete-pending-goal", message, metadata);
  }
  if (error.code === "22023") {
    return new SupabaseAdapterError(
      "delete-pending-goal",
      "يرجى تحديد سبب حذف صحيح.",
      metadata,
    );
  }
  if (error.code === "23514") {
    const message = error.message.includes("مهام مرتبطة")
      ? "لا يمكن حذف هدف مرتبط بمهام."
      : error.message.includes("أهداف فرعية")
        ? "لا يمكن حذف هدف يحتوي على أهداف فرعية."
        : "لا يمكن حذف هذا الهدف في حالته الحالية.";
    return new SupabaseAdapterError("delete-pending-goal", message, metadata);
  }
  return new SupabaseAdapterError(
    "delete-pending-goal",
    "تعذر حذف الهدف. حاول مرة أخرى.",
    metadata,
  );
}

function membershipData(
  operation: string,
  result: { data: ProfileDepartmentRow[] | null; error: PostgrestError | null },
): ProfileDepartmentRow[] {
  // يبقي النظام قابلًا للدخول أثناء نشر الكود قبل تطبيق الترحيل بلحظات.
  if (result.error?.code === "42P01" || result.error?.code === "PGRST205") return [];
  if (result.error) throw adapterError(operation, result.error);
  return result.data ?? [];
}

function requireData<T>(
  operation: string,
  response: { data: T | null; error: PostgrestError | null },
): T {
  if (response.error) throw adapterError(operation, response.error);
  if (response.data === null) {
    throw new SupabaseAdapterError(operation, "لم تُرجع قاعدة البيانات نتيجة متوقعة.");
  }
  return response.data;
}

function dateOnly(value: string, field: string): string {
  const result = value.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(result)) {
    throw new SupabaseValidationError("validate-date", `${field} غير صالح.`);
  }

  // A regular expression alone accepts impossible values such as
  // 2026-02-31. Validate the calendar parts before sending them to Postgres so
  // the UI receives a stable Arabic validation error instead of a driver
  // error whose wording varies by database version.
  const [year, month, day] = result.split("-").map(Number);
  const calendarDate = new Date(Date.UTC(year, month - 1, day));
  if (
    calendarDate.getUTCFullYear() !== year ||
    calendarDate.getUTCMonth() !== month - 1 ||
    calendarDate.getUTCDate() !== day
  ) {
    throw new SupabaseValidationError("validate-date", `${field} غير صالح.`);
  }
  return result;
}

function nonEmpty(value: string, field: string): string {
  const result = value.trim();
  if (!result) throw new SupabaseValidationError("validate", `${field} مطلوب.`);
  return result;
}

function dateAtLocalNoon(value: string): Date {
  const normalized = dateOnly(value, "تاريخ النظام");
  const [year, month, day] = normalized.split("-").map(Number);
  return new Date(year, month - 1, day, 12, 0, 0, 0);
}

function uniqueIds(ids: readonly string[]): string[] {
  return [...new Set(ids.filter(Boolean))];
}

// Date.parse normalizes timezone offsets but drops PostgreSQL's sub-millisecond
// digits. Compare those digits before breaking equal instants by UUID.
function compareNonCompletionReports(a: TaskNonCompletionReportRow, b: TaskNonCompletionReportRow) {
  const milliseconds = Date.parse(b.created_at) - Date.parse(a.created_at);
  if (milliseconds) return milliseconds;
  const fraction = (timestamp: string) =>
    (timestamp.match(/\.(\d+)/)?.[1] ?? "").padEnd(6, "0").slice(3, 6);
  const microseconds = Number(fraction(b.created_at)) - Number(fraction(a.created_at));
  if (microseconds) return microseconds;
  return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseAtomicTaskCreationResult(value: unknown): {
  row: TaskRow;
  assigneeIds: string[];
} {
  if (!isRecord(value) || !isRecord(value.task)) {
    throw new SupabaseAdapterError(
      "create-task",
      "لم تُرجع قاعدة البيانات بيانات المهمة المتوقعة.",
    );
  }

  const row = value.task;
  const requiredStringFields = [
    "id",
    "title",
    "notes",
    "department_id",
    "requesting_department_id",
    "executing_department_id",
    "routing_status",
    "execution_mode",
    "planned_date",
    "due_date",
    "priority",
    "status",
    "approval_status",
    "created_by",
    "created_at",
    "updated_at",
  ];
  const requiredNumberFields = [
    "progress",
    "detail_task_count",
    "completed_detail_task_count",
    "completion_delay_days",
  ];
  const hasValidTaskShape =
    requiredStringFields.every((field) => typeof row[field] === "string") &&
    requiredNumberFields.every((field) => typeof row[field] === "number") &&
    typeof row.timer_enabled === "boolean";
  const hasValidAssignees =
    Array.isArray(value.assignee_ids) &&
    value.assignee_ids.length > 0 &&
    value.assignee_ids.every(
      (assigneeId) => typeof assigneeId === "string" && assigneeId.length > 0,
    );

  if (!hasValidTaskShape || !hasValidAssignees) {
    throw new SupabaseAdapterError(
      "create-task",
      "لم تُرجع قاعدة البيانات بيانات المهمة المتوقعة.",
    );
  }

  return {
    row: row as TaskRow,
    assigneeIds: value.assignee_ids as string[],
  };
}

const TASK_ACTIVITY_EVENT_FIELDS =
  "id,task_id,event_type,actor_id,subject_profile_id,occurred_at,metadata";

export const TASK_EXECUTION_ACTIVITY_EVENT_TYPES: readonly TaskActivityEventType[] = [
  "started",
  "paused",
  "resumed",
  "completed",
  "not_completed",
  "reopened",
];

interface GoalPeriodInput {
  type: GoalType;
  startDate: string;
  quarter?: 1 | 2 | 3 | 4 | null;
  month?: number | null;
  weekNumber?: number | null;
}

function normalizeGoalPeriod(input: GoalPeriodInput): {
  quarter: 1 | 2 | 3 | 4 | null;
  month: number | null;
  weekNumber: number | null;
} {
  const startDate = dateOnly(input.startDate, "تاريخ البداية");
  const startMonth = Number(startDate.slice(5, 7));
  const month = input.month ?? startMonth;

  if (input.type === "annual") {
    return { quarter: null, month: null, weekNumber: null };
  }
  if (input.type === "quarterly") {
    return {
      quarter: input.quarter ?? getQuarterForMonth(startMonth),
      month: null,
      weekNumber: null,
    };
  }
  if (input.type === "monthly") {
    return {
      quarter: getQuarterForMonth(month),
      month,
      weekNumber: null,
    };
  }
  const period = getMonthWeekPeriod(startDate);
  return {
    quarter: getQuarterForMonth(month),
    month,
    weekNumber: period.weekNumber,
  };
}

function isLegacyOnHoldError(error: PostgrestError | null): boolean {
  return Boolean(
    error &&
      error.code === "22P02" &&
      /task_status|on_hold|enum/i.test(`${error.message} ${error.details ?? ""}`),
  );
}

interface InviteResponse {
  error?: string;
  user?: { id?: string };
}

async function responseJson(response: Response): Promise<InviteResponse> {
  try {
    return (await response.json()) as InviteResponse;
  } catch {
    return {};
  }
}

export class SupabaseDataAdapter {
  private readonly client: MirsadSupabaseClient;
  private readonly inviteEndpoint: string;
  private readonly fetcher: SupabaseAdapterFetch;
  private readonly now: () => Date;
  private readonly departmentOperations: SupabaseDepartmentOperations;
  private readonly notificationOperations: SupabaseNotificationOperations;
  private readonly deletionAuditOperations: SupabaseDeletionAuditOperations;
  private onHoldDatabaseValue: "on_hold" | "paused" = "on_hold";

  constructor(client: MirsadSupabaseClient, options: SupabaseAdapterOptions = {}) {
    this.client = client;
    this.inviteEndpoint = options.inviteEndpoint ?? "/api/admin/invite";
    this.fetcher =
      options.fetcher ??
      ((input, init) => {
        if (typeof fetch === "undefined") {
          throw new SupabaseAdapterError(
            "invite-user",
            "يجب توفير fetcher عند استخدام المحول خارج المتصفح.",
          );
        }
        return fetch(input, init);
      });
    this.now = options.now ?? (() => new Date());
    this.departmentOperations = createSupabaseDepartmentOperations({
      client: this.client,
      requireData,
      mapError: adapterError,
      createNotFoundError: (operation, entity) =>
        new SupabaseNotFoundError(operation, entity),
      createValidationError: (operation, message) =>
        new SupabaseValidationError(operation, message),
      nonEmpty,
    });
    this.notificationOperations = createSupabaseNotificationOperations({
      client: this.client,
      nowIso: () => this.nowIso(),
      mapError: adapterError,
      createNotFoundError: (operation, entity) =>
        new SupabaseNotFoundError(operation, entity),
    });
    this.deletionAuditOperations = createSupabaseDeletionAuditOperations({
      client: this.client,
      mapError: adapterError,
    });
  }

  private nowIso(): string {
    return this.now().toISOString();
  }

  async getCurrentProfile(): Promise<User | null> {
    const sessionResult = await this.client.auth.getSession();
    const handedOffIdentity = consumeValidatedSupabaseIdentity(
      this.client,
      sessionResult.data.session,
    );
    if (handedOffIdentity) return handedOffIdentity;

    const auth = await this.client.auth.getUser();
    if (!auth.data.user) {
      if (auth.error && auth.error.name !== "AuthSessionMissingError") {
        throw new SupabaseAuthenticationError("تعذر التحقق من جلسة المستخدم.", auth.error);
      }
      return null;
    }
    if (auth.error) {
      throw new SupabaseAuthenticationError("تعذر التحقق من جلسة المستخدم.", auth.error);
    }

    const [response, membershipsResult] = await Promise.all([
      this.client.from("profiles").select("*").eq("id", auth.data.user.id).maybeSingle(),
      this.client
        .from("profile_departments")
        .select("*")
        .eq("profile_id", auth.data.user.id),
    ]);
    if (response.error) throw adapterError("load-current-profile", response.error);
    if (!response.data || !response.data.is_active) {
      throw new SupabaseAuthenticationError("الحساب غير فعال أو لم تتم تهيئته بعد.");
    }
    const memberships = membershipData("load-current-profile-departments", membershipsResult);
    const profile = mapProfileRow(response.data, memberships.map((row) => row.department_id));
    if (profile.role !== "super_admin") return profile;
    const supportResult = await this.client
      .from("support_access_sessions")
      .select("*")
      .eq("super_admin_id", profile.id)
      .is("ended_at", null)
      .gt("expires_at", this.nowIso())
      .order("started_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (supportResult.error) throw adapterError("load-active-support-session", supportResult.error);
    return { ...profile, supportAccessActive: Boolean(supportResult.data) };
  }

  async loadSnapshot(): Promise<SupabaseDataSnapshot> {
    return loadSupabaseSnapshot({
      client: this.client,
      getCurrentProfile: () => this.getCurrentProfile(),
      createAuthenticationError: () => new SupabaseAuthenticationError(),
      requireData,
      membershipData,
      dateAtLocalNoon,
      mapSupportAccessSession,
      setOnHoldDatabaseValue: (value) => {
        this.onHoldDatabaseValue = value;
      },
    });
  }

  async loadDashboardCore(
    role: DashboardCoreRole,
    context: DashboardCoreContext,
  ): Promise<DashboardCoreSnapshot> {
    return loadSupabaseDashboardCore({
      client: this.client,
      role,
      context,
      requireData,
      membershipData,
      dateAtLocalNoon,
      mapSupportAccessSession,
      createRoleMismatchError: () =>
        new SupabaseValidationError(
          "load-dashboard-core",
          "هوية المستخدم لا تطابق دور لوحة البداية.",
        ),
    });
  }

  async getTaskActivityEvents(taskId: string): Promise<TaskActivityEvent[]> {
    const response = await this.client
      .from("task_activity_events")
      .select(TASK_ACTIVITY_EVENT_FIELDS)
      .eq("task_id", taskId)
      .order("occurred_at", { ascending: true });
    return requireData("load-task-activity-events", response).map(mapTaskActivityEventRow);
  }

  async getTaskExecutionActivityEvents(
    taskIds: readonly string[],
  ): Promise<TaskActivityEvent[]> {
    const scopedTaskIds = uniqueIds(taskIds);
    if (scopedTaskIds.length === 0) return [];

    const response = await this.client
      .from("task_activity_events")
      .select(TASK_ACTIVITY_EVENT_FIELDS)
      .in("task_id", scopedTaskIds)
      .in("event_type", [...TASK_EXECUTION_ACTIVITY_EVENT_TYPES])
      .order("occurred_at", { ascending: true });
    return requireData("load-task-execution-activity-events", response).map(
      mapTaskActivityEventRow,
    );
  }

  async getTaskExecutionTimeEntries(
    taskIds: readonly string[],
  ): Promise<TaskTimeEntry[]> {
    const scopedTaskIds = uniqueIds(taskIds);
    if (scopedTaskIds.length === 0) return [];
    const response = await this.client
      .from("task_time_entries")
      .select("*")
      .in("task_id", scopedTaskIds)
      .order("created_at", { ascending: true });
    return requireData("load-task-execution-time-entries", response).map(
      (row: TaskTimeEntryRow) => mapTaskTimeEntryRow(row),
    );
  }

  async getTaskExecutionTimePauses(
    taskIds: readonly string[],
  ): Promise<TaskPauseEntry[]> {
    const scopedTaskIds = uniqueIds(taskIds);
    if (scopedTaskIds.length === 0) return [];
    const response = await this.client
      .from("task_time_pauses")
      .select("*")
      .in("task_id", scopedTaskIds)
      .order("created_at", { ascending: true });
    return requireData("load-task-execution-time-pauses", response).map(
      (row: TaskPauseEntryRow) => mapTaskPauseEntryRow(row),
    );
  }

  async getTaskNonCompletionReports(
    taskIds: readonly string[],
    managementDashboard?: {
      user: Pick<User, "id" | "role" | "isActive">;
      sessionKey: string;
      isCurrent: () => boolean;
    },
  ): Promise<TaskNonCompletionReport[]> {
    const ids = uniqueIds(taskIds.map((id) => id.toLowerCase()));
    if (!ids.length) return [];
    const operation = "load-task-non-completion-reports";
    const client = this.client;
    const endpoint = client.from("task_non_completion_reports").url;
    const encoder = new TextEncoder();
    const cursorReserve = "00000000-0000-0000-0000-000000000000";
    const maxUrlBytes = 4000;
    const maxBatchIds = 96;

    // Task IDs and report cursors come from PostgreSQL UUID columns. Restrict the
    // IN list to UUIDs before constructing the PostgREST filter.
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
    if (ids.some((id) => !uuid.test(id))) {
      throw new SupabaseValidationError(operation, "معرّف المهمة غير صالح.");
    }

    // The management Core contains the complete readable task set. The inner
    // join applies task RLS on every page. Intersect with this Core generation
    // too, since a new task could become visible while its reports are loading.
    const coreIds = managementDashboard ? new Set(ids) : null;
    const joinedReports = "*,tasks!inner()";
    function pageUrl(batch: string[] | null, cursor?: string): URL {
      const url = new URL(endpoint);
      url.searchParams.set("select", batch ? "*" : joinedReports);
      if (batch) url.searchParams.set("task_id", `in.(${batch.join(",")})`);
      url.searchParams.set("order", "id.asc");
      url.searchParams.set("limit", "200");
      if (cursor) url.searchParams.set("id", `gt.${cursor}`);
      return url;
    }

    function taskBatches() {
      const batches: string[][] = [];
      let batch: string[] = [];
      for (const id of ids) {
        const candidate = [...batch, id];
        if (candidate.length > maxBatchIds ||
            encoder.encode(pageUrl(candidate, cursorReserve).href).length > maxUrlBytes) {
          if (!batch.length) throw new SupabaseValidationError(operation, "رابط التقارير طويل جدًا.");
          batches.push(batch);
          batch = [];
        }
        batch.push(id);
      }
      batches.push(batch);
      return batches;
    }

    async function currentToken() {
      const { data, error } = await client.auth.getSession();
      const session = data.session;
      if (error || !session?.access_token) throw new SupabaseAuthenticationError();
      if (managementDashboard && (
        !managementDashboard.isCurrent() || !managementDashboard.user.isActive ||
        managementDashboard.user.role !== "management" || session.user.id !== managementDashboard.user.id ||
        supabaseSessionKey(session.access_token) !== managementDashboard.sessionKey
      )) throw new SupabaseAuthenticationError();
      return session.access_token;
    }
    const queue = (managementDashboard ? [null] : taskBatches()).values();
    const token = await currentToken();
    const controller = new AbortController();
    const rows = new Map<string, TaskNonCompletionReportRow>();
    async function readBatches() {
      for (const batchIds of queue) {
        let cursor: string | undefined;
        while (true) {
          if (await currentToken() !== token) throw new SupabaseAuthenticationError();
          controller.signal.throwIfAborted();
          const url = pageUrl(batchIds, cursor);
          if (encoder.encode(url.href).length > maxUrlBytes) {
            throw new SupabaseValidationError(operation, "رابط التقارير طويل جدًا.");
          }
          // A fresh builder per page keeps its URL and headers local to this worker.
          const relation = client.from("task_non_completion_reports");
          relation.url = url;
          // Pin requests to the initiating session even if auth changes during fetch.
          const query = batchIds ? relation.select("*") : relation.select(joinedReports);
          const result = await query
            .setHeader("Authorization", `Bearer ${token}`)
            .abortSignal(controller.signal)
            .retry(false);
          if (result.error || !result.data) {
            // Gateway and SDK error details can contain the full request URL.
            throw new SupabaseAdapterError(operation, "تعذر تحميل تقارير عدم الإنجاز.");
          }
          const page = result.data;
          if (!page.length) break;
          const lastId = page[page.length - 1].id;
          if (!uuid.test(lastId) || (cursor && lastId <= cursor)) {
            throw new SupabaseAdapterError(operation, "تعذرت متابعة صفحات التقارير.");
          }
          for (const row of page) {
            if (!coreIds || coreIds.has(row.task_id)) rows.set(row.id, row);
          }
          cursor = lastId;
        }
      }
    }

    try {
      await Promise.all([readBatches(), readBatches()]);
      if (await currentToken() !== token) throw new SupabaseAuthenticationError();
    } catch (error) {
      controller.abort();
      throw error;
    }

    return [...rows.values()].sort(compareNonCompletionReports).map(mapTaskNonCompletionReportRow);
  }

  async getRecentTaskReminderEvents(
    taskIds: readonly string[],
    since: string,
  ): Promise<TaskActivityEvent[]> {
    const scopedTaskIds = uniqueIds(taskIds);
    if (scopedTaskIds.length === 0) return [];

    const response = await this.client
      .from("task_activity_events")
      .select(TASK_ACTIVITY_EVENT_FIELDS)
      .in("task_id", scopedTaskIds)
      .eq("event_type", "reminder_sent")
      .gte("occurred_at", since)
      .order("occurred_at", { ascending: true });
    return requireData("load-recent-task-reminder-events", response).map(
      mapTaskActivityEventRow,
    );
  }

  async getDepartment(id: string): Promise<Department> {
    return this.departmentOperations.getDepartment(id);
  }

  async createDepartment(input: CreateDepartmentInput): Promise<Department> {
    return this.departmentOperations.createDepartment(input);
  }

  async updateDepartment(
    id: string,
    input: UpdateDepartmentInput,
  ): Promise<Department> {
    return this.departmentOperations.updateDepartment(id, input);
  }

  setDepartmentActive(id: string, isActive: boolean): Promise<Department> {
    return this.departmentOperations.setDepartmentActive(id, isActive);
  }

  async reorderDepartments(orderedIds: readonly string[]): Promise<Department[]> {
    return this.departmentOperations.reorderDepartments(orderedIds);
  }

  async getUser(id: string): Promise<User> {
    const [response, membershipsResult] = await Promise.all([
      this.client.from("profiles").select("*").eq("id", id).maybeSingle(),
      this.client.from("profile_departments").select("*").eq("profile_id", id),
    ]);
    if (response.error) throw adapterError("get-user", response.error);
    if (!response.data) throw new SupabaseNotFoundError("get-user", "المستخدم");
    const memberships = membershipData("get-user-departments", membershipsResult);
    return mapProfileRow(response.data, memberships.map((row) => row.department_id));
  }

  async createUser(input: CreateUserInput): Promise<User> {
    const session = await this.client.auth.getSession();
    if (session.error || !session.data.session?.access_token) {
      throw new SupabaseAuthenticationError("يلزم تسجيل الدخول كمدير لإرسال الدعوة.", session.error);
    }

    if (isDepartmentScopedRole(input.role) && !input.departmentId) {
      throw new SupabaseValidationError(
        "invite-user",
        "القسم الأساسي مطلوب للمشرف والموظف.",
      );
    }
    const departmentIds = normalizeUserDepartmentIds(
      input.role,
      input.departmentId,
      input.departmentIds,
    );

    let response: Response;
    try {
      response = await this.fetcher(this.inviteEndpoint, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${session.data.session.access_token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          email: input.email.trim().toLowerCase(),
          fullName: nonEmpty(input.fullName, "الاسم الكامل"),
          username: nonEmpty(input.username, "اسم المستخدم"),
          jobTitle: input.jobTitle?.trim() || undefined,
          role: input.role,
          departmentId: isDepartmentScopedRole(input.role) ? input.departmentId : null,
          departmentIds,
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
              ? uniqueIds(input.directRoutingDepartmentIds ?? [])
              : [],
        }),
      });
    } catch (error) {
      if (error instanceof SupabaseAdapterError) throw error;
      throw new SupabaseAdapterError("invite-user", "تعذر الاتصال بخدمة الدعوات.", {
        cause: error,
      });
    }

    const body = await responseJson(response);
    if (!response.ok || !body.user?.id) {
      throw new SupabaseAdapterError(
        "invite-user",
        body.error || "تعذر إرسال دعوة المستخدم.",
        { code: `HTTP_${response.status}` },
      );
    }

    const extras: ProfileUpdate = {};
    if (input.jobTitle !== undefined) extras.job_title = input.jobTitle.trim() || null;
    if (input.avatarUrl !== undefined) extras.avatar_url = input.avatarUrl;
    if (input.taskTimerEnabled !== undefined) {
      extras.task_timer_enabled =
        (input.role === "employee" || input.role === "department_supervisor") &&
        input.taskTimerEnabled;
    }
    if (input.crossDepartmentRoutingOverride !== undefined) {
      extras.cross_department_routing_override =
        input.role === "department_supervisor"
          ? input.crossDepartmentRoutingOverride
          : "inherit";
    }
    if (input.directRoutingDepartmentIds !== undefined) {
      extras.direct_routing_department_ids =
        input.role === "department_supervisor"
          ? uniqueIds(input.directRoutingDepartmentIds)
          : [];
    }
    if (input.isActive !== undefined) extras.is_active = input.isActive;

    if (Object.keys(extras).length > 0) {
      const updated = await this.client
        .from("profiles")
        .update(extras)
        .eq("id", body.user.id)
        .select("*")
        .maybeSingle();
      if (updated.error) throw adapterError("finalize-invited-user", updated.error);
      if (!updated.data) {
        throw new SupabaseNotFoundError("finalize-invited-user", "المستخدم");
      }
    }
    return this.getUser(body.user.id);
  }

  private async validateActiveDepartmentMemberships(
    departmentIds: readonly string[],
    existingDepartmentIds: readonly string[] = [],
  ): Promise<void> {
    if (departmentIds.length === 0) return;

    const result = await this.client
      .from("departments")
      .select("*")
      .in("id", departmentIds);
    const rows = requireData("validate-user-departments", result);
    const existingIds = new Set(existingDepartmentIds);
    const selectableIds = new Set(
      rows
        .filter((row) => row.is_active || existingIds.has(row.id))
        .map((row) => row.id),
    );
    if (departmentIds.some((departmentId) => !selectableIds.has(departmentId))) {
      throw new SupabaseValidationError(
        "validate-user-departments",
        "أحد الأقسام المختارة غير موجود أو غير فعال.",
      );
    }
  }

  private async syncUserDepartmentMemberships(
    profileId: string,
    departmentIds: readonly string[],
  ): Promise<void> {
    const currentResult = await this.client
      .from("profile_departments")
      .select("*")
      .eq("profile_id", profileId);
    const current = membershipData("load-user-departments-for-update", currentResult);
    const requested = new Set(departmentIds);
    const currentIds = new Set(current.map((row) => row.department_id));
    const additions: ProfileDepartmentInsert[] = departmentIds
      .filter((departmentId) => !currentIds.has(departmentId))
      .map((departmentId) => ({ profile_id: profileId, department_id: departmentId }));
    const removals = current
      .map((row) => row.department_id)
      .filter((departmentId) => !requested.has(departmentId));

    if (additions.length > 0) {
      const result = await this.client.from("profile_departments").insert(additions);
      if (result.error) throw adapterError("add-user-departments", result.error);
    }
    if (removals.length > 0) {
      const result = await this.client
        .from("profile_departments")
        .delete()
        .eq("profile_id", profileId)
        .in("department_id", removals);
      if (result.error) throw adapterError("remove-user-departments", result.error);
    }
  }

  async updateUser(id: string, input: UpdateUserInput): Promise<User> {
    const existing = await this.getUser(id);
    if (input.email !== undefined && input.email.trim().toLowerCase() !== existing.email.toLowerCase()) {
      throw new SupabaseValidationError(
        "update-user",
        "تغيير البريد يتطلب مسارًا خادميًا يحدّث حساب الدخول أولًا.",
      );
    }
    if (input.isActive === false) {
      const session = await this.client.auth.getSession();
      if (session.data.session?.user.id === id) {
        throw new SupabaseValidationError("update-user", "لا يمكنك تعطيل حسابك الحالي.");
      }
    }

    const role = input.role ?? existing.role;
    const departmentId =
      isDepartmentScopedRole(role)
        ? input.departmentId === undefined
          ? existing.departmentId
          : input.departmentId
        : null;
    if (isDepartmentScopedRole(role) && !departmentId) {
      throw new SupabaseValidationError("update-user", "القسم الأساسي مطلوب للمشرف والموظف.");
    }
    const departmentIds = normalizeUserDepartmentIds(
      role,
      departmentId,
      input.departmentIds ?? existing.departmentIds,
    );
    await this.validateActiveDepartmentMemberships(departmentIds, existing.departmentIds);

    const payload: ProfileUpdate = { role, department_id: departmentId };
    if (input.fullName !== undefined) payload.full_name = nonEmpty(input.fullName, "الاسم الكامل");
    if (input.username !== undefined) payload.username = nonEmpty(input.username, "اسم المستخدم").toLowerCase();
    if (input.jobTitle !== undefined) payload.job_title = input.jobTitle.trim() || null;
    if (input.avatarUrl !== undefined) payload.avatar_url = input.avatarUrl;
    if (
      input.taskTimerEnabled !== undefined ||
      (role !== "employee" && role !== "department_supervisor")
    ) {
      payload.task_timer_enabled =
        (role === "employee" || role === "department_supervisor") &&
        (input.taskTimerEnabled ?? existing.taskTimerEnabled);
    }
    if (input.isActive !== undefined) payload.is_active = input.isActive;
    if (
      input.crossDepartmentRoutingOverride !== undefined ||
      role !== "department_supervisor"
    ) {
      payload.cross_department_routing_override =
        role === "department_supervisor"
          ? input.crossDepartmentRoutingOverride ?? existing.crossDepartmentRoutingOverride ?? "inherit"
          : "inherit";
    }
    if (input.directRoutingDepartmentIds !== undefined || role !== "department_supervisor") {
      payload.direct_routing_department_ids =
        role === "department_supervisor"
          ? uniqueIds(input.directRoutingDepartmentIds ?? existing.directRoutingDepartmentIds ?? [])
          : [];
    }

    const response = await this.client
      .from("profiles")
      .update(payload)
      .eq("id", id)
      .select("*")
      .maybeSingle();
    if (response.error) throw adapterError("update-user", response.error);
    if (!response.data) throw new SupabaseNotFoundError("update-user", "المستخدم");
    await this.syncUserDepartmentMemberships(id, departmentIds);
    return this.getUser(id);
  }

  setUserActive(id: string, isActive: boolean): Promise<User> {
    return this.updateUser(id, { isActive });
  }

  private async goalWithMetrics(row: GoalRow): Promise<Goal> {
    const [tasksResult, currentDateResult] = await Promise.all([
      this.client.from("tasks").select("*").eq("goal_id", row.id),
      this.client.rpc("app_current_date"),
    ]);
    const taskRows = requireData("load-goal-tasks", tasksResult);
    const applicationNow = dateAtLocalNoon(
      requireData("load-application-date", currentDateResult),
    );
    const recalculated = recalculateStoreMetrics(
      [mapGoalRow(row)],
      taskRows.map((task) => mapTaskRow(task)),
      applicationNow,
    );
    return recalculated.goals[0];
  }

  async getGoal(id: string): Promise<Goal> {
    const response = await this.client.from("goals").select("*").eq("id", id).maybeSingle();
    if (response.error) throw adapterError("get-goal", response.error);
    if (!response.data) throw new SupabaseNotFoundError("get-goal", "الهدف");
    return this.goalWithMetrics(response.data);
  }

  async createGoal(input: CreateGoalInput): Promise<Goal> {
    const startDate = dateOnly(input.startDate, "تاريخ البداية");
    const endDate = dateOnly(input.endDate, "تاريخ النهاية");
    if (endDate < startDate) {
      throw new SupabaseValidationError("create-goal", "تاريخ النهاية يسبق تاريخ البداية.");
    }
    if (input.type === "weekly") {
      if (!input.month || !input.weekNumber) {
        throw new SupabaseValidationError("create-goal", "اختر الشهر والأسبوع السنوي.");
      }
      const weeklyPeriod = getMonthWeekDateRange(
        input.year,
        input.month,
        input.weekNumber,
      );
      if (
        input.year !== weeklyPeriod.year ||
        startDate !== weeklyPeriod.startDate ||
        endDate !== weeklyPeriod.endDate
      ) {
        throw new SupabaseValidationError(
          "create-goal",
          "فترة الهدف الأسبوعي يجب أن تطابق الأسبوع السنوي المحدد.",
        );
      }
    }
    const period = normalizeGoalPeriod({ ...input, startDate });
    const payload: GoalInsert = {
      title: nonEmpty(input.title, "اسم الهدف"),
      description: input.description.trim(),
      goal_type: input.type,
      year: input.year,
      quarter: period.quarter,
      month: period.month,
      week_number: period.weekNumber,
      department_id: input.departmentId,
      owner_id: input.ownerId,
      parent_goal_id: input.parentGoalId ?? null,
      start_date: startDate,
      end_date: endDate,
      status: input.status ?? "in_progress",
    };
    const response = await this.client.from("goals").insert(payload).select("*").single();
    return this.goalWithMetrics(requireData("create-goal", response));
  }

  async updateGoal(id: string, input: UpdateGoalInput): Promise<Goal> {
    const currentResult = await this.client.from("goals").select("*").eq("id", id).maybeSingle();
    if (currentResult.error) throw adapterError("get-goal-for-update", currentResult.error);
    if (!currentResult.data) throw new SupabaseNotFoundError("update-goal", "الهدف");
    const current = currentResult.data;
    const startDate = dateOnly(input.startDate ?? current.start_date, "تاريخ البداية");
    const endDate = dateOnly(input.endDate ?? current.end_date, "تاريخ النهاية");
    if (endDate < startDate) {
      throw new SupabaseValidationError("update-goal", "تاريخ النهاية يسبق تاريخ البداية.");
    }
    const type = input.type ?? current.goal_type;
    const year = input.year ?? current.year;
    if (type === "weekly") {
      const month = input.month === undefined ? current.month : input.month;
      const weekNumber = input.weekNumber === undefined
        ? current.week_number
        : input.weekNumber;
      if (!month || !weekNumber) {
        throw new SupabaseValidationError("update-goal", "اختر الشهر والأسبوع السنوي.");
      }
      const weeklyPeriod = getMonthWeekDateRange(year, month, weekNumber);
      if (
        year !== weeklyPeriod.year ||
        startDate !== weeklyPeriod.startDate ||
        endDate !== weeklyPeriod.endDate
      ) {
        throw new SupabaseValidationError(
          "update-goal",
          "فترة الهدف الأسبوعي يجب أن تطابق الأسبوع السنوي المحدد.",
        );
      }
    }
    const period = normalizeGoalPeriod({
      type,
      startDate,
      quarter: input.quarter === undefined ? current.quarter as 1 | 2 | 3 | 4 | null : input.quarter,
      month: input.month === undefined ? current.month : input.month,
      weekNumber: input.weekNumber === undefined ? current.week_number : input.weekNumber,
    });
    const payload: GoalUpdate = {
      title: input.title === undefined ? current.title : nonEmpty(input.title, "اسم الهدف"),
      description: input.description?.trim() ?? current.description,
      goal_type: type,
      year,
      quarter: period.quarter,
      month: period.month,
      week_number: period.weekNumber,
      department_id: input.departmentId ?? current.department_id,
      owner_id: input.ownerId ?? current.owner_id,
      parent_goal_id: input.parentGoalId === undefined ? current.parent_goal_id : input.parentGoalId,
      start_date: startDate,
      end_date: endDate,
      status: input.status ?? current.status,
    };
    const response = await this.client
      .from("goals")
      .update(payload)
      .eq("id", id)
      .select("*")
      .maybeSingle();
    if (response.error) throw adapterError("update-goal", response.error);
    if (!response.data) throw new SupabaseNotFoundError("update-goal", "الهدف");
    return this.goalWithMetrics(response.data);
  }

  async deletePendingGoal(input: DeletePendingGoalInput): Promise<void> {
    const normalized = normalizePendingGoalDeletionInput(input);
    const reasonError = getPendingGoalDeletionReasonError(normalized);
    if (reasonError) {
      throw new SupabaseValidationError("delete-pending-goal", reasonError);
    }

    const response = await this.client.rpc("delete_pending_goal", {
      p_goal_id: normalized.goalId,
      p_delete_reason_code: normalized.reasonCode,
      p_delete_reason: normalized.reasonDetails ?? null,
    });
    if (response.error) throw pendingGoalDeletionError(response.error);
    if (!response.data) {
      throw new SupabaseAdapterError(
        "delete-pending-goal",
        "تعذر حذف الهدف. حاول مرة أخرى.",
      );
    }
  }

  archiveGoal(id: string): Promise<Goal> {
    return this.updateGoal(id, { status: "archived" });
  }

  restoreGoal(id: string): Promise<Goal> {
    return this.updateGoal(id, { status: "in_progress" });
  }

  cancelGoal(id: string): Promise<Goal> {
    return this.updateGoal(id, { status: "cancelled" });
  }

  async submitGoalForApproval(id: string): Promise<Goal> {
    const response = await this.client.rpc("submit_goal_for_approval", { p_goal_id: id });
    const rows = requireData("submit-goal-for-approval", response);
    const row = rows[0];
    if (!row) throw new SupabaseNotFoundError("submit-goal-for-approval", "الهدف");
    return this.goalWithMetrics(row);
  }

  async withdrawGoalApproval(id: string): Promise<Goal> {
    const response = await this.client.rpc("withdraw_goal_approval", { p_goal_id: id });
    const rows = requireData("withdraw-goal-approval", response);
    const row = rows[0];
    if (!row) throw new SupabaseNotFoundError("withdraw-goal-approval", "الهدف");
    return this.goalWithMetrics(row);
  }

  async reviewGoalApproval(
    id: string,
    decision: Extract<GoalApprovalStatus, "approved" | "changes_requested" | "rejected">,
    note = "",
  ): Promise<Goal> {
    const response = await this.client.rpc("review_goal_approval", {
      p_goal_id: id,
      p_decision: decision,
      p_note: note,
    });
    const rows = requireData("review-goal-approval", response);
    const row = rows[0];
    if (!row) throw new SupabaseNotFoundError("review-goal-approval", "الهدف");
    return mapGoalRow(row);
  }

  async markNotificationRead(id: string): Promise<AppNotification> {
    return this.notificationOperations.markNotificationRead(id);
  }

  async loadNotifications(): Promise<AppNotification[]> {
    return this.notificationOperations.loadNotifications();
  }

  async listDeletionAuditLogs(
    input: ListDeletionAuditLogsInput,
  ): Promise<DeletionAuditLogPage> {
    return this.deletionAuditOperations.listDeletionAuditLogs(input);
  }

  async markAllNotificationsRead(): Promise<AppNotification[]> {
    return this.notificationOperations.markAllNotificationsRead();
  }

  async createTaskMessage(
    taskId: string,
    body: string,
    mentionedUserIds: string[] = [],
  ): Promise<TaskMessage> {
    const normalizedBody = nonEmpty(body, "نص الملاحظة");
    if (normalizedBody.length > 2000) {
      throw new SupabaseValidationError(
        "create-task-message",
        "الملاحظة يجب ألا تتجاوز 2000 حرف.",
      );
    }
    const response = await this.client.rpc("create_task_message", {
      p_task_id: taskId,
      p_body: normalizedBody,
      p_mentioned_profile_ids: uniqueIds(mentionedUserIds),
    });
    const rows = requireData("create-task-message", response);
    const row = rows[0];
    if (!row) throw new SupabaseNotFoundError("create-task-message", "الملاحظة");
    const mentionsResult = await this.client
      .from("task_message_mentions")
      .select("*")
      .eq("message_id", row.id);
    const mentions = requireData("load-created-task-message-mentions", mentionsResult);
    return mapTaskMessageRows([row], mentions)[0];
  }

  async markTaskThreadRead(taskId: string): Promise<TaskThreadRead> {
    const response = await this.client.rpc("mark_task_thread_read", {
      p_task_id: taskId,
    });
    const rows = requireData("mark-task-thread-read", response);
    const row = rows[0];
    if (!row) throw new SupabaseNotFoundError("mark-task-thread-read", "سجل القراءة");
    return mapTaskThreadReadRow(row);
  }

  private async taskRecord(id: string): Promise<{ row: TaskRow; assigneeIds: string[] }> {
    const [taskResult, assigneesResult] = await Promise.all([
      this.client.from("tasks").select("*").eq("id", id).maybeSingle(),
      this.client.from("task_assignees").select("profile_id").eq("task_id", id),
    ]);
    if (taskResult.error) throw adapterError("get-task", taskResult.error);
    if (!taskResult.data) throw new SupabaseNotFoundError("get-task", "المهمة");
    return {
      row: taskResult.data,
      assigneeIds: requireData("load-task-assignees", assigneesResult).map(
        (item) => item.profile_id,
      ),
    };
  }

  async getTask(id: string): Promise<Task> {
    const record = await this.taskRecord(id);
    return mapTaskRow(record.row, record.assigneeIds);
  }

  private async updateTaskRow(id: string, payload: TaskUpdate): Promise<TaskRow> {
    let response = await this.client
      .from("tasks")
      .update(payload)
      .eq("id", id)
      .select("*")
      .maybeSingle();
    if (payload.status === "on_hold" && isLegacyOnHoldError(response.error)) {
      this.onHoldDatabaseValue = "paused";
      response = await this.client
        .from("tasks")
        .update({ ...payload, status: "paused" })
        .eq("id", id)
        .select("*")
        .maybeSingle();
    }
    if (response.error) throw adapterError("update-task", response.error);
    if (!response.data) throw new SupabaseNotFoundError("update-task", "المهمة");
    return response.data;
  }

  private async replaceTaskAssignees(
    taskId: string,
    assigneeIds: readonly string[],
  ): Promise<void> {
    const targetIds = uniqueIds(assigneeIds);
    const currentResult = await this.client
      .from("task_assignees")
      .select("profile_id")
      .eq("task_id", taskId);
    const currentIds = uniqueIds(
      requireData("load-task-assignees-for-update", currentResult).map(
        (item) => item.profile_id,
      ),
    );
    const currentSet = new Set(currentIds);
    const targetSet = new Set(targetIds);
    const additions = targetIds.filter((id) => !currentSet.has(id));
    const removals = currentIds.filter((id) => !targetSet.has(id));

    // Add first. A bulk Postgres INSERT is atomic, so a validation/RLS failure
    // leaves the existing assignment set untouched. This avoids the old
    // delete-then-insert window that could silently lose every assignee.
    if (additions.length > 0) {
      const payload: TaskAssigneeInsert[] = additions.map((profileId) => ({
        task_id: taskId,
        profile_id: profileId,
      }));
      const inserted = await this.client.from("task_assignees").insert(payload);
      if (inserted.error) throw adapterError("add-task-assignees", inserted.error);
    }

    if (removals.length === 0) return;
    const removed = await this.client
      .from("task_assignees")
      .delete()
      .eq("task_id", taskId)
      .in("profile_id", removals);
    if (!removed.error) return;

    // If the removal failed, compensate only the rows added by this call. The
    // original assignment set then remains exactly as it was.
    if (additions.length > 0) {
      const compensation = await this.client
        .from("task_assignees")
        .delete()
        .eq("task_id", taskId)
        .in("profile_id", additions);
      if (compensation.error) {
        throw new SupabaseAdapterError(
          "replace-task-assignees",
          "تعذر تحديث مسؤولي المهمة واستعادة الإسنادات السابقة.",
          {
            code: compensation.error.code,
            details: compensation.error.details,
            hint: compensation.error.hint,
            cause: { updateError: removed.error, rollbackError: compensation.error },
          },
        );
      }
    }
    throw adapterError("remove-task-assignees", removed.error);
  }

  private originalTaskPayload(row: TaskRow): TaskUpdate {
    return {
      title: row.title,
      notes: row.notes,
      department_id: row.department_id,
      parent_task_id: row.parent_task_id,
      requesting_department_id: row.requesting_department_id,
      executing_department_id: row.executing_department_id,
      responsible_supervisor_id: row.responsible_supervisor_id,
      requested_executing_department_id: row.requested_executing_department_id,
      routing_status: row.routing_status,
      routing_submitted_at: row.routing_submitted_at,
      routing_reviewed_at: row.routing_reviewed_at,
      routing_reviewed_by: row.routing_reviewed_by,
      routing_note: row.routing_note,
      execution_mode: row.execution_mode,
      goal_id: row.goal_id,
      planned_date: row.planned_date,
      due_date: row.due_date,
      priority: row.priority,
      status: row.status,
      approval_status: row.approval_status,
      submitted_at: row.submitted_at,
      reviewed_at: row.reviewed_at,
      reviewed_by: row.reviewed_by,
      approval_note: row.approval_note,
      completed_at: row.completed_at,
      timer_enabled: row.timer_enabled,
      estimated_minutes: row.estimated_minutes,
      archived_at: row.archived_at,
      deleted_at: row.deleted_at,
    };
  }

  private async rollbackTask(record: { row: TaskRow; assigneeIds: string[] }): Promise<void> {
    const restoredTask = await this.client
      .from("tasks")
      .update(this.originalTaskPayload(record.row))
      .eq("id", record.row.id)
      .select("id")
      .maybeSingle();
    if (restoredTask.error) {
      throw adapterError("rollback-task", restoredTask.error);
    }
    if (!restoredTask.data) {
      throw new SupabaseNotFoundError("rollback-task", "المهمة");
    }
    await this.replaceTaskAssignees(record.row.id, record.assigneeIds);
  }

  async createTask(input: CreateTaskInput): Promise<Task> {
    const assigneeIds = input.assigneeIds.filter(Boolean);
    if (assigneeIds.length === 0) {
      throw new SupabaseValidationError("create-task", "اختر مسؤولًا واحدًا على الأقل.");
    }
    const plannedDate = dateOnly(input.plannedDate, "تاريخ التخطيط");
    const dueDate = dateOnly(input.dueDate, "تاريخ الاستحقاق");
    if (dueDate < plannedDate) {
      throw new SupabaseValidationError("create-task", "تاريخ الاستحقاق يسبق تاريخ التخطيط.");
    }
    const status = input.status ?? "not_started";
    const response = await this.client.rpc("create_task_with_assignees", {
      p_title: nonEmpty(input.title, "اسم المهمة"),
      p_notes: input.notes?.trim() ?? "",
      p_department_id: input.departmentId,
      p_parent_task_id: input.parentTaskId ?? null,
      p_goal_id: input.goalId ?? null,
      p_planned_date: plannedDate,
      p_due_date: dueDate,
      p_priority: input.priority,
      p_status: status,
      p_execution_mode: input.executionMode ?? "employee",
      p_assignee_ids: assigneeIds,
      p_timer_enabled: input.timerEnabled ?? false,
      p_estimated_minutes: input.estimatedMinutes ?? null,
    });
    const result = parseAtomicTaskCreationResult(
      requireData("create-task", response),
    );
    return mapTaskRow(result.row, result.assigneeIds);
  }

  async submitEmployeeTask(input: SubmitEmployeeTaskInput): Promise<Task> {
    const plannedDate = dateOnly(input.plannedDate, "تاريخ المهمة");
    const dueDate = dateOnly(input.dueDate, "تاريخ الاستحقاق");
    if (dueDate < plannedDate) {
      throw new SupabaseValidationError(
        "submit-employee-task",
        "تاريخ الاستحقاق يسبق تاريخ المهمة.",
      );
    }
    const response = await this.client.rpc("submit_employee_task", {
      p_title: nonEmpty(input.title, "اسم المهمة"),
      p_notes: input.notes?.trim() ?? "",
      p_department_id: input.departmentId,
      p_planned_date: plannedDate,
      p_due_date: dueDate,
      p_priority: input.priority,
    });
    const rows = requireData("submit-employee-task", response);
    const row = rows[0];
    if (!row) throw new SupabaseNotFoundError("submit-employee-task", "المهمة");
    return this.getTask(row.id);
  }

  async resubmitEmployeeTask(
    id: string,
    input: SubmitEmployeeTaskInput,
  ): Promise<Task> {
    const plannedDate = dateOnly(input.plannedDate, "تاريخ المهمة");
    const dueDate = dateOnly(input.dueDate, "تاريخ الاستحقاق");
    if (dueDate < plannedDate) {
      throw new SupabaseValidationError(
        "resubmit-employee-task",
        "تاريخ الاستحقاق يسبق تاريخ المهمة.",
      );
    }
    const response = await this.client.rpc("resubmit_employee_task", {
      p_task_id: id,
      p_title: nonEmpty(input.title, "اسم المهمة"),
      p_notes: input.notes?.trim() ?? "",
      p_planned_date: plannedDate,
      p_due_date: dueDate,
      p_priority: input.priority,
    });
    const rows = requireData("resubmit-employee-task", response);
    const row = rows[0];
    if (!row) throw new SupabaseNotFoundError("resubmit-employee-task", "المهمة");
    return this.getTask(row.id);
  }

  async reviewTaskApproval(id: string, input: ReviewTaskApprovalInput): Promise<Task> {
    const updates = input.updates ?? {};
    const response = await this.client.rpc("review_employee_task", {
      p_task_id: id,
      p_decision: input.decision,
      p_note: input.note?.trim() ?? "",
      p_title: updates.title?.trim(),
      p_notes: updates.notes?.trim(),
      p_planned_date: updates.plannedDate
        ? dateOnly(updates.plannedDate, "تاريخ المهمة")
        : undefined,
      p_due_date: updates.dueDate
        ? dateOnly(updates.dueDate, "تاريخ الاستحقاق")
        : undefined,
      p_priority: updates.priority,
      p_goal_id: updates.goalId,
      p_assignee_ids: updates.assigneeIds,
      p_timer_enabled: updates.timerEnabled,
      p_estimated_minutes: updates.estimatedMinutes,
    });
    const rows = requireData("review-employee-task", response);
    const row = rows[0];
    if (!row) throw new SupabaseNotFoundError("review-employee-task", "المهمة");
    const assigneeIds = input.decision === "approved"
      ? uniqueIds(updates.assigneeIds ?? [row.created_by])
      : [];
    return mapTaskRow(row, assigneeIds);
  }

  async submitCrossDepartmentTask(
    input: SubmitCrossDepartmentTaskInput,
  ): Promise<Task> {
    const plannedDate = dateOnly(input.plannedDate, "تاريخ المهمة");
    const dueDate = dateOnly(input.dueDate, "تاريخ الاستحقاق");
    if (dueDate < plannedDate) {
      throw new SupabaseValidationError(
        "submit-cross-department-task",
        "تاريخ الاستحقاق يسبق تاريخ المهمة.",
      );
    }
    const response = await this.client.rpc("submit_cross_department_task", {
      p_title: nonEmpty(input.title, "اسم المهمة"),
      p_notes: input.notes?.trim() ?? "",
      p_department_id: input.departmentId,
      p_requested_department_id: input.requestedExecutingDepartmentId,
      p_goal_id: input.goalId ?? null,
      p_planned_date: plannedDate,
      p_due_date: dueDate,
      p_priority: input.priority,
      p_responsible_supervisor_id: input.responsibleSupervisorId ?? null,
    });
    const rows = requireData("submit-cross-department-task", response);
    const row = rows[0];
    if (!row) throw new SupabaseNotFoundError("submit-cross-department-task", "المهمة");
    return this.getTask(row.id);
  }

  async reviewTaskRouting(id: string, input: ReviewTaskRoutingInput): Promise<Task> {
    const response = await this.client.rpc("review_cross_department_task", {
      p_task_id: id,
      p_decision: input.decision,
      p_responsible_supervisor_id: input.responsibleSupervisorId ?? null,
      p_note: input.note?.trim() ?? "",
    });
    const rows = requireData("review-cross-department-task", response);
    const row = rows[0];
    if (!row) throw new SupabaseNotFoundError("review-cross-department-task", "المهمة");
    const assigneeIds = input.decision === "routed_external" && input.responsibleSupervisorId
      ? [input.responsibleSupervisorId]
      : [];
    return mapTaskRow(row, assigneeIds);
  }

  async activateReturnedTask(
    id: string,
    input: ActivateReturnedTaskInput,
  ): Promise<Task> {
    const plannedDate = dateOnly(input.plannedDate, "تاريخ المهمة");
    const dueDate = dateOnly(input.dueDate, "تاريخ الاستحقاق");
    if (dueDate < plannedDate) {
      throw new SupabaseValidationError(
        "activate-returned-task",
        "تاريخ الاستحقاق يسبق تاريخ المهمة.",
      );
    }
    const response = await this.client.rpc("activate_returned_task", {
      p_task_id: id,
      p_title: nonEmpty(input.title, "اسم المهمة"),
      p_notes: input.notes?.trim() ?? "",
      p_goal_id: input.goalId ?? null,
      p_planned_date: plannedDate,
      p_due_date: dueDate,
      p_priority: input.priority,
      p_execution_mode: input.executionMode,
      p_assignee_ids: uniqueIds(input.assigneeIds),
      p_timer_enabled: input.timerEnabled ?? false,
      p_estimated_minutes: input.estimatedMinutes ?? null,
    });
    const rows = requireData("activate-returned-task", response);
    const row = rows[0];
    if (!row) throw new SupabaseNotFoundError("activate-returned-task", "المهمة");
    return this.getTask(row.id);
  }

  async updateTask(id: string, input: UpdateTaskInput): Promise<Task> {
    const original = await this.taskRecord(id);
    if (
      input.departmentId !== undefined &&
      input.departmentId !== original.row.department_id &&
      input.assigneeIds === undefined
    ) {
      throw new SupabaseValidationError(
        "update-task",
        "يجب اختيار مسؤولي المهمة عند تغيير القسم.",
      );
    }
    const payload: TaskUpdate = {};
    if (input.title !== undefined) payload.title = nonEmpty(input.title, "اسم المهمة");
    if (input.notes !== undefined) payload.notes = input.notes.trim();
    if (input.departmentId !== undefined) payload.department_id = input.departmentId;
    if (input.parentTaskId !== undefined) payload.parent_task_id = input.parentTaskId;
    if (input.requestingDepartmentId !== undefined) payload.requesting_department_id = input.requestingDepartmentId;
    if (input.executingDepartmentId !== undefined) payload.executing_department_id = input.executingDepartmentId;
    if (input.responsibleSupervisorId !== undefined) payload.responsible_supervisor_id = input.responsibleSupervisorId;
    if (input.executionMode !== undefined) payload.execution_mode = input.executionMode;
    if (input.goalId !== undefined) payload.goal_id = input.goalId;
    if (input.plannedDate !== undefined) payload.planned_date = dateOnly(input.plannedDate, "تاريخ التخطيط");
    if (input.dueDate !== undefined) payload.due_date = dateOnly(input.dueDate, "تاريخ الاستحقاق");
    const plannedDate = payload.planned_date ?? original.row.planned_date;
    const dueDate = payload.due_date ?? original.row.due_date;
    if (dueDate < plannedDate) {
      throw new SupabaseValidationError("update-task", "تاريخ الاستحقاق يسبق تاريخ التخطيط.");
    }
    if (input.priority !== undefined) payload.priority = input.priority;
    if (input.status !== undefined) {
      payload.status = mapTaskStatusToDatabase(input.status, this.onHoldDatabaseValue);
      if (input.status !== "completed") payload.completed_at = null;
    }
    if (input.completedAt !== undefined) payload.completed_at = input.completedAt;
    if (input.timerEnabled !== undefined) payload.timer_enabled = input.timerEnabled;
    if (input.estimatedMinutes !== undefined) payload.estimated_minutes = input.estimatedMinutes;

    const nextAssignees = input.assigneeIds === undefined ? null : uniqueIds(input.assigneeIds);
    if (nextAssignees && nextAssignees.length === 0) {
      throw new SupabaseValidationError("update-task", "اختر مسؤولًا واحدًا على الأقل.");
    }
    let row = original.row;
    if (Object.keys(payload).length > 0) row = await this.updateTaskRow(id, payload);
    if (nextAssignees) {
      try {
        await this.replaceTaskAssignees(id, nextAssignees);
      } catch (error) {
        try {
          await this.rollbackTask(original);
        } catch (rollbackError) {
          throw new SupabaseAdapterError(
            "rollback-updated-task",
            "تعذر تحديث مسؤولي المهمة واستعادة الحالة السابقة تلقائيًا.",
            { cause: { assignmentError: error, rollbackError } },
          );
        }
        throw error;
      }
    }
    return mapTaskRow(row, nextAssignees ?? original.assigneeIds);
  }

  async deletePendingTask(input: DeletePendingTaskInput): Promise<void> {
    const normalized = normalizePendingTaskDeletionInput(input);
    const reasonError = getPendingTaskDeletionReasonError(normalized);
    if (reasonError) {
      throw new SupabaseValidationError("delete-pending-task", reasonError);
    }

    const response = await this.client.rpc("delete_pending_task", {
      p_task_id: normalized.taskId,
      p_delete_reason_code: normalized.reasonCode,
      p_delete_reason: normalized.reasonDetails ?? null,
    });
    if (response.error) throw pendingTaskDeletionError(response.error);
    if (!response.data) {
      throw new SupabaseNotFoundError("delete-pending-task", "المهمة");
    }
  }

  private async updateTaskLifecycle(id: string, payload: TaskUpdate): Promise<Task> {
    const original = await this.taskRecord(id);
    const row = await this.updateTaskRow(id, payload);
    return mapTaskRow(row, original.assigneeIds);
  }

  archiveTask(id: string): Promise<Task> {
    return this.updateTaskLifecycle(id, { archived_at: this.nowIso() });
  }

  restoreTask(id: string): Promise<Task> {
    return this.updateTaskLifecycle(id, { archived_at: null });
  }

  cancelTask(id: string): Promise<Task> {
    return this.updateTask(id, { status: "cancelled", completedAt: null });
  }

  setTaskStatus(id: string, status: TaskStatus): Promise<Task> {
    return this.updateTask(id, { status });
  }

  async setEmployeeTaskStatus(id: string, status: TaskStatus): Promise<Task> {
    const response = await this.client.rpc("employee_set_assigned_task_status", {
      p_task_id: id,
      p_status: mapTaskStatusToDatabase(status, this.onHoldDatabaseValue),
    });
    const row = requireData("employee-set-task-status", response)[0];
    if (!row) throw new SupabaseNotFoundError("employee-set-task-status", "المهمة");
    return mapTaskRow(row);
  }

  async startTaskTimer(taskId: string): Promise<TaskTimeEntry> {
    const response = await this.client.rpc("employee_start_task_timer", {
      p_task_id: taskId,
    });
    const row = requireData("employee-start-task-timer", response)[0];
    if (!row) throw new SupabaseNotFoundError("employee-start-task-timer", "سجل المؤقت");
    return mapTaskTimeEntryRow(row as TaskTimeEntryRow);
  }

  async pauseTaskTimer(taskId: string): Promise<TaskTimeEntry> {
    const response = await this.client.rpc("employee_pause_task_timer", {
      p_task_id: taskId,
    });
    const row = requireData("employee-pause-task-timer", response)[0];
    if (!row) throw new SupabaseNotFoundError("employee-pause-task-timer", "سجل المؤقت");
    return mapTaskTimeEntryRow(row as TaskTimeEntryRow);
  }

  async markTaskNotCompleted(taskId: string, reason: string): Promise<Task> {
    const response = await this.client.rpc("employee_mark_task_not_completed", {
      p_task_id: taskId,
      p_reason: reason.trim(),
    });
    const row = requireData("employee-mark-task-not-completed", response)[0];
    if (!row) throw new SupabaseNotFoundError("employee-mark-task-not-completed", "المهمة");
    return mapTaskRow(row);
  }

  async recordTaskFirstView(taskId: string): Promise<TaskActivityEvent> {
    const response = await this.client.rpc("record_task_first_view", {
      p_task_id: taskId,
    });
    const row = requireData("record-task-first-view", response)[0];
    if (!row) throw new SupabaseNotFoundError("record-task-first-view", "سجل فتح المهمة");
    return mapTaskActivityEventRow(row as TaskActivityEventRow);
  }

  async sendTaskReminder(
    taskId: string,
    message: string,
  ): Promise<TaskActivityEvent[]> {
    const response = await this.client.rpc("send_task_reminder", {
      p_task_id: taskId,
      p_message: message.trim(),
    });
    return requireData("send-task-reminder", response).map((row) =>
      mapTaskActivityEventRow(row as TaskActivityEventRow),
    );
  }

  async toggleTaskCompletion(id: string): Promise<Task> {
    const task = await this.getTask(id);
    return this.updateTask(id, {
      status: ["completed", "not_completed"].includes(task.status) ? "in_progress" : "completed",
      completedAt: ["completed", "not_completed"].includes(task.status) ? null : this.nowIso(),
    });
  }

  async getSettings(): Promise<SystemSettings> {
    const [response, approversResult] = await Promise.all([
      this.client
        .from("system_settings")
        .select("*")
        .eq("singleton", true)
        .limit(1)
        .maybeSingle(),
      this.client.from("goal_approvers").select("*").order("created_at"),
    ]);
    if (response.error) throw adapterError("get-settings", response.error);
    if (!response.data) throw new SupabaseNotFoundError("get-settings", "إعدادات النظام");
    const approvers = requireData("get-goal-approvers", approversResult);
    return mapSystemSettingsRow(response.data, approvers.map((row) => row.profile_id));
  }

  async getPublicBranding(): Promise<PublicBranding> {
    const response = await this.client.rpc("get_public_branding");
    const row = requireData("get-public-branding", response)[0];
    if (!row?.system_name?.trim() || !row.company_name?.trim()) {
      throw new SupabaseNotFoundError("get-public-branding", "هوية النظام");
    }
    return {
      systemName: row.system_name.trim(),
      companyName: row.company_name.trim(),
    };
  }

  async updateSettings(input: UpdateSystemSettingsInput): Promise<SystemSettings> {
    if (isGoalLimitOnlyUpdate(input)) {
      const response = await this.client.rpc("update_goal_limit_per_period", {
        p_goal_limit: input.goalLimitPerPeriod,
      });
      requireData("update-goal-limit", response);
      return this.getSettings();
    }
    const currentResult = await this.client
      .from("system_settings")
      .select("*")
      .eq("singleton", true)
      .limit(1)
      .maybeSingle();
    if (currentResult.error) throw adapterError("get-settings-for-update", currentResult.error);
    if (!currentResult.data) {
      throw new SupabaseNotFoundError("update-settings", "إعدادات النظام");
    }
    const currentApproversResult = await this.client
      .from("goal_approvers")
      .select("*")
      .order("created_at");
    const currentApprovers = requireData("get-goal-approvers-for-update", currentApproversResult);
    const current = mapSystemSettingsRow(
      currentResult.data,
      currentApprovers.map((row) => row.profile_id),
    );
    const payload: SystemSettingsUpdate = {};
    if (input.systemName !== undefined) payload.system_name = nonEmpty(input.systemName, "اسم النظام");
    if (input.companyName !== undefined) payload.company_name = nonEmpty(input.companyName, "اسم الشركة");
    if (input.timezone !== undefined) payload.timezone = nonEmpty(input.timezone, "المنطقة الزمنية");
    if (input.locale !== undefined) payload.locale = input.locale;
    if (input.weekStartsOn !== undefined) payload.week_starts_on = input.weekStartsOn;
    if (input.goalLimitPerPeriod !== undefined) payload.goal_limit_per_period = input.goalLimitPerPeriod;
    if (input.goalApprovalEnabled !== undefined) {
      payload.goal_approval_enabled = input.goalApprovalEnabled;
    }
    if (input.goalApproverMode !== undefined) {
      payload.goal_approver_mode = input.goalApproverMode;
    }
    if (input.supervisorAssigneeVisibility !== undefined) {
      payload.supervisor_assignee_visibility = input.supervisorAssigneeVisibility;
    }
    if (input.taskTimerEnabled !== undefined) payload.task_timer_enabled = input.taskTimerEnabled;
    if (input.crossDepartmentRoutingMode !== undefined) {
      payload.cross_department_routing_mode = input.crossDepartmentRoutingMode;
    }
    if (input.dateFormat !== undefined) payload.date_format = nonEmpty(input.dateFormat, "تنسيق التاريخ");
    if (input.slackEnabled !== undefined) payload.slack_enabled = input.slackEnabled;
    if (input.version !== undefined) payload.version = nonEmpty(input.version, "الإصدار");
    if (input.archive?.autoArchiveEnabled !== undefined) {
      payload.auto_archive_enabled = input.archive.autoArchiveEnabled;
    }
    if (input.archive?.archiveAfterDays !== undefined) {
      payload.archive_after_days = input.archive.archiveAfterDays;
    }
    if (input.slackNotifications) {
      const merged = { ...current.slackNotifications, ...input.slackNotifications };
      payload.slack_notification_events = {
        task_assigned: merged.assignment,
        due_morning: merged.dueMorning,
        task_completed: merged.completion,
        task_overdue: merged.overdue,
      } satisfies Json;
    }
    const approverIdsChanged = input.goalApproverIds !== undefined;
    if (Object.keys(payload).length === 0 && !approverIdsChanged) return current;

    let settingsRow = currentResult.data;
    if (Object.keys(payload).length > 0) {
      const response = await this.client
        .from("system_settings")
        .update(payload)
        .eq("id", current.id)
        .select("*")
        .maybeSingle();
      if (response.error) throw adapterError("update-settings", response.error);
      if (!response.data) throw new SupabaseNotFoundError("update-settings", "إعدادات النظام");
      settingsRow = response.data;
    }

    let goalApproverIds = current.goalApproverIds;
    if (approverIdsChanged) {
      goalApproverIds = uniqueIds(input.goalApproverIds ?? []);
      const deleteResult = await this.client.from("goal_approvers").delete().neq("id", "00000000-0000-0000-0000-000000000000");
      if (deleteResult.error) throw adapterError("replace-goal-approvers", deleteResult.error);
      if (goalApproverIds.length > 0) {
        const rows: GoalApproverInsert[] = goalApproverIds.map((profileId) => ({
          profile_id: profileId,
        }));
        const insertResult = await this.client.from("goal_approvers").insert(rows);
        if (insertResult.error) throw adapterError("replace-goal-approvers", insertResult.error);
      }
    }
    return mapSystemSettingsRow(settingsRow, goalApproverIds);
  }

  async refreshDerivedStatuses(): Promise<{ goals: number; tasks: number }> {
    // These RPCs intentionally mutate rows across departments and the database
    // permits them only for Super Admin/service-role callers. Other roles already
    // receive the same effective statuses from recalculateStoreMetrics, so do
    // not turn a normal snapshot refresh into a permission error for them.
    const profile = await this.getCurrentProfile();
    if (!profile || profile.role !== "super_admin") return { goals: 0, tasks: 0 };

    // Refresh tasks first because their lifecycle trigger may update linked
    // goals. Running both mutations concurrently could leave the final goal
    // count/status dependent on query timing.
    const tasksResult = await this.client.rpc("refresh_overdue_tasks");
    const goalsResult = await this.client.rpc("refresh_goal_statuses");
    return {
      goals: requireData("refresh-goal-statuses", goalsResult),
      tasks: requireData("refresh-overdue-tasks", tasksResult),
    };
  }

  async startSupportAccess(reason: string, durationMinutes = 60): Promise<SupportAccessSession> {
    const response = await this.client.rpc("start_support_access", {
      p_reason: reason,
      p_duration_minutes: durationMinutes,
    });
    const rows = requireData("start-support-access", response);
    const row = rows[0];
    if (!row) throw new SupabaseAdapterError("start-support-access", "تعذر إنشاء جلسة الدعم.");
    return mapSupportAccessSession(row);
  }

  async endSupportAccess(): Promise<SupportAccessSession> {
    const response = await this.client.rpc("end_support_access");
    const rows = requireData("end-support-access", response);
    const row = rows[0];
    if (!row) throw new SupabaseAdapterError("end-support-access", "لا توجد جلسة دعم نشطة.");
    return mapSupportAccessSession(row);
  }
}

export function createSupabaseDataAdapter(
  client: MirsadSupabaseClient,
  options?: SupabaseAdapterOptions,
): SupabaseDataAdapter {
  return new SupabaseDataAdapter(client, options);
}
