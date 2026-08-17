import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { createSeedData } from "../src/data/mock/seed";
import { calculateGoalDashboardMetrics } from "../src/lib/calculations";
import { canApproveGoals, canEditGoal } from "../src/lib/permissions";

const seed = createSeedData(new Date("2026-08-08T12:00:00+03:00"));
const superAdmin = {
  ...seed.users.find((user) => user.role === "super_admin")!,
  supportAccessActive: true,
};
const userAdmin = seed.users.find((user) => user.role === "admin")!;
const management = seed.users.find((user) => user.role === "management")!;
const supervisor = seed.users.find((user) => user.role === "department_supervisor")!;
const employee = seed.users.find((user) => user.role === "employee")!;
const approvedGoal = seed.goals[0];

test("مدير المنصة يتدخل أثناء الدعم فقط ويمكن تفويض الإدارة أو شخص محدد", () => {
  const managementSettings = {
    ...seed.settings,
    goalApprovalEnabled: true,
    goalApproverMode: "management" as const,
    goalApproverIds: [],
  };
  assert.equal(canApproveGoals(superAdmin, managementSettings), true);
  assert.equal(canApproveGoals(userAdmin, managementSettings), false);
  assert.equal(canApproveGoals(management, managementSettings), true);
  assert.equal(canApproveGoals(supervisor, managementSettings), false);

  const specificSettings = {
    ...managementSettings,
    goalApproverMode: "specific_users" as const,
    goalApproverIds: [employee.id],
  };
  assert.equal(canApproveGoals(superAdmin, specificSettings), true);
  assert.equal(canApproveGoals(management, specificSettings), false);
  assert.equal(canApproveGoals(employee, specificSettings), true);
});

test("الهدف غير المعتمد لا يدخل مؤشرات الإنجاز ولا يقبل التعديل أثناء الانتظار", () => {
  const pendingGoal = {
    ...approvedGoal,
    id: "pending-goal",
    approvalStatus: "pending" as const,
    approvedAt: null,
    approvedBy: null,
  };
  const metrics = calculateGoalDashboardMetrics([approvedGoal, pendingGoal]);
  assert.equal(metrics.total, 1);
  assert.equal(canEditGoal(supervisor, pendingGoal), false);
  assert.equal(canEditGoal(superAdmin, pendingGoal), true);
});

test("Migration الاعتماد تفرض RLS وRPC ومنع ربط المهمة بهدف غير معتمد", () => {
  const migration = readFileSync(
    new URL("../supabase/migrations/202608080001_goal_approval_workflow.sql", import.meta.url),
    "utf8",
  );
  assert.match(migration, /create table if not exists public\.goal_approvers/);
  assert.match(migration, /create table if not exists public\.goal_approval_events/);
  assert.match(migration, /create or replace function public\.review_goal_approval/);
  assert.match(migration, /create or replace function public\.validate_task_goal_approval/);
  assert.match(migration, /goal\.approval_status = 'approved'/);
  assert.match(migration, /لا يمكنك اعتماد هدف أنشأته بنفسك/);
});

test("واجهة النظام تعرض صفحة الاعتماد وإعداد جهة الاعتماد", () => {
  const approvalPage = readFileSync(
    new URL("../src/features/goals/goal-approval.tsx", import.meta.url),
    "utf8",
  );
  const settingsPage = readFileSync(
    new URL("../src/features/admin/admin-pages.tsx", import.meta.url),
    "utf8",
  );
  assert.match(approvalPage, /طلبات اعتماد الأهداف/);
  assert.match(approvalPage, /إعادة للتعديل/);
  assert.match(settingsPage, /من يعتمد الأهداف/);
  assert.match(settingsPage, /مدير المنصة.*جلسة دعم/);
});

test("إرسال الهدف الجديد للاعتماد لا يعتمد على لقطة الأهداف القديمة", () => {
  const provider = readFileSync(
    new URL("../src/data/providers/supabase-data-provider.tsx", import.meta.url),
    "utf8",
  );

  assert.match(
    provider,
    /allGoals\.find\(\(goal\) => goal\.id === id\) \?\?[\s\S]*await requireAdapter\(\)\.getGoal\(id\)/,
  );
});
