import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { createSeedData } from "../src/data/mock/seed";
import {
  TASK_REMINDER_COOLDOWN_MS,
  canSendTaskReminder,
  getLatestTaskReminder,
  getTaskReminderCooldownRemainingMs,
  getTaskReminderRecipients,
  validateTaskReminderMessage,
} from "../src/lib/task-reminders";
import type { TaskActivityEvent } from "../src/types";

const seed = createSeedData(new Date("2026-08-19T12:00:00+03:00"));
const supervisor = seed.users.find((user) => user.role === "department_supervisor")!;
const employee = seed.users.find(
  (user) => user.role === "employee" && user.departmentIds.includes(supervisor.departmentId!),
)!;
const task = seed.tasks.find(
  (candidate) =>
    candidate.approvalStatus === "approved" &&
    candidate.routingStatus === "not_required" &&
    candidate.departmentId === supervisor.departmentId &&
    !["completed", "not_completed", "cancelled"].includes(candidate.status),
)!;
const assignedTask = { ...task, assigneeIds: [employee.id] };

test("التذكير متاح لمشرف القسم فقط عندما يكون موظف فعال مسندًا للمهمة", () => {
  assert.equal(canSendTaskReminder(supervisor, assignedTask, seed.users), true);
  assert.deepEqual(getTaskReminderRecipients(assignedTask, seed.users).map((user) => user.id), [employee.id]);
  assert.equal(canSendTaskReminder(employee, assignedTask, seed.users), false);
  assert.equal(canSendTaskReminder(supervisor, { ...assignedTask, status: "completed" }, seed.users), false);
  assert.equal(canSendTaskReminder(supervisor, { ...assignedTask, assigneeIds: [] }, seed.users), false);
});

test("فترة التهدئة تمنع تكرار تنبيه المهمة قبل ساعتين", () => {
  const occurredAt = "2026-08-19T09:00:00.000Z";
  const event: TaskActivityEvent = {
    id: "reminder-1",
    taskId: assignedTask.id,
    eventType: "reminder_sent",
    actorId: supervisor.id,
    subjectProfileId: employee.id,
    occurredAt,
    metadata: { message: "نرجو تحديث حالة المهمة." },
  };
  assert.equal(getLatestTaskReminder(assignedTask.id, [event])?.id, event.id);
  assert.equal(
    getTaskReminderCooldownRemainingMs(
      assignedTask.id,
      [event],
      new Date(new Date(occurredAt).getTime() + 30 * 60 * 1000),
    ),
    TASK_REMINDER_COOLDOWN_MS - 30 * 60 * 1000,
  );
  assert.equal(
    getTaskReminderCooldownRemainingMs(
      assignedTask.id,
      [event],
      new Date(new Date(occurredAt).getTime() + TASK_REMINDER_COOLDOWN_MS),
    ),
    0,
  );
});

test("رسالة التذكير تنظف وتتحقق من الطول", () => {
  assert.equal(validateTaskReminderMessage("  نرجو المتابعة  "), "نرجو المتابعة");
  assert.throws(() => validateTaskReminderMessage("لا"));
  assert.throws(() => validateTaskReminderMessage("س".repeat(501)));
});

test("Migration تنشئ RPC آمنة وإشعارًا وسجلًا زمنيًا مع مهلة ساعتين", () => {
  const migration = readFileSync(
    new URL("../supabase/migrations/202608190002_task_follow_up_reminders.sql", import.meta.url),
    "utf8",
  );
  assert.match(migration, /create or replace function public\.send_task_reminder/);
  assert.match(migration, /current_profile_role\(\) <> 'department_supervisor'/);
  assert.match(migration, /interval '2 hours'/);
  assert.match(migration, /'task_reminder'::public\.app_notification_type/);
  assert.match(migration, /'reminder_sent'::public\.task_activity_event_type/);
  assert.match(migration, /grant execute on function public\.send_task_reminder/);
});

test("واجهة الإشعارات تحدث حساب الموظف في الخلفية وتشغّل نغمة للجديد فقط", () => {
  const provider = readFileSync(
    new URL("../src/data/providers/supabase-data-provider.tsx", import.meta.url),
    "utf8",
  );
  const shell = readFileSync(
    new URL("../src/components/layout/app-shell.tsx", import.meta.url),
    "utf8",
  );
  const backgroundRefresh = provider.slice(
    provider.indexOf("const refreshInBackground"),
    provider.indexOf("const source: DataStore"),
  );
  assert.match(backgroundRefresh, /setInterval\(refreshInBackground, 30_000\)/);
  assert.doesNotMatch(backgroundRefresh, /currentUser\.role === "employee"/);
  assert.match(shell, /async function playNotificationChime/);
  assert.match(shell, /latestId !== latestNotificationIdRef\.current/);
});
