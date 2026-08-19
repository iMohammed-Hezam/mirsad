import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { createSeedData } from "../src/data/mock/seed";
import {
  buildTaskCompletionNotifications,
  canAccessTaskConversation,
  canSupervisorRouteDirectly,
  isSharedTask,
  matchesTaskCollaborationFilter,
} from "../src/lib/task-collaboration";
import { applyCreatedTaskMessage } from "../src/lib/task-conversation-state";

const seed = createSeedData(new Date("2026-08-19T12:00:00+03:00"));
const supervisor = seed.users.find((user) => user.role === "department_supervisor")!;
const employee = seed.users.find(
  (user) => user.role === "employee" && user.departmentIds.includes(supervisor.departmentId!),
)!;
const otherDepartment = seed.departments.find(
  (department) => department.isActive && !supervisor.departmentIds.includes(department.id),
)!;
const internalTask = seed.tasks.find(
  (task) =>
    task.requestingDepartmentId === supervisor.departmentId &&
    task.executingDepartmentId === supervisor.departmentId &&
    task.routingStatus === "not_required",
)!;

test("السياسة العامة والاستثناء الخاص بالمشرف يحددان مسار المهمة الجديدة", () => {
  assert.equal(
    canSupervisorRouteDirectly(
      { crossDepartmentRoutingMode: "management_approval" },
      { ...supervisor, crossDepartmentRoutingOverride: "inherit" },
      otherDepartment.id,
    ),
    false,
  );
  assert.equal(
    canSupervisorRouteDirectly(
      { crossDepartmentRoutingMode: "direct" },
      { ...supervisor, crossDepartmentRoutingOverride: "management_approval" },
      otherDepartment.id,
    ),
    false,
  );
  assert.equal(
    canSupervisorRouteDirectly(
      { crossDepartmentRoutingMode: "management_approval" },
      { ...supervisor, crossDepartmentRoutingOverride: "direct_selected", directRoutingDepartmentIds: [otherDepartment.id] },
      otherDepartment.id,
    ),
    true,
  );
});

test("المهمة المشتركة تكتشف من القسمين أو من حالة التوجيه", () => {
  assert.equal(isSharedTask(internalTask), false);
  assert.equal(isSharedTask({
    ...internalTask,
    executingDepartmentId: otherDepartment.id,
    routingStatus: "routed_external",
  }), true);
});

test("فلاتر مساهمة القسم تطابق بطاقات طلبها ونفذها دون خلطها بالواردة والصادرة", () => {
  const sharedOutgoing = {
    ...internalTask,
    id: "shared-outgoing",
    executingDepartmentId: otherDepartment.id,
    routingStatus: "routed_external" as const,
  };
  const sharedIncoming = {
    ...internalTask,
    id: "shared-incoming",
    requestingDepartmentId: otherDepartment.id,
    routingStatus: "routed_external" as const,
  };
  const departmentIds = [supervisor.departmentId!];

  assert.equal(matchesTaskCollaborationFilter(internalTask, "requested", departmentIds), true);
  assert.equal(matchesTaskCollaborationFilter(internalTask, "executed", departmentIds), true);
  assert.equal(matchesTaskCollaborationFilter(internalTask, "outgoing", departmentIds), false);
  assert.equal(matchesTaskCollaborationFilter(sharedOutgoing, "requested", departmentIds), true);
  assert.equal(matchesTaskCollaborationFilter(sharedOutgoing, "outgoing", departmentIds), true);
  assert.equal(matchesTaskCollaborationFilter(sharedIncoming, "executed", departmentIds), true);
  assert.equal(matchesTaskCollaborationFilter(sharedIncoming, "incoming", departmentIds), true);
});

test("محادثة المهمة متاحة للمشاركين فقط", () => {
  const assignedTask = { ...internalTask, assigneeIds: [employee.id] };
  const outsider = seed.users.find(
    (user) => user.role === "employee" && !assignedTask.assigneeIds.includes(user.id),
  )!;
  assert.equal(canAccessTaskConversation(employee, assignedTask), true);
  assert.equal(canAccessTaskConversation(outsider, assignedTask), false);
});

