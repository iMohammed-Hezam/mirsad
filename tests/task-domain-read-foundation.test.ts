import assert from "node:assert/strict";
import test from "node:test";

import {
  createMockTaskReadRepository,
  createSupabaseTaskReadRepository,
  normalizeTaskReadPage,
  SessionIsolatedTaskReadRepository,
  TaskReadNotFoundError,
  TaskReadSessionRequiredError,
  taskReadQueryKeys,
  type TaskReadRepository,
} from "../src/data/tasks";
import type {
  Database,
  GoalRow,
  TaskAssigneeRow,
  TaskRow,
} from "../src/data/supabase/database";
import { mapTaskRow } from "../src/data/supabase/mappers";
import type { Task, User } from "../src/types";
import type { SupabaseClient } from "@supabase/supabase-js";

const now = "2026-10-17T08:00:00.000Z";

function taskRow(
  index: number,
  overrides: Partial<TaskRow> = {},
): TaskRow {
  const id = `task-${String(index).padStart(3, "0")}`;
  const row: TaskRow = {
    id,
    title: `مهمة ${String(index).padStart(3, "0")}`,
    notes: `تفاصيل ${index}`,
    department_id: index % 2 === 0 ? "dept-a" : "dept-b",
    parent_task_id: null,
    requesting_department_id: index % 2 === 0 ? "dept-a" : "dept-b",
    executing_department_id: index % 2 === 0 ? "dept-a" : "dept-b",
    responsible_supervisor_id: "supervisor-a",
    requested_executing_department_id: null,
    routing_status: "not_required",
    is_shared: false,
    routing_submitted_at: null,
    routing_reviewed_at: null,
    routing_reviewed_by: null,
    routing_note: null,
    execution_mode: "employee",
    progress: 0,
    detail_task_count: 0,
    completed_detail_task_count: 0,
    goal_id: index % 3 === 0 ? "goal-a" : null,
    planned_date: `2026-10-${String((index % 20) + 1).padStart(2, "0")}`,
    due_date: `2026-10-${String((index % 20) + 2).padStart(2, "0")}`,
    priority: index % 3 === 0 ? "high" : "medium",
    status: index % 4 === 0 ? "completed" : "not_started",
    approval_status: "approved",
    submitted_at: now,
    reviewed_at: now,
    reviewed_by: "supervisor-a",
    approval_note: null,
    completed_at: index % 4 === 0 ? now : null,
    timer_enabled: false,
    estimated_minutes: null,
    completion_delay_days: index % 8 === 0 ? 2 : 0,
    archived_at: null,
    deleted_at: null,
    created_by: "supervisor-a",
    created_at: now,
    updated_at: now,
    ...overrides,
  };
  return {
    ...row,
    is_shared: overrides.is_shared ?? (
      row.requesting_department_id !== row.executing_department_id ||
      row.routing_status !== "not_required"
    ),
  };
}

test("Legacy task mapping preserves every field and assignee order when PostgREST strips nulls", () => {
  for (const row of [
    taskRow(1, { submitted_at: null, reviewed_at: null, reviewed_by: null }),
    taskRow(4, { estimated_minutes: 0, notes: "", archived_at: now, deleted_at: now, approval_note: "" }),
  ]) {
    const sparse = { ...row };
    for (const key of Object.keys(sparse) as (keyof TaskRow)[]) {
      if (sparse[key] === null) Reflect.deleteProperty(sparse, key);
    }
    const assignees = ["second", "first"];
    assert.deepEqual(mapTaskRow(sparse, assignees), mapTaskRow(row, assignees));
  }
});

function assigneeRow(task: TaskRow, profileId = "employee-a"): TaskAssigneeRow {
  return {
    id: `assignment-${task.id}-${profileId}`,
    task_id: task.id,
    profile_id: profileId,
    created_at: now,
  };
}

