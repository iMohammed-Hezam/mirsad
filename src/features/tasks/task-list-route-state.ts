import {
  TASK_APPROVAL_STATUSES,
  TASK_PRIORITIES,
  TASK_STATUSES,
  type TaskApprovalStatus,
  type TaskPriority,
  type TaskStatus,
} from "@/types";
import type {
  TaskListQuery,
  TaskListSortField,
  TaskReadSortDirection,
} from "@/data/tasks";
import { getMonthWeeks } from "@/lib/calculations";

export const TASK_LIST_PAGE_SIZE = 10;
export const TASK_LIST_SEARCH_DEBOUNCE_MS = 350;

const TASK_LIST_SORT_FIELDS = new Set<TaskListSortField>([
  "title",
  "plannedDate",
  "dueDate",
  "departmentId",
  "priority",
  "status",
  "submittedAt",
  "createdAt",
  "updatedAt",
]);

export function isTaskListSortField(value: string): value is TaskListSortField {
  return TASK_LIST_SORT_FIELDS.has(value as TaskListSortField);
}

const TASK_LIST_SORT_DIRECTIONS = new Set<TaskReadSortDirection>(["asc", "desc"]);
const TASK_STATUS_FILTERS = new Set<string>(["all", ...TASK_STATUSES]);
const TASK_APPROVAL_FILTERS = new Set<string>(["all", ...TASK_APPROVAL_STATUSES]);
const TASK_PRIORITY_FILTERS = new Set<string>(["all", ...TASK_PRIORITIES]);
const TASK_TIMING_FILTERS = new Set(["all", "on_time", "late"]);
const TASK_SCOPE_FILTERS = new Set(["all", "active"]);
const TASK_COLLABORATION_FILTERS = new Set([
  "all",
  "internal",
  "shared",
  "requested",
  "executed",
  "incoming",
  "outgoing",
]);

export type TaskListFilters = {
  search: string;
  department: string;
  status: string;
  approval: string;
  priority: string;
  assignee: string;
  year: string;
  quarter: string;
  month: string;
  week: string;
  dateFrom: string;
  dateTo: string;
  timing: string;
  scope: string;
  collaboration: string;
};

export type TaskListRouteState = {
  page: number;
  sortField: TaskListSortField;
  sortDirection: TaskReadSortDirection;
  filters: TaskListFilters;
};

export const DEFAULT_TASK_LIST_FILTERS: TaskListFilters = {
  search: "",
  department: "all",
  status: "all",
  approval: "all",
  priority: "all",
  assignee: "all",
  year: "all",
  quarter: "all",
  month: "all",
  week: "all",
  dateFrom: "",
  dateTo: "",
  timing: "all",
  scope: "all",
  collaboration: "all",
};

export const DEFAULT_TASK_LIST_ROUTE_STATE: TaskListRouteState = {
  page: 1,
  sortField: "createdAt",
  sortDirection: "asc",
  filters: DEFAULT_TASK_LIST_FILTERS,
};

