import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { applyCreatedTaskReconciliation } from "@/data/providers/supabase-data-provider";
import { TaskSnapshotMutationGuard } from "@/data/supabase/task-snapshot-mutation-guard";
import type { Goal, Task } from "@/types";

const providerSource = readFileSync(
  new URL("../src/data/providers/supabase-data-provider.tsx", import.meta.url),
  "utf8",
);

const createTaskFlow = providerSource.slice(
  providerSource.indexOf("async function createTask(input: CreateTaskInput)"),
  providerSource.indexOf(
    "async function updateTask(",
    providerSource.indexOf("async function createTask(input: CreateTaskInput)"),
  ),
);

interface TaskState {
  tasks: Task[];
  goals: Goal[];
}

function task(
  id: string,
  overrides: Partial<Pick<Task, "goalId" | "parentTaskId" | "assigneeIds">> = {},
): Task {
  return {
    id,
    goalId: null,
    parentTaskId: null,
    assigneeIds: ["employee-a"],
    ...overrides,
  } as Task;
}

function applySnapshotIfCurrent(
  guard: TaskSnapshotMutationGuard,
  token: ReturnType<TaskSnapshotMutationGuard["capture"]>,
  activeUserId: string | null,
  current: TaskState,
  incoming: TaskState,
): TaskState {
  return guard.isCurrent(token, activeUserId) ? incoming : current;
}

function createDuringSnapshot(
  createdTask: Task,
  options: { relatedGoal?: Goal; parentTask?: Task } = {},
): TaskState {
  const userId = "supervisor-a";
  const guard = new TaskSnapshotMutationGuard(userId);
  const staleToken = guard.capture(userId);
  const before: TaskState = {
    tasks: options.parentTask ? [options.parentTask] : [],
    goals: options.relatedGoal ? [options.relatedGoal] : [],
  };
  const staleSnapshot: TaskState = {
    tasks: [...before.tasks],
    goals: [...before.goals],
  };

  assert.equal(guard.commit(userId), true);
  const locallyReconciled = applyCreatedTaskReconciliation(
    before,
    createdTask,
    options.relatedGoal ?? null,
    options.parentTask ?? null,
  );

  return applySnapshotIfCurrent(
    guard,
    staleToken,
    userId,
    locallyReconciled,
    staleSnapshot,
  );
}

test("Snapshot بدأت قبل إنشاء مهمة عادية لا تستطيع إزالة المهمة المؤكدة محليًا", () => {
  const created = task("task-normal");
  const result = createDuringSnapshot(created);

  assert.equal(result.tasks.some((item) => item.id === created.id), true);
});

test("Snapshot قديمة لا تزيل مهمة مرتبطة بهدف أو علاقتها بالهدف", () => {
  const relatedGoal = { id: "goal-a" } as Goal;
  const created = task("task-goal", { goalId: relatedGoal.id });
  const result = createDuringSnapshot(created, { relatedGoal });

  assert.equal(result.tasks.find((item) => item.id === created.id)?.goalId, relatedGoal.id);
  assert.equal(result.goals.some((goal) => goal.id === relatedGoal.id), true);
});

test("Snapshot قديمة لا تزيل المهمة التفصيلية أو رابط المهمة الرئيسية", () => {
  const parent = task("task-parent");
  const child = task("task-child", { parentTaskId: parent.id });
  const result = createDuringSnapshot(child, { parentTask: parent });

  assert.equal(result.tasks.find((item) => item.id === child.id)?.parentTaskId, parent.id);
  assert.equal(result.tasks.some((item) => item.id === parent.id), true);
});

test("إنشاء مهمتين أثناء Snapshot واحدة يحمي المهمتين معًا", () => {
  const userId = "supervisor-a";
  const guard = new TaskSnapshotMutationGuard(userId);
  const staleToken = guard.capture(userId);
  const staleSnapshot: TaskState = { tasks: [], goals: [] };

  assert.equal(guard.commit(userId), true);
  let current = applyCreatedTaskReconciliation(staleSnapshot, task("task-b"));
  assert.equal(guard.commit(userId), true);
  current = applyCreatedTaskReconciliation(current, task("task-c"));
  current = applySnapshotIfCurrent(guard, staleToken, userId, current, staleSnapshot);

  assert.deepEqual(current.tasks.map((item) => item.id).sort(), ["task-b", "task-c"]);
});

