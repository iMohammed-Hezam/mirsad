import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { getDashboardContentGate } from "../src/data/providers/dashboard-core-state";
import {
  parseTaskListRouteState,
  previousPageAfterEmptyTaskListReconciliation,
  TASK_LIST_PAGE_SIZE,
  TASK_LIST_SEARCH_DEBOUNCE_MS,
  taskListRouteStateToQuery,
  writeTaskListRouteState,
} from "../src/features/tasks/task-list-route-state";
import type { User } from "../src/types";

const tasksModuleSource = readFileSync(
  new URL("../src/features/tasks/tasks-module.tsx", import.meta.url),
  "utf8",
);
const taskPageSource = tasksModuleSource.slice(
  tasksModuleSource.indexOf("export function AllTasksPage"),
  tasksModuleSource.indexOf("const taskSchema"),
);
const taskHookSource = readFileSync(
  new URL("../src/features/tasks/use-targeted-task-list.ts", import.meta.url),
  "utf8",
);
const dataTableSource = readFileSync(
  new URL("../src/components/data-table.tsx", import.meta.url),
  "utf8",
);
const supabaseTaskSource = readFileSync(
  new URL("../src/data/tasks/supabase.ts", import.meta.url),
  "utf8",
);
const taskListReadSource = supabaseTaskSource.slice(
  supabaseTaskSource.indexOf("async listTasks"),
  supabaseTaskSource.indexOf("private applyCollaborationFilter"),
);

function supervisor(): User {
  return {
    id: "supervisor-a",
    fullName: "مشرف الاختبار",
    email: "supervisor@example.invalid",
    username: "supervisor-a",
    role: "department_supervisor",
    departmentId: "dept-a",
    departmentIds: ["dept-a", "dept-b"],
    taskTimerEnabled: false,
    isActive: true,
    lastLoginAt: null,
    createdAt: "2026-10-17T00:00:00.000Z",
    updatedAt: "2026-10-17T00:00:00.000Z",
  };
}

test("P2A-2: URL restores page, filters, search and sort without provider state", () => {
  const state = parseTaskListRouteState(new URLSearchParams(
    "page=3&status=in_progress&approval=approved&priority=high&department=dept-a&assignee=user-a&year=2026&quarter=4&month=10&week=42&dateFrom=2026-10-01&dateTo=2026-10-31&timing=late&scope=active&collaboration=shared&search=%D8%AE%D8%B7%D8%A9&sort=dueDate&direction=desc",
  ));

  assert.equal(state.page, 3);
  assert.equal(state.filters.search, "خطة");
  assert.equal(state.filters.collaboration, "shared");
  assert.equal(state.sortField, "dueDate");
  assert.equal(state.sortDirection, "desc");

  const query = taskListRouteStateToQuery(state, ["dept-a", "dept-b"]);
  assert.equal(query.page, 3);
  assert.equal(query.pageSize, TASK_LIST_PAGE_SIZE);
  assert.deepEqual(query.statuses, ["in_progress"]);
  assert.deepEqual(query.approvalStatuses, ["approved"]);
  assert.deepEqual(query.priorities, ["high"]);
  assert.equal(query.departmentId, "dept-a");
  assert.equal(query.assigneeId, "user-a");
  assert.deepEqual(query.period, {
    year: 2026,
    quarter: 4,
    month: 10,
    week: 42,
    dateFrom: "2026-10-01",
    dateTo: "2026-10-31",
  });
  assert.equal(query.collaboration, "shared");
  assert.deepEqual(query.collaborationDepartmentIds, ["dept-a"]);
});

