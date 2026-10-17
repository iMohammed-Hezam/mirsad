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
const submitEmployeeTaskFlow = adapterSource.slice(
  adapterSource.indexOf("async submitEmployeeTask("),
  adapterSource.indexOf("async resubmitEmployeeTask("),
);
const reviewEmployeeTaskFlow = adapterSource.slice(
  adapterSource.indexOf("async reviewTaskApproval("),
  adapterSource.indexOf("async submitCrossDepartmentTask("),
);
const submitCrossDepartmentTaskFlow = adapterSource.slice(
  adapterSource.indexOf("async submitCrossDepartmentTask("),
  adapterSource.indexOf("async reviewCrossDepartmentTask("),
);
const activateReturnedTaskFlow = adapterSource.slice(
  adapterSource.indexOf("async activateReturnedTask("),
  adapterSource.indexOf("async updateTask("),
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

test("مسار الـAdapter ينشئ المهمة وإسناداتها بطلب RPC ذري واحد", () => {
  assert.equal(
    adapterCreateTaskFlow.match(/this\.client\.rpc\("create_task_with_assignees"/g)?.length,
    1,
  );
  assert.doesNotMatch(adapterCreateTaskFlow, /\.from\("tasks"\)/);
  assert.doesNotMatch(adapterCreateTaskFlow, /\.from\("task_assignees"\)/);
  assert.doesNotMatch(adapterCreateTaskFlow, /insertTaskRow|replaceTaskAssignees/);
});

test("generic mutate يبقى مسار Full Snapshot لبقية العمليات", () => {
  assert.match(mutateFlow, /const result = await operation\(\)/);
  assert.match(mutateFlow, /await refreshSnapshot\(\)/);
});

test("createTask لا يستخدم mutate أو refreshSnapshot", () => {
  assert.doesNotMatch(providerCreateTaskFlow, /\bmutate\(/);
  assert.doesNotMatch(providerCreateTaskFlow, /refreshSnapshot/);
  assert.match(providerCreateTaskFlow, /setSnapshot\(/);
});

test("المهمة المعادة تحتفظ بنتيجة الخادم والمسؤولين الفعليين", () => {
  assert.match(adapterCreateTaskFlow, /parseAtomicTaskCreationResult/);
  assert.match(adapterCreateTaskFlow, /return mapTaskRow\(result\.row, result\.assigneeIds\)/);
  assert.doesNotMatch(adapterCreateTaskFlow, /completed_at|completedAt/);
});

test("مسار الإنشاء الذري لا يستخدم تعويض الحذف أو fallback قديم", () => {
  assert.doesNotMatch(adapterCreateTaskFlow, /soft_delete_task/);
  assert.doesNotMatch(adapterCreateTaskFlow, /insertTaskRow|replaceTaskAssignees/);
});

test("مسارات الموظف والاعتماد والمشترك والمعاد تبقى على عقودها المستقلة", () => {
  assert.match(submitEmployeeTaskFlow, /"submit_employee_task"/);
  assert.match(reviewEmployeeTaskFlow, /"review_employee_task"/);
  assert.match(submitCrossDepartmentTaskFlow, /"submit_cross_department_task"/);
  assert.match(activateReturnedTaskFlow, /"activate_returned_task"/);
  for (const flow of [
    submitEmployeeTaskFlow,
    reviewEmployeeTaskFlow,
    submitCrossDepartmentTaskFlow,
    activateReturnedTaskFlow,
  ]) {
    assert.doesNotMatch(flow, /create_task_with_assignees/);
  }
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

test("Task mutations تصالح الحالة محليًا ثم تصالح النشاط بصورة منفصلة", () => {
  const updateTaskFlow = providerSource.slice(
    providerSource.indexOf("async function updateTask("),
    providerSource.indexOf("async function deletePendingTask("),
  );
  assert.match(updateTaskFlow, /return mutateWithTargetedTaskActivity\(\s*id/);
  assert.match(
    providerSource,
    /const result = await mutateTaskWithLocalReconciliation\(operation, reconcile\)/,
  );
  assert.match(providerSource, /if \(!commitTaskMutation\(mutationUserId\)\) return/);
  assert.match(providerSource, /void loadTaskActivityEvents\(taskId\)\.catch/);
  assert.doesNotMatch(updateTaskFlow, /refreshSnapshot/);
});
