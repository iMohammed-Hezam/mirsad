import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { resolveTaskActionTarget } from "@/data/providers/supabase-data-provider";
import { taskListGoalLabel, toTaskListItem, type TaskListItem } from "@/data/tasks";
import { createSeedData } from "@/data/mock/seed";
import {
  canDeletePendingTask,
  canEditTask,
} from "@/lib/permissions";
import { canSendTaskReminder } from "@/lib/task-reminders";
import type { User } from "@/types";

const providerSource = readFileSync(
  new URL("../src/data/providers/supabase-data-provider.tsx", import.meta.url),
  "utf8",
);
const tasksModuleSource = readFileSync(
  new URL("../src/features/tasks/tasks-module.tsx", import.meta.url),
  "utf8",
);
const reminderSource = readFileSync(
  new URL("../src/features/tasks/task-reminder.tsx", import.meta.url),
  "utf8",
);
const deletionDialogSource = readFileSync(
  new URL("../src/features/tasks/pending-task-deletion-dialog.tsx", import.meta.url),
  "utf8",
);
const taskListActionsSource = readFileSync(
  new URL("../src/data/providers/task-list-actions.tsx", import.meta.url),
  "utf8",
);

function user(
  role: User["role"],
  overrides: Partial<User> = {},
): User {
  return {
    id: `${role}-user`,
    fullName: role,
    email: `${role}@example.invalid`,
    username: role,
    role,
    departmentId: role === "department_supervisor" ? "dept-a" : null,
    departmentIds: role === "department_supervisor" ? ["dept-a"] : [],
    taskTimerEnabled: false,
    isActive: true,
    lastLoginAt: null,
    createdAt: "2026-10-17T00:00:00.000Z",
    updatedAt: "2026-10-17T00:00:00.000Z",
    supportAccessActive: false,
    ...overrides,
  };
}

function targetedTask(overrides: Partial<TaskListItem> = {}): TaskListItem {
  const seedTask = createSeedData().tasks[0];
  return {
    ...toTaskListItem({
      ...seedTask,
      id: "task-targeted",
      departmentId: "dept-a",
      requestingDepartmentId: "dept-a",
      executingDepartmentId: "dept-a",
      responsibleSupervisorId: "department_supervisor-user",
      approvalStatus: "approved",
      routingStatus: "not_required",
      status: "not_started",
      archivedAt: null,
      deletedAt: null,
      completedAt: null,
    }),
    ...overrides,
  };
}

test("targeted Goal labels distinguish standalone, visible and RLS-unavailable Goals", () => {
  assert.equal(taskListGoalLabel(targetedTask({ goalId: null, goalTitle: null })), "مهمة مستقلة");
  assert.equal(
    taskListGoalLabel(targetedTask({ goalId: "goal-a", goalTitle: "هدف ظاهر" })),
    "هدف ظاهر",
  );
  assert.equal(
    taskListGoalLabel(targetedTask({ goalId: "goal-hidden", goalTitle: null })),
    "هدف غير متاح",
  );
});

test("targeted row resolves action prechecks when the workspace Task collection is empty", () => {
  const task = targetedTask();
  assert.strictEqual(resolveTaskActionTarget(task.id, [], task), task);
  assert.equal(resolveTaskActionTarget(task.id, [], targetedTask({ id: "different" })), undefined);
  assert.strictEqual(resolveTaskActionTarget(task.id, [task]), task);
});