test("إنجاز المهمة ينشئ إشعارًا واحدًا لكل مشرف معني دون إشعار المنفذ لنفسه", () => {
  const task = {
    ...internalTask,
    assigneeIds: [employee.id],
    responsibleSupervisorId: supervisor.id,
  };
  let index = 0;
  const notifications = buildTaskCompletionNotifications({
    task,
    actor: employee,
    users: seed.users,
    createdAt: "2026-08-19T09:00:00.000Z",
    createId: () => `notification-${++index}`,
  });
  assert.ok(notifications.some((notification) => notification.recipientId === supervisor.id));
  assert.equal(new Set(notifications.map((notification) => notification.recipientId)).size, notifications.length);
  assert.ok(notifications.every((notification) => notification.recipientId !== employee.id));
  assert.ok(notifications.every((notification) => notification.taskId === task.id));
});

test("إرسال الملاحظة يحدث المحادثة وسجل القراءة محليًا دون استبدال بقية البيانات", () => {
  const message = {
    id: "message-new",
    taskId: internalTask.id,
    authorId: supervisor.id,
    body: "تمت مراجعة الرابط",
    mentionedUserIds: [],
    createdAt: "2026-08-19T10:00:00.000Z",
  };
  const state = {
    untouched: "يبقى كما هو",
    taskMessages: [],
    taskThreadReads: [{
      taskId: internalTask.id,
      profileId: supervisor.id,
      lastReadAt: "2026-08-19T09:00:00.000Z",
    }],
  };

  const next = applyCreatedTaskMessage(state, message, supervisor.id);

  assert.equal(next.untouched, state.untouched);
  assert.deepEqual(next.taskMessages, [message]);
  assert.deepEqual(next.taskThreadReads, [{
    taskId: internalTask.id,
    profileId: supervisor.id,
    lastReadAt: message.createdAt,
  }]);
  assert.deepEqual(state.taskMessages, []);
});

test("مزود Supabase يزامن الملاحظة في الخلفية دون تشغيل تحميل الصفحة الكامل", () => {
  const provider = readFileSync(
    new URL("../src/data/providers/supabase-data-provider.tsx", import.meta.url),
    "utf8",
  );
  const createMessageFlow = provider.slice(
    provider.indexOf("async function createTaskMessage("),
    provider.indexOf("async function markTaskThreadRead("),
  );

  assert.match(createMessageFlow, /setSnapshot/);
  assert.match(createMessageFlow, /applyCreatedTaskMessage/);
  assert.match(createMessageFlow, /refreshSnapshot\(\{ background: true \}\)/);
  assert.doesNotMatch(createMessageFlow, /return mutate\(/);
});

test("Migration يثبت المحادثة والمنشن وإشعار الإنجاز وسياسة التوجيه المباشر", () => {
  const migration = readFileSync(
    new URL(
      "../supabase/migrations/202608190001_task_collaboration_and_direct_routing.sql",
      import.meta.url,
    ),
    "utf8",
  );
  assert.match(migration, /create table if not exists public\.task_messages/);
  assert.match(migration, /create_task_message/);
  assert.match(migration, /task_mentioned/);
  assert.match(migration, /notify_task_completion/);
  assert.match(migration, /cross_department_routing_mode/);
  assert.match(migration, /p_responsible_supervisor_id/);
});

test("Migration إصلاح التوجيه يثبت نوع حالات المهمة المشتركة صراحة", () => {
  const migration = readFileSync(
    new URL(
      "../supabase/migrations/202608190003_fix_cross_department_routing_status_cast.sql",
      import.meta.url,
    ),
    "utf8",
  );

  assert.match(
    migration,
    /'routed_external'::public\.task_routing_status/,
  );
  assert.match(
    migration,
    /'pending_management'::public\.task_routing_status/,
  );
  assert.match(
    migration,
    /'routed_external'::public\.task_routing_event_type/,
  );
  assert.match(
    migration,
    /'submitted'::public\.task_routing_event_type/,
  );
});