function positiveInteger(value: string | null, fallback: number): number {
  if (!value) return fallback;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function allowedValue(
  value: string | null,
  allowed: ReadonlySet<string>,
  fallback = "all",
): string {
  return value && allowed.has(value) ? value : fallback;
}

function boundedNumberValue(
  value: string | null,
  minimum: number,
  maximum: number,
): string {
  if (!value) return "all";
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= minimum && parsed <= maximum
    ? String(parsed)
    : "all";
}

function isoDateValue(value: string | null): string {
  return value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : "";
}

function parseSortField(value: string | null): TaskListSortField {
  return value && isTaskListSortField(value)
    ? value
    : DEFAULT_TASK_LIST_ROUTE_STATE.sortField;
}

function parseSortDirection(value: string | null): TaskReadSortDirection {
  return value && TASK_LIST_SORT_DIRECTIONS.has(value as TaskReadSortDirection)
    ? value as TaskReadSortDirection
    : DEFAULT_TASK_LIST_ROUTE_STATE.sortDirection;
}

export function parseTaskListRouteState(
  searchParams: Pick<URLSearchParams, "get">,
): TaskListRouteState {
  const year = boundedNumberValue(searchParams.get("year"), 2020, 2100);
  const quarter = year === "all"
    ? "all"
    : boundedNumberValue(searchParams.get("quarter"), 1, 4);
  const rawMonth = year === "all"
    ? "all"
    : boundedNumberValue(searchParams.get("month"), 1, 12);
  const month = rawMonth !== "all" && quarter !== "all" &&
    Math.ceil(Number(rawMonth) / 3) !== Number(quarter)
    ? "all"
    : rawMonth;
  const rawWeek = month === "all"
    ? "all"
    : boundedNumberValue(searchParams.get("week"), 1, 53);
  const week = rawWeek !== "all" && !getMonthWeeks(
    Number(year),
    Number(month),
  ).some((candidate) => candidate.weekNumber === Number(rawWeek))
    ? "all"
    : rawWeek;
  return {
    page: positiveInteger(searchParams.get("page"), 1),
    sortField: parseSortField(searchParams.get("sort")),
    sortDirection: parseSortDirection(searchParams.get("direction")),
    filters: {
      search: searchParams.get("search")?.trim() ?? "",
      department: searchParams.get("department") || "all",
      status: allowedValue(searchParams.get("status"), TASK_STATUS_FILTERS),
      approval: allowedValue(searchParams.get("approval"), TASK_APPROVAL_FILTERS),
      priority: allowedValue(searchParams.get("priority"), TASK_PRIORITY_FILTERS),
      assignee: searchParams.get("assignee") || "all",
      year,
      quarter,
      month,
      week,
      dateFrom: isoDateValue(searchParams.get("dateFrom")),
      dateTo: isoDateValue(searchParams.get("dateTo")),
      timing: allowedValue(searchParams.get("timing"), TASK_TIMING_FILTERS),
      scope: allowedValue(searchParams.get("scope"), TASK_SCOPE_FILTERS),
      collaboration: allowedValue(
        searchParams.get("collaboration"),
        TASK_COLLABORATION_FILTERS,
      ),
    },
  };
}

function setUnlessDefault(
  params: URLSearchParams,
  key: string,
  value: string,
  defaultValue: string,
): void {
  if (!value || value === defaultValue) params.delete(key);
  else params.set(key, value);
}

export function writeTaskListRouteState(
  currentSearchParams: Pick<URLSearchParams, "toString">,
  state: TaskListRouteState,
): URLSearchParams {
  const params = new URLSearchParams(currentSearchParams.toString());
  if (state.page <= 1) params.delete("page");
  else params.set("page", String(state.page));
  setUnlessDefault(params, "sort", state.sortField, "createdAt");
  setUnlessDefault(params, "direction", state.sortDirection, "asc");

  const { filters } = state;
  setUnlessDefault(params, "search", filters.search.trim(), "");
  setUnlessDefault(params, "department", filters.department, "all");
  setUnlessDefault(params, "status", filters.status, "all");
  setUnlessDefault(params, "approval", filters.approval, "all");
  setUnlessDefault(params, "priority", filters.priority, "all");
  setUnlessDefault(params, "assignee", filters.assignee, "all");
  setUnlessDefault(params, "year", filters.year, "all");
  setUnlessDefault(params, "quarter", filters.quarter, "all");
  setUnlessDefault(params, "month", filters.month, "all");
  setUnlessDefault(params, "week", filters.week, "all");
  setUnlessDefault(params, "dateFrom", filters.dateFrom, "");
  setUnlessDefault(params, "dateTo", filters.dateTo, "");
  setUnlessDefault(params, "timing", filters.timing, "all");
  setUnlessDefault(params, "scope", filters.scope, "all");
  setUnlessDefault(params, "collaboration", filters.collaboration, "all");
  return params;
}

function numericFilter(value: string): number | undefined {
  if (value === "all") return undefined;
  const parsed = Number(value);
  return Number.isInteger(parsed) ? parsed : undefined;
}

export function taskListRouteStateToQuery(
  state: TaskListRouteState,
  userDepartmentIds: readonly string[],
): TaskListQuery {
  const { filters } = state;
  const year = numericFilter(filters.year);
  const quarter = year === undefined ? undefined : numericFilter(filters.quarter);
  const month = year === undefined ? undefined : numericFilter(filters.month);
  const week = year === undefined || month === undefined
    ? undefined
    : numericFilter(filters.week);
  const collaborationDepartmentIds = filters.department !== "all"
    ? [filters.department]
    : [...new Set(userDepartmentIds)];

  return {
    page: state.page,
    pageSize: TASK_LIST_PAGE_SIZE,
    ...(filters.search.trim() ? { search: filters.search.trim() } : {}),
    ...(filters.status !== "all"
      ? { statuses: [filters.status as TaskStatus] }
      : {}),
    ...(filters.approval !== "all"
      ? { approvalStatuses: [filters.approval as TaskApprovalStatus] }
      : {}),
    ...(filters.priority !== "all"
      ? { priorities: [filters.priority as TaskPriority] }
      : {}),
    ...(filters.department !== "all" ? { departmentId: filters.department } : {}),
    ...(filters.assignee !== "all" ? { assigneeId: filters.assignee } : {}),
    ...(year !== undefined || filters.dateFrom || filters.dateTo
      ? {
          period: {
            ...(year !== undefined ? { year } : {}),
            ...(quarter !== undefined ? { quarter: quarter as 1 | 2 | 3 | 4 } : {}),
            ...(month !== undefined ? { month } : {}),
            ...(week !== undefined ? { week } : {}),
            ...(filters.dateFrom ? { dateFrom: filters.dateFrom } : {}),
            ...(filters.dateTo ? { dateTo: filters.dateTo } : {}),
          },
        }
      : {}),
    timing: filters.timing === "on_time" || filters.timing === "late"
      ? filters.timing
      : "all",
    scope: filters.scope === "active" ? "active" : "all",
    collaboration: filters.collaboration as TaskListQuery["collaboration"],
    collaborationDepartmentIds,
    sortField: state.sortField,
    sortDirection: state.sortDirection,
  };
}

export function previousPageAfterEmptyTaskListReconciliation(input: {
  page: number;
  itemCount: number;
  reconciliationRequested: boolean;
}): number | null {
  if (!input.reconciliationRequested || input.itemCount > 0 || input.page <= 1) {
    return null;
  }
  return input.page - 1;
}
