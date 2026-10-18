import assert from "node:assert/strict";
import test from "node:test";

import { calculateGoalMetrics } from "../src/lib/calculations";
import type { Goal, Task } from "../src/types";

function goal(overrides: Partial<Goal> = {}): Goal {
  return {
    id: "goal-progress",
    title: "هدف تقدم",
    description: "هدف لاختبار دلالة التقدم",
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
    goalId: "goal-progress",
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

test("Goal progress includes partial progress from one eligible primary task", () => {
  const metrics = calculateGoalMetrics(goal(), [task("partial", { progress: 20 })]);
  assert.equal(metrics.progress, 20);
  assert.equal(metrics.totalTasks, 1);
  assert.equal(metrics.completedTasks, 0);
});

test("Goal progress averages completed and partial primary tasks", () => {
  const metrics = calculateGoalMetrics(goal(), [
    task("complete", { status: "completed", progress: 100 }),
    task("partial", { status: "in_progress", progress: 20 }),
  ]);
  assert.equal(metrics.progress, 60);
  assert.equal(metrics.totalTasks, 2);
  assert.equal(metrics.completedTasks, 1);
});

test("Goal progress rounds a seven-task average to one decimal", () => {
  const tasks = [
    task("complete", { status: "completed", progress: 100 }),
    task("partial", { status: "in_progress", progress: 20 }),
    ...Array.from({ length: 5 }, (_, index) => task(`zero-${index}`)),
  ];
  const metrics = calculateGoalMetrics(goal(), tasks);
  assert.equal(metrics.progress, 17.1);
  assert.equal(metrics.totalTasks, 7);
  assert.equal(metrics.completedTasks, 1);
});

test("Goal progress counts a primary task once and never counts its subtasks", () => {
  const primary = task("primary", { progress: 20, detailTaskCount: 5, completedDetailTaskCount: 1 });
  const children = Array.from({ length: 5 }, (_, index) => task(`child-${index}`, {
    parentTaskId: primary.id,
    progress: index === 0 ? 100 : 0,
    status: index === 0 ? "completed" : "not_started",
  }));
  const metrics = calculateGoalMetrics(goal(), [primary, ...children]);
  assert.equal(metrics.progress, 20);
  assert.equal(metrics.totalTasks, 1);
  assert.equal(metrics.completedTasks, 0);
});

test("Goal progress excludes cancelled tasks", () => {
  const included = task("included", { progress: 20, routingStatus: "routed_external" });
  const metrics = calculateGoalMetrics(goal(), [
    included,
    task("cancelled", { status: "cancelled", progress: 100 }),
  ]);
  assert.equal(metrics.progress, 20);
  assert.equal(metrics.totalTasks, 1);
});

test("Goal progress excludes tasks pending approval", () => {
  const metrics = calculateGoalMetrics(goal(), [
    task("included", { progress: 20 }),
    task("pending", { approvalStatus: "pending", progress: 100 }),
  ]);
  assert.equal(metrics.progress, 20);
  assert.equal(metrics.totalTasks, 1);
});

test("Goal progress preserves deletion, archive and routing eligibility", () => {
  const included = task("included", { progress: 20, routingStatus: "routed_external" });
  const metrics = calculateGoalMetrics(goal(), [
    included,
    task("archived", { archivedAt: "2099-12-21T00:00:00.000Z", progress: 100 }),
    task("deleted", { deletedAt: "2099-12-21T00:00:00.000Z", progress: 100 }),
    task("routing", { routingStatus: "pending_management", progress: 100 }),
  ]);
  assert.equal(metrics.progress, 20);
  assert.equal(metrics.totalTasks, 1);
});

test("Completed tasks contribute 100 even when stored progress is inconsistent", () => {
  const metrics = calculateGoalMetrics(goal(), [
    task("complete", { status: "completed", progress: 15 }),
  ]);
  assert.equal(metrics.progress, 100);
  assert.equal(metrics.completedTasks, 1);
  assert.equal(metrics.status, "achieved");
});

test("Goal counts remain whole-task counts while progress stays fractional", () => {
  const metrics = calculateGoalMetrics(goal(), [
    task("complete", { status: "completed", progress: 5 }),
    task("partial", { status: "in_progress", progress: 20 }),
  ]);
  assert.equal(metrics.totalTasks, 2);
  assert.equal(metrics.completedTasks, 1);
  assert.equal(metrics.progress, 60);
  assert.equal(metrics.progressLabel, "1 من 2 مهام مكتملة");
});

test("Goal status is achieved only at 100 percent", () => {
  assert.equal(calculateGoalMetrics(goal(), [task("zero")]).status, "in_progress");
  assert.equal(
    calculateGoalMetrics(goal(), [task("partial", { progress: 99.9 })]).status,
    "in_progress",
  );
  assert.equal(
    calculateGoalMetrics(goal(), [task("complete", { status: "completed" })]).status,
    "achieved",
  );
});
