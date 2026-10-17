import { getMonthWeekDateRange } from "@/lib/calculations";
import { matchesTaskCollaborationFilter } from "@/lib/task-collaboration";
import type { Task } from "@/types";

import type {
  TaskListItem,
  TaskListPage,
  TaskListQuery,
  TaskListSortField,
  TaskPeriodFilter,
  TaskReadSortDirection,
} from "./contracts";

export function reconcileArchivedTaskListPage(
  page: TaskListPage,
  taskId: string,
): TaskListPage {
  const items = page.items.filter((task) => task.id !== taskId);
  return items.length === page.items.length ? page : { ...page, items };
}

function isoDate(year: number, month: number, day: number): string {
  return new Date(Date.UTC(year, month - 1, day)).toISOString().slice(0, 10);
}

function assertYear(year: number): void {
  if (!Number.isInteger(year) || year < 2020 || year > 2100) {
    throw new Error("السنة غير صالحة");
  }
}

function assertMonth(month: number): void {
  if (!Number.isInteger(month) || month < 1 || month > 12) {
    throw new Error("الشهر غير صالح");
  }
}

function laterDate(left: string | undefined, right: string | undefined): string | undefined {
  if (!left) return right;
  if (!right) return left;
  return left > right ? left : right;
}

function earlierDate(left: string | undefined, right: string | undefined): string | undefined {
  if (!left) return right;
  if (!right) return left;
  return left < right ? left : right;
}

export function resolveTaskPeriodRange(period?: TaskPeriodFilter): {
  from?: string;
  to?: string;
} {
  if (!period) return {};

  let derivedFrom: string | undefined;
  let derivedTo: string | undefined;
  if (period.year !== undefined) {
    assertYear(period.year);
    if (period.week !== undefined) {
      if (period.month === undefined) {
        throw new Error("يلزم تحديد الشهر عند استخدام فلتر الأسبوع");
      }
      const week = getMonthWeekDateRange(period.year, period.month, period.week);
      derivedFrom = week.startDate;
      derivedTo = week.endDate;
    } else if (period.month !== undefined) {
      assertMonth(period.month);
      derivedFrom = isoDate(period.year, period.month, 1);
      derivedTo = isoDate(period.year, period.month + 1, 0);
    } else if (period.quarter !== undefined) {
      const firstMonth = (period.quarter - 1) * 3 + 1;
      derivedFrom = isoDate(period.year, firstMonth, 1);
      derivedTo = isoDate(period.year, firstMonth + 3, 0);
    } else {
      derivedFrom = isoDate(period.year, 1, 1);
      derivedTo = isoDate(period.year, 12, 31);
    }
  } else if (
    period.quarter !== undefined ||
    period.month !== undefined ||
    period.week !== undefined
  ) {
    throw new Error("يلزم تحديد السنة لفلاتر الربع أو الشهر أو الأسبوع");
  }

  const from = laterDate(derivedFrom, period.dateFrom);
  const to = earlierDate(derivedTo, period.dateTo);
  if (from && to && from > to) throw new Error("نطاق تاريخ المهام غير صالح");
  return { from, to };
}

export function toTaskListItem(task: Task): TaskListItem {
  return {
    id: task.id,
    title: task.title,
    day: task.day,
    plannedDate: task.plannedDate,
    dueDate: task.dueDate,
    departmentId: task.departmentId,
    parentTaskId: task.parentTaskId,
    requestingDepartmentId: task.requestingDepartmentId,
    executingDepartmentId: task.executingDepartmentId,
    responsibleSupervisorId: task.responsibleSupervisorId,
    requestedExecutingDepartmentId: task.requestedExecutingDepartmentId,
    routingStatus: task.routingStatus,
    routingSubmittedAt: task.routingSubmittedAt,
    executionMode: task.executionMode,
    progress: task.progress,
    detailTaskCount: task.detailTaskCount,
    completedDetailTaskCount: task.completedDetailTaskCount,
    goalId: task.goalId,
    goalTitle: null,
    assigneeIds: [...task.assigneeIds],
    priority: task.priority,
    status: task.status,
    approvalStatus: task.approvalStatus,
    submittedAt: task.submittedAt,
    completedAt: task.completedAt,
    delayDays: task.delayDays,
    archivedAt: task.archivedAt,
    deletedAt: task.deletedAt,
    createdBy: task.createdBy,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
  };
}

export function taskListGoalLabel(task: Pick<TaskListItem, "goalId" | "goalTitle">): string {
  if (!task.goalId) return "مهمة مستقلة";
  return task.goalTitle ?? "هدف غير متاح";
}

function sortValue(task: TaskListItem, field: TaskListSortField): string | number {
  if (field === "createdAt") return task.createdAt;
  if (field === "updatedAt") return task.updatedAt;
  if (field === "submittedAt") return task.submittedAt ?? "";
  if (field === "plannedDate") return task.plannedDate;
  if (field === "dueDate") return task.dueDate;
  if (field === "departmentId") return task.departmentId;
  if (field === "priority") return task.priority;
  if (field === "status") return task.status;
  return task.title;
}

export function compareTaskListItems(
  left: TaskListItem,
  right: TaskListItem,
  field: TaskListSortField = "createdAt",
  direction: TaskReadSortDirection = "asc",
): number {
  const leftValue = sortValue(left, field);
  const rightValue = sortValue(right, field);
  const comparison = String(leftValue).localeCompare(String(rightValue), "ar", {
    numeric: true,
  });
  const stableComparison = comparison || left.id.localeCompare(right.id);
  return direction === "asc" ? stableComparison : -stableComparison;
}

export function matchesTaskListQuery(task: Task, query: TaskListQuery): boolean {
  if (task.deletedAt !== null || task.archivedAt !== null) return false;
  if (query.search && !task.title.toLocaleLowerCase("ar").includes(query.search.trim().toLocaleLowerCase("ar"))) {
    return false;
  }
  if (query.statuses?.length && !query.statuses.includes(task.status)) return false;
  if (
    query.approvalStatuses?.length &&
    !query.approvalStatuses.includes(task.approvalStatus)
  ) {
    return false;
  }
  if (query.priorities?.length && !query.priorities.includes(task.priority)) return false;
  if (
    query.departmentId &&
    ![
      task.departmentId,
      task.requestingDepartmentId,
      task.executingDepartmentId,
    ].includes(query.departmentId)
  ) {
    return false;
  }
  if (query.assigneeId && !task.assigneeIds.includes(query.assigneeId)) return false;

  const range = resolveTaskPeriodRange(query.period);
  if (range.from && task.plannedDate < range.from) return false;
  if (range.to && task.plannedDate > range.to) return false;
  if (query.scope === "active" && task.status === "cancelled") return false;
  if (query.timing === "on_time" && (task.status !== "completed" || task.delayDays !== 0)) {
    return false;
  }
  if (query.timing === "late" && (task.status !== "completed" || task.delayDays <= 0)) {
    return false;
  }
  if (
    !matchesTaskCollaborationFilter(
      task,
      query.collaboration ?? "all",
      query.collaborationDepartmentIds ?? [],
    )
  ) {
    return false;
  }
  return true;
}
