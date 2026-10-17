import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  applyGoalMutationReconciliation,
  applyTaskMutationReconciliation,
  applyTaskTimerMutationReconciliation,
  executeConfirmedMutation,
} from "@/data/providers/supabase-data-provider";
import type { Goal, Task, TaskTimeEntry } from "@/types";

const providerSource = readFileSync(
  new URL("../src/data/providers/supabase-data-provider.tsx", import.meta.url),
  "utf8",
);
const adapterSource = readFileSync(
  new URL("../src/data/supabase/adapter.ts", import.meta.url),
  "utf8",
);
const taskApprovalSource = readFileSync(
  new URL("../src/features/tasks/task-approval.tsx", import.meta.url),
  "utf8",
);

const now = "2026-09-17T09:00:00.000Z";
const reconciliationDate = new Date(now);

function task(overrides: Partial<Task> = {}): Task {
  return {
    id: "task-1",
    title: "مهمة اعتماد",
    notes: "",
    day: "thursday",
    plannedDate: "2026-09-17",
    dueDate: "2026-09-30",
    departmentId: "department-1",
    parentTaskId: null,
    requestingDepartmentId: "department-1",
    executingDepartmentId: "department-1",
    responsibleSupervisorId: "supervisor-1",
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
    goalId: "goal-1",
    assigneeIds: ["employee-1"],
    priority: "medium",
    status: "not_started",
    approvalStatus: "approved",
    submittedAt: now,
    reviewedAt: now,
    reviewedBy: "supervisor-1",
    approvalNote: null,
    completedAt: null,
    timerEnabled: false,
    estimatedMinutes: null,
    delayDays: 0,
    archivedAt: null,
    deletedAt: null,
    createdBy: "employee-1",
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function goal(overrides: Partial<Goal> = {}): Goal {
  return {
    id: "goal-1",
    title: "هدف تشغيلي",
    description: "",
    type: "annual",
    year: 2026,
    quarter: null,
    month: null,
    weekNumber: null,
    departmentId: "department-1",
    ownerId: "supervisor-1",
    parentGoalId: null,
    startDate: "2026-01-01",
    endDate: "2026-12-31",
    status: "in_progress",
    approvalStatus: "approved",
    submittedAt: now,
    submittedBy: "supervisor-1",
    approvedAt: now,
    approvedBy: "management-1",
    approvalNote: null,
    taskCount: 1,
    completedTaskCount: 0,
    progress: 0,
    archivedAt: null,
    deletedAt: null,
    createdBy: "supervisor-1",
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function sourceFlow(source: string, start: string, end: string): string {
  const startIndex = source.indexOf(start);
  assert.ok(startIndex >= 0, `Missing flow start: ${start}`);
  const endIndex = source.indexOf(end, startIndex + start.length);
  assert.ok(endIndex > startIndex, `Missing flow end: ${end}`);
  return source.slice(startIndex, endIndex);
}

test("confirmed primary success is returned even when reconciliation throws", async () => {
  const result = await executeConfirmedMutation(
    async () => ({ id: "confirmed" }),
    () => {
      throw new Error("follow-up failed");
    },
  );

  assert.deepEqual(result, { id: "confirmed" });
});

test("real primary failures still reject and skip reconciliation", async () => {
  const primaryError = new Error("primary RPC failed");
  let reconciled = false;

  await assert.rejects(
    executeConfirmedMutation(
      async () => {
        throw primaryError;
      },
      () => {
        reconciled = true;
      },
    ),
    primaryError,
  );
  assert.equal(reconciled, false);
});

test("task reconciliation updates task and dashboard goal metrics immediately", () => {
  const initial = {
    marker: "preserved",
    tasks: [task()],
    goals: [goal()],
  };
  const completed = task({
    status: "completed",
    completedAt: now,
    progress: 100,
  });

  const next = applyTaskMutationReconciliation(
    initial,
    completed,
    reconciliationDate,
  );

  assert.equal(next.marker, "preserved");
  assert.equal(next.tasks.find((item) => item.id === completed.id)?.status, "completed");
  assert.equal(next.goals[0].completedTaskCount, 1);
  assert.equal(next.goals[0].progress, 100);
  assert.equal(next.goals[0].status, "achieved");
});

test("goal approval reconciliation preserves derived metrics from local tasks", () => {
  const approved = goal({
    approvalStatus: "approved",
    taskCount: 0,
    completedTaskCount: 0,
    progress: 0,
  });
  const next = applyGoalMutationReconciliation(
    {
      tasks: [task({ status: "completed", completedAt: now, progress: 100 })],
      goals: [goal({ approvalStatus: "pending", approvedAt: null, approvedBy: null })],
    },
    approved,
    reconciliationDate,
  );

  assert.equal(next.goals[0].approvalStatus, "approved");
  assert.equal(next.goals[0].taskCount, 1);
  assert.equal(next.goals[0].completedTaskCount, 1);
  assert.equal(next.goals[0].progress, 100);
});

test("timer reconciliation updates both task state and returned time entry", () => {
  const entry: TaskTimeEntry = {
    id: "entry-1",
    taskId: "task-1",
    profileId: "employee-1",
    startedAt: now,
    stoppedAt: null,
    durationSeconds: 0,
    createdAt: now,
  };
  const next = applyTaskTimerMutationReconciliation(
    { tasks: [task()], goals: [goal()], timeEntries: [] },
    task({ status: "in_progress" }),
    entry,
    reconciliationDate,
  );

  assert.equal(next.tasks[0].status, "in_progress");
  assert.deepEqual(next.timeEntries, [entry]);
});

test("affected provider mutations have zero blocking Full Snapshot refreshes", () => {
  const flows = [
    sourceFlow(providerSource, "async function reviewGoalApproval(", "async function markNotificationRead("),
    sourceFlow(providerSource, "async function setTaskStatus(", "async function toggleTaskCompletion("),
    sourceFlow(providerSource, "async function toggleTaskCompletion(", "async function startTaskTimer("),
    sourceFlow(providerSource, "async function reviewTaskApproval(", "async function submitCrossDepartmentTask("),
    sourceFlow(providerSource, "async function reviewTaskRouting(", "async function activateReturnedTask("),
  ];

  for (const flow of flows) {
    assert.doesNotMatch(flow, /refreshSnapshot/);
    assert.doesNotMatch(flow, /loadNotificationsForUser/);
    assert.doesNotMatch(flow, /return mutate\(/);
    assert.match(
      flow,
      /mutate(?:Task)?With(LocalReconciliation|TargetedTaskActivity)/,
    );
  }
});

test("task approval queue and selected modal derive immediately from reconciled task state", () => {
  const pageFlow = sourceFlow(
    taskApprovalSource,
    "export function TaskApprovalsPage()",
    "<TaskReviewModal",
  );
  const decisionFlow = sourceFlow(
    taskApprovalSource,
    "async function decide(",
    "return (",
  );
  const modalFooter = sourceFlow(
    taskApprovalSource,
    "footer={",
    "</div>",
  );

  assert.match(pageFlow, /task\.approvalStatus === "pending"/);
  assert.match(pageFlow, /accessiblePending\.find\(\(task\) => task\.id === selected\.id\)/);
  assert.match(decisionFlow, /await reviewTaskApproval\(activeTaskId/);
  assert.match(decisionFlow, /onOpenChange\(false\)/);
  assert.match(modalFooter, /disabled=\{decision !== null \|\| deleteOpen\}/);
});

test("primary RPC responses no longer wait for task or goal follow-up reads", () => {
  const flows = [
    sourceFlow(adapterSource, "async reviewGoalApproval(", "async markNotificationRead("),
    sourceFlow(adapterSource, "async reviewTaskApproval(", "async submitCrossDepartmentTask("),
    sourceFlow(adapterSource, "async reviewTaskRouting(", "async activateReturnedTask("),
    sourceFlow(adapterSource, "async setEmployeeTaskStatus(", "async startTaskTimer("),
    sourceFlow(adapterSource, "async markTaskNotCompleted(", "async recordTaskFirstView("),
  ];

  for (const flow of flows) {
    assert.doesNotMatch(flow, /this\.getTask\(/);
    assert.doesNotMatch(flow, /goalWithMetrics\(/);
  }
  assert.match(flows[0], /return mapGoalRow\(row\)/);
  assert.match(flows[1], /return mapTaskRow\(row, assigneeIds\)/);
  assert.match(flows[2], /return mapTaskRow\(row, assigneeIds\)/);
});

test("targeted task activity remains detached from confirmed mutation success", () => {
  const flow = sourceFlow(
    providerSource,
    "async function mutateWithTargetedTaskActivity",
    "function getUserById",
  );

  assert.match(
    flow,
    /await mutateTaskWithLocalReconciliation\(operation, reconcile\)/,
  );
  assert.match(flow, /void loadTaskActivityEvents\(taskId\)\.catch\(\(\) => undefined\)/);
  assert.doesNotMatch(flow, /refreshSnapshot/);
});
