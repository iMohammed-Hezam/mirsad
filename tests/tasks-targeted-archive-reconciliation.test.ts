import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  reconcileArchivedTaskListPage,
  SessionIsolatedTaskReadRepository,
  type TaskListPage,
  type TaskListQuery,
  type TaskReadRepository,
} from "@/data/tasks";
import { executeConfirmedMutation } from "@/data/providers/supabase-data-provider";
import { previousPageAfterEmptyTaskListReconciliation } from "@/features/tasks/task-list-route-state";
import type { Task } from "@/types";
import { createSeedData } from "@/data/mock/seed";

const providerSource = readFileSync(
  new URL("../src/data/providers/supabase-data-provider.tsx", import.meta.url),
  "utf8",
);
const tasksModuleSource = readFileSync(
  new URL("../src/features/tasks/tasks-module.tsx", import.meta.url),
  "utf8",
);
const taskHookSource = readFileSync(
  new URL("../src/features/tasks/use-targeted-task-list.ts", import.meta.url),
  "utf8",
);
const taskListActionsSource = readFileSync(
  new URL("../src/data/providers/task-list-actions.tsx", import.meta.url),
  "utf8",
);

function page(taskIds: string[], pageNumber = 1): TaskListPage {
  const seed = createSeedData().tasks[0];
  return {
    items: taskIds.map((id) => ({
      ...seed,
      id,
      goalTitle: null,
    })),
    page: pageNumber,
    pageSize: 10,
    hasPreviousPage: pageNumber > 1,
    hasNextPage: false,
  };
}

function repositoryWithList(
  listTasks: TaskReadRepository["listTasks"],
): TaskReadRepository {
  const unexpected = () => Promise.reject(new Error("unexpected read"));
  return {
    listTasks,
    getTaskDetailCore: unexpected,
    listTaskChildren: unexpected,
    listTaskChildrenBatch: unexpected,
    listGoalTasks: unexpected,
    listTaskApprovals: unexpected,
    listTaskRouting: unexpected,
  };
}

test("confirmed archive success remains authoritative when local reconciliation fails", async () => {
  const canonical = {
    ...createSeedData().tasks[0],
    id: "archived-task",
    archivedAt: "2026-10-17T12:00:00.000Z",
  } satisfies Task;
  let reconciliationCalls = 0;

  const result = await executeConfirmedMutation(
    async () => canonical,
    () => {
      reconciliationCalls += 1;
      throw new Error("local reconciliation failed");
    },
  );

  assert.strictEqual(result, canonical);
  assert.equal(reconciliationCalls, 1);
});

test("archive server failure does not run targeted reconciliation", async () => {
  const serverError = new Error("archive rejected");
  let reconciliationCalls = 0;

  await assert.rejects(
    executeConfirmedMutation(
      async () => {
        throw serverError;
      },
      () => {
        reconciliationCalls += 1;
      },
    ),
    (error) => error === serverError,
  );
  assert.equal(reconciliationCalls, 0);
});

test("targeted archive removes only the confirmed row and preserves page metadata", () => {
  const current = page(["task-a", "task-b"], 3);
  const reconciled = reconcileArchivedTaskListPage(current, "task-a");

  assert.deepEqual(reconciled.items.map((task) => task.id), ["task-b"]);
  assert.equal(reconciled.page, 3);
  assert.equal(reconciled.pageSize, 10);
  assert.equal(reconciled.hasPreviousPage, true);
  assert.equal(reconciled.hasNextPage, false);
  assert.strictEqual(
    reconcileArchivedTaskListPage(current, "missing-task"),
    current,
  );
});

test("archiving the last row steps back at most once and never resets page one", () => {
  const reconciled = reconcileArchivedTaskListPage(page(["last-task"], 3), "last-task");
  assert.equal(reconciled.items.length, 0);
  assert.equal(previousPageAfterEmptyTaskListReconciliation({
    page: reconciled.page,
    itemCount: reconciled.items.length,
    reconciliationRequested: true,
  }), 2);
  assert.equal(previousPageAfterEmptyTaskListReconciliation({
    page: 1,
    itemCount: 0,
    reconciliationRequested: true,
  }), null);
});

