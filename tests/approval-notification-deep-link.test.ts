import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { getNotificationHref } from "@/lib/notification-routing";
import { findReviewableTaskApprovalById } from "@/lib/task-approval";
import type { AppNotification, Task, User } from "@/types";

const now = "2026-09-06T09:00:00.000Z";

function supervisor(overrides: Partial<User> = {}): User {
  return {
    id: "supervisor-a-b",
    fullName: "مشرف متعدد الأقسام",
    email: "supervisor@example.com",
    username: "supervisor",
    role: "department_supervisor",
    departmentId: "department-a",
    departmentIds: ["department-a", "department-b"],
    taskTimerEnabled: false,
    isActive: true,
    lastLoginAt: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function task(overrides: Partial<Task> = {}): Task {
  return {
    id: "task-b",
    title: "مهمة القسم الإضافي",
    notes: "",
    day: "sunday",
    plannedDate: "2026-09-06",
    dueDate: "2026-09-07",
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
    assigneeIds: [],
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

function notification(overrides: Partial<AppNotification> = {}): AppNotification {
  return {
    id: "notification-1",
    type: "task_approval_submitted",
    recipientId: "supervisor-a-b",
    actorId: "employee-b",
    goalId: null,
    taskId: "task-b",
    taskMessageId: null,
    title: "طلب اعتماد",
    message: "مهمة بانتظار الاعتماد",
    readAt: null,
    createdAt: now,
    ...overrides,
  };
}

test("إشعارات الإرسال وإعادة الإرسال تفتح طلب الاعتماد نفسه", () => {
  assert.equal(
    getNotificationHref(notification()),
    "/task-approvals?taskId=task-b",
  );
  assert.equal(
    getNotificationHref(notification({ type: "task_approval_resubmitted" })),
    "/task-approvals?taskId=task-b",
  );
  assert.equal(
    getNotificationHref(notification({ taskId: null })),
    "/task-approvals",
  );
});

test("بقية أنواع الإشعارات تحتفظ بوجهاتها الحالية", () => {
  assert.equal(
    getNotificationHref(notification({ type: "task_routing_submitted" })),
    "/task-routing",
  );
  assert.equal(
    getNotificationHref(notification({ type: "task_completed" })),
    "/tasks/task-b",
  );
});

test("الرابط يحل المهمة المعلقة المسموحة في القسم الإضافي فقط", () => {
  const user = supervisor();
  const additionalDepartmentTask = task();
  const unrelatedTask = task({ id: "task-c", departmentId: "department-c" });

  assert.equal(
    findReviewableTaskApprovalById(
      user,
      [additionalDepartmentTask, unrelatedTask],
      additionalDepartmentTask.id,
    )?.id,
    additionalDepartmentTask.id,
  );
  assert.equal(
    findReviewableTaskApprovalById(user, [unrelatedTask], unrelatedTask.id),
    null,
  );
});

test("المهمة غير المعلقة أو المفقودة تستخدم fallback آمنًا", () => {
  const user = supervisor();
  const approved = task({ approvalStatus: "approved" });

  assert.equal(findReviewableTaskApprovalById(user, [approved], approved.id), null);
  assert.equal(findReviewableTaskApprovalById(user, [approved], "missing-task"), null);
  assert.equal(findReviewableTaskApprovalById(user, [approved], null), null);
});

test("صفحة الاعتماد تعيد استخدام Modal الحالي وتفتح الرابط بعد فلترة الصلاحية", () => {
  const source = readFileSync(
    new URL("../src/features/tasks/task-approval.tsx", import.meta.url),
    "utf8",
  );
  const page = source.slice(source.indexOf("export function TaskApprovalsPage"));

  assert.match(page, /useSearchParams\(\)/);
  assert.match(page, /searchParams\.get\("taskId"\)/);
  assert.match(page, /findReviewableTaskApprovalById\(currentUser, accessiblePending, requestedTaskId\)/);
  assert.ok(
    page.indexOf("canReviewTaskApproval(currentUser, task)") <
      page.indexOf("findReviewableTaskApprovalById(currentUser, accessiblePending, requestedTaskId)"),
  );
  assert.match(page, /activeDeepLinkTask\.departmentId/);
  assert.match(page, /: activeDeepLinkTask/);
  assert.match(page, /<TaskReviewModal\s+task=\{selectedTask\}/);
  assert.match(page, /لم تعد هذه المهمة بانتظار الاعتماد، أو لا تملك صلاحية مراجعتها/);
});

test("تحديث الرابط وإغلاق Modal يحافظان على الاستعادة والسلوك الآمن", () => {
  const source = readFileSync(
    new URL("../src/features/tasks/task-approval.tsx", import.meta.url),
    "utf8",
  );
  const page = source.slice(source.indexOf("export function TaskApprovalsPage"));

  assert.match(page, /dismissedDeepLinkTaskId === requestedTaskId/);
  assert.match(page, /accessiblePending\.find\(\(task\) => task\.id === selected\.id\) \?\? null/);
  assert.match(page, /setDismissedDeepLinkTaskId\(requestedTaskId\)/);
});

test("مسار تعليم الإشعار الواحد يبقى موجهًا ولا يستدعي Snapshot", () => {
  const source = readFileSync(
    new URL("../src/components/layout/app-shell.tsx", import.meta.url),
    "utf8",
  );
  const clickFlow = source.slice(
    source.indexOf("notifications.length ? notifications.slice"),
    source.indexOf("لا توجد إشعارات بعد"),
  );

  assert.match(clickFlow, /await Promise\.resolve\(markNotificationRead\(notification\.id\)\)/);
  assert.match(clickFlow, /router\.push\(notificationHref\)/);
  assert.doesNotMatch(clickFlow, /\bmutate\(/);
  assert.doesNotMatch(clickFlow, /refreshSnapshot/);
});
