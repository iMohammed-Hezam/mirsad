import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  createMockNewTaskReferenceRepository,
  SessionIsolatedNewTaskReferenceRepository,
  type NewTaskReferenceRepository,
} from "../src/data/tasks";
import {
  isTargetedNewTaskRoute,
  isTargetedTaskEditRoute,
  shouldRunLegacySnapshot,
} from "../src/data/providers/snapshot-route-policy";
import type { Goal, User } from "../src/types";

const providerSource = readFileSync(
  new URL("../src/data/providers/supabase-data-provider.tsx", import.meta.url),
  "utf8",
);
const repositorySource = readFileSync(
  new URL("../src/data/tasks/new-task-references.ts", import.meta.url),
  "utf8",
);
const hookSource = readFileSync(
  new URL("../src/features/tasks/use-targeted-new-task-references.ts", import.meta.url),
  "utf8",
);
const tasksModuleSource = readFileSync(
  new URL("../src/features/tasks/tasks-module.tsx", import.meta.url),
  "utf8",
);
const employeeFormSource = readFileSync(
  new URL("../src/features/tasks/task-approval.tsx", import.meta.url),
  "utf8",
);
const taskFormSource = tasksModuleSource.slice(
  tasksModuleSource.indexOf("export function TaskFormPage"),
  tasksModuleSource.indexOf("export function TaskDetailsPage"),
);

const identity = {
  userId: "supervisor-a",
  role: "department_supervisor" as const,
  supportAccessActive: false,
  supportSessionId: null,
};

function goal(id: string, departmentId: string, approvalStatus: Goal["approvalStatus"] = "approved"): Goal {
  return {
    id,
    title: id,
    description: "",
    type: "annual",
    year: 2026,
    quarter: null,
    month: null,
    weekNumber: null,
    departmentId,
    ownerId: "supervisor-a",
    parentGoalId: null,
    startDate: "2026-01-01",
    endDate: "2026-12-31",
    status: "in_progress",
    approvalStatus,
    submittedAt: null,
    submittedBy: null,
    approvedAt: null,
    approvedBy: null,
    approvalNote: null,
    taskCount: 0,
    completedTaskCount: 0,
    progress: 0,
    archivedAt: null,
    deletedAt: null,
    createdBy: "supervisor-a",
    createdAt: "2026-10-18T00:00:00.000Z",
    updatedAt: "2026-10-18T00:00:00.000Z",
  };
}

function user(id: string, departmentIds: string[], isActive = true): User {
  return {
    id,
    fullName: id,
    email: `${id}@example.invalid`,
    username: id,
    role: "employee",
    departmentId: departmentIds[0] ?? null,
    departmentIds,
    taskTimerEnabled: false,
    isActive,
    lastLoginAt: null,
    createdAt: "2026-10-18T00:00:00.000Z",
    updatedAt: "2026-10-18T00:00:00.000Z",
    supportAccessActive: false,
  };
}

test("exact new and edit routes suppress their legacy Snapshot lifecycle", () => {
  assert.equal(isTargetedNewTaskRoute("/tasks/new"), true);
  assert.equal(isTargetedNewTaskRoute("/tasks/task-a/edit"), false);
  assert.equal(isTargetedTaskEditRoute("/tasks/task-a/edit"), true);
  for (const trigger of ["initial", "poll", "focus", "reminder"] as const) {
    assert.equal(shouldRunLegacySnapshot("/tasks/new", trigger), false, trigger);
    assert.equal(shouldRunLegacySnapshot("/tasks/task-a/edit", trigger), false, trigger);
  }
  assert.equal(shouldRunLegacySnapshot("/tasks/new", "mutation"), true);
});

test("provider suppression includes both new and exact edit routes", () => {
  assert.match(providerSource, /const targetedNewTaskRoute = isTargetedNewTaskRoute\(pathname\)/);
  assert.match(providerSource, /const targetedTaskEditRoute = isTargetedTaskEditRoute\(pathname\)/);
  assert.match(
    providerSource,
    /exactTargetedTaskListRoute \|\|[\s\S]*?directTargetedTaskDetailRoute \|\|[\s\S]*?targetedNewTaskRoute \|\|[\s\S]*?targetedTaskEditRoute/,
  );
  assert.match(providerSource, /window\.setInterval\(refreshInBackground, 30_000\)/);
});