test("P2A-2: internal list changes use replace-compatible URL state and reset only explicitly", () => {
  const current = new URLSearchParams("page=3&source=dashboard&priority=high");
  const parsed = parseTaskListRouteState(current);
  const changed = writeTaskListRouteState(current, {
    ...parsed,
    page: 1,
    filters: { ...parsed.filters, status: "completed" },
  });
  assert.equal(changed.get("page"), null);
  assert.equal(changed.get("status"), "completed");
  assert.equal(changed.get("priority"), "high");
  assert.equal(changed.get("source"), "dashboard");

  const providerRefresh = parseTaskListRouteState(new URLSearchParams(
    "page=3&source=dashboard&priority=high",
  ));
  assert.equal(providerRefresh.page, 3);
  assert.match(taskPageSource, /router\.replace\(/);
  assert.doesNotMatch(taskPageSource, /router\.push\(/);
  assert.match(taskPageSource, /page:\s*1,\s*filters:/);
});

test("P2A-2B: only an explicit empty-page reconciliation steps back once", () => {
  assert.equal(previousPageAfterEmptyTaskListReconciliation({
    page: 3,
    itemCount: 0,
    reconciliationRequested: true,
  }), 2);
  assert.equal(previousPageAfterEmptyTaskListReconciliation({
    page: 99,
    itemCount: 0,
    reconciliationRequested: false,
  }), null);
  assert.equal(previousPageAfterEmptyTaskListReconciliation({
    page: 3,
    itemCount: 1,
    reconciliationRequested: true,
  }), null);
  assert.equal(previousPageAfterEmptyTaskListReconciliation({
    page: 1,
    itemCount: 0,
    reconciliationRequested: true,
  }), null);
  assert.match(taskPageSource, /onChanged:\s*taskList\.reconcile/);
});

test("P2A-2: /tasks renders targeted rows and never derives membership from snapshot arrays", () => {
  assert.match(taskPageSource, /useTargetedTaskList\(query\)/);
  assert.match(taskPageSource, /taskList\.data\?\.items/);
  assert.doesNotMatch(taskPageSource, /selectAllTasksPageEntries/);
  assert.doesNotMatch(taskPageSource, /\ballTasks\b/);
  assert.doesNotMatch(taskPageSource, /listedTasks/);
  assert.match(taskHookSource, /createSupabaseTaskReadRepository/);
  assert.match(taskHookSource, /SessionIsolatedTaskReadRepository/);
});

test("P2A-2: /tasks readiness is isolated from a failed Full Snapshot", () => {
  const currentUser = supervisor();
  const gate = getDashboardContentGate({
    currentUser,
    pathname: "/tasks",
    dashboardCore: {
      enabled: true,
      status: "ready",
      userId: currentUser.id,
      role: currentUser.role,
      error: null,
      operationalStatus: "idle",
      operationalError: null,
      retry: () => undefined,
      retryOperational: () => undefined,
    },
    fullSnapshotReady: false,
    fullSnapshotError: "تعذر استعادة مساحة العمل",
  });
  assert.deepEqual(gate, {
    source: "supervisor-bootstrap",
    status: "ready",
    error: null,
  });
  assert.match(taskPageSource, /taskList\.error/);
  assert.match(taskPageSource, /إعادة المحاولة/);
  assert.match(taskHookSource, /\.\.\.current,[\s\S]*error:/);
});

test("P2A-2: DataTable manual controls remain opt-in and legacy consumers stay internal", () => {
  assert.match(dataTableSource, /controlledPagination\?/);
  assert.match(dataTableSource, /controlledSorting\?/);
  assert.match(dataTableSource, /controlledPagination \? undefined : getPaginationRowModel\(\)/);
  assert.match(taskPageSource, /controlledPagination=/);
  assert.match(taskPageSource, /hasPreviousPage:\s*taskList\.data\.hasPreviousPage/);
  assert.match(taskPageSource, /hasNextPage:\s*taskList\.data\.hasNextPage/);
  assert.match(taskPageSource, /controlledSorting=/);
  assert.doesNotMatch(taskPageSource, /autoResetPageIndex/);
  assert.match(dataTableSource, /`صفحة \$\{displayedPage\}`/);
  assert.doesNotMatch(taskPageSource, /إجمالي النتائج/);
});

test("P2A-2B: /tasks requests one probe row and never requests a count", () => {
  assert.match(taskListReadSource, /\.select\(columns\)/);
  assert.match(taskListReadSource, /\.range\(from, to \+ 1\)/);
  assert.match(taskListReadSource, /rows\.slice\(0, pageSize\)/);
  assert.match(taskListReadSource, /rows\.length > pageSize/);
  assert.doesNotMatch(taskListReadSource, /count:\s*"(?:exact|planned|estimated)"/);
  assert.doesNotMatch(taskListReadSource, /task-list-total/);
  assert.match(taskPageSource, /taskList\.reconciliationRequested/);
});

test("P2A-2: server search is debounced and all membership inputs feed TaskListQuery", () => {
  assert.equal(TASK_LIST_SEARCH_DEBOUNCE_MS, 350);
  assert.match(tasksModuleSource, /setTimeout\(/);
  assert.match(tasksModuleSource, /TASK_LIST_SEARCH_DEBOUNCE_MS/);
  assert.match(taskPageSource, /حالة الاعتماد/);
  assert.match(taskPageSource, /نوع التعاون/);
  assert.match(taskPageSource, /توقيت الإنجاز/);
});
