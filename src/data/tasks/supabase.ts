import type { PostgrestError, SupabaseClient } from "@supabase/supabase-js";

import { getWeekDayFromDate } from "@/lib/calculations";
import { canReviewTaskApproval, canReviewTaskRouting } from "@/lib/permissions";
import {
  SupabaseAdapterError,
  SupabaseNotFoundError,
} from "@/data/supabase/adapter";
import type {
  Database,
  GoalRow,
  TaskAssigneeRow,
  TaskRow,
  TaskStatusRow,
} from "@/data/supabase/database";
import {
  mapDatabaseTaskStatus,
  mapTaskRow,
} from "@/data/supabase/mappers";

import {
  createTaskListPage,
  createTaskReadPage,
  normalizeTaskReadPage,
  type GoalTaskPage,
  type GoalTaskPageQuery,
  type TaskApprovalQueuePage,
  type TaskApprovalQueueQuery,
  type TaskChildrenPage,
  type TaskChildrenBatchQuery,
  type TaskChildrenQuery,
  type TaskDetailCore,
  type TaskListItem,
  type TaskListPage,
  type TaskListQuery,
  type TaskListSortField,
  type TaskReadPage,
  type TaskReadPageQuery,
  type TaskReadRepository,
  type TaskRoutingQueuePage,
  type TaskRoutingQueueQuery,
} from "./contracts";
import { supervisorPages, SUPERVISOR_PAGE_SIZE } from "../supabase/supervisor-dashboard-work";
import { resolveTaskPeriodRange } from "./filters";

type MirsadSupabaseClient = SupabaseClient<Database>;

type TaskListRow = Pick<
  TaskRow,
  | "id"
  | "title"
  | "department_id"
  | "parent_task_id"
  | "requesting_department_id"
  | "executing_department_id"
  | "responsible_supervisor_id"
  | "requested_executing_department_id"
  | "routing_status"
  | "routing_submitted_at"
  | "execution_mode"
  | "progress"
  | "detail_task_count"
  | "completed_detail_task_count"
  | "goal_id"
  | "planned_date"
  | "due_date"
  | "priority"
  | "status"
  | "approval_status"
  | "submitted_at"
  | "completed_at"
  | "completion_delay_days"
  | "archived_at"
  | "deleted_at"
  | "created_by"
  | "created_at"
  | "updated_at"
>;

const TASK_LIST_COLUMNS = [
  "id",
  "title",
  "department_id",
  "parent_task_id",
  "requesting_department_id",
  "executing_department_id",
  "responsible_supervisor_id",
  "requested_executing_department_id",
  "routing_status",
  "routing_submitted_at",
  "execution_mode",
  "progress",
  "detail_task_count",
  "completed_detail_task_count",
  "goal_id",
  "planned_date",
  "due_date",
  "priority",
  "status",
  "approval_status",
  "submitted_at",
  "completed_at",
  "completion_delay_days",
  "archived_at",
  "deleted_at",
  "created_by",
  "created_at",
  "updated_at",
].join(",");

const TASK_ASSIGNEE_FILTER_RELATION =
  "matching_assignees:task_assignees!inner(profile_id)";

const TASK_DETAIL_COLUMNS = [
  "id",
  "title",
  "notes",
  "department_id",
  "parent_task_id",
  "requesting_department_id",
  "executing_department_id",
  "responsible_supervisor_id",
  "requested_executing_department_id",
  "routing_status",
  "routing_submitted_at",
  "routing_reviewed_at",
  "routing_reviewed_by",
  "routing_note",
  "execution_mode",
  "progress",
  "detail_task_count",
  "completed_detail_task_count",
  "goal_id",
  "planned_date",
  "due_date",
  "priority",
  "status",
  "approval_status",
  "submitted_at",
  "reviewed_at",
  "reviewed_by",
  "approval_note",
  "completed_at",
  "timer_enabled",
  "estimated_minutes",
  "completion_delay_days",
  "archived_at",
  "deleted_at",
  "created_by",
  "created_at",
  "updated_at",
].join(",");

const SORT_COLUMNS: Record<TaskListSortField, keyof TaskRow> = {
  title: "title",
  plannedDate: "planned_date",
  dueDate: "due_date",
  departmentId: "department_id",
  priority: "priority",
  status: "status",
  submittedAt: "submitted_at",
  createdAt: "created_at",
  updatedAt: "updated_at",
};

