import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { applyDeletedTaskReconciliation } from "@/data/providers/supabase-data-provider";
import { canDeletePendingTask } from "@/lib/permissions";
import {
  getPendingTaskDeletionReasonError,
  isTaskDeletionReasonCode,
} from "@/lib/task-deletion";
import type {
  Task,
  TaskActivityEvent,
  TaskApprovalEvent,
  TaskMessage,
  TaskNonCompletionReport,
  TaskPauseEntry,
  TaskRoutingEvent,
  TaskThreadRead,
  TaskTimeEntry,
  User,
} from "@/types";

const now = "2026-09-12T09:00:00.000Z";

function user(overrides: Partial<User> = {}): User {
  return {
    id: "supervisor-a",
    fullName: "مشرف القسم",
    email: "supervisor@example.invalid",
    username: "supervisor",
    role: "department_supervisor",
    departmentId: "department-a",
    departmentIds: ["department-a", "department-b"],
    taskTimerEnabled: true,
    isActive: true,
    lastLoginAt: now,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function task(overrides: Partial<Task> = {}): Task {
  return {
    id: "task-pending",
    title: "مهمة بانتظار الاعتماد",
    notes: "",
    day: "saturday",
    plannedDate: "2026-09-12",
    dueDate: "2026-09-13",
    departmentId: "department-b",
    parentTaskId: null,
    requestingDepartmentId: "department-b",
    executingDepartmentId: "department-b",
    responsibleSupervisorId: null,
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
    goalId: null,
    assigneeIds: ["employee-b"],
    priority: "medium",
    status: "not_started",
    approvalStatus: "pending",
    submittedAt: now,
    reviewedAt: null,
    reviewedBy: null,
    approvalNote: null,
    completedAt: null,
    timerEnabled: false,
    estimatedMinutes: null,
    delayDays: 0,
    archivedAt: null,
    deletedAt: null,
    createdBy: "employee-b",
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

test("supervisor eligibility uses primary and additional verified department memberships", () => {
  const supervisor = user();
  assert.equal(canDeletePendingTask(supervisor, task({ departmentId: "department-a" })), true);
  assert.equal(canDeletePendingTask(supervisor, task({ departmentId: "department-b" })), true);
  assert.equal(canDeletePendingTask(supervisor, task({ departmentId: "department-c" })), false);
});

test("only supervisors or active-support super admins pass the client eligibility guard", () => {
  assert.equal(canDeletePendingTask(user({ role: "admin" }), task()), false);
  assert.equal(canDeletePendingTask(user({ role: "management" }), task()), false);
  assert.equal(canDeletePendingTask(user({ role: "employee", id: "employee-b" }), task()), false);
  assert.equal(canDeletePendingTask(user({ role: "super_admin", supportAccessActive: false }), task()), false);
  assert.equal(canDeletePendingTask(user({ role: "super_admin", supportAccessActive: true }), task()), true);
});

test("pending, changes requested, and rejected not-started tasks are eligible", () => {
  assert.equal(canDeletePendingTask(user(), task({ approvalStatus: "pending" })), true);
  assert.equal(canDeletePendingTask(user(), task({ approvalStatus: "changes_requested" })), true);
  assert.equal(canDeletePendingTask(user(), task({ approvalStatus: "rejected" })), true);
});

test("approved or execution-state tasks are not eligible", () => {
  assert.equal(canDeletePendingTask(user(), task({ approvalStatus: "approved" })), false);
  for (const status of [
    "in_progress",
    "completed",
    "not_completed",
    "overdue",
    "on_hold",
    "cancelled",
  ] as const) {
    assert.equal(canDeletePendingTask(user(), task({ status })), false, status);
  }
  assert.equal(canDeletePendingTask(user(), task({ archivedAt: now })), false);
  assert.equal(canDeletePendingTask(user(), task({ deletedAt: now })), false);
});

test("deletion reason contract matches the database whitelist and detail bounds", () => {
  assert.equal(getPendingTaskDeletionReasonError({ reasonCode: "" }), "يرجى تحديد سبب حذف صحيح.");
  assert.equal(isTaskDeletionReasonCode("staging_demo_cleanup"), false);
  assert.equal(getPendingTaskDeletionReasonError({ reasonCode: "staging_demo_cleanup" }), "يرجى تحديد سبب حذف صحيح.");
  assert.equal(getPendingTaskDeletionReasonError({ reasonCode: "other" }), "اكتب تفاصيل سبب الحذف.");
  assert.equal(getPendingTaskDeletionReasonError({ reasonCode: "other", reasonDetails: "1234" }), "تفاصيل سبب الحذف يجب ألا تقل عن 5 أحرف.");
  assert.equal(getPendingTaskDeletionReasonError({ reasonCode: "other", reasonDetails: "سبب صحيح" }), null);
  assert.equal(getPendingTaskDeletionReasonError({ reasonCode: "other", reasonDetails: "x".repeat(501) }), "تفاصيل سبب الحذف يجب ألا تتجاوز 500 حرف.");
});

test("successful reconciliation removes every task-scoped local collection", () => {
  const targetTask = task();
  const otherTask = task({ id: "task-other" });
  const scoped = { taskId: targetTask.id };
  const other = { taskId: otherTask.id };
  const next = applyDeletedTaskReconciliation({
    tasks: [targetTask, otherTask],
    timeEntries: [scoped, other] as TaskTimeEntry[],
    timePauses: [scoped, other] as TaskPauseEntry[],
    nonCompletionReports: [scoped, other] as TaskNonCompletionReport[],
    taskActivityEvents: [scoped, other] as TaskActivityEvent[],
    taskMessages: [scoped, other] as TaskMessage[],
    taskThreadReads: [scoped, other] as TaskThreadRead[],
    taskApprovalEvents: [scoped, other] as TaskApprovalEvent[],
    taskRoutingEvents: [scoped, other] as TaskRoutingEvent[],
  }, targetTask.id);

  assert.deepEqual(next.tasks.map(({ id }) => id), [otherTask.id]);
  for (const collection of [
    next.timeEntries,
    next.timePauses,
    next.nonCompletionReports,
    next.taskActivityEvents,
    next.taskMessages,
    next.taskThreadReads,
    next.taskApprovalEvents,
    next.taskRoutingEvents,
  ]) {
    assert.deepEqual(collection.map((item) => item.taskId), [otherTask.id]);
  }
});

test("application path is audited, targeted, and keeps server-owned authorization inputs", () => {
  const adapterSource = readFileSync(new URL("../src/data/supabase/adapter.ts", import.meta.url), "utf8");
  const providerSource = readFileSync(new URL("../src/data/providers/supabase-data-provider.tsx", import.meta.url), "utf8");
  const adapterFlow = adapterSource.slice(
    adapterSource.indexOf("async deletePendingTask("),
    adapterSource.indexOf("private async updateTaskLifecycle("),
  );
  const flow = providerSource.slice(
    providerSource.indexOf("async function deletePendingTask("),
    providerSource.indexOf("async function archiveTask("),
  );

  assert.match(adapterFlow, /this\.client\.rpc\("delete_pending_task"/);
  assert.doesNotMatch(adapterSource, /this\.client\.rpc\("soft_delete_task"/);
  assert.doesNotMatch(adapterFlow, /p_(?:role|department|actor|support|delete_mode)/);
  assert.match(flow, /await requireAdapter\(\)\.deletePendingTask\(input\)/);
  assert.match(flow, /applyDeletedTaskReconciliation\(current, input\.taskId\)/);
  assert.match(flow, /void loadNotificationsForUser\(actor\.id\)/);
  assert.doesNotMatch(flow, /refreshSnapshot|\bmutate\(/);
  assert.ok(flow.indexOf("await requireAdapter().deletePendingTask(input)") < flow.indexOf("setSnapshot"));
});

test("approval and details surfaces use the reason dialog and clean stale deep links", () => {
  const approvalSource = readFileSync(new URL("../src/features/tasks/task-approval.tsx", import.meta.url), "utf8");
  const tasksSource = readFileSync(new URL("../src/features/tasks/tasks-module.tsx", import.meta.url), "utf8");
  const dialogSource = readFileSync(new URL("../src/features/tasks/pending-task-deletion-dialog.tsx", import.meta.url), "utf8");

  assert.match(approvalSource, /canDeletePendingTask\(currentUser, task\)/);
  assert.match(approvalSource, /router\.replace\("\/task-approvals"\)/);
  assert.match(tasksSource, /const deletable = canDeletePendingTask\(currentUser, task\)/);
  assert.match(tasksSource, /onDeleted=\{\(\) => router\.replace\("\/tasks"\)\}/);
  assert.match(dialogSource, /سيتم حذف المهمة غير المعتمدة/);
  assert.match(dialogSource, /if \(deletingRef\.current\) return/);
  assert.match(
    dialogSource,
    /variant="danger"[\s\S]*?disabled=\{isDeleting\}[\s\S]*?loading=\{isDeleting\}/,
  );
  assert.match(dialogSource, /تم حذف المهمة وتسجيل العملية بنجاح/);
});