test("new task references load departments directly and never query Tasks", () => {
  assert.doesNotMatch(repositorySource, /\.from\("tasks"\)|\.from\("task_assignees"\)/);
  assert.match(repositorySource, /\.from\("departments"\)[\s\S]*?\.order\("display_order"\)/);
  assert.match(hookSource, /repository\?\.listDepartments\(\)/);
  assert.match(repositorySource, /\.from\("goals"\)[\s\S]*?\.eq\("department_id", safeDepartmentId\)/);
  assert.match(repositorySource, /\.eq\("approval_status", "approved"\)/);
  assert.match(repositorySource, /\.is\("deleted_at", null\)/);
  assert.match(repositorySource, /\.limit\(MAX_NEW_TASK_GOAL_REFERENCES\)/);
  assert.match(repositorySource, /load-new-task-preferred-goal/);
  assert.match(repositorySource, /\.eq\("id", safePreferredGoalId\)/);
  assert.match(repositorySource, /\.from\("profile_departments"\)/);
  assert.match(repositorySource, /\.from\("profiles"\)/);
  assert.match(repositorySource, /\.limit\(MAX_NEW_TASK_ASSIGNEE_REFERENCES\)/);
  assert.doesNotMatch(repositorySource, /for\s*\([^)]*(user|profile|department)[^)]*\)[\s\S]{0,180}\.from\(/);
});

test("targeted form uses query-keyed sections and no polling or Snapshot refresh", () => {
  assert.match(hookSource, /SessionIsolatedNewTaskReferenceRepository/);
  assert.match(hookSource, /identity\.supportSessionId/);
  assert.match(hookSource, /goals:\$\{departmentId\}/);
  assert.match(hookSource, /assignees:\$\{assigneeScope\}:\$\{departmentId\}/);
  assert.doesNotMatch(hookSource, /refreshSnapshot|setInterval|30_000|\.from\("tasks"\)/);
});