export interface TaskReadMetric {
  operation:
    | "task-list-page"
    | "task-list-assignees"
    | "task-list-goals"
    | "task-list-ready"
    | "task-detail-task"
    | "task-detail-assignees"
    | "task-detail-ready";
  durationMs: number;
  rowCount: number;
  probeRowCount?: number;
  success: boolean;
  hasNextPage?: boolean;
  errorCode?: string;
  page?: number;
  pageSize?: number;
}

export interface SupabaseTaskReadRepositoryOptions {
  paginateListAssignees?: boolean;
  onMetric?: (metric: TaskReadMetric) => void;
}

function elapsedMs(startedAt: number): number {
  return Math.max(0, Date.now() - startedAt);
}

function readError(operation: string, error: PostgrestError): SupabaseAdapterError {
  const message = error.code === "42501"
    ? "ليس لديك صلاحية لقراءة هذه البيانات."
    : error.code === "PGRST116"
      ? "السجل غير موجود أو غير متاح."
      : "تعذر تحميل بيانات المهام.";
  return new SupabaseAdapterError(operation, message, {
    code: error.code,
    details: error.details,
    hint: error.hint,
    cause: error,
  });
}

function requireRows<T>(
  operation: string,
  result: { data: T[] | null; error: PostgrestError | null },
): T[] {
  if (result.error) throw readError(operation, result.error);
  return result.data ?? [];
}

function safeFilterId(value: string): string {
  const normalized = value.trim();
  if (!/^[A-Za-z0-9_-]+$/.test(normalized)) {
    throw new SupabaseAdapterError(
      "task-read-filter",
      "قيمة فلتر المهام غير صالحة.",
      { code: "VALIDATION_ERROR" },
    );
  }
  return normalized;
}

function databaseStatuses(statuses: readonly TaskListItem["status"][]): TaskStatusRow[] {
  return [
    ...new Set(
      statuses.flatMap((status) =>
        status === "on_hold" ? (["on_hold", "paused"] as const) : [status],
      ),
    ),
  ];
}

