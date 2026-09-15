import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { mapAppNotificationRow } from "@/data/supabase/mappers";
import { getNotificationHref } from "@/lib/notification-routing";
import { APP_NOTIFICATION_TYPES, type AppNotification } from "@/types";
import type { AppNotificationRow } from "@/data/supabase/database";

const migration = readFileSync(
  new URL(
    "../supabase/migrations/202609060004_task_assignment_notifications.sql",
    import.meta.url,
  ),
  "utf8",
);
const provider = readFileSync(
  new URL("../src/data/providers/supabase-data-provider.tsx", import.meta.url),
  "utf8",
);
const adapter = readFileSync(
  new URL("../src/data/supabase/adapter.ts", import.meta.url),
  "utf8",
);

function functionBody(name: string) {
  const match = migration.match(
    new RegExp(
      `create or replace function public\\.${name}\\([\\s\\S]*?\\n\\$\\$;`,
      "i",
    ),
  );
  assert.ok(match, `Missing function ${name}`);
  return match[0];
}

test("task_assigned is part of the database and application contracts", () => {
  assert.equal(APP_NOTIFICATION_TYPES.includes("task_assigned"), true);
  assert.match(
    migration,
    /alter type public\.app_notification_type add value 'task_assigned'/i,
  );

  const row: AppNotificationRow = {
    id: "notification-assigned",
    notification_type: "task_assigned",
    recipient_id: "employee-b",
    actor_id: "supervisor-b",
    goal_id: null,
    task_id: "child-task-b",
    task_message_id: null,
    title: "تم إسناد مهمة جديدة إليك",
    message: "أُسندت إليك مهمة «مهمة تفصيلية».",
    read_at: null,
    created_at: "2026-09-15T10:00:00.000Z",
  };

  assert.deepEqual(mapAppNotificationRow(row), {
    id: row.id,
    type: "task_assigned",
    recipientId: row.recipient_id,
    actorId: row.actor_id,
    goalId: null,
    taskId: row.task_id,
    taskMessageId: null,
    title: row.title,
    message: row.message,
    readAt: null,
    createdAt: row.created_at,
  });
});

test("assignment notifications deep-link to the created child task", () => {
  const notification: AppNotification = {
    id: "notification-assigned",
    type: "task_assigned",
    recipientId: "employee-b",
    actorId: "supervisor-b",
    goalId: null,
    taskId: "child-task-b",
    taskMessageId: null,
    title: "تم إسناد مهمة جديدة إليك",
    message: "أُسندت إليك مهمة جديدة.",
    readAt: null,
    createdAt: "2026-09-15T10:00:00.000Z",
  };

  assert.equal(getNotificationHref(notification), "/tasks/child-task-b");
  assert.notEqual(getNotificationHref(notification), "/tasks/parent-task-a");
});

test("the notification helper is narrow, hardened, and derives authoritative recipients", () => {
  const helper = functionBody("create_task_assignment_notifications");
  assert.match(helper, /security definer/i);
  assert.match(helper, /set search_path = ''/i);
  assert.match(helper, /v_actor_id uuid := auth\.uid\(\)/i);
  assert.match(helper, /task\.created_by = v_actor_id/i);
  assert.match(helper, /assignment\.task_id = v_task\.id/i);
  assert.match(helper, /recipient\.id = assignment\.profile_id/i);
  assert.match(helper, /recipient\.id <> v_actor_id/i);
  assert.match(helper, /'task_assigned'::public\.app_notification_type/i);
  assert.match(helper, /v_task\.id/i);
  assert.doesNotMatch(helper, /p_recipient|p_title|p_message|execute\s+format/i);
  assert.match(
    migration,
    /revoke all on function public\.create_task_assignment_notifications\(uuid\)\s+from public, anon, authenticated, service_role/i,
  );
  assert.match(
    migration,
    /grant execute on function public\.create_task_assignment_notifications\(uuid\)\s+to authenticated/i,
  );
});

test("the atomic RPC invokes notification creation after normalized assignments and before return", () => {
  const atomicCreate = functionBody("create_task_with_assignees");
  const assignmentAt = atomicCreate.indexOf("insert into public.task_assignees");
  const notificationAt = atomicCreate.indexOf(
    "perform public.create_task_assignment_notifications(v_task.id)",
  );
  const returnAt = atomicCreate.indexOf("return jsonb_build_object");

  assert.match(atomicCreate, /security invoker/i);
  assert.ok(assignmentAt >= 0 && assignmentAt < notificationAt);
  assert.ok(notificationAt < returnAt);
  assert.equal(
    atomicCreate.match(/create_task_assignment_notifications\(v_task\.id\)/g)?.length,
    1,
  );
});

test("a partial unique index makes assignment notification creation idempotent", () => {
  assert.match(
    migration,
    /create unique index if not exists notifications_task_assignment_unique_idx[\s\S]*?notification_type, task_id, recipient_id[\s\S]*?where notification_type = 'task_assigned'::public\.app_notification_type/i,
  );
  assert.match(functionBody("create_task_assignment_notifications"), /on conflict do nothing/i);
});

test("the client keeps one create RPC and does not add a provider notification write", () => {
  const providerCreate = provider.slice(
    provider.indexOf("async function createTask(input: CreateTaskInput)"),
    provider.indexOf("async function updateTask", provider.indexOf("async function createTask(input: CreateTaskInput)")),
  );
  const adapterCreate = adapter.slice(
    adapter.indexOf("async createTask(input: CreateTaskInput)"),
    adapter.indexOf(
      "async submitEmployeeTask",
      adapter.indexOf("async createTask(input: CreateTaskInput)"),
    ),
  );

  assert.match(adapterCreate, /rpc\("create_task_with_assignees"/);
  assert.equal(adapterCreate.match(/\.rpc\(/g)?.length, 1);
  assert.doesNotMatch(providerCreate, /createNotification|task_assigned|\.from\("notifications"\)/);
  assert.doesNotMatch(adapterCreate, /createNotification|task_assigned|\.from\("notifications"\)/);
});
