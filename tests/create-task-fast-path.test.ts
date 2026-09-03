import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { applyCreatedTaskReconciliation } from "@/data/providers/supabase-data-provider";
import type { Goal, Task } from "@/types";

const providerSource = readFileSync(
  new URL("../src/data/providers/supabase-data-provider.tsx", import.meta.url),
  "utf8",
);
const adapterSource = readFileSync(
  new URL("../src/data/supabase/adapter.ts", import.meta.url),
  "utf8",
);

const providerCreateTaskFlow = providerSource.slice(
  providerSource.indexOf("async function createTask(input: CreateTaskInput)"),
  providerSource.indexOf("async function updateTask(", providerSource.indexOf("async function createTask(input: CreateTaskInput)")),
);
const mutateFlow = providerSource.slice(
  providerSource.indexOf("async function mutate"),
  providerSource.indexOf("function assertGoalLimit"),
);
const adapterCreateTaskFlow = adapterSource.slice(
  adapterSource.indexOf("async createTask(input: CreateTaskInput)"),
  adapterSource.indexOf("async submitEmployeeTask(", adapterSource.indexOf("async createTask(input: CreateTaskInput)")),
);
const providerValueFlow = providerSource.slice(
  providerSource.indexOf("const value: DataContextValue"),
  providerSource.indexOf("return <DataContext.Provider", providerSource.indexOf("const value: DataContextValue")),
);

test("createTask يستدعي عملية الـAdapter مرة واحدة", () => {
  assert.equal(
    providerCreateTaskFlow.match(/dataAdapter\.createTask\(input\)/g)?.length,
    1,
  );
});

test("مسار الـAdapter يحفظ كتابة المهمة ثم الإسنادات الحالية", () => {
  assert.equal(adapterCreateTaskFlow.match(/insertTaskRow\(payload\)/g)?.length, 1);
  assert.equal(
    adapterCreateTaskFlow.match(/replaceTaskAssignees\(row\.id, assigneeIds\)/g)?.length,
    1,
  );
});

test("generic mutate يبقى مسار Full Snapshot لبقية العمليات", () => {
  assert.match(mutateFlow, /const result = await operation\(\)/);
  assert.match(mutateFlow, /await refreshSnapshot\(\{ trigger: "mutation" \}\)/);
});

test("createTask لا يستخدم mutate أو refreshSnapshot", () => {
  assert.doesNotMatch(providerCreateTaskFlow, /\bmutate\(/);
  assert.doesNotMatch(providerCreateTaskFlow, /refreshSnapshot/);
  assert.match(providerCreateTaskFlow, /setSnapshot\(/);
});

test("المهمة المعادة تحتفظ بنتيجة الخادم والمسؤولين الفعليين", () => {
  assert.match(adapterCreateTaskFlow, /const row = await this\.insertTaskRow\(payload\)/);
  assert.match(adapterCreateTaskFlow, /return mapTaskRow\(row, assigneeIds\)/);
});

test("فشل الإسناد يحافظ على التعويض ولا يخفي الخطأ", () => {
  assert.match(adapterCreateTaskFlow, /soft_delete_task/);
  assert.match(adapterCreateTaskFlow, /throw error/);
});

test("alias addTask يظل مرتبطًا بـcreateTask", () => {
  assert.match(providerValueFlow, /addTask: createTask/);
});

test("المهمة الجديدة تضاف محليًا دون تكرار وتحافظ على المسؤولين", () => {
  const previousTask = { id: "task-existing", assigneeIds: ["user-old"] } as Task;
  const createdTask = { id: "task-created", assigneeIds: ["user-a", "user-b"] } as Task;
  const initial = { tasks: [previousTask], goals: [] as Goal[] };

  const added = applyCreatedTaskReconciliation(initial, createdTask);
  const reconciled = applyCreatedTaskReconciliation(added, createdTask);

  assert.equal(reconciled.tasks.filter((task) => task.id === createdTask.id).length, 1);
  assert.deepEqual(
    reconciled.tasks.find((task) => task.id === createdTask.id)?.assigneeIds,
    ["user-a", "user-b"],
  );
});

test("الهدف والمهمة الرئيسية يتحدثان بالنتائج المستهدفة", () => {
  const createdTask = { id: "task-child", assigneeIds: ["user-a"] } as Task;
  const staleParent = { id: "task-parent", progress: 0 } as Task;
  const freshParent = { id: "task-parent", progress: 50 } as Task;
  const staleGoal = { id: "goal-linked", status: "achieved" } as Goal;
  const freshGoal = { id: "goal-linked", status: "in_progress" } as Goal;

  const next = applyCreatedTaskReconciliation(
    { tasks: [staleParent], goals: [staleGoal] },
    createdTask,
    freshGoal,
    freshParent,
  );

  assert.equal(next.tasks.find((task) => task.id === freshParent.id)?.progress, 50);
  assert.equal(next.goals.find((goal) => goal.id === freshGoal.id)?.status, "in_progress");
});

test("المصالحة المستهدفة تستخدم الموارد المرتبطة فقط وتتحمل فشل قراءتها", () => {
  assert.match(providerCreateTaskFlow, /dataAdapter\.getGoal\(createdTask\.goalId\)\.catch\(\(\) => null\)/);
  assert.match(providerCreateTaskFlow, /dataAdapter\.getTask\(createdTask\.parentTaskId\)\.catch\(\(\) => null\)/);
  assert.doesNotMatch(providerCreateTaskFlow, /loadSnapshot/);
});

test("بقية Task mutations تستمر عبر المسار العام ثم تصالح النشاط بصورة منفصلة", () => {
  const updateTaskFlow = providerSource.slice(
    providerSource.indexOf("async function updateTask("),
    providerSource.indexOf("async function deleteTask("),
  );
  assert.match(updateTaskFlow, /return mutateWithTargetedTaskActivity\(id/);
  assert.match(providerSource, /const result = await mutate\(operation\)/);
  assert.match(providerSource, /void loadTaskActivityEvents\(taskId\)\.catch/);
});