test("workspace and employee new-task forms consume targeted references", () => {
  assert.match(taskFormSource, /const targetedNewTask = !taskId/);
  assert.match(taskFormSource, /useTargetedNewTaskReferences\(\{/);
  assert.match(taskFormSource, /const existing = taskId \? targetedTask : undefined/);
  assert.match(taskFormSource, /targetedReferences\.departments\.data/);
  assert.match(taskFormSource, /targetedReferences\.assignees\.data/);
  assert.match(taskFormSource, /preferredGoalId: existing\?\.goalId \?\? \(queryGoal \|\| undefined\)/);
  assert.match(taskFormSource, /preservePreferredGoal: targetedEditTask/);
  assert.match(taskFormSource, /preservedAssigneeIds: existing\?\.assigneeIds/);
  assert.match(taskFormSource, /targetedReferences\.goals\.status === "error"/);
  assert.match(taskFormSource, /await createTask\(payload\)/);
  assert.doesNotMatch(taskFormSource, /refreshSnapshot/);

  const employeeFlow = employeeFormSource.slice(
    employeeFormSource.indexOf("export function EmployeeTaskRequestFormPage"),
    employeeFormSource.indexOf("function TaskRequestCard"),
  );
  assert.match(employeeFlow, /const targetedNewTask = !taskId/);
  assert.match(employeeFlow, /const existing = taskId \? targetedTask : undefined/);
  assert.match(employeeFlow, /useTargetedNewTaskReferences\(\{/);
  assert.match(employeeFlow, /includeWorkspaceReferences: false/);
  assert.match(employeeFlow, /await submitEmployeeTask\(payload\)/);
  assert.doesNotMatch(employeeFlow, /refreshSnapshot/);
});

test("goal failure is optional while required references block submit locally", () => {
  assert.match(taskFormSource, /تعذر تحميل الأهداف الاختيارية\. يمكنك إنشاء مهمة مستقلة/);
  assert.match(taskFormSource, /const targetedSubmitBlocked/);
  assert.match(taskFormSource, /disabled=\{targetedSubmitBlocked\}/);
  assert.match(taskFormSource, /إعادة تحميل مراجع النموذج/);
  assert.doesNotMatch(taskFormSource, /تعذر استعادة مساحة العمل/);
});

test("all new-task submit paths avoid a blocking post-create Snapshot", () => {
  const employeeCreateFlow = providerSource.slice(
    providerSource.indexOf("async function submitEmployeeTask("),
    providerSource.indexOf("async function resubmitEmployeeTask("),
  );
  const crossDepartmentCreateFlow = providerSource.slice(
    providerSource.indexOf("async function submitCrossDepartmentTask("),
    providerSource.indexOf("async function reviewTaskRouting("),
  );
  for (const flow of [employeeCreateFlow, crossDepartmentCreateFlow]) {
    assert.match(flow, /mutateWithLocalReconciliation/);
    assert.match(flow, /reconcileTaskMutation/);
    assert.doesNotMatch(flow, /refreshSnapshot|return mutate\(/);
  }
});

test("session coordinator deduplicates identical reads and resets on identity change", async () => {
  let calls = 0;
  let resolveGoals!: (value: Goal[]) => void;
  const pending = new Promise<Goal[]>((resolve) => {
    resolveGoals = resolve;
  });
  const source: NewTaskReferenceRepository = {
    listDepartments: async () => [],
    listEligibleGoals: async () => {
      calls += 1;
      return pending;
    },
    listAssignableUsers: async () => [],
  };
  const repository = new SessionIsolatedNewTaskReferenceRepository(source);
  repository.setIdentity(identity);
  const first = repository.listEligibleGoals("dept-a");
  const duplicate = repository.listEligibleGoals("dept-a");
  assert.equal(first, duplicate);
  await Promise.resolve();
  assert.equal(calls, 1);
  resolveGoals([goal("goal-a", "dept-a")]);
  await first;

  repository.setIdentity({ ...identity, userId: "supervisor-b" });
  void repository.listEligibleGoals("dept-a");
  await Promise.resolve();
  assert.equal(calls, 2);
});

test("mock references preserve department, goal and assignee parity", async () => {
  const repository = createMockNewTaskReferenceRepository({
    goals: [
      goal("goal-a", "dept-a"),
      goal("goal-pending", "dept-a", "pending"),
      goal("goal-b", "dept-b"),
    ],
    users: [
      user("employee-a", ["dept-a"]),
      user("employee-b", ["dept-b"]),
      user("inactive-a", ["dept-a"], false),
    ],
  });

  assert.deepEqual(
    (await repository.listEligibleGoals("dept-a")).map((item) => item.id),
    ["goal-a"],
  );
  assert.deepEqual(
    (await repository.listAssignableUsers({ departmentId: "dept-a", scope: "department" }))
      .map((item) => item.id),
    ["employee-a"],
  );
  assert.deepEqual(
    (await repository.listAssignableUsers({ departmentId: "dept-a", scope: "all-active" }))
      .map((item) => item.id),
    ["employee-a", "employee-b"],
  );
});

test("goal-linked creation preserves an eligible preferred Goal beyond the bounded list", async () => {
  const goals = Array.from({ length: 205 }, (_, index) => {
    const item = goal(`goal-${String(index).padStart(3, "0")}`, "dept-a");
    return {
      ...item,
      createdAt: `2026-01-${String((index % 28) + 1).padStart(2, "0")}T00:00:00.000Z`,
    };
  });
  const preferred = goals[204];
  assert.ok(preferred);
  const repository = createMockNewTaskReferenceRepository({
    goals,
    users: [],
  });

  const result = await repository.listEligibleGoals("dept-a", preferred.id);
  assert.equal(result.some((item) => item.id === preferred.id), true);
  assert.ok(result.length <= 201);
});