test("archive invalidates only the current targeted list in-flight key", async () => {
  const query: TaskListQuery = { page: 2, pageSize: 10, search: "target" };
  let calls = 0;
  const source = repositoryWithList(async () => {
    calls += 1;
    return page([`task-${calls}`], 2);
  });
  const repository = new SessionIsolatedTaskReadRepository(source);
  repository.setIdentity({ userId: "supervisor-a", role: "department_supervisor" });

  const first = repository.listTasks(query);
  const duplicate = repository.listTasks(query);
  assert.strictEqual(first, duplicate);

  repository.invalidateList(query);
  const revalidated = repository.listTasks(query);
  assert.notStrictEqual(first, revalidated);

  const [firstPage, revalidatedPage] = await Promise.all([first, revalidated]);
  assert.equal(calls, 2);
  assert.equal(firstPage.items[0].id, "task-1");
  assert.equal(revalidatedPage.items[0].id, "task-2");
});

test("targeted /tasks archive bypasses refreshSnapshot while legacy archive remains unchanged", () => {
  const archiveFlow = providerSource.slice(
    providerSource.indexOf("async function archiveTask"),
    providerSource.indexOf("async function restoreTask"),
  );
  const localMutationFlow = providerSource.slice(
    providerSource.indexOf("async function mutateWithLocalReconciliation"),
    providerSource.indexOf("function assertGoalLimit"),
  );

  assert.match(archiveFlow, /usesTargetedTask/);
  assert.match(archiveFlow, /mutateWithLocalReconciliation\([\s\S]*?archiveTask\(id\)[\s\S]*?reconcileTaskMutation/);
  assert.match(archiveFlow, /return mutate\(\(\) => requireAdapter\(\)\.archiveTask\(id\)\)/);
  assert.doesNotMatch(archiveFlow, /refreshSnapshot/);
  assert.match(localMutationFlow, /if \(employee && activeRefreshVisit\.current\?\.snapshotRead\) \{\s*void refreshSnapshot/);
  assert.equal(localMutationFlow.match(/refreshSnapshot\(/g)?.length, 1);
});

test("/tasks performs post-success targeted reconciliation without a false archive error", () => {
  const taskActionsFlow = tasksModuleSource.slice(
    tasksModuleSource.indexOf("function TaskActions"),
    tasksModuleSource.indexOf("function buildTaskColumns"),
  );
  const exactTaskPage = tasksModuleSource.slice(
    tasksModuleSource.indexOf("export function AllTasksPage"),
    tasksModuleSource.indexOf("const taskSchema"),
  );

  assert.match(taskActionsFlow, /await archiveTask\(task\)/);
  assert.match(taskActionsFlow, /if \(onArchived\)[\s\S]*?try \{[\s\S]*?onArchived\(task\.id\)[\s\S]*?catch/);
  assert.match(exactTaskPage, /onArchived:\s*taskList\.reconcileArchived/);
  assert.match(taskHookSource, /repository\?\.invalidateList\(query\)/);
  assert.match(taskHookSource, /reconcileArchivedTaskListPage\(current\.data, taskId\)/);
  assert.doesNotMatch(taskListActionsSource, /useData\(/);
});

test("complete exact /tasks audit has no actionable Full Snapshot dependency", () => {
  const exactTaskPage = tasksModuleSource.slice(
    tasksModuleSource.indexOf("export function AllTasksPage"),
    tasksModuleSource.indexOf("const taskSchema"),
  );

  assert.match(exactTaskPage, /useTargetedTaskList\(query\)/);
  assert.match(exactTaskPage, /taskList\.data\?\.items/);
  assert.match(exactTaskPage, /taskList\.reconcileArchived/);
  assert.doesNotMatch(exactTaskPage, /\ballTasks\b/);
  assert.doesNotMatch(exactTaskPage, /\bgoals\b/);
  assert.doesNotMatch(exactTaskPage, /refreshSnapshot/);
  assert.doesNotMatch(exactTaskPage, /\bmutate\(/);
  assert.doesNotMatch(taskHookSource, /refreshSnapshot/);
});