test("فشل إنشاء المهمة لا يغيّر الجيل ويسمح للـSnapshot العادية بالتطبيق", () => {
  const userId = "supervisor-a";
  const guard = new TaskSnapshotMutationGuard(userId);
  const token = guard.capture(userId);
  const current: TaskState = { tasks: [task("old-task")], goals: [] };
  const incoming: TaskState = { tasks: [task("server-task")], goals: [] };

  const result = applySnapshotIfCurrent(guard, token, userId, current, incoming);

  assert.deepEqual(result.tasks.map((item) => item.id), ["server-task"]);
});

test("Snapshot جديدة بعد Mutation تصبح authoritative", () => {
  const userId = "supervisor-a";
  const guard = new TaskSnapshotMutationGuard(userId);
  const staleToken = guard.capture(userId);
  assert.equal(guard.commit(userId), true);
  assert.equal(guard.isCurrent(staleToken, userId), false);

  const freshToken = guard.capture(userId);
  assert.equal(guard.isCurrent(freshToken, userId), true);
});

test("المهمة وإسناداتها محمية كوحدة واحدة من Snapshot قديمة", () => {
  const created = task("task-assigned", {
    assigneeIds: ["employee-a", "employee-b"],
  });
  const result = createDuringSnapshot(created);

  assert.deepEqual(
    result.tasks.find((item) => item.id === created.id)?.assigneeIds,
    ["employee-a", "employee-b"],
  );
});

test("Snapshot جديدة تستطيع حذف مهمة لم تعد ظاهرة ولا تحفظها للأبد", () => {
  const userId = "supervisor-a";
  const guard = new TaskSnapshotMutationGuard(userId);
  assert.equal(guard.commit(userId), true);
  const freshToken = guard.capture(userId);
  const current: TaskState = { tasks: [task("no-longer-visible")], goals: [] };
  const freshServerState: TaskState = { tasks: [], goals: [] };

  const result = applySnapshotIfCurrent(
    guard,
    freshToken,
    userId,
    current,
    freshServerState,
  );

  assert.deepEqual(result.tasks, []);
});

test("تسجيل الخروج يبطل Token الـSnapshot النشطة", () => {
  const guard = new TaskSnapshotMutationGuard("user-a");
  const token = guard.capture("user-a");

  guard.activate(null);

  assert.equal(guard.isCurrent(token, null), false);
});

test("تبديل المستخدم يعزل الأجيال والـSnapshots بين A وB", () => {
  const guard = new TaskSnapshotMutationGuard("user-a");
  const userAToken = guard.capture("user-a");

  guard.activate("user-b");
  const userBToken = guard.capture("user-b");

  assert.equal(guard.commit("user-a"), false);
  assert.equal(guard.isCurrent(userAToken, "user-b"), false);
  assert.equal(guard.isCurrent(userBToken, "user-b"), true);
});

test("المزوّد يلتقط الجيل قبل القراءة ويتجاهل النتيجة القديمة ويطلب Catch-up محدودًا", () => {
  assert.match(providerSource, /taskSnapshotMutationGuard\.capture\(/);
  assert.match(providerSource, /taskSnapshotMutationGuard\.isCurrent\(/);
  assert.match(providerSource, /setTaskSnapshotCatchUpRequest\(/);
  assert.match(providerSource, /refreshSnapshot\(\{ background: true, recordError: true \}\)/);
});

test("createTask يقدّم Commit الجيل بعد نجاح RPC وقبل المصالحة دون Snapshot حاجبة", () => {
  const rpcIndex = createTaskFlow.indexOf("await dataAdapter.createTask(input)");
  const commitIndex = createTaskFlow.indexOf("commitTaskMutation(actor.id)");
  const followUpIndex = createTaskFlow.indexOf("await Promise.all");
  const reconciliationIndex = createTaskFlow.indexOf("applyCreatedTaskReconciliation");

  assert.ok(rpcIndex >= 0);
  assert.ok(commitIndex > rpcIndex);
  assert.ok(followUpIndex > commitIndex);
  assert.ok(reconciliationIndex > followUpIndex);
  assert.doesNotMatch(createTaskFlow, /refreshSnapshot/);
});

