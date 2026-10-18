import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
  createMockGoalDetailRepository,
  SessionIsolatedGoalDetailRepository,
  type GoalDetailReadRepository,
} from "../src/data/goals";
import { createMockTaskReadRepository } from "../src/data/tasks";
import {
  isDirectTargetedGoalDetailRoute,
  shouldRunLegacySnapshot,
} from "../src/data/providers/snapshot-route-policy";
import type { Department, Goal, Task, User } from "../src/types";

const root = new URL("../", import.meta.url);
const source = (path: string) => readFileSync(new URL(path, root), "utf8");

function goal(overrides: Partial<Goal> = {}): Goal {
  return {
    id: "goal-a",
    title: "هدف موجه",
    description: "وصف الهدف الموجه",
    type: "weekly",
    year: 2026,
    quarter: 4,
    month: 10,
    weekNumber: 42,
    departmentId: "dept-a",
    ownerId: "owner-a",
    parentGoalId: null,
    startDate: "2026-10-12",
    endDate: "2026-10-18",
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
    createdAt: "2026-10-12T08:00:00.000Z",
    updatedAt: "2026-10-12T08:00:00.000Z",
    ...overrides,
  };
}

function task(id: string, overrides: Partial<Task> = {}): Task {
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
    goalId: "goal-a",
    assigneeIds: [],
    plannedDate: "2026-10-12",
    dueDate: "2026-10-18",
    day: "sunday",
    priority: "medium",
    status: "not_started",
    approvalStatus: "approved",
    submittedAt: "2026-10-12T08:00:00.000Z",
    submittedBy: "owner-a",
    approvedAt: "2026-10-12T08:00:00.000Z",
    approvedBy: "owner-a",
    approvalNote: null,
    startedAt: null,
    completedAt: null,
    completionNote: null,
    delayDays: 0,
    archivedAt: null,
    deletedAt: null,
    createdBy: "owner-a",
    createdAt: "2026-10-12T08:00:00.000Z",
    updatedAt: "2026-10-12T08:00:00.000Z",
    ...overrides,
  } as Task;
}

const owner = {
  id: "owner-a",
  fullName: "مالك الهدف",
  email: "owner@example.invalid",
  username: "owner",
  role: "department_supervisor",
  departmentId: "dept-a",
  departmentIds: ["dept-a"],
  avatarUrl: null,
  taskTimerEnabled: true,
  crossDepartmentRoutingOverride: "inherit",
  directRoutingDepartmentIds: [],
  isActive: true,
  lastLoginAt: null,
  createdAt: "2026-10-01T00:00:00.000Z",
  updatedAt: "2026-10-01T00:00:00.000Z",
} satisfies User;

const department = {
  id: "dept-a",
  name: "القسم",
  slug: "dept-a",
  supervisionMode: "single",
  isActive: true,
  displayOrder: 1,
  createdAt: "2026-10-01T00:00:00.000Z",
  updatedAt: "2026-10-01T00:00:00.000Z",
} satisfies Department;

test("only exact /goals/:id suppresses initial, poll and focus Full Snapshot", () => {
  assert.equal(isDirectTargetedGoalDetailRoute("/goals/goal-a"), true);
  for (const trigger of ["initial", "poll", "focus", "reminder"] as const) {
    assert.equal(shouldRunLegacySnapshot("/goals/goal-a", trigger), false);
  }
  assert.equal(shouldRunLegacySnapshot("/goals/goal-a", "mutation"), true);
  for (const route of ["/goals", "/goals/new", "/goals/goal-a/edit", "/goal-approvals"]) {
    assert.equal(isDirectTargetedGoalDetailRoute(route), false);
    assert.equal(shouldRunLegacySnapshot(route, "initial"), true);
  }
});

test("Supabase goal tasks use exact goal scope, page-size-plus-one and no exact count", () => {
  const code = source("src/data/tasks/supabase.ts");
  const start = code.indexOf("async listGoalTasks");
  const end = code.indexOf("async listTaskApprovals", start);
  const flow = code.slice(start, end);
  assert.match(flow, /\.eq\("goal_id", query\.goalId\)/);
  assert.match(flow, /\.range\(from, from \+ pageSize\)/);
  assert.match(flow, /rows\.length > pageSize/);
  assert.doesNotMatch(flow, /count:\s*"exact"/);
  assert.match(flow, /\.neq\("status", "cancelled"\)/);
});

