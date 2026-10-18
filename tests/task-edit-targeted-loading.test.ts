import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { createSeedData } from "@/data/mock/seed";
import {
  createMockNewTaskReferenceRepository,
  createMockTaskReadRepository,
  SessionIsolatedTaskReadRepository,
} from "@/data/tasks";
import {
  isTargetedTaskEditRoute,
  shouldRunLegacySnapshot,
} from "@/data/providers/snapshot-route-policy";
import type { Goal, Task, User } from "@/types";

const platformRouterSource = readFileSync(
  new URL("../src/features/platform-router.tsx", import.meta.url),
  "utf8",
);
const editHookSource = readFileSync(
  new URL("../src/features/tasks/use-targeted-task-edit.ts", import.meta.url),
  "utf8",
);
const referenceHookSource = readFileSync(
  new URL("../src/features/tasks/use-targeted-new-task-references.ts", import.meta.url),
  "utf8",
);
const referenceRepositorySource = readFileSync(
  new URL("../src/data/tasks/new-task-references.ts", import.meta.url),
  "utf8",
);
const taskRepositorySource = readFileSync(
  new URL("../src/data/tasks/supabase.ts", import.meta.url),
  "utf8",
);
const providerSource = readFileSync(
  new URL("../src/data/providers/supabase-data-provider.tsx", import.meta.url),
  "utf8",
);
const tasksModuleSource = readFileSync(
  new URL("../src/features/tasks/tasks-module.tsx", import.meta.url),
  "utf8",
);
const employeeFormModuleSource = readFileSync(
  new URL("../src/features/tasks/task-approval.tsx", import.meta.url),
  "utf8",
);
const taskFormSource = tasksModuleSource.slice(
  tasksModuleSource.indexOf("export function TaskFormPage"),
  tasksModuleSource.indexOf("export function TaskDetailsPage"),
);
const employeeFormSource = employeeFormModuleSource.slice(
  employeeFormModuleSource.indexOf("export function EmployeeTaskRequestFormPage"),
  employeeFormModuleSource.indexOf("function TaskRequestCard"),
);
const taskFormRouteSource = platformRouterSource.slice(
  platformRouterSource.indexOf("function TaskFormRoute"),
  platformRouterSource.indexOf("function RouteSkeleton"),
);
const taskDetailCoreSource = taskRepositorySource.slice(
  taskRepositorySource.indexOf("async getTaskDetailCore"),
  taskRepositorySource.indexOf("async listTaskChildren"),
);

function goal(overrides: Partial<Goal> = {}): Goal {
  return {
    id: "goal-current",
    title: "Current goal",
    description: "",
    type: "annual",
    year: 2026,
    quarter: null,
    month: null,
    weekNumber: null,
    departmentId: "dept-old",
    ownerId: "supervisor-a",
    parentGoalId: null,
    startDate: "2026-01-01",
    endDate: "2026-12-31",
    status: "archived",
    approvalStatus: "approved",
    submittedAt: null,
    submittedBy: null,
    approvedAt: null,
    approvedBy: null,
    approvalNote: null,
    taskCount: 1,
    completedTaskCount: 0,
    progress: 0,
    archivedAt: "2026-10-01T00:00:00.000Z",
    deletedAt: null,
    createdBy: "supervisor-a",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-10-01T00:00:00.000Z",
    ...overrides,
  };
}

function user(id: string, overrides: Partial<User> = {}): User {
  return {
    id,
    fullName: id,
    email: `${id}@example.invalid`,
    username: id,
    role: "employee",
    departmentId: "dept-current",
    departmentIds: ["dept-current"],
    taskTimerEnabled: false,
    isActive: true,
    lastLoginAt: null,
    createdAt: "2026-10-18T00:00:00.000Z",
    updatedAt: "2026-10-18T00:00:00.000Z",
    supportAccessActive: false,
    ...overrides,
  };
}

