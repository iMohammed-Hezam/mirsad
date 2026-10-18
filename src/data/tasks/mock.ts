import { canReviewTaskApproval, canReviewTaskRouting } from "@/lib/permissions";
import type { Goal, Task } from "@/types";

import {
  createTaskListPage,
  createTaskReadPage,
  normalizeTaskReadPage,
  TaskReadNotFoundError,
  type GoalTaskPage,
  type GoalTaskPageQuery,
  type TaskApprovalQueuePage,
  type TaskApprovalQueueQuery,
  type TaskChildrenPage,
  type TaskChildrenBatchQuery,
  type TaskChildrenQuery,
  type TaskDetailCore,
  type TaskListPage,
  type TaskListItem,
  type TaskListQuery,
  type TaskReadRepository,
  type TaskRoutingQueuePage,
  type TaskRoutingQueueQuery,
} from "./contracts";
import {
  compareTaskListItems,
  matchesTaskListQuery,
  toTaskListItem,
} from "./filters";

export interface MockTaskReadRepositoryOptions {
  tasks: readonly Task[] | (() => readonly Task[]);
  goals?: readonly Pick<Goal, "id" | "title">[] | (() => readonly Pick<Goal, "id" | "title">[]);
  canReadTask?: (task: Task) => boolean;
}

function sourceTasks(source: MockTaskReadRepositoryOptions["tasks"]): readonly Task[] {
  return typeof source === "function" ? source() : source;
}

function sourceGoals(source: MockTaskReadRepositoryOptions["goals"]): readonly Pick<Goal, "id" | "title">[] {
  if (!source) return [];
  return typeof source === "function" ? source() : source;
}

function pageItems<T>(items: readonly T[], page: number, pageSize: number): T[] {
  const from = (page - 1) * pageSize;
  return items.slice(from, from + pageSize);
}

function probePageItems<T>(items: readonly T[], page: number, pageSize: number): T[] {
  const from = (page - 1) * pageSize;
  return items.slice(from, from + pageSize + 1);
}

export class MockTaskReadRepository implements TaskReadRepository {
  constructor(private readonly options: MockTaskReadRepositoryOptions) {}

  private readableTasks(): Task[] {
    const canRead = this.options.canReadTask ?? ((task: Task) => task.deletedAt === null);
    return sourceTasks(this.options.tasks).filter(canRead);
  }

  async listTasks(query: TaskListQuery): Promise<TaskListPage> {
    const { page, pageSize } = normalizeTaskReadPage(query);
    const goalTitles = new Map(sourceGoals(this.options.goals).map((goal) => [goal.id, goal.title]));
    const items = this.readableTasks()
      .filter((task) => matchesTaskListQuery(task, query))
      .map((task) => ({
        ...toTaskListItem(task),
        goalTitle: task.goalId ? goalTitles.get(task.goalId) ?? null : null,
      }))
      .sort((left, right) =>
        compareTaskListItems(
          left,
          right,
          query.sortField ?? "createdAt",
          query.sortDirection ?? "asc",
        ),
      );
    const probedItems = probePageItems(items, page, pageSize);
    return createTaskListPage(
      probedItems.slice(0, pageSize),
      probedItems.length > pageSize,
      query,
    );
  }

  async getTaskDetailCore(taskId: string): Promise<TaskDetailCore> {
    const task = this.readableTasks().find((item) => item.id === taskId);
    if (!task) throw new TaskReadNotFoundError();
    return { task: { ...task, assigneeIds: [...task.assigneeIds] } };
  }

  async listTaskChildren(query: TaskChildrenQuery): Promise<TaskChildrenPage> {
    const { page, pageSize } = normalizeTaskReadPage(query);
    const items = this.readableTasks()
      .filter(
        (task) =>
          task.archivedAt === null &&
          task.parentTaskId === query.parentTaskId &&
          (!query.statuses?.length || query.statuses.includes(task.status)),
      )
      .map(toTaskListItem)
      .sort((left, right) =>
        compareTaskListItems(
          left,
          right,
          query.sortField ?? "createdAt",
          query.sortDirection ?? "asc",
        ),
      );
    return createTaskReadPage(pageItems(items, page, pageSize), items.length, query);
  }

  async listTaskChildrenBatch(query: TaskChildrenBatchQuery): Promise<TaskListItem[]> {
    const parentTaskIds = new Set(query.parentTaskIds.slice(0, 100));
    const limit = Math.min(500, Math.max(1, query.limit ?? 500));
    return this.readableTasks()
      .filter(
        (task) =>
          task.archivedAt === null &&
          task.status !== "cancelled" &&
          Boolean(task.parentTaskId && parentTaskIds.has(task.parentTaskId)) &&
          (!query.statuses?.length || query.statuses.includes(task.status)),
      )
      .map((task) => ({ ...toTaskListItem(task), assigneeIds: [] }))
      .sort((left, right) =>
        compareTaskListItems(
          left,
          right,
          query.sortField ?? "createdAt",
          query.sortDirection ?? "asc",
        ),
      )
      .slice(0, limit);
  }

  async listGoalTasks(query: GoalTaskPageQuery): Promise<GoalTaskPage> {
    const { page, pageSize } = normalizeTaskReadPage(query);
    const items = this.readableTasks()
      .filter(
        (task) =>
          task.archivedAt === null &&
          task.status !== "cancelled" &&
          task.goalId === query.goalId &&
          (!query.statuses?.length || query.statuses.includes(task.status)),
      )
      .map((task) => ({ ...toTaskListItem(task), assigneeIds: [] }))
      .sort((left, right) =>
        compareTaskListItems(
          left,
          right,
          query.sortField ?? "createdAt",
          query.sortDirection ?? "asc",
        ),
      );
    const probedItems = probePageItems(items, page, pageSize);
    return createTaskListPage(
      probedItems.slice(0, pageSize),
      probedItems.length > pageSize,
      query,
    );
  }

  async listTaskApprovals(query: TaskApprovalQueueQuery): Promise<TaskApprovalQueuePage> {
    const { page, pageSize } = normalizeTaskReadPage(query);
    const items = this.readableTasks()
      .filter(
        (task) =>
          task.approvalStatus === "pending" &&
          canReviewTaskApproval(query.reviewer, task) &&
          (!query.departmentId || task.departmentId === query.departmentId),
      )
      .sort((left, right) => {
        const leftDate = left.submittedAt ?? left.createdAt;
        const rightDate = right.submittedAt ?? right.createdAt;
        return rightDate.localeCompare(leftDate) || right.id.localeCompare(left.id);
      })
      .map((task) => ({ ...task, assigneeIds: [...task.assigneeIds] }));
    return createTaskReadPage(pageItems(items, page, pageSize), items.length, query);
  }

  async listTaskRouting(query: TaskRoutingQueueQuery): Promise<TaskRoutingQueuePage> {
    const { page, pageSize } = normalizeTaskReadPage(query);
    const items = this.readableTasks()
      .filter((task) => canReviewTaskRouting(query.reviewer, task))
      .sort((left, right) => {
        const leftDate = left.routingSubmittedAt ?? left.createdAt;
        const rightDate = right.routingSubmittedAt ?? right.createdAt;
        return rightDate.localeCompare(leftDate) || right.id.localeCompare(left.id);
      })
      .map((task) => ({ ...task, assigneeIds: [...task.assigneeIds] }));
    return createTaskReadPage(pageItems(items, page, pageSize), items.length, query);
  }
}

export function createMockTaskReadRepository(
  options: MockTaskReadRepositoryOptions,
): MockTaskReadRepository {
  return new MockTaskReadRepository(options);
}