test("Support and Supervisor row permission semantics stay unchanged", () => {
  const task = targetedTask();
  const support = user("super_admin", { supportAccessActive: true });
  const noSupport = user("super_admin", { supportAccessActive: false });
  const supervisor = user("department_supervisor");
  const otherSupervisor = user("department_supervisor", {
    id: "other-supervisor",
    departmentId: "dept-b",
    departmentIds: ["dept-b"],
  });

  assert.equal(canEditTask(support, task), true);
  assert.equal(canEditTask(noSupport, task), false);
  assert.equal(canEditTask(supervisor, task), true);
  assert.equal(canEditTask(otherSupervisor, task), false);
  assert.equal(canEditTask(user("management"), task), false);

  const pending = targetedTask({ approvalStatus: "pending" });
  assert.equal(canDeletePendingTask(support, pending), true);
  assert.equal(canDeletePendingTask(noSupport, pending), false);
  assert.equal(canDeletePendingTask(supervisor, pending), true);
  assert.equal(canDeletePendingTask(otherSupervisor, pending), false);
});

test("reminder permission consumes the targeted row and preserves Supervisor-only policy", () => {
  const employee = user("employee", { id: "employee-a", departmentId: "dept-a", departmentIds: ["dept-a"] });
  const task = targetedTask({ assigneeIds: [employee.id] });
  assert.equal(canSendTaskReminder(user("department_supervisor"), task, [employee]), true);
  assert.equal(
    canSendTaskReminder(user("super_admin", { supportAccessActive: true }), task, [employee]),
    false,
  );
  assert.equal(canSendTaskReminder(user("department_supervisor"), task, []), false);
  assert.match(reminderSource, /if \(!visible \|\| compact\) return/);
  assert.match(reminderSource, /onClick=\{\(\) => void prepareAndOpen\(\)\}/);
  assert.match(reminderSource, /reminderLoaderRef\.current\(\[task\.id\]\)/);
  assert.match(
    providerSource,
    /loadRecentTaskReminderEvents[\s\S]*?setDashboardCore\([\s\S]*?replaceRecentTaskReminderEventsForTasks/,
  );
});

test("exact /tasks rendering and row actions no longer consume global Goals or Tasks", () => {
  const taskPageSource = tasksModuleSource.slice(
    tasksModuleSource.indexOf("export function AllTasksPage"),
    tasksModuleSource.indexOf("const taskSchema"),
  );
  assert.match(taskPageSource, /useTargetedNewTaskReferences\(\{/);
  assert.doesNotMatch(taskPageSource, /workspaceUsers|\ballTasks\b|\ballGoals\b/);
  assert.doesNotMatch(taskPageSource, /\bgoals\b/);
  assert.match(tasksModuleSource, /toggleTaskCompletion\(task\)/);
  assert.match(tasksModuleSource, /archiveTask\(task\)/);
  assert.match(deletionDialogSource, /deletePendingTask\([\s\S]*task,[\s\S]*\);/);
  assert.match(reminderSource, /sendTaskReminder\(task, message\)/);
  assert.doesNotMatch(taskListActionsSource, /useData\(/);
  assert.match(providerSource, /<TaskListActionsProvider value=\{taskListActions\}>/);

  const actionFlow = providerSource.slice(
    providerSource.indexOf("async function deletePendingTask"),
    providerSource.indexOf("async function submitEmployeeTask"),
  );
  assert.match(
    actionFlow,
    /async function deletePendingTask\([\s\S]*?resolveTaskActionTarget\([\s\S]*?targetedTask/,
  );
  assert.match(
    actionFlow,
    /async function archiveTask\([\s\S]*?resolveTaskActionTarget\([\s\S]*?targetedTask/,
  );
  assert.match(
    actionFlow,
    /async function toggleTaskCompletion\([\s\S]*?resolveTaskActionTarget\([\s\S]*?targetedTask/,
  );
  assert.match(
    actionFlow,
    /async function sendTaskReminder\([\s\S]*?resolveTaskActionTarget\([\s\S]*?targetedTask/,
  );
});

test("P2A-2C keeps legacy Full Snapshot execution outside exact /tasks", () => {
  assert.match(
    providerSource,
    /recordError:\s*true,[\s\S]*?trigger:\s*"initial"/,
  );
  assert.match(providerSource, /setInterval\(refreshInBackground, 30_000\)/);
  assert.match(providerSource, /window\.addEventListener\("focus", catchUpOnFocus\)/);
});