function mapTaskListRow(
  row: TaskListRow,
  assigneeIds: readonly string[] = [],
  goalTitle: string | null = null,
): TaskListItem {
  return {
    id: row.id,
    title: row.title,
    day: getWeekDayFromDate(row.planned_date),
    plannedDate: row.planned_date,
    dueDate: row.due_date,
    departmentId: row.department_id,
    parentTaskId: row.parent_task_id,
    requestingDepartmentId: row.requesting_department_id ?? row.department_id,
    executingDepartmentId: row.executing_department_id ?? row.department_id,
    responsibleSupervisorId: row.responsible_supervisor_id,
    requestedExecutingDepartmentId: row.requested_executing_department_id,
    routingStatus: row.routing_status ?? "not_required",
    routingSubmittedAt: row.routing_submitted_at,
    executionMode: row.execution_mode ?? "employee",
    progress: row.progress ?? (row.status === "completed" ? 100 : 0),
    detailTaskCount: row.detail_task_count ?? 0,
    completedDetailTaskCount: row.completed_detail_task_count ?? 0,
    goalId: row.goal_id,
    goalTitle,
    assigneeIds: [...new Set(assigneeIds)],
    priority: row.priority,
    status: mapDatabaseTaskStatus(row.status),
    approvalStatus: row.approval_status ?? "approved",
    submittedAt: row.submitted_at ?? row.created_at,
    completedAt: row.completed_at,
    delayDays: row.completion_delay_days,
    archivedAt: row.archived_at,
    deletedAt: row.deleted_at,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function emptyPage<T>(query: TaskReadPageQuery): TaskReadPage<T> {
  return createTaskReadPage([], 0, query);
}

function assigneesByTask(
  rows: readonly Pick<TaskAssigneeRow, "task_id" | "profile_id">[],
): Map<string, string[]> {
  const result = new Map<string, string[]>();
  for (const row of rows) {
    const values = result.get(row.task_id) ?? [];
    values.push(row.profile_id);
    result.set(row.task_id, values);
  }
  return result;
}

function escapeIlike(value: string): string {
  return value.replace(/[\\%_]/g, (character) => `\\${character}`);
}

export class SupabaseTaskReadRepository implements TaskReadRepository {
  constructor(
    private readonly client: MirsadSupabaseClient,
    private readonly options: SupabaseTaskReadRepositoryOptions = {},
  ) {}

  private emitMetric(metric: TaskReadMetric): void {
    this.options.onMetric?.(metric);
  }

  private async loadAssignees(taskIds: readonly string[], paginate = false): Promise<Map<string, string[]>> {
    const ids = [...new Set(taskIds)];
    if (ids.length === 0) return new Map();
    const startedAt = Date.now();
    try {
      const operation = "load-targeted-task-assignees";
      const rows = paginate
        ? await supervisorPages(operation, options => this.client.from("task_assignees")
            .select("id,task_id,profile_id", options).in("task_id", ids)
            .order("id").limit(SUPERVISOR_PAGE_SIZE), requireRows)
        : requireRows(operation, await this.client.from("task_assignees")
            .select("task_id,profile_id").in("task_id", ids));
      this.emitMetric({
        operation: "task-list-assignees",
        durationMs: elapsedMs(startedAt),
        rowCount: rows.length,
        success: true,
      });
      return assigneesByTask(rows);
    } catch (error) {
      this.emitMetric({
        operation: "task-list-assignees",
        durationMs: elapsedMs(startedAt),
        rowCount: 0,
        success: false,
        errorCode: error instanceof SupabaseAdapterError ? error.code : undefined,
      });
      throw error;
    }
  }

  private async loadGoalTitles(goalIds: readonly (string | null)[]): Promise<Map<string, string>> {
    const ids = [...new Set(goalIds.filter((id): id is string => Boolean(id)))];
    if (ids.length === 0) return new Map();
    const startedAt = Date.now();
    try {
      const result = await this.client
        .from("goals")
        .select("id,title")
        .in("id", ids);
      if (result.error) throw readError("load-targeted-task-goals", result.error);
      const rows = (result.data ?? []) as Pick<GoalRow, "id" | "title">[];
      this.emitMetric({
        operation: "task-list-goals",
        durationMs: elapsedMs(startedAt),
        rowCount: rows.length,
        success: true,
      });
      return new Map(rows.map((row) => [row.id, row.title]));
    } catch (error) {
      this.emitMetric({
        operation: "task-list-goals",
        durationMs: elapsedMs(startedAt),
        rowCount: 0,
        success: false,
        errorCode: error instanceof SupabaseAdapterError ? error.code : undefined,
      });
      // Goal titles are auxiliary. RLS denial or a transient Goal lookup
      // failure must not make an otherwise-readable Task page unavailable.
      return new Map();
    }
  }

  private async mapTaskListPage(
    rows: readonly TaskListRow[],
    hasNextPage: boolean,
    query: TaskReadPageQuery,
  ): Promise<TaskListPage> {
    const [assignees, goalTitles] = await Promise.all([
      this.loadAssignees(rows.map((row) => row.id), this.options.paginateListAssignees),
      this.loadGoalTitles(rows.map((row) => row.goal_id)),
    ]);
    return createTaskListPage(
      rows.map((row) => mapTaskListRow(
        row,
        assignees.get(row.id) ?? [],
        row.goal_id ? goalTitles.get(row.goal_id) ?? null : null,
      )),
      hasNextPage,
      query,
    );
  }

  private async mapCountedListPage(
    rows: readonly TaskListRow[],
    total: number,
    query: TaskReadPageQuery,
  ): Promise<TaskReadPage<TaskListItem>> {
    const assignees = await this.loadAssignees(rows.map((row) => row.id));
    return createTaskReadPage(
      rows.map((row) => mapTaskListRow(row, assignees.get(row.id) ?? [])),
      total,
      query,
    );
  }

  async listTasks(query: TaskListQuery): Promise<TaskListPage> {
    const listStartedAt = Date.now();
    const { page, pageSize, from, to } = normalizeTaskReadPage(query);
    const assigneeId = query.assigneeId
      ? safeFilterId(query.assigneeId)
      : null;
    const columns = assigneeId
      ? `${TASK_LIST_COLUMNS},${TASK_ASSIGNEE_FILTER_RELATION}`
      : TASK_LIST_COLUMNS;

    let request = this.client
      .from("tasks")
      .select(columns)
      .is("deleted_at", null)
      .is("archived_at", null);

    if (assigneeId) {
      request = request.eq("matching_assignees.profile_id", assigneeId);
    }
    if (query.search?.trim()) {
      request = request.ilike("title", `%${escapeIlike(query.search.trim())}%`);
    }
    if (query.statuses?.length) {
      request = request.in("status", databaseStatuses(query.statuses));
    }
    if (query.approvalStatuses?.length) {
      request = request.in("approval_status", [...query.approvalStatuses]);
    }
    if (query.priorities?.length) request = request.in("priority", [...query.priorities]);
    if (query.departmentId) {
      const departmentId = safeFilterId(query.departmentId);
      request = request.or(
        `department_id.eq.${departmentId},requesting_department_id.eq.${departmentId},executing_department_id.eq.${departmentId}`,
      );
    }

    const range = resolveTaskPeriodRange(query.period);
    if (range.from) request = request.gte("planned_date", range.from);
    if (range.to) request = request.lte("planned_date", range.to);
    if (query.scope === "active") request = request.neq("status", "cancelled");
    if (query.timing === "on_time") {
      request = request.eq("status", "completed").eq("completion_delay_days", 0);
    }
    if (query.timing === "late") {
      request = request.eq("status", "completed").gt("completion_delay_days", 0);
    }
    request = this.applyCollaborationFilter(request, query);

    const sortColumn = SORT_COLUMNS[query.sortField ?? "createdAt"];
    const ascending = (query.sortDirection ?? "asc") === "asc";
    const pageStartedAt = Date.now();
    let pageRequestCompleted = false;
    try {
      const result = await request
        .order(sortColumn, { ascending })
        .order("id", { ascending })
        .range(from, to + 1);
      if (result.error) throw readError("load-task-list-page", result.error);
      const rows = (result.data ?? []) as unknown as TaskListRow[];
      const pageRows = rows.slice(0, pageSize);
      const hasNextPage = rows.length > pageSize;
      this.emitMetric({
        operation: "task-list-page",
        durationMs: elapsedMs(pageStartedAt),
        rowCount: pageRows.length,
        probeRowCount: rows.length,
        success: true,
        hasNextPage,
        page,
        pageSize,
      });
      pageRequestCompleted = true;
      const taskPage = await this.mapTaskListPage(pageRows, hasNextPage, query);
      this.emitMetric({
        operation: "task-list-ready",
        durationMs: elapsedMs(listStartedAt),
        rowCount: taskPage.items.length,
        success: true,
        hasNextPage: taskPage.hasNextPage,
        page: taskPage.page,
        pageSize: taskPage.pageSize,
      });
      return taskPage;
    } catch (error) {
      if (!pageRequestCompleted) {
        this.emitMetric({
          operation: "task-list-page",
          durationMs: elapsedMs(pageStartedAt),
          rowCount: 0,
          success: false,
          errorCode: error instanceof SupabaseAdapterError ? error.code : undefined,
          page,
          pageSize,
        });
      }
      this.emitMetric({
        operation: "task-list-ready",
        durationMs: elapsedMs(listStartedAt),
        rowCount: 0,
        success: false,
        errorCode: error instanceof SupabaseAdapterError ? error.code : undefined,
        page,
        pageSize,
      });
      throw error;
    }
  }

  private applyCollaborationFilter<Builder>(
    request: Builder,
    query: TaskListQuery,
  ): Builder {
    type FilterBuilder = Builder & {
      eq(column: string, value: unknown): Builder;
      neq(column: string, value: unknown): Builder;
      is(column: string, value: null): Builder;
      in(column: string, values: readonly string[]): Builder;
      not(column: string, operator: string, value: string): Builder;
    };
    const filterBuilder = (value: Builder) => value as FilterBuilder;
    const filter = query.collaboration ?? "all";
    if (filter === "all") return request;
    if (filter === "internal") {
      return filterBuilder(request).eq("is_shared", false);
    }
    if (filter === "shared") {
      return filterBuilder(request).eq("is_shared", true);
    }

    const departmentIds = [...new Set(query.collaborationDepartmentIds ?? [])].map(safeFilterId);
    if (departmentIds.length === 0) return filterBuilder(request).in("id", []);
    const encodedIds = `(${departmentIds.join(",")})`;
    if (filter === "requested") {
      const primaryTasks = filterBuilder(request).is("parent_task_id", null);
      return filterBuilder(primaryTasks).in("requesting_department_id", departmentIds);
    }
    if (filter === "executed") {
      const primaryTasks = filterBuilder(request).is("parent_task_id", null);
      return filterBuilder(primaryTasks).in("executing_department_id", departmentIds);
    }
    if (filter === "incoming") {
      const sharedTasks = filterBuilder(request).eq("is_shared", true);
      const executedByDepartments = filterBuilder(sharedTasks).in(
        "executing_department_id",
        departmentIds,
      );
      return filterBuilder(executedByDepartments).not(
        "requesting_department_id",
        "in",
        encodedIds,
      );
    }
    const sharedTasks = filterBuilder(request).eq("is_shared", true);
    const requestedByDepartments = filterBuilder(sharedTasks).in(
      "requesting_department_id",
      departmentIds,
    );
    return filterBuilder(requestedByDepartments).not(
      "executing_department_id",
      "in",
      encodedIds,
    );
  }

  async getTaskDetailCore(taskId: string): Promise<TaskDetailCore> {
    const safeTaskId = safeFilterId(taskId);
    const startedAt = Date.now();
    const loadTask = async () => {
      const operationStartedAt = Date.now();
      const result = await this.client
        .from("tasks")
        .select(TASK_DETAIL_COLUMNS)
        .eq("id", safeTaskId)
        .is("deleted_at", null)
        .maybeSingle();
      this.emitMetric({
        operation: "task-detail-task",
        durationMs: elapsedMs(operationStartedAt),
        rowCount: result.data ? 1 : 0,
        success: !result.error,
        ...(result.error?.code ? { errorCode: result.error.code } : {}),
      });
      return result;
    };
    const loadAssignees = async () => {
      const operationStartedAt = Date.now();
      const result = await this.client
        .from("task_assignees")
        .select("task_id,profile_id")
        .eq("task_id", safeTaskId);
      this.emitMetric({
        operation: "task-detail-assignees",
        durationMs: elapsedMs(operationStartedAt),
        rowCount: result.data?.length ?? 0,
        success: !result.error,
        ...(result.error?.code ? { errorCode: result.error.code } : {}),
      });
      return result;
    };
    const [taskResult, assigneeResult] = await Promise.all([
      loadTask(),
      loadAssignees(),
    ]);
    if (taskResult.error) throw readError("load-task-detail-core", taskResult.error);
    if (!taskResult.data) throw new SupabaseNotFoundError("load-task-detail-core", "المهمة");
    const assignees = requireRows("load-task-detail-assignees", assigneeResult);
    const detail = {
      task: mapTaskRow(
        taskResult.data as unknown as TaskRow,
        assignees.map((row) => row.profile_id),
      ),
    };
    this.emitMetric({
      operation: "task-detail-ready",
      durationMs: elapsedMs(startedAt),
      rowCount: 1 + assignees.length,
      success: true,
    });
    return detail;
  }

  async listTaskChildren(query: TaskChildrenQuery): Promise<TaskChildrenPage> {
    const { from, to } = normalizeTaskReadPage(query);
    let request = this.client
      .from("tasks")
      .select(TASK_LIST_COLUMNS, { count: "exact" })
      .eq("parent_task_id", query.parentTaskId)
      .is("deleted_at", null)
      .is("archived_at", null);
    if (query.statuses?.length) request = request.in("status", databaseStatuses(query.statuses));
    const ascending = (query.sortDirection ?? "asc") === "asc";
    const result = await request
      .order(SORT_COLUMNS[query.sortField ?? "createdAt"], { ascending })
      .order("id", { ascending })
      .range(from, to);
    if (result.error) throw readError("load-task-children", result.error);
    return this.mapCountedListPage(
      (result.data ?? []) as unknown as TaskListRow[],
      result.count ?? 0,
      query,
    );
  }

  async listTaskChildrenBatch(query: TaskChildrenBatchQuery): Promise<TaskListItem[]> {
    const parentTaskIds = [...new Set(query.parentTaskIds)].slice(0, 100);
    if (parentTaskIds.length === 0) return [];
    const limit = Math.min(500, Math.max(1, query.limit ?? 500));
    let request = this.client
      .from("tasks")
      .select(TASK_LIST_COLUMNS)
      .in("parent_task_id", parentTaskIds)
      .is("deleted_at", null)
      .is("archived_at", null)
      .neq("status", "cancelled");
    if (query.statuses?.length) request = request.in("status", databaseStatuses(query.statuses));
    const ascending = (query.sortDirection ?? "asc") === "asc";
    const result = await request
      .order(SORT_COLUMNS[query.sortField ?? "createdAt"], { ascending })
      .order("id", { ascending })
      .limit(limit);
    if (result.error) throw readError("load-task-children-batch", result.error);
    const rows = (result.data ?? []) as unknown as TaskListRow[];
    return rows.map((row) => mapTaskListRow(row));
  }

  async listGoalTasks(query: GoalTaskPageQuery): Promise<GoalTaskPage> {
    const { pageSize, from } = normalizeTaskReadPage(query);
    let request = this.client
      .from("tasks")
      .select(TASK_LIST_COLUMNS)
      .eq("goal_id", query.goalId)
      .is("deleted_at", null)
      .is("archived_at", null)
      .neq("status", "cancelled");
    if (query.statuses?.length) request = request.in("status", databaseStatuses(query.statuses));
    const ascending = (query.sortDirection ?? "asc") === "asc";
    const result = await request
      .order(SORT_COLUMNS[query.sortField ?? "createdAt"], { ascending })
      .order("id", { ascending })
      .range(from, from + pageSize);
    if (result.error) throw readError("load-goal-task-page", result.error);
    const rows = (result.data ?? []) as unknown as TaskListRow[];
    const visibleRows = rows.slice(0, pageSize);
    return createTaskListPage(
      visibleRows.map((row) => mapTaskListRow(row)),
      rows.length > pageSize,
      query,
    );
  }

  async listTaskApprovals(query: TaskApprovalQueueQuery): Promise<TaskApprovalQueuePage> {
    const reviewer = query.reviewer;
    if (!reviewer.isActive) return emptyPage(query);

    const unrestricted = reviewer.role === "super_admin" && reviewer.supportAccessActive;
    const departmentIds = reviewer.role === "department_supervisor"
      ? reviewer.departmentIds
      : [];
    if (!unrestricted && departmentIds.length === 0) return emptyPage(query);
    if (query.departmentId && !unrestricted && !departmentIds.includes(query.departmentId)) {
      return emptyPage(query);
    }

    const { from, to } = normalizeTaskReadPage(query);
    let request = this.client
      .from("tasks")
      .select(TASK_DETAIL_COLUMNS, { count: "exact" })
      .eq("approval_status", "pending")
      .is("deleted_at", null);
    if (query.departmentId) request = request.eq("department_id", query.departmentId);
    else if (!unrestricted) request = request.in("department_id", departmentIds);
    const result = await request
      .order("submitted_at", { ascending: false, nullsFirst: false })
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, to);
    if (result.error) throw readError("load-task-approval-queue", result.error);
    return this.mapFullTaskPage(
      (result.data ?? []) as unknown as TaskRow[],
      result.count ?? 0,
      query,
      (task) => canReviewTaskApproval(reviewer, task),
    );
  }

  async listTaskRouting(query: TaskRoutingQueueQuery): Promise<TaskRoutingQueuePage> {
    const reviewer = query.reviewer;
    if (!reviewer.isActive || ![
      "management",
      "super_admin",
    ].includes(reviewer.role)) {
      return emptyPage(query);
    }
    if (reviewer.role === "super_admin" && !reviewer.supportAccessActive) {
      return emptyPage(query);
    }

    const { from, to } = normalizeTaskReadPage(query);
    const result = await this.client
      .from("tasks")
      .select(TASK_DETAIL_COLUMNS, { count: "exact" })
      .eq("routing_status", "pending_management")
      .is("deleted_at", null)
      .order("routing_submitted_at", { ascending: false, nullsFirst: false })
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, to);
    if (result.error) throw readError("load-task-routing-queue", result.error);
    return this.mapFullTaskPage(
      (result.data ?? []) as unknown as TaskRow[],
      result.count ?? 0,
      query,
      (task) => canReviewTaskRouting(reviewer, task),
    );
  }

  private async mapFullTaskPage(
    rows: readonly TaskRow[],
    total: number,
    query: TaskReadPageQuery,
    isEligible: (task: ReturnType<typeof mapTaskRow>) => boolean,
  ): Promise<TaskReadPage<ReturnType<typeof mapTaskRow>>> {
    const assignees = await this.loadAssignees(rows.map((row) => row.id));
    const tasks = rows
      .map((row) => mapTaskRow(row, assignees.get(row.id) ?? []))
      .filter(isEligible);
    return createTaskReadPage(tasks, total, query);
  }
}

export function createSupabaseTaskReadRepository(
  client: MirsadSupabaseClient,
  options?: SupabaseTaskReadRepositoryOptions,
): SupabaseTaskReadRepository {
  return new SupabaseTaskReadRepository(client, options);
}
