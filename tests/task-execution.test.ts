import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { getTaskExecutionSnapshot } from "../src/lib/task-execution";
import type { Task, TaskActivityEvent, TaskPauseEntry, TaskTimeEntry } from "../src/types";

const task: Task = {
  id: "task-1",
  title: "متابعة طلبات العملاء",
  notes: "",
  day: "saturday",
  plannedDate: "2026-08-01",
  dueDate: "2026-08-01",
  departmentId: "customer-service",
  parentTaskId: null,
  requestingDepartmentId: "customer-service",
  executingDepartmentId: "customer-service",
  responsibleSupervisorId: "supervisor-1",
  requestedExecutingDepartmentId: null,
  routingStatus: "not_required",
  routingSubmittedAt: null,
  routingReviewedAt: null,
  routingReviewedBy: null,
  routingNote: null,
  executionMode: "employee",
  progress: 0,
  detailTaskCount: 0,
  completedDetailTaskCount: 0,
  goalId: null,
  assigneeIds: ["employee-1"],
  priority: "high",
  status: "in_progress",
  approvalStatus: "approved",
  submittedAt: "2026-08-01T05:00:00.000Z",
  reviewedAt: "2026-08-01T05:00:00.000Z",
  reviewedBy: "supervisor-1",
  approvalNote: null,
  completedAt: null,
  timerEnabled: true,
  estimatedMinutes: 60,
  delayDays: 0,
  archivedAt: null,
  deletedAt: null,
  createdBy: "supervisor-1",
  createdAt: "2026-08-01T05:00:00.000Z",
  updatedAt: "2026-08-01T06:00:00.000Z",
};

const runningEntry: TaskTimeEntry = {
  id: "entry-1",
  taskId: task.id,
  profileId: "employee-1",
  startedAt: "2026-08-01T06:15:00.000Z",
  stoppedAt: null,
  durationSeconds: 0,
  createdAt: "2026-08-01T06:15:00.000Z",
};

const completedEntry: TaskTimeEntry = {
  ...runningEntry,
  id: "entry-0",
  startedAt: "2026-08-01T06:00:00.000Z",
  stoppedAt: "2026-08-01T06:10:00.000Z",
  durationSeconds: 600,
  createdAt: "2026-08-01T06:00:00.000Z",
};

const completedPause: TaskPauseEntry = {
  id: "pause-1",
  taskId: task.id,
  profileId: "employee-1",
  startedAt: "2026-08-01T06:10:00.000Z",
  endedAt: "2026-08-01T06:15:00.000Z",
  durationSeconds: 300,
  createdAt: "2026-08-01T06:10:00.000Z",
};

function activity(overrides: Partial<TaskActivityEvent>): TaskActivityEvent {
  return {
    id: "activity-1",
    taskId: task.id,
    eventType: "started",
    actorId: "employee-1",
    subjectProfileId: "employee-1",
    occurredAt: "2026-08-01T06:00:00.000Z",
    metadata: {},
    ...overrides,
  };
}

test("المؤقت الجاري يثبت أن الموظف يعمل الآن ويحسب الوقت الفعلي", () => {
  const snapshot = getTaskExecutionSnapshot(
    task,
    "employee-1",
    [completedEntry, runningEntry],
    [completedPause],
    [activity({})],
    new Date("2026-08-01T06:30:00.000Z"),
  );

  assert.equal(snapshot.state, "working_now");
  assert.equal(snapshot.mode, "timer");
  assert.equal(snapshot.trackedSeconds, 1500);
  assert.equal(snapshot.pausedSeconds, 300);
  assert.equal(snapshot.elapsedSeconds, 1800);
  assert.equal(snapshot.pauseCount, 1);
  assert.equal(snapshot.progressPercent, 42);
});

test("المهمة بدون مؤقت تعرض مدة منذ البدء ولا تدعي أنها وقت عمل صافي", () => {
  const snapshot = getTaskExecutionSnapshot(
    { ...task, timerEnabled: false },
    "employee-1",
    [],
    [],
    [activity({ occurredAt: "2026-08-01T06:00:00.000Z" })],
    new Date("2026-08-01T07:30:00.000Z"),
  );

  assert.equal(snapshot.state, "ongoing_without_timer");
  assert.equal(snapshot.mode, "without_timer");
  assert.equal(snapshot.startSource, "personal");
  assert.equal(snapshot.trackedSeconds, 0);
  assert.equal(snapshot.elapsedSeconds, 5400);
  assert.equal(snapshot.progressPercent, 150);
  assert.equal(snapshot.isOverExpected, true);
});

test("المهمة القديمة بدون حدث بدء تستخدم آخر تحديث كمصدر تقديري معلن", () => {
  const snapshot = getTaskExecutionSnapshot(
    { ...task, timerEnabled: false },
    "employee-1",
    [],
    [],
    [],
    new Date("2026-08-01T07:00:00.000Z"),
  );

  assert.equal(snapshot.startedAt, task.updatedAt);
  assert.equal(snapshot.startSource, "fallback");
  assert.equal(snapshot.elapsedSeconds, 3600);
});

test("المهمة المتأخرة بلا حدث بدء لا تظهر كأن الموظف يعمل عليها", () => {
  const snapshot = getTaskExecutionSnapshot(
    { ...task, timerEnabled: false, status: "overdue" },
    "employee-1",
    [],
    [],
    [],
    new Date("2026-08-01T07:00:00.000Z"),
  );

  assert.equal(snapshot.state, "not_started");
  assert.equal(snapshot.startedAt, null);
});

test("واجهتا المشرف تميزان المؤقت الفعلي عن المدة التقديرية", () => {
  const taskDetails = readFileSync(
    new URL("../src/features/tasks/tasks-module.tsx", import.meta.url),
    "utf8",
  );
  const liveExecutionPanel = readFileSync(
    new URL("../src/features/dashboard/live-execution-panel.tsx", import.meta.url),
    "utf8",
  );
  const departmentDashboard = readFileSync(
    new URL("../src/features/dashboard/department-dashboard.tsx", import.meta.url),
    "utf8",
  );
  const managementDashboard = readFileSync(
    new URL("../src/features/dashboard/management-dashboard.tsx", import.meta.url),
    "utf8",
  );
  const provider = readFileSync(
    new URL("../src/data/providers/supabase-data-provider.tsx", import.meta.url),
    "utf8",
  );

  assert.match(taskDetails, /التنفيذ الآن ومدة العمل/);
  assert.match(taskDetails, /ليست وقت عمل صافيًا/);
  assert.match(liveExecutionPanel, /التنفيذ الآن/);
  assert.match(liveExecutionPanel, /مؤقت يعمل الآن/);
  assert.match(liveExecutionPanel, /مهام بدون مؤقت/);
  assert.match(liveExecutionPanel, /showDepartment/);
  assert.match(departmentDashboard, /<LiveExecutionPanel tasks=\{departmentTasks\}/);
  assert.match(managementDashboard, /<LiveExecutionPanel/);
  assert.match(managementDashboard, /showDepartment/);
  assert.match(managementDashboard, /tasks=\{visibleTasks\}/);
  assert.match(provider, /background: true/);
  assert.match(provider, /30_000/);
});
