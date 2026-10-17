import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  SessionIsolatedTaskDetailSectionsRepository,
  type TaskDetailSectionsRepository,
} from "../src/data/tasks";
import {
  isDirectTargetedTaskDetailRoute,
  isTargetedNewTaskRoute,
  isTargetedTaskEditRoute,
  shouldRunLegacySnapshot,
} from "../src/data/providers/snapshot-route-policy";
import type { Goal } from "../src/types";

const tasksModuleSource = readFileSync(
  new URL("../src/features/tasks/tasks-module.tsx", import.meta.url),
  "utf8",
);
const detailHookSource = readFileSync(
  new URL("../src/features/tasks/use-targeted-task-detail.ts", import.meta.url),
  "utf8",
);
const detailRepositorySource = readFileSync(
  new URL("../src/data/tasks/detail-sections.ts", import.meta.url),
  "utf8",
);
const providerSource = readFileSync(
  new URL("../src/data/providers/supabase-data-provider.tsx", import.meta.url),
  "utf8",
);
const taskPageSource = tasksModuleSource.slice(
  tasksModuleSource.indexOf("export function TaskDetailsPage"),
  tasksModuleSource.indexOf("function TaskDetailSectionNotice"),
);

const identity = {
  userId: "supervisor-a",
  role: "department_supervisor" as const,
  supportAccessActive: false,
  supportSessionId: null,
};

function goal(): Goal {
  return {
    id: "goal-a",
    title: "Goal",
    description: "",
    type: "annual",
    year: 2026,
    quarter: null,
    month: null,
    weekNumber: null,
    departmentId: "dept-a",
    ownerId: "supervisor-a",
    parentGoalId: null,
    startDate: "2026-01-01",
    endDate: "2026-12-31",
    status: "in_progress",
    approvalStatus: "approved",
    submittedAt: null,
    submittedBy: null,
    approvedAt: null,
    approvedBy: null,
    approvalNote: null,
    taskCount: 1,
    completedTaskCount: 0,
    progress: 0,
    archivedAt: null,
    deletedAt: null,
    createdBy: "supervisor-a",
    createdAt: "2026-10-18T00:00:00.000Z",
    updatedAt: "2026-10-18T00:00:00.000Z",
  };
}

test("only exact direct task IDs are classified as targeted detail routes", () => {
  assert.equal(isDirectTargetedTaskDetailRoute("/tasks/task-a"), true);
  assert.equal(isDirectTargetedTaskDetailRoute("/tasks/new"), false);
  assert.equal(isTargetedNewTaskRoute("/tasks/new"), true);
  assert.equal(isDirectTargetedTaskDetailRoute("/tasks/task-a/edit"), false);
  assert.equal(isTargetedTaskEditRoute("/tasks/task-a/edit"), true);
  for (const trigger of ["initial", "poll", "focus", "reminder"] as const) {
    assert.equal(shouldRunLegacySnapshot("/tasks/task-a", trigger), false);
    assert.equal(shouldRunLegacySnapshot("/tasks/task-a/edit", trigger), false);
    assert.equal(shouldRunLegacySnapshot("/tasks/new", trigger), false);
  }
});

test("direct task detail no longer consumes global task-domain collections", () => {
  for (const legacyDependency of [
    /\ballTasks\b/,
    /\bgoals\s*,/,
    /\btaskMessages\b/,
    /\btaskApprovalEvents\b/,
    /\btaskRoutingEvents\b/,
    /\brefreshSnapshot\b/,
    /\brequiresFullSnapshot\b/,
  ]) {
    assert.doesNotMatch(taskPageSource, legacyDependency);
  }
  assert.match(taskPageSource, /useTargetedTaskDetail\(taskId\)/);
  assert.match(taskPageSource, /useTaskDetailActions\(\)/);
  assert.match(taskPageSource, /detail\.core\.status/);
});

