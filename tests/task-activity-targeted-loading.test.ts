import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  replaceRecentTaskReminderEventsForTasks,
  replaceTaskActivityEventsForTasks,
  replaceTaskExecutionActivityEventsForTasks,
} from "@/data/providers/supabase-data-provider";
import type { TaskActivityEvent } from "@/types";

function source(path: string): string {
  return readFileSync(new URL(path, import.meta.url), "utf8");
}

const snapshotSource = source("../src/data/supabase/snapshot.ts");
const adapterSource = source("../src/data/supabase/adapter.ts");
const providerSource = source("../src/data/providers/supabase-data-provider.tsx");
const tasksSource = source("../src/features/tasks/tasks-module.tsx");
const liveExecutionSource = source("../src/features/dashboard/live-execution-panel.tsx");
const reminderSource = source("../src/features/tasks/task-reminder.tsx");

const event = (
  id: string,
  taskId: string,
  eventType: TaskActivityEvent["eventType"],
  occurredAt = "2026-08-31T09:00:00.000Z",
): TaskActivityEvent => ({
  id,
  taskId,
  eventType,
  actorId: "actor-1",
  subjectProfileId: "subject-1",
  occurredAt,
  metadata: {},
});

test("Full Snapshot excludes task activity and retains an empty compatibility boundary", () => {
  assert.doesNotMatch(snapshotSource, /from\("task_activity_events"\)/);
  assert.doesNotMatch(snapshotSource, /load-task-activity-events/);
  assert.match(snapshotSource, /taskActivityEvents: \[\]/);
  assert.match(snapshotSource, /await Promise\.all\(/);
});

test("no global select-star remains for task activity events", () => {
  for (const code of [snapshotSource, adapterSource]) {
    assert.doesNotMatch(
      code,
      /from\("task_activity_events"\)[\s\S]{0,120}select\("\*"\)/,
    );
  }
  assert.match(
    adapterSource,
    /id,task_id,event_type,actor_id,subject_profile_id,occurred_at,metadata/,
  );
  assert.doesNotMatch(
    adapterSource.slice(
      adapterSource.indexOf("const TASK_ACTIVITY_EVENT_FIELDS"),
      adapterSource.indexOf("export const TASK_EXECUTION_ACTIVITY_EVENT_TYPES"),
    ),
    /created_at/,
  );
});

test("task detail loader filters one task and preserves ascending activity order", () => {
  const flow = adapterSource.slice(
    adapterSource.indexOf("async getTaskActivityEvents("),
    adapterSource.indexOf("async getTaskExecutionActivityEvents("),
  );
  assert.match(flow, /eq\("task_id", taskId\)/);
  assert.match(flow, /order\("occurred_at", \{ ascending: true \}\)/);
  assert.match(flow, /select\(TASK_ACTIVITY_EVENT_FIELDS\)/);
  assert.match(tasksSource, /activityLoaderRef\.current\(taskId\)/);
});

test("execution summary reuses the task-details result without a second query", () => {
  assert.match(tasksSource, /<TaskExecutionSummary[\s\S]*events=\{taskEvents\}/);
  assert.doesNotMatch(
    tasksSource.slice(
      tasksSource.indexOf("function TaskExecutionSummary("),
      tasksSource.indexOf("function taskAccent("),
    ),
    /loadTaskActivityEvents|loadTaskExecutionActivityEvents/,
  );
});

test("live execution loading is scoped to active task IDs and execution event types", () => {
  const adapterFlow = adapterSource.slice(
    adapterSource.indexOf("async getTaskExecutionActivityEvents("),
    adapterSource.indexOf("async getRecentTaskReminderEvents("),
  );
  assert.match(adapterFlow, /in\("task_id", scopedTaskIds\)/);
  assert.match(adapterFlow, /in\("event_type", \[\.\.\.TASK_EXECUTION_ACTIVITY_EVENT_TYPES\]\)/);
  assert.match(liveExecutionSource, /activeTaskIds/);
  assert.match(liveExecutionSource, /loadTaskExecutionActivityEvents/);
  assert.match(liveExecutionSource, /تعذر تحميل حالة التنفيذ الحية فقط/);
});

test("reminder loading is scoped to relevant tasks, reminder events and cooldown time", () => {
  const flow = adapterSource.slice(
    adapterSource.indexOf("async getRecentTaskReminderEvents("),
    adapterSource.indexOf("async getDepartment("),
  );
  assert.match(flow, /in\("task_id", scopedTaskIds\)/);
  assert.match(flow, /eq\("event_type", "reminder_sent"\)/);
  assert.match(flow, /gte\("occurred_at", since\)/);
  assert.match(providerSource, /Date\.now\(\) - TASK_REMINDER_COOLDOWN_MS/);
  assert.match(reminderSource, /loadRecentTaskReminderEvents/);
});

test("targeted consumers distinguish pending, local failure and loaded empty states", () => {
  assert.match(tasksSource, /loadState === "loading"/);
  assert.match(tasksSource, /loadState === "error"/);
  assert.match(tasksSource, /لا توجد أحداث مسجلة لهذه المهمة حتى الآن/);
  assert.match(tasksSource, /setActivityLoadResult\(\{ key: requestKey, status: "loaded" \}\)/);
  assert.doesNotMatch(tasksSource, /المحتوى غير متوفر/);
});

test("targeted cache replacement preserves unrelated task history", () => {
  const base = {
    taskActivityEvents: [
      event("old-target", "task-target", "started"),
      event("other", "task-other", "completed"),
    ],
  };
  const next = replaceTaskActivityEventsForTasks(base, ["task-target"], [
    event("new-target", "task-target", "resumed"),
  ]);
  assert.deepEqual(next.taskActivityEvents.map((item) => item.id), ["other", "new-target"]);
  assert.deepEqual(base.taskActivityEvents.map((item) => item.id), ["old-target", "other"]);
});

test("execution and recent reminder reconciliation replace only their targeted event classes", () => {
  const base = {
    taskActivityEvents: [
      event("assignment", "task-target", "assigned"),
      event("old-start", "task-target", "started"),
      event("old-reminder", "task-target", "reminder_sent", "2026-08-31T06:00:00.000Z"),
      event("recent-reminder", "task-target", "reminder_sent", "2026-08-31T09:00:00.000Z"),
    ],
  };
  const execution = replaceTaskExecutionActivityEventsForTasks(
    base,
    ["task-target"],
    [event("new-start", "task-target", "started")],
  );
  assert.deepEqual(
    execution.taskActivityEvents.map((item) => item.id),
    ["old-reminder", "assignment", "recent-reminder", "new-start"],
  );
  const reminders = replaceRecentTaskReminderEventsForTasks(
    execution,
    ["task-target"],
    "2026-08-31T08:00:00.000Z",
    [event("new-reminder", "task-target", "reminder_sent", "2026-08-31T10:00:00.000Z")],
  );
  assert.equal(reminders.taskActivityEvents.some((item) => item.id === "old-reminder"), true);
  assert.equal(reminders.taskActivityEvents.some((item) => item.id === "recent-reminder"), false);
  assert.equal(reminders.taskActivityEvents.some((item) => item.id === "new-reminder"), true);
});

test("first view keeps its targeted RPC and local reconciliation", () => {
  const flow = providerSource.slice(
    providerSource.indexOf("async function recordTaskFirstView("),
    providerSource.indexOf("async function sendTaskReminder("),
  );
  assert.match(flow, /recordTaskFirstView\(taskId\)/);
  assert.match(flow, /applyRecordedTaskFirstView/);
  assert.doesNotMatch(flow, /refreshSnapshot/);
});

test("mutation success is not converted to failure when activity reconciliation fails", () => {
  const flow = providerSource.slice(
    providerSource.indexOf("async function mutateWithTargetedTaskActivity"),
    providerSource.indexOf("function getUserById"),
  );
  assert.match(
    flow,
    /const result = await mutateTaskWithLocalReconciliation\(operation, reconcile\)/,
  );
  assert.match(flow, /void loadTaskActivityEvents\(taskId\)\.catch\(\(\) => undefined\)/);
  assert.match(flow, /return result/);
  assert.match(providerSource, /mutateWithTargetedTaskActivity\(\s*id/);
  assert.match(providerSource, /mutateWithTargetedTaskActivity\(\s*taskId/);
});

test("focus and 30-second polling do not request global activity history", () => {
  assert.match(providerSource, /window\.setInterval\(refreshInBackground, 30_000\)/);
  assert.match(providerSource, /window\.addEventListener\("focus", catchUpOnFocus\)/);
  assert.doesNotMatch(snapshotSource, /task_activity_events/);
  assert.doesNotMatch(liveExecutionSource, /setInterval\([^)]*loadTaskExecutionActivityEvents/);
});
