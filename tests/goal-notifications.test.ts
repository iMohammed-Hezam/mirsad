import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { createSeedData } from "../src/data/mock/seed";
import {
  buildGoalNotificationDrafts,
  getGoalApproverRecipientIds,
} from "../src/lib/goal-notifications";

const seed = createSeedData(new Date("2026-08-08T12:00:00+03:00"));
const admin = seed.users.find((user) => user.role === "admin")!;
const superAdmin = seed.users.find((user) => user.role === "super_admin")!;
const management = seed.users.find((user) => user.role === "management")!;
const supervisor = seed.users.find((user) => user.role === "department_supervisor")!;
const goal = { ...seed.goals[0], createdBy: supervisor.id, ownerId: supervisor.id };

test("إرسال الهدف ينبه جهة الاعتماد فقط ولا يكشفه لإدارة المنصة أو المستخدمين", () => {
  const settings = {
    ...seed.settings,
    goalApproverMode: "management" as const,
    goalApproverIds: [],
  };
  const recipients = getGoalApproverRecipientIds(seed.users, settings, supervisor.id);
  assert.equal(recipients.includes(admin.id), false);
  assert.equal(recipients.includes(superAdmin.id), false);
  assert.equal(recipients.includes(management.id), true);
  assert.equal(recipients.includes(supervisor.id), false);
});

test("قرار الإعادة يصل إلى منشئ الهدف مع السبب ورابط الهدف", () => {
  const drafts = buildGoalNotificationDrafts({
    type: "goal_changes_requested",
    goal,
    actor: management,
    users: seed.users,
    settings: seed.settings,
    note: "أضف مؤشر قياس واضح",
  });
  assert.equal(drafts.length, 1);
  assert.equal(drafts[0].recipientId, supervisor.id);
  assert.equal(drafts[0].goalId, goal.id);
  assert.match(drafts[0].title, /يحتاج إلى تعديل/);
  assert.match(drafts[0].message, /أضف مؤشر قياس واضح/);
});

test("إشعار اعتماد الهدف يحترم صلاحية مالكه لفتح تفاصيله", () => {
  const employee = seed.users.find((user) => user.role === "employee" && user.isActive)!;
  const input = {
    type: "goal_approved" as const, goal: { ...goal, ownerId: employee.id },
    actor: management, users: seed.users,
    settings: { ...seed.settings, goalApprovalEnabled: true, goalApproverMode: "specific_users" as const, goalApproverIds: [] as string[] },
  };
  assert.equal(buildGoalNotificationDrafts(input).some((n) => n.recipientId === employee.id), false);
  const selected = { ...input.settings, goalApproverIds: [employee.id] };
  assert.equal(buildGoalNotificationDrafts({ ...input, settings: selected }).filter((n) => n.recipientId === employee.id).length, 1);
});

test("Migration الإشعارات تقصر القراءة على المستلم وتولدها من سجل الاعتماد", () => {
  const approvalMigration = readFileSync(
    new URL("../supabase/migrations/202608080001_goal_approval_workflow.sql", import.meta.url),
    "utf8",
  );
  const migration = readFileSync(
    new URL("../supabase/migrations/202608080002_goal_approval_notifications.sql", import.meta.url),
    "utf8",
  );
  assert.match(migration, /create table if not exists public\.notifications/);
  assert.match(migration, /recipient_id = auth\.uid\(\)/);
  assert.match(migration, /after insert on public\.goal_approval_events/);
  assert.match(migration, /grant update \(read_at\)/);
  assert.match(migration, /goal_approval_resubmitted/);
  assert.match(approvalMigration, /goal_approval_events as approval_event/);
});

test("الواجهة تعرض عداد الإشعارات وبلوك أهداف تحتاج تعديل", () => {
  const shell = readFileSync(
    new URL("../src/components/layout/app-shell.tsx", import.meta.url),
    "utf8",
  );
  const dashboard = readFileSync(
    new URL("../src/features/dashboard/department-dashboard.tsx", import.meta.url),
    "utf8",
  );
  assert.match(shell, /unreadNotificationCount/);
  assert.match(shell, /تحديد الكل كمقروء/);
  assert.match(shell, /markNotificationRead/);
  assert.match(dashboard, /أهداف تحتاج تعديل/);
  assert.match(dashboard, /changes_requested/);
});
