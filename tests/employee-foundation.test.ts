import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { createSeedData } from "../src/data/mock/seed";
import {
  canAccessRoute,
  filterAccessibleDepartments,
  filterAccessibleUsers,
  hasPermission,
} from "../src/lib/permissions";
import type { Department, User } from "../src/types";
import { USER_ROLES } from "../src/types";

const now = "2026-07-20T09:00:00.000Z";
const marketing: Department = {
  id: "marketing",
  name: "التسويق",
  slug: "marketing",
  supervisionMode: "single",
  isActive: true,
  displayOrder: 1,
  createdAt: now,
  updatedAt: now,
};
const technology: Department = {
  ...marketing,
  id: "technology",
  name: "التقني",
  slug: "technology",
  displayOrder: 2,
};

function user(overrides: Partial<User>): User {
  return {
    id: "user",
    fullName: "مستخدم تجريبي",
    email: "user@example.com",
    username: "user",
    role: "employee",
    departmentId: marketing.id,
    departmentIds: [marketing.id],
    taskTimerEnabled: false,
    isActive: true,
    lastLoginAt: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

test("مسارات الموظف تعرض مساحة العمل ولا تفتح الإدارة العامة", () => {
  const employee = user({});
  assert.ok(USER_ROLES.includes("employee"));
  assert.equal(hasPermission(employee, "tasks:view"), true);
  assert.equal(canAccessRoute(employee, "/employee"), true);
  assert.equal(canAccessRoute(employee, "/my-tasks"), true);
  assert.equal(canAccessRoute(employee, "/calendar"), true);
  assert.equal(canAccessRoute(employee, "/profile"), true);
  assert.equal(canAccessRoute(employee, "/tasks"), false);
  assert.equal(canAccessRoute(employee, "/tasks/task-1"), true);
  assert.equal(canAccessRoute(employee, "/tasks/task-1/edit"), true);
  assert.deepEqual(
    filterAccessibleDepartments(employee, [marketing, technology]).map((item) => item.id),
    [marketing.id],
  );
});

test("مشرف القسم يتعرف على الموظف ذي العضوية الإضافية", () => {
  const supervisor = user({
    id: "supervisor",
    role: "department_supervisor",
    departmentId: marketing.id,
    departmentIds: [marketing.id],
  });
  const sharedEmployee = user({
    id: "shared-employee",
    departmentId: technology.id,
    departmentIds: [technology.id, marketing.id],
  });
  const technologyEmployee = user({
    id: "technology-employee",
    departmentId: technology.id,
    departmentIds: [technology.id],
  });

  assert.deepEqual(
    filterAccessibleUsers(supervisor, [supervisor, sharedEmployee, technologyEmployee]).map(
      (item) => item.id,
    ),
    [supervisor.id, sharedEmployee.id],
  );
});

test("البيانات التجريبية تحمل القيمة الآمنة لنطاق الإسناد", () => {
  const seed = createSeedData(new Date("2026-07-20T12:00:00+03:00"));
  assert.equal(seed.schemaVersion, 13);
  assert.equal(seed.settings.supervisorAssigneeVisibility, "department_only");
  assert.ok(
    seed.users
      .filter((candidate) => candidate.departmentId)
      .every((candidate) => candidate.departmentIds.includes(candidate.departmentId!)),
  );
});

test("الترحيل يتضمن الدور والعضويات وRLS وإعداد النطاق", () => {
  const migration = readFileSync(
    new URL(
      "../supabase/migrations/202607200001_employee_department_foundation.sql",
      import.meta.url,
    ),
    "utf8",
  );

  assert.match(migration, /alter type public\.app_role add value 'employee'/);
  assert.match(migration, /create table if not exists public\.profile_departments/);
  assert.match(migration, /supervisor_assignee_visibility/);
  assert.match(migration, /alter table public\.profile_departments enable row level security/);
  assert.match(migration, /with check \(public\.is_admin\(\)\)/);
  assert.match(migration, /profiles_ensure_primary_department_membership/);
});
