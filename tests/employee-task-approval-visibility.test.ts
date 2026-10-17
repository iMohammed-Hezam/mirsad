import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  canEditTask,
  canReviewTaskApproval,
  canViewTask,
  filterAccessibleTasks,
} from "@/lib/permissions";
import { getNotificationHref } from "@/lib/notification-routing";
import { selectAllTasksPageEntries } from "@/lib/task-approval";
import type { AppNotification, Task, User } from "@/types";

const now = "2026-09-05T09:00:00.000Z";

function user(overrides: Partial<User> = {}): User {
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
    id: "pending-task-b",
    title: "مهمة موظف بانتظار الاعتماد",
    notes: "",
    day: "saturday",
    plannedDate: "2026-09-05",
    dueDate: "2026-09-06",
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
    type: "task_completed",
    recipientId: "supervisor-a-b",
    actorId: "employee-b",
    goalId: null,
    taskId: "task-1",
    taskMessageId: null,
    title: "إشعار",
    message: "تفاصيل الإشعار",
    readAt: null,
    createdAt: now,
    ...overrides,
  };
}

test("المشرف يرى طلب اعتماد من عضوية قسم إضافية ولا يرى قسمًا غير مرتبط", () => {
  const supervisor = user();
  const pendingInSecondaryDepartment = task();
  const pendingInUnrelatedDepartment = task({
    id: "pending-task-c",
    departmentId: "department-c",
    requestingDepartmentId: "department-c",
    executingDepartmentId: "department-c",
  });

  assert.equal(canViewTask(supervisor, pendingInSecondaryDepartment), true);
  assert.equal(canReviewTaskApproval(supervisor, pendingInSecondaryDepartment), true);
  assert.deepEqual(
    filterAccessibleTasks(supervisor, [pendingInSecondaryDepartment])
      .filter(
        (candidate) =>
          candidate.approvalStatus === "pending" &&
          canReviewTaskApproval(supervisor, candidate),
      )
      .map(({ id }) => id),
    [pendingInSecondaryDepartment.id],
  );
  assert.equal(canViewTask(supervisor, pendingInUnrelatedDepartment), false);
  assert.equal(canReviewTaskApproval(supervisor, pendingInUnrelatedDepartment), false);
});

test("الرؤية الإضافية لا تنتقل إلى الموظف أو المشرف غير المرتبط", () => {
  const pending = task();
  const employee = user({
    id: "employee-a",
    role: "employee",
    departmentIds: ["department-a", "department-b"],
  });
  const unrelatedSupervisor = user({
    id: "supervisor-a",
    departmentIds: ["department-a"],
  });

  assert.equal(canViewTask(employee, pending), false);
  assert.equal(canViewTask(unrelatedSupervisor, pending), false);
  assert.equal(canReviewTaskApproval(unrelatedSupervisor, pending), false);
});

test("جميع المهام تضيف Pending المرئية فقط وتحافظ على نطاق المهام المعتمدة", () => {
  const supervisor = user();
  const approved = task({ id: "approved", approvalStatus: "approved" });
  const pending = task({ id: "pending" });
  const unrelatedPending = task({
    id: "unrelated-pending",
    departmentId: "department-c",
    requestingDepartmentId: "department-c",
    executingDepartmentId: "department-c",
  });
  const rejected = task({ id: "rejected", approvalStatus: "rejected" });
  const changesRequested = task({
    id: "changes-requested",
    approvalStatus: "changes_requested",
  });

  assert.deepEqual(
    selectAllTasksPageEntries(
      [approved, pending, rejected, changesRequested],
      [approved],
    ).map(({ id }) => id),
    ["approved", "pending"],
  );
  assert.deepEqual(
    selectAllTasksPageEntries(
      filterAccessibleTasks(supervisor, [approved, pending, unrelatedPending]),
      [approved],
    ).map(({ id }) => id),
    ["approved", "pending"],
  );
  assert.equal(canEditTask(user(), pending), false);
  assert.equal(
    canEditTask(
      user({
        departmentId: "department-b",
        departmentIds: ["department-a", "department-b"],
      }),
      approved,
    ),
    true,
  );
});

test("واجهتا جميع المهام وتفاصيل المهمة تستخدمان القراءة الموجهة", () => {
  const source = readFileSync(
    new URL("../src/features/tasks/tasks-module.tsx", import.meta.url),
    "utf8",
  );
  const allTasksPage = source.slice(
    source.indexOf("export function AllTasksPage()"),
    source.indexOf("const taskSchema"),
  );
  const taskDetailsPage = source.slice(
    source.indexOf("export function TaskDetailsPage"),
    source.indexOf("export function EditTaskPage"),
  );

  assert.match(allTasksPage, /useTargetedTaskList\(query\)/);
  assert.match(allTasksPage, /taskList\.data\?\.items/);
  assert.doesNotMatch(allTasksPage, /selectAllTasksPageEntries\(allTasks, tasks\)/);
  assert.match(source, /approvalStatus === "pending" \? <TaskApprovalBadge/);
  assert.match(source, /const editable = canEditTask\(currentUser, task\)/);
  assert.match(taskDetailsPage, /useTargetedTaskDetail\(taskId\)/);
  assert.match(taskDetailsPage, /const task = detail\.task/);
  assert.doesNotMatch(taskDetailsPage, /const task = allTasks\.find/);
  assert.match(taskDetailsPage, /task\.approvalStatus === "approved"/);
  assert.doesNotMatch(taskDetailsPage, /reviewTaskApproval/);
});

test("إشعارات طلب الاعتماد تفتح قائمة الاعتماد وبقية الوجهات تبقى كما هي", () => {
  assert.equal(
    getNotificationHref(notification({ type: "task_approval_submitted" })),
    "/task-approvals?taskId=task-1",
  );
  assert.equal(
    getNotificationHref(notification({ type: "task_approval_resubmitted" })),
    "/task-approvals?taskId=task-1",
  );
  assert.equal(
    getNotificationHref(notification({ type: "task_routing_submitted" })),
    "/task-routing",
  );
  assert.equal(
    getNotificationHref(notification({ type: "task_completed" })),
    "/tasks/task-1",
  );
  assert.equal(
    getNotificationHref(
      notification({ type: "task_message_created", taskMessageId: "message-1" }),
    ),
    "/tasks/task-1#task-message-message-1",
  );
  assert.equal(
    getNotificationHref(
      notification({ type: "goal_approved", taskId: null, goalId: "goal-1" }),
    ),
    "/goals/goal-1",
  );
});

test("تغيير الوجهة لا يمس مسار تعليم الإشعار كمقروء", () => {
  const source = readFileSync(
    new URL("../src/components/layout/app-shell.tsx", import.meta.url),
    "utf8",
  );
  const clickFlow = source.slice(
    source.indexOf("notifications.length ? notifications.slice"),
    source.indexOf("لا توجد إشعارات بعد"),
  );

  assert.match(clickFlow, /getNotificationHref\(notification\)/);
  assert.match(clickFlow, /await Promise\.resolve\(markNotificationRead\(notification\.id\)\)/);
  assert.match(clickFlow, /router\.push\(notificationHref\)/);
  assert.doesNotMatch(clickFlow, /\bmutate\(/);
  assert.doesNotMatch(clickFlow, /refreshSnapshot/);
});
