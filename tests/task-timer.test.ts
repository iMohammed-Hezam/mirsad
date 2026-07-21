import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  canUseTaskTimer,
  formatTrackedDuration,
  getTaskTrackedSeconds,
} from "../src/lib/task-timer";
import { createSeedData } from "../src/data/mock/seed";

test("المؤقت متوقف افتراضيًا على مستوى النظام ولكل موظف", () => {
  const seed = createSeedData(new Date("2026-07-21T12:00:00+03:00"));
  assert.equal(seed.settings.taskTimerEnabled, false);
  assert.ok(
    seed.users
      .filter((user) => user.role === "employee")
      .every((user) => user.taskTimerEnabled === false),
  );
  assert.deepEqual(seed.timeEntries, []);
});

test("السماح بالمؤقت يحتاج المفتاحين ومهمة مسندة غير منتهية", () => {
  const seed = createSeedData(new Date("2026-07-21T12:00:00+03:00"));
  const employee = seed.users.find((user) => user.role === "employee")!;
  const task = seed.tasks.find((candidate) => candidate.assigneeIds.includes(employee.id))!;
  const enabledEmployee = { ...employee, taskTimerEnabled: true };
  const activeTask = { ...task, status: "in_progress" as const };

  assert.equal(canUseTaskTimer(seed.settings, enabledEmployee, activeTask), false);
  assert.equal(
    canUseTaskTimer({ ...seed.settings, taskTimerEnabled: true }, enabledEmployee, activeTask),
    true,
  );
  assert.equal(
    canUseTaskTimer(
      { ...seed.settings, taskTimerEnabled: true },
      enabledEmployee,
      { ...activeTask, assigneeIds: [] },
    ),
    false,
  );
});

test("يجمع الوقت المحفوظ والجلسة الجارية ويعرضه بصيغة ساعات", () => {
  const entries = [
    {
      id: "first",
      taskId: "task",
      profileId: "employee",
      startedAt: "2026-07-21T08:00:00.000Z",
      stoppedAt: "2026-07-21T08:30:00.000Z",
      durationSeconds: 1800,
      createdAt: "2026-07-21T08:00:00.000Z",
    },
    {
      id: "second",
      taskId: "task",
      profileId: "employee",
      startedAt: "2026-07-21T09:00:00.000Z",
      stoppedAt: null,
      durationSeconds: 0,
      createdAt: "2026-07-21T09:00:00.000Z",
    },
  ];
  const seconds = getTaskTrackedSeconds(
    entries,
    "task",
    "employee",
    new Date("2026-07-21T09:15:05.000Z"),
  );
  assert.equal(seconds, 2705);
  assert.equal(formatTrackedDuration(seconds), "00:45:05");
});

test("ترحيل Supabase يمنع أكثر من مؤقت ويغلقه عند الإكمال أو التعطيل", () => {
  const migration = readFileSync(
    new URL("../supabase/migrations/202607210001_task_timer.sql", import.meta.url),
    "utf8",
  );
  assert.match(migration, /one_running_per_profile/);
  assert.match(migration, /employee_start_task_timer/);
  assert.match(migration, /employee_pause_task_timer/);
  assert.match(migration, /tasks_close_time_entries/);
  assert.match(migration, /profiles_close_disabled_timer/);
  assert.match(migration, /settings_close_all_timers/);
});
