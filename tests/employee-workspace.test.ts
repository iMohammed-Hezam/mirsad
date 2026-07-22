import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  canEmployeeUpdateTaskStatus,
  getEmployeeTaskStatusOptions,
} from "../src/lib/employee-tasks";
import { canEditTask, canViewTask } from "../src/lib/permissions";
import type { Task, User } from "../src/types";

const now = "2026-07-20T09:00:00.000Z";

const employee: User = {
  id: "employee-1",
  fullName: "نورة الحربي",
  email: "noura@example.com",
  username: "noura",
  role: "employee",
  departmentId: "marketing",
  departmentIds: ["marketing"],
  taskTimerEnabled: false,
  isActive: true,
  lastLoginAt: null,
  createdAt: now,
  updatedAt: now,
};

function task(overrides: Partial<Task> = {}): Task {
  return {
    id: "task-1",
    title: "إعداد خطة المحتوى",
    notes: "",
    day: "monday",
    plannedDate: "2026-07-20",
    dueDate: "2026-07-21",
    departmentId: "marketing",
    goalId: null,
    assigneeIds: [employee.id],
    priority: "high",
    status: "not_started",
    completedAt: null,
    timerEnabled: false,
    estimatedMinutes: null,
    delayDays: 0,
    archivedAt: null,
    deletedAt: null,
    createdBy: "supervisor-1",
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

test("الموظف يرى المهمة المسندة فقط ولا يمتلك صلاحية تعديل بياناتها", () => {
  assert.equal(canViewTask(employee, task()), true);
  assert.equal(canViewTask(employee, task({ assigneeIds: ["another-user"] })), false);
  assert.equal(canEditTask(employee, task()), false);
});

test("انتقالات حالة الموظف محصورة في البدء والتعليق والإكمال", () => {
  assert.deepEqual(getEmployeeTaskStatusOptions(task()), ["in_progress", "on_hold", "completed"]);
  assert.deepEqual(getEmployeeTaskStatusOptions(task({ status: "in_progress" })), ["on_hold", "completed"]);
  assert.deepEqual(getEmployeeTaskStatusOptions(task({ status: "overdue" })), ["completed"]);
  assert.deepEqual(getEmployeeTaskStatusOptions(task({ status: "completed" })), []);
  assert.equal(canEmployeeUpdateTaskStatus(employee, task(), "in_progress"), true);
  assert.equal(canEmployeeUpdateTaskStatus(employee, task(), "cancelled"), false);
});

test("واجهة الموظف ومساراتها موجودة في التطبيق", () => {
  const page = readFileSync(
    new URL("../src/features/employee/employee-workspace.tsx", import.meta.url),
    "utf8",
  );
  const router = readFileSync(
    new URL("../src/features/platform-router.tsx", import.meta.url),
    "utf8",
  );
  assert.match(page, /مساحة الموظف/);
  assert.match(page, /مهامي/);
  assert.match(page, /EmployeeTaskStatusActions/);
  assert.match(router, /section === "employee"/);
  assert.match(router, /section === "my-tasks"/);
});

test("ترحيل Supabase يفرض الإسناد ويستخدم دالة حالة ضيقة", () => {
  const migration = readFileSync(
    new URL(
      "../supabase/migrations/202607200003_employee_workspace.sql",
      import.meta.url,
    ),
    "utf8",
  );
  assert.match(migration, /is_task_assignee/);
  assert.match(migration, /employee_set_assigned_task_status/);
  assert.match(migration, /current_profile_role\(\) = 'employee'/);
  assert.match(migration, /returns setof public\.tasks/);
  assert.doesNotMatch(migration, /grant (insert|update|delete) on public\.tasks to authenticated/i);
});

test("سياسة قراءة المهام لا تعيد قراءة السجل أثناء إنشاء مهمة جديدة", () => {
  const migration = readFileSync(
    new URL(
      "../supabase/migrations/202607200004_task_insert_returning_fix.sql",
      import.meta.url,
    ),
    "utf8",
  );
  assert.match(migration, /public\.can_read_department\(department_id\)/);
  assert.match(migration, /public\.is_task_assignee\(id, auth\.uid\(\)\)/);
  assert.doesNotMatch(migration, /using \(public\.can_read_task\(id\)\)/);
});
