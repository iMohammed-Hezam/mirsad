import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  canAssignUserToTask,
  getAssignableTaskUsers,
} from "../src/lib/task-assignees";
import { filterAccessibleUsers } from "../src/lib/permissions";
import type { User } from "../src/types";

const now = "2026-07-20T12:00:00.000Z";

function user(overrides: Partial<User> = {}): User {
  return {
    id: "employee-marketing",
    fullName: "موظف التسويق",
    email: "employee@example.com",
    username: "employee",
    role: "employee",
    departmentId: "marketing",
    departmentIds: ["marketing"],
    taskTimerEnabled: false,
    isActive: true,
    lastLoginAt: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

const supervisor = user({
  id: "supervisor",
  fullName: "مشرف التسويق",
  role: "department_supervisor",
});
const technologyEmployee = user({
  id: "employee-technology",
  fullName: "موظف التقنية",
  departmentId: "technology",
  departmentIds: ["technology"],
});
const sharedEmployee = user({
  id: "employee-shared",
  fullName: "موظف مشترك",
  departmentId: "technology",
  departmentIds: ["technology", "marketing"],
});

test("نطاق القسم يقبل العضوية الأساسية أو الإضافية ويرفض القسم الآخر", () => {
  assert.equal(
    canAssignUserToTask(supervisor, sharedEmployee, "marketing", "department_only"),
    true,
  );
  assert.equal(
    canAssignUserToTask(
      supervisor,
      technologyEmployee,
      "marketing",
      "department_only",
    ),
    false,
  );
});

test("خيار جميع المستخدمين يسمح للمشرف بالإسناد عبر الأقسام", () => {
  assert.equal(
    canAssignUserToTask(
      supervisor,
      technologyEmployee,
      "marketing",
      "all_active_users",
    ),
    true,
  );
  assert.deepEqual(
    filterAccessibleUsers(
      supervisor,
      [supervisor, technologyEmployee, sharedEmployee],
      "all_active_users",
    ).map((candidate) => candidate.id),
    [supervisor.id, technologyEmployee.id, sharedEmployee.id],
  );
});

test("المستخدم المعطل والأدوار الإدارية لا تظهر ضمن اختيارات الإسناد الجديدة", () => {
  const inactive = user({ id: "inactive", isActive: false });
  const management = user({ id: "management", role: "management" });
  const candidates = getAssignableTaskUsers(
    supervisor,
    [inactive, management, sharedEmployee],
    "marketing",
    "all_active_users",
  );
  assert.deepEqual(candidates.map((candidate) => candidate.id), [sharedEmployee.id]);
});

test("مدير المنصة يستطيع الإسناد أثناء جلسة دعم نشطة فقط", () => {
  const admin = user({ id: "admin", role: "super_admin", departmentId: null, departmentIds: [], supportAccessActive: true });
  assert.equal(
    canAssignUserToTask(admin, technologyEmployee, "marketing", "department_only"),
    true,
  );
});

test("ترحيل Supabase يفرض الإعداد والعضويات داخل قاعدة البيانات", () => {
  const migration = readFileSync(
    new URL(
      "../supabase/migrations/202607200002_task_assignee_scope.sql",
      import.meta.url,
    ),
    "utf8",
  );
  assert.match(migration, /current_supervisor_assignee_visibility/);
  assert.match(migration, /is_profile_department_member/);
  assert.match(migration, /all_active_users/);
  assert.match(migration, /create policy profiles_read/);
  assert.match(migration, /create policy profile_departments_read/);
});

test("إعداد نطاق الإسناد ظاهر في صفحة مدير النظام", () => {
  const page = readFileSync(
    new URL("../src/features/admin/admin-pages.tsx", import.meta.url),
    "utf8",
  );
  assert.match(page, /المستخدمون المتاحون لمشرف القسم عند إسناد مهمة/);
  assert.match(page, /جميع الموظفين والمشرفين النشطين/);
});
