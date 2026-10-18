import type {
  Task,
  TaskApprovalStatus,
  TaskPriority,
  TaskStatus,
  User,
} from "@/types";
import type { TaskCollaborationFilter } from "@/lib/task-collaboration";

export const DEFAULT_TASK_PAGE_SIZE = 10;
export const MAX_TASK_PAGE_SIZE = 100;

export type TaskReadSortDirection = "asc" | "desc";

export type TaskListSortField =
  | "title"
  | "plannedDate"
  | "dueDate"
  | "departmentId"
  | "priority"
  | "status"
  | "submittedAt"
  | "createdAt"
  | "updatedAt";

export type TaskListTimingFilter = "all" | "on_time" | "late";
export type TaskListScope = "all" | "active";

export interface TaskReadPageQuery {
  page?: number;
  pageSize?: number;
}

export interface TaskPeriodFilter {
  year?: number;
  quarter?: 1 | 2 | 3 | 4;
  month?: number;
  week?: number;
  dateFrom?: string;
  dateTo?: string;
}

export interface TaskListQuery extends TaskReadPageQuery {
  search?: string;
  statuses?: readonly TaskStatus[];
  approvalStatuses?: readonly TaskApprovalStatus[];
  priorities?: readonly TaskPriority[];
  departmentId?: string;
  assigneeId?: string;
  period?: TaskPeriodFilter;
  timing?: TaskListTimingFilter;
  scope?: TaskListScope;
  collaboration?: TaskCollaborationFilter;
  collaborationDepartmentIds?: readonly string[];
  sortField?: TaskListSortField;
  sortDirection?: TaskReadSortDirection;
}

export type TaskListItem = Pick<
  Task,
  | "id"
  | "title"
  | "day"
  | "plannedDate"
  | "dueDate"
  | "departmentId"
  | "parentTaskId"
  | "requestingDepartmentId"
  | "executingDepartmentId"
  | "responsibleSupervisorId"
  | "requestedExecutingDepartmentId"
  | "routingStatus"
  | "routingSubmittedAt"
  | "executionMode"
  | "progress"
  | "detailTaskCount"
  | "completedDetailTaskCount"
  | "goalId"
  | "assigneeIds"
  | "priority"
  | "status"
  | "approvalStatus"
  | "submittedAt"
  | "completedAt"
  | "delayDays"
  | "archivedAt"
  | "deletedAt"
  | "createdBy"
  | "createdAt"
  | "updatedAt"
> & {
  /**
   * Enriched only for the displayed targeted list page. Null means the Goal
   * is unavailable under the current RLS scope (or the auxiliary lookup
   * failed); it never implies that a non-null goalId is a standalone task.
   */
  goalTitle?: string | null;
};

export interface TaskReadPage<T> {
  items: T[];
  page: number;
  pageSize: number;
  pageCount: number;
  total: number;
}

export interface TaskListPage {
  items: TaskListItem[];
  page: number;
  pageSize: number;
  hasPreviousPage: boolean;
  hasNextPage: boolean;
}

export interface TaskDetailCore {
  task: Task;
}

export interface TaskChildrenQuery extends TaskReadPageQuery {
  parentTaskId: string;
  statuses?: readonly TaskStatus[];
  sortField?: TaskListSortField;
  sortDirection?: TaskReadSortDirection;
}

export type TaskChildrenPage = TaskReadPage<TaskListItem>;

export interface TaskChildrenBatchQuery {
  parentTaskIds: readonly string[];
  statuses?: readonly TaskStatus[];
  limit?: number;
  sortField?: TaskListSortField;
  sortDirection?: TaskReadSortDirection;
}

export interface GoalTaskPageQuery extends TaskReadPageQuery {
  goalId: string;
  statuses?: readonly TaskStatus[];
  sortField?: TaskListSortField;
  sortDirection?: TaskReadSortDirection;
}

export type GoalTaskPage = TaskListPage;

export interface TaskApprovalQueueQuery extends TaskReadPageQuery {
  reviewer: User;
  departmentId?: string;
}

export type TaskApprovalQueuePage = TaskReadPage<Task>;

export interface TaskRoutingQueueQuery extends TaskReadPageQuery {
  reviewer: User;
}

export type TaskRoutingQueuePage = TaskReadPage<Task>;

export interface TaskReadRepository {
  listTasks(query: TaskListQuery): Promise<TaskListPage>;
  getTaskDetailCore(taskId: string): Promise<TaskDetailCore>;
  listTaskChildren(query: TaskChildrenQuery): Promise<TaskChildrenPage>;
  listTaskChildrenBatch(query: TaskChildrenBatchQuery): Promise<TaskListItem[]>;
  listGoalTasks(query: GoalTaskPageQuery): Promise<GoalTaskPage>;
  listTaskApprovals(query: TaskApprovalQueueQuery): Promise<TaskApprovalQueuePage>;
  listTaskRouting(query: TaskRoutingQueueQuery): Promise<TaskRoutingQueuePage>;
}

export interface TaskReadIdentity {
  workspaceId?: string;
  userId: string;
  role: User["role"];
  supportAccessActive?: boolean;
  supportSessionId?: string | null;
}

export class TaskReadNotFoundError extends Error {
  constructor(entity = "المهمة") {
    super(`${entity} غير موجود أو لا تملك صلاحية الوصول إليه.`);
    this.name = "TaskReadNotFoundError";
  }
}

export function normalizeTaskReadPage(query: TaskReadPageQuery): {
  page: number;
  pageSize: number;
  from: number;
  to: number;
} {
  const requestedPage = Number.isFinite(query.page) ? Math.floor(query.page ?? 1) : 1;
  const requestedPageSize = Number.isFinite(query.pageSize)
    ? Math.floor(query.pageSize ?? DEFAULT_TASK_PAGE_SIZE)
    : DEFAULT_TASK_PAGE_SIZE;
  const page = Math.max(1, requestedPage);
  const pageSize = Math.min(MAX_TASK_PAGE_SIZE, Math.max(1, requestedPageSize));
  const from = (page - 1) * pageSize;
  return { page, pageSize, from, to: from + pageSize - 1 };
}

export function createTaskReadPage<T>(
  items: T[],
  total: number,
  query: TaskReadPageQuery,
): TaskReadPage<T> {
  const { page, pageSize } = normalizeTaskReadPage(query);
  return {
    items,
    page,
    pageSize,
    pageCount: total === 0 ? 0 : Math.ceil(total / pageSize),
    total,
  };
}

export function createTaskListPage(
  items: TaskListItem[],
  hasNextPage: boolean,
  query: TaskReadPageQuery,
): TaskListPage {
  const { page, pageSize } = normalizeTaskReadPage(query);
  return {
    items,
    page,
    pageSize,
    hasPreviousPage: page > 1,
    hasNextPage,
  };
}
