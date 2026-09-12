import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  applyDeletedGoalReconciliation,
} from "@/data/providers/supabase-data-provider";
import {
  getPendingGoalDeletionReasonError,
  getPendingGoalDeletionRelationshipError,
  isGoalDeletionReasonCode,
} from "@/lib/goal-deletion";
import { canDeletePendingGoal } from "@/lib/permissions";
import type { Goal, Task, User } from "@/types";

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

function goal(overrides: Partial<Goal> = {}): Goal {
  return {
    id: "goal-pending",
    title: "هدف بانتظار الاعتماد",
    description: "هدف تجريبي للحذف المدقق",
    type: "annual",
    year: 2026,
    quarter: null,
    month: null,
    weekNumber: null,
    departmentId: "department-b",
    ownerId: "supervisor-a",
    parentGoalId: null,
    startDate: "2026-01-01",
    endDate: "2026-12-31",
    status: "in_progress",
    approvalStatus: "pending",
    submittedAt: now,
    submittedBy: "supervisor-a",
    approvedAt: null,
    approvedBy: null,
    approvalNote: null,
    taskCount: 0,
    completedTaskCount: 0,
    progress: 0,
    archivedAt: null,
    deletedAt: null,
    createdBy: "supervisor-a",
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function linkedTask(overrides: Partial<Task> = {}): Task {
  return {
    id: "task-linked",
    title: "مهمة مرتبطة",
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
    goalId: "goal-pending",
    assigneeIds: ["employee-b"],
    priority: "medium",
    status: "cancelled",
    approvalStatus: "rejected",
    submittedAt: now,
    reviewedAt: now,
    reviewedBy: "supervisor-a",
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

test("supervisor deletion eligibility includes verified primary and additional departments", () => {
  const supervisor = user();
  assert.equal(canDeletePendingGoal(supervisor, goal({ departmentId: "department-a" })), true);
  assert.equal(canDeletePendingGoal(supervisor, goal({ departmentId: "department-b" })), true);
  assert.equal(canDeletePendingGoal(supervisor, goal({ departmentId: "department-c" })), false);
});

test("only supervisors or active-support super admins pass the client eligibility guard", () => {
  assert.equal(canDeletePendingGoal(user({ role: "admin" }), goal()), false);
  assert.equal(canDeletePendingGoal(user({ role: "management" }), goal()), false);
  assert.equal(canDeletePendingGoal(user({ role: "employee" }), goal()), false);
  assert.equal(canDeletePendingGoal(user({ role: "employee", id: goal().createdBy }), goal()), false);
  assert.equal(canDeletePendingGoal(user({ role: "super_admin", supportAccessActive: false }), goal()), false);
  assert.equal(canDeletePendingGoal(user({ role: "super_admin", supportAccessActive: true }), goal()), true);
});

test("all explicit unapproved states are eligible while approved or historical lifecycle states are blocked", () => {
  for (const approvalStatus of ["draft", "pending", "changes_requested", "rejected"] as const) {
    assert.equal(canDeletePendingGoal(user(), goal({ approvalStatus })), true, approvalStatus);
  }
  assert.equal(canDeletePendingGoal(user(), goal({ approvalStatus: "approved" })), false);
  for (const status of ["achieved", "not_achieved", "archived", "cancelled"] as const) {
    assert.equal(canDeletePendingGoal(user(), goal({ status })), false, status);
  }
  assert.equal(canDeletePendingGoal(user(), goal({ archivedAt: now })), false);
  assert.equal(canDeletePendingGoal(user(), goal({ deletedAt: now })), false);
});

test("relationship guard blocks every non-deleted task and every non-deleted child without cascade", () => {
  const target = goal();
  assert.equal(
    getPendingGoalDeletionRelationshipError(target.id, [target], [linkedTask()]),
    "لا يمكن حذف هدف مرتبط بمهام.",
  );
  assert.equal(
    getPendingGoalDeletionRelationshipError(
      target.id,
      [target, goal({ id: "goal-child", parentGoalId: target.id })],
      [],
    ),
    "لا يمكن حذف هدف يحتوي على أهداف فرعية.",
  );
  assert.equal(
    getPendingGoalDeletionRelationshipError(
      target.id,
      [target, goal({ id: "goal-deleted-child", parentGoalId: target.id, deletedAt: now })],
      [linkedTask({ deletedAt: now })],
    ),
    null,
  );
});

test("goal deletion reason uses the shared whitelist and detail bounds", () => {
  assert.equal(getPendingGoalDeletionReasonError({ reasonCode: "" }), "يرجى تحديد سبب حذف صحيح.");
  assert.equal(isGoalDeletionReasonCode("staging_demo_cleanup"), false);
  assert.equal(getPendingGoalDeletionReasonError({ reasonCode: "staging_demo_cleanup" }), "يرجى تحديد سبب حذف صحيح.");
  assert.equal(getPendingGoalDeletionReasonError({ reasonCode: "other" }), "اكتب تفاصيل سبب الحذف.");
  assert.equal(getPendingGoalDeletionReasonError({ reasonCode: "other", reasonDetails: "1234" }), "تفاصيل سبب الحذف يجب ألا تقل عن 5 أحرف.");
  assert.equal(getPendingGoalDeletionReasonError({ reasonCode: "other", reasonDetails: "سبب صحيح" }), null);
  assert.equal(getPendingGoalDeletionReasonError({ reasonCode: "other", reasonDetails: "x".repeat(501) }), "تفاصيل سبب الحذف يجب ألا تتجاوز 500 حرف.");
});

test("successful reconciliation removes only the target goal from local collections", () => {
  const target = goal();
  const sibling = goal({ id: "goal-sibling" });
  const next = applyDeletedGoalReconciliation({ goals: [target, sibling] }, target.id);
  assert.deepEqual(next.goals.map(({ id }) => id), [sibling.id]);
});

test("application path is audited, targeted, and updates local state only after RPC success", () => {
  const adapterSource = readFileSync(new URL("../src/data/supabase/adapter.ts", import.meta.url), "utf8");
  const providerSource = readFileSync(new URL("../src/data/providers/supabase-data-provider.tsx", import.meta.url), "utf8");
  const mockProviderSource = readFileSync(new URL("../src/data/providers/data-provider.tsx", import.meta.url), "utf8");
  const adapterFlow = adapterSource.slice(
    adapterSource.indexOf("async deletePendingGoal("),
    adapterSource.indexOf("archiveGoal("),
  );
  const providerFlow = providerSource.slice(
    providerSource.indexOf("async function deletePendingGoal("),
    providerSource.indexOf("async function archiveGoal("),
  );
  const mockFlow = mockProviderSource.slice(
    mockProviderSource.indexOf("function deletePendingGoal("),
    mockProviderSource.indexOf("function archiveGoal("),
  );

  assert.match(adapterFlow, /this\.client\.rpc\("delete_pending_goal"/);
  assert.doesNotMatch(adapterSource, /this\.client\.rpc\("soft_delete_goal"/);
  assert.doesNotMatch(adapterFlow, /p_(?:role|department|actor|support|delete_mode)/);
  assert.match(providerFlow, /await requireAdapter\(\)\.deletePendingGoal\(input\)/);
  assert.match(providerFlow, /applyDeletedGoalReconciliation\(current, input\.goalId\)/);
  assert.match(providerFlow, /void loadNotificationsForUser\(actor\.id\)/);
  assert.doesNotMatch(providerFlow, /refreshSnapshot|\bmutate\(/);
  assert.ok(providerFlow.indexOf("await requireAdapter().deletePendingGoal(input)") < providerFlow.indexOf("setSnapshot"));
  assert.match(mockFlow, /getPendingGoalDeletionRelationshipError/);
  assert.doesNotMatch(mockFlow, /tasks:\s*current\.tasks\.(?:map|filter)/);
});

test("goal list, details, and approval surfaces use a guarded reason dialog", () => {
  const moduleSource = readFileSync(new URL("../src/features/goals/goals-module.tsx", import.meta.url), "utf8");
  const approvalSource = readFileSync(new URL("../src/features/goals/goal-approval.tsx", import.meta.url), "utf8");
  const dialogSource = readFileSync(new URL("../src/features/goals/pending-goal-deletion-dialog.tsx", import.meta.url), "utf8");

  assert.match(moduleSource, /canDeletePendingGoal\(currentUser, row\.original\)/);
  assert.match(moduleSource, /onDeleted=\{\(\) => router\.replace\("\/goals"\)\}/);
  assert.match(approvalSource, /canDeletePendingGoal\(currentUser, goal\)/);
  assert.match(approvalSource, /PendingGoalDeletionDialog/);
  assert.match(dialogSource, /سيتم حذف الهدف غير المعتمد/);
  assert.match(dialogSource, /if \(deletingRef\.current\) return/);
  assert.match(dialogSource, /disabled=\{isDeleting\}[\s\S]*?loading=\{isDeleting\}/);
  assert.match(dialogSource, /تم حذف الهدف وتسجيل العملية بنجاح/);
});
