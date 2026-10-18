import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import type { SupabaseClient } from "@supabase/supabase-js";

import {
  applyGoalTaskMetrics,
  createMockGoalDetailRepository,
  createSupabaseGoalDetailRepository,
} from "../src/data/goals";
import {
  isDirectTargetedGoalDetailRoute,
  shouldRunLegacySnapshot,
} from "../src/data/providers/snapshot-route-policy";
import type { Database } from "../src/data/supabase/database";
import { calculateGoalMetrics } from "../src/lib/calculations";
import type { Goal, Task } from "../src/types";

const root = new URL("../", import.meta.url);
const source = (path: string) => readFileSync(new URL(path, root), "utf8");

function goal(id: string): Goal {
  return {
    id,
    title: id,
    description: id,
    type: "weekly",
    year: 2099,
    quarter: 4,
    month: 12,
    weekNumber: 52,
    departmentId: "dept-a",
    ownerId: "owner-a",
    parentGoalId: null,
    startDate: "2099-12-20",
    endDate: "2099-12-31",
    status: "in_progress",
    approvalStatus: "approved",
    submittedAt: null,
    submittedBy: null,
    approvedAt: null,
    approvedBy: null,
    approvalNote: null,
    taskCount: 0,
    completedTaskCount: 0,
    progress: 0,
    archivedAt: null,
    deletedAt: null,
    createdBy: "owner-a",
    createdAt: "2099-12-20T00:00:00.000Z",
    updatedAt: "2099-12-20T00:00:00.000Z",
  };
}

function task(id: string, goalId: string, overrides: Partial<Task> = {}): Task {
  return {
    id,
    title: id,
    notes: "",
    departmentId: "dept-a",
    parentTaskId: null,
    requestingDepartmentId: "dept-a",
    executingDepartmentId: "dept-a",
    responsibleSupervisorId: "owner-a",
    requestedExecutingDepartmentId: null,
    routingStatus: "not_required",
    routingSubmittedAt: null,
    routingReviewedAt: null,
    routingReviewedBy: null,
    routingNote: null,
    executionMode: "employee",
    progress: 0,
    detailTaskCount: 0,
    completedDetailTaskCount: 0,
    goalId,
    assigneeIds: [],
    plannedDate: "2099-12-20",
    dueDate: "2099-12-31",
    day: "sunday",
    priority: "medium",
    status: "not_started",
    approvalStatus: "approved",
    submittedAt: null,
    reviewedAt: null,
    reviewedBy: null,
    approvalNote: null,
    startedAt: null,
    completedAt: null,
    completionNote: null,
    delayDays: 0,
    archivedAt: null,
    deletedAt: null,
    createdBy: "owner-a",
    createdAt: "2099-12-20T00:00:00.000Z",
    updatedAt: "2099-12-20T00:00:00.000Z",
    ...overrides,
  } as Task;
}

type MetricRow = {
  id: string;
  goal_id: string | null;
  parent_task_id: string | null;
  status: string;
  progress: number | null;
  approval_status: string | null;
  routing_status: string | null;
  archived_at: string | null;
  deleted_at: string | null;
};

type QueryCall = {
  filters: Array<{ kind: "eq" | "neq" | "is" | "in"; column: string; value: unknown }>;
  range: [number, number] | null;
  count: unknown;
};

