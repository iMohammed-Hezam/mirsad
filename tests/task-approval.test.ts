import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { createSeedData } from "../src/data/mock/seed";
import { calculateGoalMetrics, calculateTaskDashboardMetrics } from "../src/lib/calculations";
import {
  canEditOwnTaskSubmission,
  canReviewTaskApproval,
  canSubmitEmployeeTaskInDepartment,
} from "../src/lib/permissions";
import {
  buildTaskNotificationDrafts,
  getTaskApprovalSupervisorIds,
} from "../src/lib/task-approval";

const seed = createSeedData(new Date("2026-08-08T12:00:00+03:00"));
const employee = seed.users.find((user) => user.role === "employee")!;
const supervisor = seed.users.find(
  (user) => user.role === "department_supervisor" && user.departmentIds.includes(employee.departmentId!),
)!;
const baseTask = seed.tasks.find((task) => task.departmentId === employee.departmentId)!;

test("الموظف يرسل مهمة فقط إلى قسم ضمن عضوياته", () => {
  assert.equal(canSubmitEmployeeTaskInDepartment(employee, employee.departmentId!), true);
  assert.equal(canSubmitEmployeeTaskInDepartment(employee, "unknown-department"), false);
});
test("المشرف المختص ومدير النظام فقط يستطيعان مراجعة الطلب المعلق", () => {
  const pending = {
    ...baseTask,
    createdBy: employee.id,
    assigneeIds: [employee.id],
    approvalStatus: "pending" as const,
  };
  const admin = {
    ...seed.users.find((user) => user.role === "super_admin")!,
    supportAccessActive: true,
  };
  assert.equal(canReviewTaskApproval(supervisor, pending), true);
  assert.equal(canReviewTaskApproval(admin, pending), true);
  assert.equal(canReviewTaskApproval(employee, pending), false);
  assert.equal(
    canEditOwnTaskSubmission(employee, { ...pending, approvalStatus: "changes_requested" }),
    true,
  );
});

test("المهمة غير المعتمدة لا تدخل مؤشرات المهام أو تقدم الهدف", () => {
  const goal = seed.goals.find((item) => item.id === baseTask.goalId)!;
  const pending = { ...baseTask, approvalStatus: "pending" as const, status: "completed" as const };
  assert.equal(calculateTaskDashboardMetrics([pending]).total, 0);
  assert.equal(calculateGoalMetrics(goal, [pending]).totalTasks, 0);
});

test("الإرسال ينبه كل مشرفي القسم والقرار ينبه الموظف", () => {
  const pending = {
    ...baseTask,
    createdBy: employee.id,
    departmentId: employee.departmentId!,
    approvalStatus: "pending" as const,
  };
  const supervisorIds = getTaskApprovalSupervisorIds(pending, seed.users, employee.id);
  assert.ok(supervisorIds.includes(supervisor.id));
  const outcome = buildTaskNotificationDrafts({
    type: "task_changes_requested",
    task: pending,
    actor: supervisor,
    users: seed.users,
    note: "حدد تاريخًا أوضح",
  });
  assert.equal(outcome[0].recipientId, employee.id);
  assert.equal(outcome[0].taskId, pending.id);
  assert.match(outcome[0].message, /حدد تاريخًا أوضح/);
});

test("Migration وواجهة الاعتماد توفران RPC آمنة ومسارًا واضحًا", () => {
  const migration = readFileSync(
    new URL("../supabase/migrations/202608080003_employee_task_approval_workflow.sql", import.meta.url),
    "utf8",
  );
  const page = readFileSync(
    new URL("../src/features/tasks/task-approval.tsx", import.meta.url),
    "utf8",
  );
  assert.match(migration, /create or replace function public\.submit_employee_task/);
  assert.match(migration, /create or replace function public\.review_employee_task/);
  assert.match(migration, /current_profile_role\(\) = 'department_supervisor'/);
  assert.match(migration, /approval_status = 'approved'/);
  assert.match(page, /إضافة مهمة جديدة/);
  assert.match(page, /طلبات اعتماد المهام/);
  assert.doesNotMatch(page, /اقتراح مهمة/);
});