test("visible primary task children load in one bounded batch without unused assignee reads", () => {
  const code = source("src/data/tasks/supabase.ts");
  const start = code.indexOf("async listTaskChildrenBatch");
  const end = code.indexOf("async listGoalTasks", start);
  const flow = code.slice(start, end);
  assert.match(flow, /\.in\("parent_task_id", parentTaskIds\)/);
  assert.match(flow, /\.limit\(limit\)/);
  assert.doesNotMatch(flow, /loadAssignees/);
  assert.equal((flow.match(/\.from\("tasks"\)/g) ?? []).length, 1);
});

test("goal detail reads are exact/scoped and relationship checks are existence-only", () => {
  const code = source("src/data/goals/supabase.ts");
  assert.match(code, /\.from\("goals"\)[\s\S]*?\.eq\("id", goalId\)[\s\S]*?\.maybeSingle\(\)/);
  assert.match(code, /\.from\("goal_approval_events"\)[\s\S]*?\.eq\("goal_id", goalId\)/);
  assert.match(code, /\.from\("tasks"\)[\s\S]*?\.eq\("goal_id", goalId\)[\s\S]*?\.limit\(1\)/);
  assert.match(code, /\.eq\("parent_goal_id", goalId\)[\s\S]*?\.limit\(1\)/);
  assert.match(code, /GOAL_METRIC_PAGE_SIZE = 500/);
  assert.match(code, /select\("goal_id,parent_task_id,status,progress,approval_status,routing_status,archived_at,deleted_at"\)/);
  assert.match(code, /\.in\("goal_id", normalizedGoalIds\)/);
  assert.match(code, /\.is\("parent_task_id", null\)/);
  assert.match(code, /\.eq\("approval_status", "approved"\)/);
  assert.match(code, /\.in\("routing_status", \["not_required", "routed_external"\]\)/);
  assert.match(code, /\.order\("goal_id", \{ ascending: true \}\)/);
  assert.match(code, /\.order\("id", \{ ascending: true \}\)/);
  assert.match(code, /calculateGoalTaskProgressSummary/);
  assert.doesNotMatch(code, /count:\s*"exact"/);
});

test("Mock targeted loading keeps direct tasks separate from nested children and metrics", async () => {
  const directCompleted = task("direct-completed", { status: "completed" });
  const directPending = task("direct-pending");
  const child = task("child", { goalId: null, parentTaskId: directPending.id });
  const cancelled = task("cancelled", { status: "cancelled" });
  const awaitingApproval = task("awaiting", { approvalStatus: "pending" });
  const otherGoal = task("other", { goalId: "goal-b" });
  const tasks = [directCompleted, directPending, child, cancelled, awaitingApproval, otherGoal];
  const taskRepository = createMockTaskReadRepository({ tasks, goals: [goal()] });
  const goalRepository = createMockGoalDetailRepository({
    goals: [goal(), goal({ id: "child-goal", parentGoalId: "goal-a" })],
    tasks,
    users: [owner],
    departments: [department],
    approvalEvents: [],
  });

  const directPage = await taskRepository.listGoalTasks({ goalId: "goal-a", pageSize: 10 });
  assert.deepEqual(
    new Set(directPage.items.map((item) => item.id)),
    new Set(["direct-completed", "direct-pending", "awaiting"]),
  );
  assert.equal(directPage.items.some((item) => item.id === child.id), false);
  const children = await taskRepository.listTaskChildrenBatch({
    parentTaskIds: directPage.items.map((item) => item.id),
  });
  assert.deepEqual(children.map((item) => item.id), [child.id]);
  assert.deepEqual(await goalRepository.loadGoalTaskMetrics("goal-a"), {
    totalTasks: 2,
    completedTasks: 1,
    progress: 50,
  });
  assert.deepEqual(await goalRepository.getDeletionRelationships("goal-a"), {
    hasTasks: true,
    hasChildGoals: true,
  });
});

