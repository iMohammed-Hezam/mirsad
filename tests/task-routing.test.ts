import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { createSeedData } from "../src/data/mock/seed";
import { calculateGoalMetrics, calculateTaskDashboardMetrics } from "../src/lib/calculations";
import {
  canActivateReturnedTask,
  canReviewTaskRouting,
} from "../src/lib/permissions";
import {
  buildTaskRoutingNotificationDrafts,
  getTaskRoutingManagementRecipientIds,
} from "../src/lib/task-routing";

const seed = createSeedData(new Date("2026-08-08T12:00:00+03:00"));
const superAdmin = {
  ...seed.users.find((user) => user.role === "super_admin")!,
  supportAccessActive: true,
};
const userAdmin = seed.users.find((user) => user.role === "admin")!;
const management = seed.users.find((user) => user.role === "management")!;
const supervisor = seed.users.find((user) => user.role === "department_supervisor")!;
const baseTask = seed.tasks.find((task) => task.departmentId === supervisor.departmentId)!;
const requestedDepartment = seed.departments.find(
  (department) => department.id !== supervisor.departmentId && department.isActive,
)!;

const pendingTask = {
  ...baseTask,
  createdBy: supervisor.id,
  requestingDepartmentId: supervisor.departmentId!,
  executingDepartmentId: requestedDepartment.id,
  requestedExecutingDepartmentId: requestedDepartment.id,
  responsibleSupervisorId: null,
  assigneeIds: [],
  executionMode: "supervisor" as const,
  routingStatus: "pending_management" as const,
  routingSubmittedAt: "2026-08-08T09:00:00.000Z",
  routingReviewedAt: null,
  routingReviewedBy: null,
  routingNote: null,
};

test("مهمة التوجيه تسمح بعدم تعيين مشرف حتى قرار الإدارة", () => {
  const migration = readFileSync(
    new URL(
      "../supabase/migrations/202608160001_pending_task_routing_delegation_guard.sql",
      import.meta.url,
    ),
    "utf8",
  );

  assert.match(migration, /create or replace function public\.prepare_task_delegation/);
  assert.match(migration, /not in \('pending_management', 'returned_internal'\)/);
  assert.match(migration, /responsible_supervisor_id is null or not exists/);
});

test("الإدارة فقط تراجع طلب توجيه المهمة المشتركة", () => {
  assert.equal(canReviewTaskRouting(superAdmin, pendingTask), true);
  assert.equal(canReviewTaskRouting(userAdmin, pendingTask), false);
  assert.equal(canReviewTaskRouting(management, pendingTask), true);
  assert.equal(canReviewTaskRouting(supervisor, pendingTask), false);
});

test("الإعادة مع السبب تتيح التجهيز لمشرف القسم المنشئ فقط", () => {
  const returned = {
    ...pendingTask,
    routingStatus: "returned_internal" as const,
    routingReviewedAt: "2026-08-08T10:00:00.000Z",
    routingReviewedBy: management.id,
    routingNote: "تنفذ داخل القسم المنشئ",
  };
  assert.equal(canActivateReturnedTask(supervisor, returned), true);
  assert.equal(canActivateReturnedTask(superAdmin, returned), false);
  assert.equal(canActivateReturnedTask(management, returned), false);
});

test("المهمة المعلقة للتوجيه لا تدخل مؤشرات الإنجاز أو تقدم الهدف", () => {
  const goal = seed.goals.find((item) => item.id === pendingTask.goalId)!;
  const completedPending = { ...pendingTask, status: "completed" as const };
  assert.equal(calculateTaskDashboardMetrics([completedPending]).total, 0);
  assert.equal(calculateGoalMetrics(goal, [completedPending]).totalTasks, 0);
});

test("إشعارات التوجيه تصل للإدارة ثم للمنشئ والمشرف المستلم", () => {
  const managementRecipients = getTaskRoutingManagementRecipientIds(seed.users, supervisor.id);
  assert.ok(managementRecipients.includes(management.id));
  assert.ok(!managementRecipients.includes(superAdmin.id));
  assert.ok(!managementRecipients.includes(userAdmin.id));

  const submitted = buildTaskRoutingNotificationDrafts({
    type: "task_routing_submitted",
    task: pendingTask,
    actor: supervisor,
    users: seed.users,
  });
  assert.equal(submitted.length, managementRecipients.length);
  assert.ok(submitted.every((notification) => notification.taskId === pendingTask.id));
});

test("Migration والواجهة توفران دورة التوجيه الآمنة وسبب الإعادة", () => {
  const migration = readFileSync(
    new URL("../supabase/migrations/202608080004_cross_department_task_routing.sql", import.meta.url),
    "utf8",
  );
  const routingPage = readFileSync(
    new URL("../src/features/tasks/task-routing.tsx", import.meta.url),
    "utf8",
  );
  const taskForm = readFileSync(
    new URL("../src/features/tasks/tasks-module.tsx", import.meta.url),
    "utf8",
  );

  assert.match(migration, /submit_cross_department_task/);
  assert.match(migration, /review_cross_department_task/);
  assert.match(migration, /activate_returned_task/);
  assert.match(migration, /task_routing_transition/);
  assert.match(routingPage, /سبب الإعادة/);
  assert.match(routingPage, /توجيه للقسم المطلوب/);
  assert.match(taskForm, /ستصل المهمة إلى الإدارة/);
});
