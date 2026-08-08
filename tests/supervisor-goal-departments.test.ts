import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { createSeedData } from "../src/data/mock/seed";
import {
  canCreateGoalInDepartment,
  canEditGoal,
  canViewGoal,
  getSupervisorDepartmentIds,
} from "../src/lib/permissions";

const seed = createSeedData(new Date("2026-08-08T12:00:00+03:00"));
const baseSupervisor = seed.users.find(
  (user) => user.role === "department_supervisor",
)!;
const [primaryDepartment, secondaryDepartment, outsideDepartment] = seed.departments;
const supervisor = {
  ...baseSupervisor,
  departmentId: primaryDepartment.id,
  departmentIds: [primaryDepartment.id, secondaryDepartment.id],
};
const baseGoal = {
  ...seed.goals[0],
  approvalStatus: "approved" as const,
  archivedAt: null,
  deletedAt: null,
};

test("المشرف يرى وينشئ ويعدل أهداف جميع أقسام عضويته فقط", () => {
  const primaryGoal = { ...baseGoal, id: "goal-primary", departmentId: primaryDepartment.id };
  const secondaryGoal = { ...baseGoal, id: "goal-secondary", departmentId: secondaryDepartment.id };
  const outsideGoal = { ...baseGoal, id: "goal-outside", departmentId: outsideDepartment.id };

  assert.deepEqual(getSupervisorDepartmentIds(supervisor), [
    primaryDepartment.id,
    secondaryDepartment.id,
  ]);
  assert.equal(canViewGoal(supervisor, primaryGoal), true);
  assert.equal(canViewGoal(supervisor, secondaryGoal), true);
  assert.equal(canViewGoal(supervisor, outsideGoal), false);
  assert.equal(canEditGoal(supervisor, secondaryGoal), true);
  assert.equal(canEditGoal(supervisor, outsideGoal), false);
  assert.equal(canCreateGoalInDepartment(supervisor, secondaryDepartment.id), true);
  assert.equal(canCreateGoalInDepartment(supervisor, outsideDepartment.id), false);
});

test("القسم الأساسي يبقى ضمن النطاق حتى لو كانت قائمة العضويات القديمة فارغة", () => {
  assert.deepEqual(
    getSupervisorDepartmentIds({ ...supervisor, departmentIds: [] }),
    [primaryDepartment.id],
  );
});

test("واجهة الأهداف تثبت القسم الواحد وتعرض كل أقسامي للمشرف متعدد الأقسام", () => {
  const goalsModule = readFileSync(
    new URL("../src/features/goals/goals-module.tsx", import.meta.url),
    "utf8",
  );

  assert.match(goalsModule, /supervisorDepartmentLocked/);
  assert.match(goalsModule, /كل أقسامي/);
  assert.match(goalsModule, /selectableDepartments/);
  assert.match(goalsModule, /disabled=\{supervisorDepartmentLocked\}/);
});

test("Migration نطاق الأهداف تستخدم عضويات الأقسام دون توسيع سياسات المهام", () => {
  const migration = readFileSync(
    new URL(
      "../supabase/migrations/202608080005_supervisor_goal_department_scope.sql",
      import.meta.url,
    ),
    "utf8",
  );

  assert.match(migration, /create or replace function public\.can_read_goal_department/);
  assert.match(migration, /create or replace function public\.can_write_goal_department/);
  assert.match(migration, /public\.is_profile_department_member\(auth\.uid\(\), p_department_id\)/);
  assert.match(migration, /public\.profiles_share_active_department\(auth\.uid\(\), id\)/);
  assert.match(migration, /not public\.can_write_goal_department\(v_goal\.department_id\)/);
  assert.doesNotMatch(migration, /drop policy if exists tasks_/);
});