function user(
  role: User["role"],
  overrides: Partial<User> = {},
): User {
  return {
    id: `${role}-user`,
    fullName: "مستخدم الاختبار",
    email: `${role}@example.invalid`,
    username: `${role}-user`,
    role,
    departmentId: role === "department_supervisor" ? "dept-a" : null,
    departmentIds: role === "department_supervisor" ? ["dept-a"] : [],
    taskTimerEnabled: false,
    isActive: true,
    lastLoginAt: now,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

type GoalSummaryRow = Pick<GoalRow, "id" | "title">;
type TableName = "tasks" | "task_assignees" | "goals";
type Filter =
  | { kind: "eq" | "neq" | "gt" | "gte" | "lte" | "ilike"; column: string; value: unknown }
  | { kind: "in"; column: string; value: readonly unknown[] }
  | { kind: "is"; column: string; value: null }
  | { kind: "or"; value: string }
  | { kind: "not"; column: string; operator: string; value: string };

interface QueryLog {
  table: TableName;
  columns: string;
  count: "exact" | "planned" | "estimated" | null;
  filters: Filter[];
  range: [number, number] | null;
  orders: Array<{ column: string; ascending: boolean; nullsFirst?: boolean }>;
}

function fakeSupabaseClient(input: {
  tasks: TaskRow[];
  assignees: TaskAssigneeRow[];
  goals?: GoalSummaryRow[];
  goalError?: boolean;
}) {
  const tables = {
    tasks: input.tasks,
    task_assignees: input.assignees,
    goals: input.goals ?? [],
  };
  const logs: QueryLog[] = [];

  const matches = (row: Record<string, unknown>, filters: Filter[]) =>
    filters.every((filter) => {
      if (filter.kind === "eq") return row[filter.column] === filter.value;
      if (filter.kind === "neq") return row[filter.column] !== filter.value;
      if (filter.kind === "is") return row[filter.column] === filter.value;
      if (filter.kind === "in") return filter.value.includes(row[filter.column]);
      if (filter.kind === "gt") return Number(row[filter.column]) > Number(filter.value);
      if (filter.kind === "gte") return String(row[filter.column]) >= String(filter.value);
      if (filter.kind === "lte") return String(row[filter.column]) <= String(filter.value);
      if (filter.kind === "ilike") {
        const needle = String(filter.value).replaceAll("%", "").replaceAll("\\_", "_").toLowerCase();
        return String(row[filter.column] ?? "").toLowerCase().includes(needle);
      }
      if (filter.kind === "or") {
        return filter.value.split(",").some((clause) => {
          const match = /^([^.]+)\.eq\.(.+)$/.exec(clause);
          return Boolean(match && String(row[match[1]]) === match[2]);
        });
      }
      if (filter.kind === "not" && filter.operator === "in") {
        const values = filter.value.replace(/^\(|\)$/g, "").split(",");
        return !values.includes(String(row[filter.column]));
      }
      return true;
    });

  const client = {
    from(table: TableName) {
      const log: QueryLog = {
        table,
        columns: "*",
        count: null,
        filters: [],
        range: null,
        orders: [],
      };
      logs.push(log);

      const execute = () => {
        if (table === "goals" && input.goalError) {
          return {
            data: null,
            count: 0,
            error: {
              code: "42501",
              details: "",
              hint: "",
              message: "permission denied",
            },
          };
        }
        const relationshipFilters = log.filters.filter(
          (filter) =>
            filter.kind === "eq" &&
            filter.column === "matching_assignees.profile_id",
        );
        const rowFilters = log.filters.filter(
          (filter) =>
            !(
              filter.kind === "eq" &&
              filter.column === "matching_assignees.profile_id"
            ),
        );
        const filtered = (tables[table] as Array<Record<string, unknown>>)
          .filter((row) => {
            if (!matches(row, rowFilters)) return false;
            if (table !== "tasks" || relationshipFilters.length === 0) return true;
            return relationshipFilters.every((filter) =>
              input.assignees.some(
                (assignment) =>
                  assignment.task_id === row.id &&
                  assignment.profile_id === filter.value,
              ),
            );
          });
        const ordered = [...filtered].sort((left, right) => {
          for (const order of log.orders) {
            const leftValue = left[order.column];
            const rightValue = right[order.column];
            if (leftValue === rightValue) continue;
            if (leftValue === null) return order.nullsFirst ? -1 : 1;
            if (rightValue === null) return order.nullsFirst ? 1 : -1;
            const compared = String(leftValue).localeCompare(String(rightValue), "en", {
              numeric: true,
            });
            return order.ascending ? compared : -compared;
          }
          return 0;
        });
        const data = log.range
          ? ordered.slice(log.range[0], log.range[1] + 1)
          : ordered;
        return { data, count: filtered.length, error: null };
      };

      const query = {
        select(
          columns = "*",
          options?: { count?: "exact" | "planned" | "estimated" },
        ) {
          log.columns = columns;
          log.count = options?.count ?? null;
          return query;
        },
        eq(column: string, value: unknown) {
          log.filters.push({ kind: "eq", column, value });
          return query;
        },
        neq(column: string, value: unknown) {
          log.filters.push({ kind: "neq", column, value });
          return query;
        },
        is(column: string, value: null) {
          log.filters.push({ kind: "is", column, value });
          return query;
        },
        in(column: string, value: readonly unknown[]) {
          log.filters.push({ kind: "in", column, value });
          return query;
        },
        gt(column: string, value: unknown) {
          log.filters.push({ kind: "gt", column, value });
          return query;
        },
        gte(column: string, value: unknown) {
          log.filters.push({ kind: "gte", column, value });
          return query;
        },
        lte(column: string, value: unknown) {
          log.filters.push({ kind: "lte", column, value });
          return query;
        },
        ilike(column: string, value: unknown) {
          log.filters.push({ kind: "ilike", column, value });
          return query;
        },
        or(value: string) {
          log.filters.push({ kind: "or", value });
          return query;
        },
        not(column: string, operator: string, value: string) {
          log.filters.push({ kind: "not", column, operator, value });
          return query;
        },
        order(
          column: string,
          options: { ascending?: boolean; nullsFirst?: boolean } = {},
        ) {
          log.orders.push({
            column,
            ascending: options.ascending ?? true,
            nullsFirst: options.nullsFirst,
          });
          return query;
        },
        range(from: number, to: number) {
          log.range = [from, to];
          return query;
        },
        async maybeSingle() {
          const result = execute();
          return { data: result.data?.[0] ?? null, error: result.error };
        },
        then(
          resolve: (value: ReturnType<typeof execute>) => unknown,
          reject: (reason: unknown) => unknown,
        ) {
          return Promise.resolve(execute()).then(resolve, reject);
        },
      };
      return query;
    },
  };

  return {
    client: client as unknown as SupabaseClient<Database>,
    logs,
    count(table: TableName) {
      return logs.filter((log) => log.table === table).length;
    },
  };
}

const rows = Array.from({ length: 55 }, (_, index) => taskRow(index + 1));
const assignments = rows.map((row) => assigneeRow(row));

test("task pagination keeps its default, bounds and empty-page semantics", async () => {
  assert.deepEqual(normalizeTaskReadPage({}), {
    page: 1,
    pageSize: 10,
    from: 0,
    to: 9,
  });
  assert.deepEqual(normalizeTaskReadPage({ page: -3, pageSize: 1_000 }), {
    page: 1,
    pageSize: 100,
    from: 0,
    to: 99,
  });

  const source = fakeSupabaseClient({ tasks: rows, assignees: assignments });
  const page = await createSupabaseTaskReadRepository(source.client).listTasks({
    page: 99,
    pageSize: 10,
  });
  assert.equal(page.items.length, 0);
  assert.equal(page.page, 99);
  assert.equal(page.hasPreviousPage, true);
  assert.equal(page.hasNextPage, false);
  assert.equal(source.count("task_assignees"), 0);
});

test("task list reads page-size-plus-one server pages with a stable ID tie-breaker", async () => {
  const source = fakeSupabaseClient({ tasks: rows, assignees: assignments });
  const repository = createSupabaseTaskReadRepository(source.client);

  const first = await repository.listTasks({ page: 1, pageSize: 10 });
  const second = await repository.listTasks({ page: 2, pageSize: 10 });
  const third = await repository.listTasks({ page: 3, pageSize: 10 });

  assert.deepEqual(first.items.map((item) => item.id), rows.slice(0, 10).map((row) => row.id));
  assert.deepEqual(second.items.map((item) => item.id), rows.slice(10, 20).map((row) => row.id));
  assert.deepEqual(third.items.map((item) => item.id), rows.slice(20, 30).map((row) => row.id));
  assert.deepEqual(
    [first.hasPreviousPage, first.hasNextPage],
    [false, true],
  );
  assert.deepEqual(
    [second.hasPreviousPage, second.hasNextPage],
    [true, true],
  );
  const taskLogs = source.logs.filter((log) => log.table === "tasks");
  assert.deepEqual(taskLogs[0].range, [0, 10]);
  assert.deepEqual(taskLogs[1].range, [10, 20]);
  assert.deepEqual(taskLogs[2].range, [20, 30]);
  assert.deepEqual(taskLogs[0].orders.map((order) => order.column), ["created_at", "id"]);
  assert.equal(taskLogs[0].count, null);
});

test("task list probe distinguishes eleven, ten and partial rows without any count mode", async () => {
  for (const taskCount of [11, 10, 4]) {
    const selectedRows = rows.slice(0, taskCount);
    const source = fakeSupabaseClient({
      tasks: selectedRows,
      assignees: selectedRows.map((row) => assigneeRow(row)),
    });
    const page = await createSupabaseTaskReadRepository(source.client).listTasks({
      page: 1,
      pageSize: 10,
    });
    const taskQuery = source.logs.find((log) => log.table === "tasks");
    const enrichment = source.logs.find((log) => log.table === "task_assignees");

    assert.equal(page.items.length, Math.min(taskCount, 10));
    assert.equal(page.hasNextPage, taskCount === 11);
    assert.equal(page.hasPreviousPage, false);
    assert.deepEqual(taskQuery?.range, [0, 10]);
    assert.equal(taskQuery?.count, null);
    const enrichedTaskIds = enrichment?.filters.find(
      (filter) => filter.kind === "in" && filter.column === "task_id",
    )?.value;
    assert.equal(
      Array.isArray(enrichedTaskIds) ? enrichedTaskIds.length : 0,
      Math.min(taskCount, 10),
    );
  }
});

test("task list instrumentation records probe, enrichment and ready timings without row data", async () => {
  const source = fakeSupabaseClient({ tasks: rows, assignees: assignments });
  const metrics: Array<{
    operation: string;
    rowCount: number;
    probeRowCount?: number;
    success: boolean;
    hasNextPage?: boolean;
  }> = [];
  const page = await createSupabaseTaskReadRepository(source.client, {
    onMetric: (metric) => metrics.push(metric),
  }).listTasks({ page: 2, pageSize: 10 });

  assert.equal(page.items.length, 10);
  assert.deepEqual(metrics.map((metric) => metric.operation), [
    "task-list-page",
    "task-list-assignees",
    "task-list-goals",
    "task-list-ready",
  ]);
  assert.equal(metrics[0].rowCount, 10);
  assert.equal(metrics[0].probeRowCount, 11);
  assert.equal(metrics[0].hasNextPage, true);
  assert.equal(metrics.every((metric) => metric.success), true);
  assert.equal(JSON.stringify(metrics).includes("مهمة"), false);
});

test("task list filtering and sorting are applied before the server range", async () => {
  const filteredRows = [
    taskRow(1, { title: "مطابقة", department_id: "dept-a", requesting_department_id: "dept-a", status: "completed", priority: "high", completion_delay_days: 2, planned_date: "2026-10-10", due_date: "2026-10-20" }),
    taskRow(2, { title: "مطابقة", department_id: "dept-a", requesting_department_id: "dept-a", status: "completed", priority: "high", completion_delay_days: 2, planned_date: "2026-10-11", due_date: "2026-10-19" }),
    taskRow(3, { title: "غير مطابقة", department_id: "dept-b", requesting_department_id: "dept-b", status: "not_started", priority: "medium", planned_date: "2026-10-11" }),
  ];
  const source = fakeSupabaseClient({
    tasks: filteredRows,
    assignees: filteredRows.map((row) => assigneeRow(row)),
  });
  const page = await createSupabaseTaskReadRepository(source.client).listTasks({
    search: "مطابقة",
    statuses: ["completed"],
    priorities: ["high"],
    departmentId: "dept-a",
    period: { dateFrom: "2026-10-01", dateTo: "2026-10-31" },
    timing: "late",
    sortField: "dueDate",
    sortDirection: "desc",
  });

  assert.deepEqual(page.items.map((item) => item.id), ["task-001", "task-002"]);
  const taskQuery = source.logs.find((log) => log.table === "tasks");
  assert.ok(taskQuery);
  assert.equal(taskQuery.range?.[0], 0);
  assert.ok(taskQuery.filters.some((filter) => filter.kind === "ilike"));
  assert.ok(taskQuery.filters.some((filter) => filter.kind === "or"));
  assert.deepEqual(taskQuery.orders.map((order) => order.column), ["due_date", "id"]);
});

test("assignees and visible Goal summaries stay bounded without N+1 requests", async () => {
  for (const pageSize of [1, 10, 50]) {
    const source = fakeSupabaseClient({ tasks: rows, assignees: assignments });
    const page = await createSupabaseTaskReadRepository(source.client).listTasks({ pageSize });
    assert.equal(page.items.length, pageSize);
    assert.equal(source.count("tasks"), 1);
    assert.equal(source.count("task_assignees"), 1);
    assert.equal(source.count("goals"), page.items.some((item) => item.goalId) ? 1 : 0);
    assert.equal(page.items.every((item) => item.assigneeIds.length === 1), true);
  }

  const emptySource = fakeSupabaseClient({ tasks: rows, assignees: assignments });
  const empty = await createSupabaseTaskReadRepository(emptySource.client).listTasks({
    search: "لا توجد نتيجة",
  });
  assert.equal(empty.items.length, 0);
  assert.equal(emptySource.count("tasks"), 1);
  assert.equal(emptySource.count("task_assignees"), 0);
  assert.equal(emptySource.count("goals"), 0);
});

test("Goal enrichment makes zero or one page-bounded request for 0, 1 and 10 Goal-linked rows", async () => {
  const cases = [0, 1, 10] as const;
  for (const linkedCount of cases) {
    const selectedRows = Array.from({ length: 11 }, (_, index) =>
      taskRow(40_000 + index, {
        goal_id: index < linkedCount ? `goal-${index}` : null,
      }),
    );
    const goals = Array.from({ length: linkedCount }, (_, index) => ({
      id: `goal-${index}`,
      title: `هدف ${index}`,
    }));
    const source = fakeSupabaseClient({
      tasks: selectedRows,
      assignees: selectedRows.map((row) => assigneeRow(row)),
      goals,
    });
    const page = await createSupabaseTaskReadRepository(source.client).listTasks({
      pageSize: 10,
    });

    assert.equal(page.items.length, 10);
    assert.equal(source.count("tasks"), 1);
    assert.equal(source.count("task_assignees"), 1);
    assert.equal(source.count("goals"), linkedCount === 0 ? 0 : 1);
    assert.equal(source.logs.length, linkedCount === 0 ? 2 : 3);
    assert.deepEqual(
      page.items.slice(0, linkedCount).map((item) => item.goalTitle),
      goals.map((goal) => goal.title),
    );
    const goalQuery = source.logs.find((log) => log.table === "goals");
    const requestedGoalIds = goalQuery?.filters.find(
      (filter) => filter.kind === "in" && filter.column === "id",
    );
    if (linkedCount === 0) {
      assert.equal(requestedGoalIds, undefined);
    } else {
      assert.ok(requestedGoalIds && requestedGoalIds.kind === "in");
      assert.equal(requestedGoalIds.value.length, linkedCount);
      assert.equal(requestedGoalIds.value.includes("goal-10"), false);
    }
  }
});

test("Goal RLS or lookup failure keeps the Task page usable with a safe unavailable label", async () => {
  const selected = taskRow(41_000, { goal_id: "goal-hidden" });
  const source = fakeSupabaseClient({
    tasks: [selected],
    assignees: [assigneeRow(selected)],
    goalError: true,
  });
  const metrics: Array<{ operation: string; success: boolean; errorCode?: string }> = [];
  const page = await createSupabaseTaskReadRepository(source.client, {
    onMetric: (metric) => metrics.push(metric),
  }).listTasks({ pageSize: 10 });

  assert.equal(page.items.length, 1);
  assert.equal(page.items[0].goalId, "goal-hidden");
  assert.equal(page.items[0].goalTitle, null);
  assert.equal(source.count("goals"), 1);
  const goalMetric = metrics.find((metric) => metric.operation === "task-list-goals");
  assert.equal(goalMetric?.success, false);
  assert.equal(goalMetric?.errorCode, "42501");
});

test("assignee filter uses one bounded relationship query and page-only enrichment", async () => {
  const source = fakeSupabaseClient({ tasks: rows, assignees: assignments });
  const page = await createSupabaseTaskReadRepository(source.client).listTasks({
    assigneeId: "employee-a",
    pageSize: 10,
  });
  assert.equal(page.items.length, 10);
  assert.equal(page.hasNextPage, true);
  assert.equal(source.count("tasks"), 1);
  assert.equal(source.count("task_assignees"), 1);
  const taskQuery = source.logs.find((log) => log.table === "tasks");
  assert.ok(taskQuery?.columns.includes("task_assignees!inner(profile_id)"));
  assert.ok(taskQuery?.filters.some(
    (filter) =>
      filter.kind === "eq" &&
      filter.column === "matching_assignees.profile_id" &&
      filter.value === "employee-a",
  ));
  assert.equal(taskQuery?.filters.some(
    (filter) => filter.kind === "in" && filter.column === "id",
  ), false);
  const enrichment = source.logs.find((log) => log.table === "task_assignees");
  const pageIds = enrichment?.filters.find(
    (filter) => filter.kind === "in" && filter.column === "task_id",
  );
  assert.ok(pageIds && pageIds.kind === "in");
  assert.equal(pageIds.value.length, 10);
  assert.equal(pageIds.value.includes("task-011"), false);
  assert.deepEqual(taskQuery.range, [0, 10]);
  assert.equal(taskQuery.count, null);
});

test("assignee filtering stays at two requests from one through 1001 matches", async () => {
  for (const matchingTaskCount of [1, 10, 50, 100, 1001]) {
    const scaleRows = Array.from(
      { length: matchingTaskCount },
      (_, index) => taskRow(10_000 + index),
    );
    const source = fakeSupabaseClient({
      tasks: scaleRows,
      assignees: scaleRows.map((row) => assigneeRow(row, "scale-employee")),
    });
    const pageSize = Math.min(matchingTaskCount, 100);
    const page = await createSupabaseTaskReadRepository(source.client).listTasks({
      assigneeId: "scale-employee",
      pageSize,
    });

    assert.equal(page.items.length, pageSize);
    assert.equal(page.hasNextPage, matchingTaskCount > pageSize);
    assert.equal(source.logs.length, page.items.some((item) => item.goalId) ? 3 : 2);
    assert.equal(source.count("tasks"), 1);
    assert.equal(source.count("task_assignees"), 1);
    const enrichment = source.logs.find((log) => log.table === "task_assignees");
    const ids = enrichment?.filters.find(
      (filter) => filter.kind === "in" && filter.column === "task_id",
    );
    assert.ok(ids && ids.kind === "in");
    assert.equal(ids.value.length, pageSize);
  }
});

test("generated collaboration filtering matches the canonical Mock predicate", async () => {
  const collaborationRows = [
    taskRow(20_001, {
      requesting_department_id: "dept-a",
      executing_department_id: "dept-a",
      routing_status: "not_required",
    }),
    taskRow(20_002, {
      parent_task_id: "hidden-parent",
      requesting_department_id: "dept-a",
      executing_department_id: "dept-b",
      routing_status: "not_required",
    }),
    taskRow(20_003, {
      requesting_department_id: "dept-a",
      executing_department_id: "dept-b",
      routing_status: "pending_management",
    }),
    taskRow(20_004, {
      requesting_department_id: "dept-a",
      executing_department_id: "dept-b",
      routing_status: "routed_external",
    }),
    taskRow(20_005, {
      requesting_department_id: "dept-a",
      executing_department_id: "dept-a",
      routing_status: "returned_internal",
    }),
  ];
  const assignees = collaborationRows.map((row) => assigneeRow(row));
  const source = fakeSupabaseClient({ tasks: collaborationRows, assignees });
  const supabase = createSupabaseTaskReadRepository(source.client);
  const mock = createMockTaskReadRepository({
    tasks: collaborationRows.map((row) => mapTaskRow(row, ["employee-a"])),
  });

  const [supabaseInternal, mockInternal, supabaseShared, mockShared] = await Promise.all([
    supabase.listTasks({ collaboration: "internal", pageSize: 100 }),
    mock.listTasks({ collaboration: "internal", pageSize: 100 }),
    supabase.listTasks({ collaboration: "shared", pageSize: 100 }),
    mock.listTasks({ collaboration: "shared", pageSize: 100 }),
  ]);

  assert.deepEqual(supabaseInternal, mockInternal);
  assert.deepEqual(supabaseShared, mockShared);
  assert.deepEqual(supabaseInternal.items.map((item) => item.id), ["task-20001"]);
  assert.deepEqual(
    supabaseShared.items.map((item) => item.id),
    ["task-20002", "task-20003", "task-20004", "task-20005"],
  );
  assert.equal(supabaseShared.items[0].parentTaskId, "hidden-parent");

  const taskQueries = source.logs.filter((log) => log.table === "tasks");
  assert.equal(taskQueries.length, 2);
  assert.ok(taskQueries.some((log) => log.filters.some(
    (filter) =>
      filter.kind === "eq" &&
      filter.column === "is_shared" &&
      filter.value === false,
  )));
  assert.ok(taskQueries.some((log) => log.filters.some(
    (filter) =>
      filter.kind === "eq" &&
      filter.column === "is_shared" &&
      filter.value === true,
  )));
  assert.equal(taskQueries.some((log) => log.filters.some(
    (filter) =>
      (filter.kind === "eq" || filter.kind === "neq") &&
      filter.column === "routing_status",
  )), false);

  const directionalSource = fakeSupabaseClient({
    tasks: collaborationRows,
    assignees,
  });
  const directionalSupabase = createSupabaseTaskReadRepository(
    directionalSource.client,
  );
  const [incoming, outgoing, mockIncoming, mockOutgoing] = await Promise.all([
    directionalSupabase.listTasks({
      collaboration: "incoming",
      collaborationDepartmentIds: ["dept-b"],
      pageSize: 100,
    }),
    directionalSupabase.listTasks({
      collaboration: "outgoing",
      collaborationDepartmentIds: ["dept-a"],
      pageSize: 100,
    }),
    mock.listTasks({
      collaboration: "incoming",
      collaborationDepartmentIds: ["dept-b"],
      pageSize: 100,
    }),
    mock.listTasks({
      collaboration: "outgoing",
      collaborationDepartmentIds: ["dept-a"],
      pageSize: 100,
    }),
  ]);
  assert.deepEqual(incoming, mockIncoming);
  assert.deepEqual(outgoing, mockOutgoing);
  assert.equal(directionalSource.logs
    .filter((log) => log.table === "tasks")
    .every((log) => log.filters.some(
      (filter) =>
        filter.kind === "eq" &&
        filter.column === "is_shared" &&
        filter.value === true,
    )), true);
});

test("assignee and collaboration combinations remain server-filtered and paginated", async () => {
  const combinedRows = Array.from({ length: 30 }, (_, index) =>
    taskRow(30_000 + index, {
      department_id: "dept-a",
      requesting_department_id: "dept-a",
      executing_department_id: index % 2 === 0 ? "dept-b" : "dept-a",
      routing_status: "not_required",
      status: index % 3 === 0 ? "completed" : "not_started",
      priority: index % 5 === 0 ? "high" : "medium",
      planned_date: `2026-10-${String(index + 1).padStart(2, "0")}`,
      due_date: `2026-11-${String((index % 20) + 1).padStart(2, "0")}`,
    }),
  );
  const combinedAssignments = combinedRows.map((row) =>
    assigneeRow(row, "combined-employee"),
  );

  const sharedSource = fakeSupabaseClient({
    tasks: combinedRows,
    assignees: combinedAssignments,
  });
  const shared = await createSupabaseTaskReadRepository(sharedSource.client).listTasks({
    assigneeId: "combined-employee",
    collaboration: "shared",
    page: 2,
    pageSize: 5,
  });
  assert.equal(shared.items.length, 5);
  assert.equal(shared.hasNextPage, true);
  assert.equal(new Set(shared.items.map((item) => item.id)).size, 5);
  assert.equal(sharedSource.count("tasks"), 1);
  assert.equal(sharedSource.count("task_assignees"), 1);
  assert.ok(sharedSource.count("goals") <= 1);

  const internalSource = fakeSupabaseClient({
    tasks: combinedRows,
    assignees: combinedAssignments,
  });
  const internal = await createSupabaseTaskReadRepository(internalSource.client).listTasks({
    assigneeId: "combined-employee",
    collaboration: "internal",
    page: 3,
    pageSize: 5,
  });
  assert.equal(internal.items.length, 5);
  assert.equal(internal.hasNextPage, false);
  assert.equal(new Set(internal.items.map((item) => item.id)).size, 5);
  assert.equal(internalSource.count("tasks"), 1);
  assert.equal(internalSource.count("task_assignees"), 1);
  assert.ok(internalSource.count("goals") <= 1);

  const combinedSource = fakeSupabaseClient({
    tasks: combinedRows,
    assignees: combinedAssignments,
  });
  const combined = await createSupabaseTaskReadRepository(combinedSource.client).listTasks({
    assigneeId: "combined-employee",
    collaboration: "shared",
    statuses: ["completed"],
    priorities: ["high"],
    departmentId: "dept-a",
    period: { dateFrom: "2026-10-01", dateTo: "2026-10-30" },
    pageSize: 10,
  });
  const expected = combinedRows.filter(
    (row) =>
      row.is_shared &&
      row.status === "completed" &&
      row.priority === "high" &&
      row.planned_date >= "2026-10-01" &&
      row.planned_date <= "2026-10-30",
  );
  assert.deepEqual(
    combined.items.map((item) => item.id),
    expected.map((row) => row.id),
  );
  assert.equal(combined.hasNextPage, expected.length > 10);
  const taskQuery = combinedSource.logs.find((log) => log.table === "tasks");
  assert.ok(taskQuery?.filters.some(
    (filter) => filter.kind === "eq" && filter.column === "is_shared",
  ));
  assert.ok(taskQuery?.filters.some(
    (filter) => filter.kind === "in" && filter.column === "status",
  ));
  assert.ok(taskQuery?.filters.some(
    (filter) => filter.kind === "in" && filter.column === "priority",
  ));
  assert.ok(taskQuery?.filters.some((filter) => filter.kind === "or"));
  assert.ok(taskQuery?.filters.some(
    (filter) => filter.kind === "gte" && filter.column === "planned_date",
  ));
  assert.ok(taskQuery?.filters.some(
    (filter) => filter.kind === "lte" && filter.column === "planned_date",
  ));
  assert.deepEqual(taskQuery?.orders.map((order) => order.column), ["created_at", "id"]);
});

test("task detail reads one exact task and one batched assignee set", async () => {
  const selected = taskRow(90);
  const deleted = taskRow(91, { deleted_at: now });
  const source = fakeSupabaseClient({
    tasks: [selected, deleted],
    assignees: [
      assigneeRow(selected),
      assigneeRow(selected, "employee-b"),
      assigneeRow(deleted),
    ],
  });
  const repository = createSupabaseTaskReadRepository(source.client);
  const detail = await repository.getTaskDetailCore(selected.id);

  assert.equal(detail.task.id, selected.id);
  assert.deepEqual(detail.task.assigneeIds, ["employee-a", "employee-b"]);
  assert.equal(source.count("tasks"), 1);
  assert.equal(source.count("task_assignees"), 1);
  await assert.rejects(
    repository.getTaskDetailCore("missing"),
    /غير موجود أو لا تملك صلاحية الوصول إليه/,
  );
  await assert.rejects(
    repository.getTaskDetailCore(deleted.id),
    /غير موجود أو لا تملك صلاحية الوصول إليه/,
  );
});

test("children and goal pages query only their exact relation without per-row reads", async () => {
  const parent = taskRow(100);
  const children = Array.from({ length: 14 }, (_, index) =>
    taskRow(110 + index, { parent_task_id: parent.id, goal_id: "goal-target" }),
  );
  const unrelated = taskRow(200, { parent_task_id: "another", goal_id: "another-goal" });
  const source = fakeSupabaseClient({
    tasks: [parent, ...children, unrelated],
    assignees: children.map((row) => assigneeRow(row)),
  });
  const repository = createSupabaseTaskReadRepository(source.client);

  const childPage = await repository.listTaskChildren({
    parentTaskId: parent.id,
    page: 2,
    pageSize: 5,
  });
  const goalPage = await repository.listGoalTasks({
    goalId: "goal-target",
    page: 1,
    pageSize: 10,
  });

  assert.equal(childPage.total, 14);
  assert.equal(childPage.items.length, 5);
  assert.equal(childPage.items.every((item) => item.parentTaskId === parent.id), true);
  assert.equal(goalPage.hasNextPage, true);
  assert.equal(goalPage.items.length, 10);
  assert.equal(goalPage.items.every((item) => item.goalId === "goal-target"), true);
  assert.equal(source.count("tasks"), 2);
  assert.equal(source.count("task_assignees"), 1);
});

test("approval and routing queues preserve pending state and reviewer scope", async () => {
  const approvalA = taskRow(301, { department_id: "dept-a", approval_status: "pending", submitted_at: "2026-10-17T10:00:00.000Z" });
  const approvalB = taskRow(302, { department_id: "dept-b", approval_status: "pending" });
  const approved = taskRow(303, { department_id: "dept-a", approval_status: "approved" });
  const routing = taskRow(304, { routing_status: "pending_management", routing_submitted_at: "2026-10-17T11:00:00.000Z" });
  const routed = taskRow(305, { routing_status: "routed_external" });
  const queueRows = [approvalA, approvalB, approved, routing, routed];
  const source = fakeSupabaseClient({
    tasks: queueRows,
    assignees: queueRows.map((row) => assigneeRow(row)),
  });
  const repository = createSupabaseTaskReadRepository(source.client);

  const approvals = await repository.listTaskApprovals({
    reviewer: user("department_supervisor"),
    page: 1,
    pageSize: 10,
  });
  const routingQueue = await repository.listTaskRouting({
    reviewer: user("management"),
    page: 1,
    pageSize: 10,
  });

  assert.deepEqual(approvals.items.map((task) => task.id), [approvalA.id]);
  assert.equal(approvals.total, 1);
  assert.deepEqual(routingQueue.items.map((task) => task.id), [routing.id]);
  assert.equal(routingQueue.total, 1);
  assert.equal(source.count("task_assignees"), 2);
});

test("approval and routing queues paginate their scoped server results", async () => {
  const approvalRows = Array.from({ length: 12 }, (_, index) =>
    taskRow(600 + index, {
      department_id: "dept-a",
      approval_status: "pending",
      submitted_at: `2026-10-17T${String(index).padStart(2, "0")}:00:00.000Z`,
    }),
  );
  const routingRows = Array.from({ length: 12 }, (_, index) =>
    taskRow(700 + index, {
      routing_status: "pending_management",
      routing_submitted_at: `2026-10-17T${String(index).padStart(2, "0")}:30:00.000Z`,
    }),
  );
  const queueRows = [...approvalRows, ...routingRows];
  const source = fakeSupabaseClient({
    tasks: queueRows,
    assignees: queueRows.map((row) => assigneeRow(row)),
  });
  const repository = createSupabaseTaskReadRepository(source.client);

  const approvals = await repository.listTaskApprovals({
    reviewer: user("department_supervisor"),
    page: 2,
    pageSize: 5,
  });
  const routingQueue = await repository.listTaskRouting({
    reviewer: user("management"),
    page: 2,
    pageSize: 5,
  });

  assert.equal(approvals.total, 12);
  assert.equal(approvals.page, 2);
  assert.equal(approvals.pageCount, 3);
  assert.equal(approvals.items.length, 5);
  assert.equal(routingQueue.total, 12);
  assert.equal(routingQueue.page, 2);
  assert.equal(routingQueue.pageCount, 3);
  assert.equal(routingQueue.items.length, 5);
});

test("mock and Supabase implementations expose equivalent list/detail contract shapes", async () => {
  const selectedRows = rows.slice(0, 12);
  const source = fakeSupabaseClient({
    tasks: selectedRows,
    assignees: selectedRows.map((row) => assigneeRow(row)),
  });
  const supabase = createSupabaseTaskReadRepository(source.client);
  const mock = createMockTaskReadRepository({
    tasks: selectedRows.map((row) => mapTaskRow(row, ["employee-a"])),
  });
  const query = { page: 2, pageSize: 5, sortField: "createdAt" as const };

  const [supabasePage, mockPage] = await Promise.all([
    supabase.listTasks(query),
    mock.listTasks(query),
  ]);
  assert.deepEqual(mockPage, supabasePage);
  assert.deepEqual(
    await mock.getTaskDetailCore(selectedRows[0].id),
    await supabase.getTaskDetailCore(selectedRows[0].id),
  );
  await assert.rejects(mock.getTaskDetailCore("missing"), TaskReadNotFoundError);
});

test("mock parity covers children, goal, approval and routing contracts", async () => {
  const parent = taskRow(800);
  const child = taskRow(801, { parent_task_id: parent.id, goal_id: "goal-parity" });
  const approval = taskRow(802, {
    department_id: "dept-a",
    approval_status: "pending",
  });
  const routing = taskRow(803, { routing_status: "pending_management" });
  const parityRows = [parent, child, approval, routing];
  const source = fakeSupabaseClient({
    tasks: parityRows,
    assignees: parityRows.map((row) => assigneeRow(row)),
  });
  const supabase = createSupabaseTaskReadRepository(source.client);
  const mock = createMockTaskReadRepository({
    tasks: parityRows.map((row) => mapTaskRow(row, ["employee-a"])),
  });
  const supervisor = user("department_supervisor");
  const management = user("management");

  const pairs = await Promise.all([
    Promise.all([
      supabase.listTaskChildren({ parentTaskId: parent.id }),
      mock.listTaskChildren({ parentTaskId: parent.id }),
    ]),
    Promise.all([
      supabase.listGoalTasks({ goalId: "goal-parity" }),
      mock.listGoalTasks({ goalId: "goal-parity" }),
    ]),
    Promise.all([
      supabase.listTaskApprovals({ reviewer: supervisor }),
      mock.listTaskApprovals({ reviewer: supervisor }),
    ]),
    Promise.all([
      supabase.listTaskRouting({ reviewer: management }),
      mock.listTaskRouting({ reviewer: management }),
    ]),
  ]);

  for (const [supabaseResult, mockResult] of pairs) {
    assert.deepEqual(mockResult, supabaseResult);
  }
});

function repositoryWithDetail(
  base: TaskReadRepository,
  getTaskDetailCore: TaskReadRepository["getTaskDetailCore"],
): TaskReadRepository {
  return {
    listTasks: (query) => base.listTasks(query),
    getTaskDetailCore,
    listTaskChildren: (query) => base.listTaskChildren(query),
    listTaskChildrenBatch: (query) => base.listTaskChildrenBatch(query),
    listGoalTasks: (query) => base.listGoalTasks(query),
    listTaskApprovals: (query) => base.listTaskApprovals(query),
    listTaskRouting: (query) => base.listTaskRouting(query),
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolver) => {
    resolve = resolver;
  });
  return { promise, resolve };
}

test("identical concurrent reads deduplicate while different query keys stay independent", async () => {
  const task = mapTaskRow(taskRow(401), ["employee-a"]);
  const base = createMockTaskReadRepository({ tasks: [task] });
  const pending = deferred<{ task: Task }>();
  let calls = 0;
  const source = repositoryWithDetail(base, async () => {
    calls += 1;
    return pending.promise;
  });
  const repository = new SessionIsolatedTaskReadRepository(source);
  const identity = { userId: "user-a", role: "employee" as const };
  repository.setIdentity(identity);

  const first = repository.getTaskDetailCore(task.id);
  const duplicate = repository.getTaskDetailCore(task.id);
  const different = repository.getTaskDetailCore("different");
  assert.equal(calls, 0);
  await Promise.resolve();
  assert.equal(calls, 2);
  assert.strictEqual(first, duplicate);
  assert.notStrictEqual(first, different);
  pending.resolve({ task });
  await Promise.all([first, duplicate, different]);
  assert.equal(repository.getInFlightCount(), 0);
  assert.equal(
    taskReadQueryKeys.detail(identity, task.id),
    taskReadQueryKeys.detail(identity, task.id),
  );
  assert.equal(
    taskReadQueryKeys.list(identity, {}),
    taskReadQueryKeys.list(identity, {
      page: 1,
      pageSize: 10,
      timing: "all",
      scope: "all",
      collaboration: "all",
      sortField: "createdAt",
      sortDirection: "asc",
    }),
  );
});

test("logout and user/support-session changes never share an earlier user's promise", async () => {
  const taskA = mapTaskRow(taskRow(501), ["employee-a"]);
  const taskB = mapTaskRow(taskRow(502), ["employee-b"]);
  const base = createMockTaskReadRepository({ tasks: [taskA, taskB] });
  const requests = [deferred<{ task: Task }>(), deferred<{ task: Task }>()];
  let calls = 0;
  const source = repositoryWithDetail(base, async () => {
    const request = requests[calls];
    calls += 1;
    return request.promise;
  });
  const repository = new SessionIsolatedTaskReadRepository(source);

  repository.setIdentity({ userId: "user-a", role: "employee" });
  const first = repository.getTaskDetailCore("shared-id");
  await Promise.resolve();
  repository.setIdentity({
    userId: "user-b",
    role: "super_admin",
    supportSessionId: "support-2",
  });
  const second = repository.getTaskDetailCore("shared-id");
  await Promise.resolve();

  assert.equal(calls, 2);
  assert.notStrictEqual(first, second);
  requests[0].resolve({ task: taskA });
  requests[1].resolve({ task: taskB });
  assert.equal((await first).task.id, taskA.id);
  assert.equal((await second).task.id, taskB.id);

  assert.notEqual(
    taskReadQueryKeys.detail(
      { userId: "platform", role: "super_admin", supportAccessActive: false },
      "shared-id",
    ),
    taskReadQueryKeys.detail(
      { userId: "platform", role: "super_admin", supportAccessActive: true },
      "shared-id",
    ),
  );

  repository.reset();
  assert.throws(() => repository.getTaskDetailCore("shared-id"), TaskReadSessionRequiredError);
  assert.equal(repository.getInFlightCount(), 0);
});

test("a failed query key does not poison an unrelated targeted read", async () => {
  const task = mapTaskRow(taskRow(901), ["employee-a"]);
  const base = createMockTaskReadRepository({ tasks: [task] });
  const source: TaskReadRepository = {
    listTasks: (query) => base.listTasks(query),
    getTaskDetailCore: (taskId) => base.getTaskDetailCore(taskId),
    listTaskChildren: (query) => base.listTaskChildren(query),
    listTaskChildrenBatch: (query) => base.listTaskChildrenBatch(query),
    listGoalTasks: async () => {
      throw new Error("goal page failed");
    },
    listTaskApprovals: (query) => base.listTaskApprovals(query),
    listTaskRouting: (query) => base.listTaskRouting(query),
  };
  const repository = new SessionIsolatedTaskReadRepository(source);
  repository.setIdentity({ userId: "user-a", role: "employee" });

  await assert.rejects(repository.listGoalTasks({ goalId: "goal-a" }), /goal page failed/);
  const detail = await repository.getTaskDetailCore(task.id);
  assert.equal(detail.task.id, task.id);
  assert.equal(repository.getInFlightCount(), 0);
});