test("critical task and assignee reads stay exact and parallel", () => {
  const taskRepositorySource = readFileSync(
    new URL("../src/data/tasks/supabase.ts", import.meta.url),
    "utf8",
  );
  const detailCore = taskRepositorySource.slice(
    taskRepositorySource.indexOf("async getTaskDetailCore"),
    taskRepositorySource.indexOf("async listTaskChildren"),
  );
  assert.match(detailCore, /Promise\.all/);
  assert.match(detailCore, /\.from\("tasks"\)[\s\S]*?\.eq\("id", safeTaskId\)/);
  assert.match(detailCore, /\.from\("task_assignees"\)[\s\S]*?\.eq\("task_id", safeTaskId\)/);
  assert.doesNotMatch(detailCore, /count:\s*"exact"|\.range\(/);
});

test("secondary task sections are scoped and batched without per-row reads", () => {
  assert.match(detailRepositorySource, /\.from\("goals"\)[\s\S]*?\.eq\("id", goalId\)/);
  assert.match(detailRepositorySource, /\.from\("task_time_entries"\)[\s\S]*?\.eq\("task_id", taskId\)/);
  assert.match(detailRepositorySource, /\.from\("task_time_pauses"\)[\s\S]*?\.eq\("task_id", taskId\)/);
  assert.match(detailRepositorySource, /\.from\("task_non_completion_reports"\)[\s\S]*?\.eq\("task_id", taskId\)/);
  assert.match(detailRepositorySource, /\.from\("task_approval_events"\)[\s\S]*?\.eq\("task_id", taskId\)/);
  assert.match(detailRepositorySource, /\.from\("task_routing_events"\)[\s\S]*?\.eq\("task_id", taskId\)/);
  assert.match(detailRepositorySource, /\.from\("task_messages"\)[\s\S]*?\.in\("task_id", scopedTaskIds\)/);
  assert.match(detailRepositorySource, /\.from\("task_message_mentions"\)[\s\S]*?\.in\("message_id", messageIds\)/);
  assert.match(detailRepositorySource, /\.from\("task_thread_reads"\)[\s\S]*?\.eq\("profile_id", currentUserId\)/);
  assert.doesNotMatch(detailRepositorySource, /for\s*\([^)]*message[^)]*\)[\s\S]{0,180}\.from\(/);
});

test("secondary failure does not poison another section in the session coordinator", async () => {
  const source: TaskDetailSectionsRepository = {
    getGoal: async () => goal(),
    getExecution: async () => {
      throw new Error("execution failed");
    },
    getNonCompletionReports: async () => [],
    getApprovalEvents: async () => [],
    getRoutingEvents: async () => [],
    getConversation: async () => ({ messages: [], threadReads: [] }),
  };
  const repository = new SessionIsolatedTaskDetailSectionsRepository(source);
  repository.setIdentity(identity);

  await assert.rejects(repository.getExecution("task-a"), /execution failed/);
  assert.deepEqual(await repository.getNonCompletionReports("task-a"), []);
  assert.equal((await repository.getGoal("goal-a"))?.id, "goal-a");
  assert.deepEqual(await repository.getConversation(["task-a"], identity.userId), {
    messages: [],
    threadReads: [],
  });
});

test("identity and support session namespace every secondary query", async () => {
  let calls = 0;
  let resolveGoal!: (value: Goal | null) => void;
  const pendingGoal = new Promise<Goal | null>((resolve) => {
    resolveGoal = resolve;
  });
  const source: TaskDetailSectionsRepository = {
    getGoal: async () => {
      calls += 1;
      return pendingGoal;
    },
    getExecution: async () => ({ timeEntries: [], timePauses: [] }),
    getNonCompletionReports: async () => [],
    getApprovalEvents: async () => [],
    getRoutingEvents: async () => [],
    getConversation: async () => ({ messages: [], threadReads: [] }),
  };
  const repository = new SessionIsolatedTaskDetailSectionsRepository(source);
  repository.setIdentity(identity);
  const first = repository.getGoal("goal-a");
  const deduplicated = repository.getGoal("goal-a");
  assert.equal(first, deduplicated);
  assert.equal(calls, 0);
  await Promise.resolve();
  assert.equal(calls, 1);
  resolveGoal(goal());
  await first;

  repository.setIdentity({
    ...identity,
    supportAccessActive: true,
    supportSessionId: "support-a",
  });
  void repository.getGoal("goal-a");
  await Promise.resolve();
  assert.equal(calls, 2);
});

test("detail route has no global Snapshot polling or refresh dependency", () => {
  assert.doesNotMatch(detailHookSource, /refreshSnapshot|setInterval|30_000/);
  assert.match(providerSource, /directTargetedTaskDetailRoute/);
  assert.match(providerSource, /suppressLegacyTaskSnapshot/);
  assert.match(providerSource, /shouldRunLegacySnapshot\(pathname, "initial"\)/);
});

test("targeted detail actions receive the loaded task instead of looking it up globally", () => {
  assert.match(providerSource, /setTaskStatus\(id: string, status: TaskStatus, targetedTask\?: Task\)/);
  assert.match(providerSource, /startTaskTimer\(taskId: string, targetedTask\?: Task\)/);
  assert.match(providerSource, /pauseTaskTimer\(taskId: string, targetedTask\?: Task\)/);
  assert.match(providerSource, /recordTaskFirstView\(taskId: string, targetedTask\?: Task\)/);
  assert.match(providerSource, /createTask\(input: CreateTaskInput, targetedParent\?: Task\)/);
  assert.match(providerSource, /resolveTaskActionTarget\(id, allTasks, targetedTask\)/);
});
