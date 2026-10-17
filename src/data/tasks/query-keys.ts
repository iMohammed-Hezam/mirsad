import {
  normalizeTaskReadPage,
  type GoalTaskPageQuery,
  type TaskApprovalQueueQuery,
  type TaskChildrenQuery,
  type TaskListQuery,
  type TaskReadIdentity,
  type TaskRoutingQueueQuery,
} from "./contracts";

export type TaskReadQueryKind =
  | "task-list"
  | "task-detail"
  | "task-children"
  | "task-detail-goal"
  | "task-detail-execution"
  | "task-detail-reports"
  | "task-detail-approval"
  | "task-detail-routing"
  | "task-detail-conversation"
  | "goal-tasks"
  | "approval-queue"
  | "routing-queue";

function stableValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(stableValue).sort((left, right) =>
      JSON.stringify(left).localeCompare(JSON.stringify(right)),
    );
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([, item]) => item !== undefined)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, item]) => [key, stableValue(item)]),
    );
  }
  return value;
}

function serialize(value: unknown): string {
  return JSON.stringify(stableValue(value));
}

export function taskReadIdentityKey(identity: TaskReadIdentity): string {
  return serialize({
    workspaceId: identity.workspaceId ?? "default",
    userId: identity.userId,
    role: identity.role,
    supportAccessActive: identity.supportAccessActive ?? false,
    supportSessionId: identity.supportSessionId ?? null,
  });
}

export function taskReadQueryKey(
  identity: TaskReadIdentity,
  kind: TaskReadQueryKind,
  input: unknown,
): string {
  return `task-read:${taskReadIdentityKey(identity)}:${kind}:${serialize(input)}`;
}

function reviewerKey(query: TaskApprovalQueueQuery | TaskRoutingQueueQuery) {
  const { page, pageSize } = normalizeTaskReadPage(query);
  return {
    page,
    pageSize,
    departmentId: "departmentId" in query ? query.departmentId : undefined,
    reviewer: {
      id: query.reviewer.id,
      role: query.reviewer.role,
      departmentIds: query.reviewer.departmentIds,
      isActive: query.reviewer.isActive,
      supportAccessActive: query.reviewer.supportAccessActive ?? false,
    },
  };
}

function normalizedListQuery(query: TaskListQuery) {
  const { page, pageSize } = normalizeTaskReadPage(query);
  return {
    ...query,
    page,
    pageSize,
    search: query.search?.trim() || undefined,
    statuses: query.statuses?.length ? query.statuses : undefined,
    approvalStatuses: query.approvalStatuses?.length
      ? query.approvalStatuses
      : undefined,
    priorities: query.priorities?.length ? query.priorities : undefined,
    timing: query.timing ?? "all",
    scope: query.scope ?? "all",
    collaboration: query.collaboration ?? "all",
    collaborationDepartmentIds: query.collaborationDepartmentIds?.length
      ? query.collaborationDepartmentIds
      : undefined,
    sortField: query.sortField ?? "createdAt",
    sortDirection: query.sortDirection ?? "asc",
  };
}

function normalizedRelatedQuery(query: TaskChildrenQuery | GoalTaskPageQuery) {
  const { page, pageSize } = normalizeTaskReadPage(query);
  return {
    ...query,
    page,
    pageSize,
    statuses: query.statuses?.length ? query.statuses : undefined,
    sortField: query.sortField ?? "createdAt",
    sortDirection: query.sortDirection ?? "asc",
  };
}

export const taskReadQueryKeys = {
  list: (identity: TaskReadIdentity, query: TaskListQuery) =>
    taskReadQueryKey(identity, "task-list", normalizedListQuery(query)),
  detail: (identity: TaskReadIdentity, taskId: string) =>
    taskReadQueryKey(identity, "task-detail", { taskId }),
  children: (identity: TaskReadIdentity, query: TaskChildrenQuery) =>
    taskReadQueryKey(identity, "task-children", normalizedRelatedQuery(query)),
  goalTasks: (identity: TaskReadIdentity, query: GoalTaskPageQuery) =>
    taskReadQueryKey(identity, "goal-tasks", normalizedRelatedQuery(query)),
  approvals: (identity: TaskReadIdentity, query: TaskApprovalQueueQuery) =>
    taskReadQueryKey(identity, "approval-queue", reviewerKey(query)),
  routing: (identity: TaskReadIdentity, query: TaskRoutingQueueQuery) =>
    taskReadQueryKey(identity, "routing-queue", reviewerKey(query)),
};