function fakeMetricClient(rows: readonly MetricRow[]) {
  const calls: QueryCall[] = [];
  const client = {
    from(table: string) {
      assert.equal(table, "tasks");
      const call: QueryCall = { filters: [], range: null, count: null };
      calls.push(call);
      const execute = () => {
        let data = [...rows];
        for (const filter of call.filters) {
          if (filter.kind === "eq") {
            data = data.filter((row) => row[filter.column as keyof MetricRow] === filter.value);
          } else if (filter.kind === "neq") {
            data = data.filter((row) => row[filter.column as keyof MetricRow] !== filter.value);
          } else if (filter.kind === "is") {
            data = data.filter((row) => row[filter.column as keyof MetricRow] === filter.value);
          } else {
            const values = filter.value as readonly unknown[];
            data = data.filter((row) => values.includes(row[filter.column as keyof MetricRow]));
          }
        }
        data.sort((left, right) =>
          `${left.goal_id}:${left.id}`.localeCompare(`${right.goal_id}:${right.id}`),
        );
        if (call.range) data = data.slice(call.range[0], call.range[1] + 1);
        return { data, error: null };
      };
      const query = {
        select(_columns: string, options?: { count?: unknown }) {
          call.count = options?.count ?? null;
          return query;
        },
        eq(column: string, value: unknown) {
          call.filters.push({ kind: "eq", column, value });
          return query;
        },
        neq(column: string, value: unknown) {
          call.filters.push({ kind: "neq", column, value });
          return query;
        },
        is(column: string, value: null) {
          call.filters.push({ kind: "is", column, value });
          return query;
        },
        in(column: string, value: readonly unknown[]) {
          call.filters.push({ kind: "in", column, value });
          return query;
        },
        order() {
          return query;
        },
        range(from: number, to: number) {
          call.range = [from, to];
          return query;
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
  return { client: client as unknown as SupabaseClient<Database>, calls };
}

function row(id: string, goalId: string, overrides: Partial<MetricRow> = {}): MetricRow {
  return {
    id,
    goal_id: goalId,
    parent_task_id: null,
    status: "not_started",
    progress: 20,
    approval_status: "approved",
    routing_status: "not_required",
    archived_at: null,
    deleted_at: null,
    ...overrides,
  };
}

test("batch metrics load multiple Goal IDs and page beyond 1000 task rows", async () => {
  const targetId = "2c76d867-ad2a-421f-9d21-e4303ddf359e";
  const targetRows = [
    row("target-completed", targetId, { status: "completed", progress: 4 }),
    ...Array.from({ length: 6 }, (_, index) => row(`target-zero-${index}`, targetId, { progress: 0 })),
  ];
  const largeRows = Array.from({ length: 1005 }, (_, index) =>
    row(`large-${String(index).padStart(4, "0")}`, "goal-large"),
  );
  const excludedRows = [
    row("cancelled", targetId, { status: "cancelled", progress: 100 }),
    row("pending", targetId, { approval_status: "pending", progress: 100 }),
    row("routing", targetId, { routing_status: "pending_management", progress: 100 }),
    row("child", targetId, { parent_task_id: "target-zero-0", progress: 100 }),
    row("archived", targetId, { archived_at: "2099-12-21T00:00:00.000Z", progress: 100 }),
    row("deleted", targetId, { deleted_at: "2099-12-21T00:00:00.000Z", progress: 100 }),
  ];
  const sourceClient = fakeMetricClient([
    ...targetRows,
    row("partial", "goal-partial"),
    ...largeRows,
    ...excludedRows,
  ]);
  const repository = createSupabaseGoalDetailRepository(sourceClient.client);
  const goalIds = [targetId, "goal-partial", "goal-large", "goal-empty"];
  const metrics = await repository.loadGoalTaskMetricsBatch(goalIds);

  assert.deepEqual(metrics[targetId], { totalTasks: 7, completedTasks: 1, progress: 14.3 });
  assert.deepEqual(metrics["goal-partial"], { totalTasks: 1, completedTasks: 0, progress: 20 });
  assert.deepEqual(metrics["goal-large"], { totalTasks: 1005, completedTasks: 0, progress: 20 });
  assert.deepEqual(metrics["goal-empty"], { totalTasks: 0, completedTasks: 0, progress: 0 });
  assert.equal(sourceClient.calls.length, 3);
  assert.deepEqual(sourceClient.calls.map((call) => call.range), [[0, 499], [500, 999], [1000, 1499]]);
  assert.equal(sourceClient.calls.every((call) => call.count === null), true);
  assert.equal(sourceClient.calls.every((call) =>
    call.filters.some((filter) =>
      filter.kind === "in" && filter.column === "goal_id" && Array.isArray(filter.value) && filter.value.length === 4,
    )), true);
});

test("Mock batch uses canonical partial, completion, approval, routing and hierarchy semantics", async () => {
  const tasks = [
    task("complete", "goal-a", { status: "completed", progress: 5 }),
    task("partial", "goal-a", { status: "in_progress", progress: 20 }),
    task("cancelled", "goal-a", { status: "cancelled", progress: 100 }),
    task("pending", "goal-a", { approvalStatus: "pending", progress: 100 }),
    task("routing", "goal-a", { routingStatus: "pending_management", progress: 100 }),
    task("child", "goal-a", { parentTaskId: "partial", progress: 100 }),
    task("external", "goal-b", { routingStatus: "routed_external", progress: 20 }),
  ];
  const repository = createMockGoalDetailRepository({
    goals: [goal("goal-a"), goal("goal-b")],
    tasks,
    users: [],
    departments: [],
    approvalEvents: [],
  });
  const metrics = await repository.loadGoalTaskMetricsBatch(["goal-a", "goal-b"]);
  assert.deepEqual(metrics["goal-a"], { totalTasks: 2, completedTasks: 1, progress: 60 });
  assert.deepEqual(metrics["goal-b"], { totalTasks: 1, completedTasks: 0, progress: 20 });
});

test("Goal list and detail overlays resolve exactly the same metrics", async () => {
  const targetGoal = goal("goal-a");
  const tasks = [
    task("complete", "goal-a", { status: "completed", progress: 5 }),
    task("partial", "goal-a", { status: "in_progress", progress: 20 }),
  ];
  const repository = createMockGoalDetailRepository({
    goals: [targetGoal],
    tasks,
    users: [],
    departments: [],
    approvalEvents: [],
  });
  const listMetrics = (await repository.loadGoalTaskMetricsBatch([targetGoal.id]))[targetGoal.id];
  const detailMetrics = calculateGoalMetrics(targetGoal, tasks);
  assert.deepEqual(listMetrics, {
    totalTasks: detailMetrics.totalTasks,
    completedTasks: detailMetrics.completedTasks,
    progress: detailMetrics.progress,
  });
  assert.deepEqual(applyGoalTaskMetrics(targetGoal, listMetrics), {
    ...targetGoal,
    taskCount: 2,
    completedTaskCount: 1,
    progress: 60,
    status: "in_progress",
  });
});

test("Goal list metrics remain one batched loader with isolated unavailable UI", () => {
  const hook = source("src/features/goals/use-targeted-goal-list-metrics.ts");
  const page = source("src/features/goals/goals-module.tsx");
  const repository = source("src/data/goals/supabase.ts");
  assert.equal((page.match(/useTargetedGoalListMetrics\(/g) ?? []).length, 1);
  assert.match(hook, /loadGoalTaskMetricsBatch\(normalizedGoalIds\)/);
  assert.match(repository, /\.in\("goal_id", normalizedGoalIds\)/);
  assert.doesNotMatch(page, /goals\.map\([^)]*loadGoalTaskMetrics/);
  assert.match(page, /تعذر تحميل التقدم/);
  assert.match(hook, /data: current\.data/);
  assert.match(page, /applyGoalTaskMetrics/);
});

test("Goal list keeps its legacy Snapshot policy while exact detail remains targeted", () => {
  assert.equal(shouldRunLegacySnapshot("/goals", "initial"), true);
  assert.equal(isDirectTargetedGoalDetailRoute("/goals"), false);
  assert.equal(shouldRunLegacySnapshot("/goals/goal-a", "initial"), false);
});