test("only an exact task edit URL suppresses initial, poll and focus Snapshots", () => {
  assert.equal(isTargetedTaskEditRoute("/tasks/task-a/edit"), true);
  assert.equal(isTargetedTaskEditRoute("/tasks/new/edit"), false);
  assert.equal(isTargetedTaskEditRoute("/tasks/task-a"), false);
  assert.equal(isTargetedTaskEditRoute("/tasks/task-a/edit/history"), false);
  for (const trigger of ["initial", "poll", "focus", "reminder"] as const) {
    assert.equal(shouldRunLegacySnapshot("/tasks/task-a/edit", trigger), false, trigger);
  }
  assert.equal(shouldRunLegacySnapshot("/tasks/task-a/edit", "mutation"), true);
});

test("edit loads one exact task and one bounded assignee set in parallel", () => {
  assert.match(taskDetailCoreSource, /Promise\.all/);
  assert.match(taskDetailCoreSource, /\.from\("tasks"\)[\s\S]*?\.eq\("id", safeTaskId\)/);
  assert.match(taskDetailCoreSource, /\.from\("task_assignees"\)[\s\S]*?\.eq\("task_id", safeTaskId\)/);
  assert.match(taskDetailCoreSource, /operation: "task-detail-task"/);
  assert.match(taskDetailCoreSource, /operation: "task-detail-assignees"/);
  assert.doesNotMatch(taskDetailCoreSource, /\.range\(|count:\s*"exact"|\.from\("profiles"\)/);
  assert.match(editHookSource, /repository\.getTaskDetailCore\(taskId\)/);
  assert.doesNotMatch(editHookSource, /allTasks\.find|refreshSnapshot|setInterval|30_000/);
});

test("the form mounts only after the exact task is ready and never resets user edits", () => {
  assert.match(taskFormRouteSource, /useTargetedTaskEdit\(taskId\)/);
  assert.match(taskFormRouteSource, /edit\.status === "idle" \|\| edit\.status === "loading"/);
  assert.match(taskFormRouteSource, /targetedTask=\{edit\.task \?\? undefined\}/);
  assert.match(taskFormSource, /const existing = taskId \? targetedTask : undefined/);
  assert.doesNotMatch(taskFormSource, /\ballTasks\b|\bworkspaceGoals\b|\bworkspaceUsers\b|getAssignableUsers|reset\(/);
  assert.doesNotMatch(employeeFormSource, /\ballTasks\b|reset\(/);
});

test("hidden and missing tasks share the same safe route response", () => {
  assert.match(taskFormRouteSource, /edit\.status === "error" \|\| !edit\.task/);
  assert.match(taskFormRouteSource, /تعذر العثور على المهمة المطلوبة/);
  assert.doesNotMatch(taskFormRouteSource, /غير مصرح|موجودة ولكن/);
});

test("a task added after repository creation is immediately editable by exact ID", async () => {
  const tasks: Task[] = [];
  const repository = new SessionIsolatedTaskReadRepository(
    createMockTaskReadRepository({ tasks: () => tasks }),
  );
  repository.setIdentity({
    userId: "supervisor-a",
    role: "department_supervisor",
    supportAccessActive: false,
    supportSessionId: null,
  });
  const created = {
    ...createSeedData().tasks[0],
    id: "newly-created-task",
    assigneeIds: ["employee-a"],
    deletedAt: null,
  };
  tasks.push(created);

  const loaded = await repository.getTaskDetailCore(created.id);
  assert.equal(loaded.task.id, created.id);
  assert.deepEqual(loaded.task.assigneeIds, ["employee-a"]);
});

test("existing Goal survives bounded eligibility filters when edit preservation is requested", async () => {
  const current = goal();
  const repository = createMockNewTaskReferenceRepository({
    goals: [current, goal({ id: "eligible", departmentId: "dept-current", status: "in_progress", archivedAt: null })],
    users: [],
  });

  assert.deepEqual(
    (await repository.listEligibleGoals("dept-current", current.id, true)).map((item) => item.id),
    [current.id, "eligible"],
  );
  assert.equal(
    (await repository.listEligibleGoals("dept-current", current.id, false))
      .some((item) => item.id === current.id),
    false,
  );
});

test("existing assignees survive department, active-state and bounded-result changes", async () => {
  const preserved = user("preserved", {
    isActive: false,
    departmentId: "dept-old",
    departmentIds: ["dept-old"],
  });
  const eligible = Array.from({ length: 275 }, (_, index) =>
    user(`eligible-${String(index).padStart(3, "0")}`),
  );
  const repository = createMockNewTaskReferenceRepository({
    goals: [],
    users: [...eligible, preserved],
  });

  const result = await repository.listAssignableUsers({
    departmentId: "dept-current",
    scope: "department",
    preservedProfileIds: [preserved.id],
  });
  assert.equal(result.some((item) => item.id === preserved.id), true);
  assert.ok(result.length <= 251);
  assert.equal(new Set(result.map((item) => item.id)).size, result.length);
});

test("department changes key only the dependent bounded reference requests", () => {
  assert.match(referenceHookSource, /goals:\$\{departmentId\}/);
  assert.match(referenceHookSource, /assignees:\$\{assigneeScope\}:\$\{departmentId\}/);
  assert.match(referenceHookSource, /target-assignees:\$\{targetDepartmentId\}/);
  assert.doesNotMatch(referenceHookSource, /refreshSnapshot|setInterval|30_000/);
  assert.doesNotMatch(referenceRepositorySource, /for\s*\([^)]*(user|profile|goal|department)[^)]*\)[\s\S]{0,180}\.from\(/);
});

test("edit mutations reconcile targeted task state without a blocking Snapshot", () => {
  const updateFlow = providerSource.slice(
    providerSource.indexOf("async function updateTask("),
    providerSource.indexOf("async function deletePendingTask("),
  );
  const resubmitFlow = providerSource.slice(
    providerSource.indexOf("async function resubmitEmployeeTask("),
    providerSource.indexOf("async function reviewTaskApproval("),
  );
  const activateFlow = providerSource.slice(
    providerSource.indexOf("async function activateReturnedTask("),
    providerSource.indexOf("async function createUser("),
  );
  assert.match(updateFlow, /resolveTaskActionTarget\(id, allTasks, targetedTask\)/);
  assert.match(updateFlow, /mutateWithTargetedTaskActivity/);
  assert.match(updateFlow, /reconcileTaskMutation/);
  assert.match(resubmitFlow, /mutateWithLocalReconciliation/);
  assert.match(resubmitFlow, /reconcileTaskMutation/);
  assert.match(activateFlow, /mutateWithTargetedTaskActivity/);
  for (const flow of [updateFlow, resubmitFlow, activateFlow]) {
    assert.doesNotMatch(flow, /refreshSnapshot|return mutate\(/);
  }
  assert.match(taskFormSource, /await updateTask\(existing\.id, payload, existing\)/);
  assert.match(employeeFormSource, /await resubmitEmployeeTask\(existing\.id, payload, existing\)/);
});

test("Support identity and current edit values remain isolated in targeted reads", () => {
  assert.match(editHookSource, /supportAccessActive: currentUser\.supportAccessActive/);
  assert.match(editHookSource, /supportSessionId: activeSupportSession\?\.id \?\? null/);
  assert.match(editHookSource, /SessionIsolatedTaskReadRepository/);
  assert.match(taskFormSource, /preservePreferredGoal: targetedEditTask/);
  assert.match(taskFormSource, /preservedAssigneeIds: existing\?\.assigneeIds/);
  assert.match(taskFormSource, /goal\.id === existing\?\.goalId/);
  assert.match(taskFormSource, /unresolvedCurrentAssigneeIds\.map/);
  assert.match(taskFormSource, /يبقى الإسناد محفوظًا ما لم تزله/);
});

test("list, detail and new task targeted routes remain intact", () => {
  assert.match(platformRouterSource, /<AllTasksPage/);
  assert.match(platformRouterSource, /<TaskDetailsPage taskId=\{second\}/);
  assert.match(platformRouterSource, /<TaskFormRoute \/>/);
  assert.match(platformRouterSource, /<TaskFormRoute taskId=\{second\}/);
  assert.match(providerSource, /exactTargetedTaskListRoute/);
  assert.match(providerSource, /directTargetedTaskDetailRoute/);
  assert.match(providerSource, /targetedNewTaskRoute/);
  assert.match(providerSource, /targetedTaskEditRoute/);
});