test("new and old Goal tasks remain visible independently of a global 1000-row cap", async () => {
  const unrelated = Array.from({ length: 1005 }, (_, index) =>
    task(`unrelated-${String(index).padStart(4, "0")}`, { goalId: "goal-b" }),
  );
  const oldTask = task("goal-old", { createdAt: "2026-01-01T00:00:00.000Z" });
  const tasks = [...unrelated, oldTask];
  const repository = createMockTaskReadRepository({ tasks: () => tasks, goals: [goal()] });
  const before = await repository.listGoalTasks({ goalId: "goal-a", pageSize: 10 });
  assert.deepEqual(before.items.map((item) => item.id), [oldTask.id]);

  const newlyCreated = task("goal-new", { createdAt: "2026-10-18T12:00:00.000Z" });
  tasks.push(newlyCreated);
  const after = await repository.listGoalTasks({ goalId: "goal-a", pageSize: 10 });
  assert.deepEqual(after.items.map((item) => item.id), [oldTask.id, newlyCreated.id]);
  assert.equal(after.hasNextPage, false);
});

test("goal detail reader isolates concurrent requests by session identity", async () => {
  let calls = 0;
  let resolveGoal!: (value: Goal) => void;
  const pending = new Promise<Goal>((resolve) => {
    resolveGoal = resolve;
  });
  const repository: GoalDetailReadRepository = {
    getGoal: async () => {
      calls += 1;
      return pending;
    },
    getOptionalGoal: async () => null,
    getOwner: async () => null,
    getDepartment: async () => null,
    listApprovalEvents: async () => [],
    getDeletionRelationships: async () => ({ hasTasks: false, hasChildGoals: false }),
    loadGoalTaskMetrics: async () => ({ totalTasks: 0, completedTasks: 0, progress: 0 }),
    loadGoalTaskMetricsBatch: async () => ({}),
  };
  const isolated = new SessionIsolatedGoalDetailRepository(repository);
  isolated.setIdentity({ userId: "user-a", role: "employee" });
  const first = isolated.getGoal("goal-a");
  const second = isolated.getGoal("goal-a");
  resolveGoal(goal());
  assert.equal((await first).id, "goal-a");
  assert.equal((await second).id, "goal-a");
  assert.equal(calls, 1);
  isolated.setIdentity({ userId: "user-b", role: "employee" });
  await isolated.getGoal("goal-a");
  assert.equal(calls, 2);
});

test("goal detail UI uses targeted state, nested children and local retry boundaries", () => {
  const code = source("src/features/goals/goals-module.tsx");
  const hook = source("src/features/goals/use-targeted-goal-detail.ts");
  const start = code.indexOf("export function GoalDetailsPage");
  const flow = code.slice(start);
  assert.match(flow, /useTargetedGoalDetail\(goalId, taskPage\)/);
  assert.match(flow, /childrenByParent\.get\(task\.id\)/);
  assert.match(flow, /detail\.tasks\.reload/);
  assert.match(flow, /detail\.approval\.reload/);
  assert.match(flow, /detail\.relationships\.reload/);
  assert.match(flow, /TASK_APPROVAL_STATUS_LABELS\[task\.approvalStatus\]/);
  assert.doesNotMatch(flow, /tasks\.filter\(\(task\) => task\.goalId/);
  assert.doesNotMatch(flow, /goalApprovalEvents\.filter/);
  assert.match(hook, /calculateGoalTaskProgressSummary\(tasks\.data\.items\)/);
  assert.match(hook, /applyGoalTaskMetrics\(rawGoal, resolvedMetrics\.data\)/);
});

test("goal mutations resolve an exact Goal fallback and avoid post-action Full Snapshot", () => {
  const code = source("src/data/providers/supabase-data-provider.tsx");
  const archiveStart = code.indexOf("async function archiveGoal");
  const restoreStart = code.indexOf("async function restoreGoal", archiveStart);
  const archiveFlow = code.slice(archiveStart, restoreStart);
  assert.match(archiveFlow, /allGoals\.find/);
  assert.match(archiveFlow, /requireAdapter\(\)\.getGoal\(id\)/);
  assert.match(archiveFlow, /mutateWithLocalReconciliation/);
  const submitStart = code.indexOf("async function submitGoalForApproval");
  const reviewStart = code.indexOf("async function reviewGoalApproval", submitStart);
  const approvalFlows = code.slice(submitStart, reviewStart);
  assert.equal((approvalFlows.match(/mutateWithLocalReconciliation/g) ?? []).length, 2);
  assert.doesNotMatch(approvalFlows, /refreshSnapshot/);
});
