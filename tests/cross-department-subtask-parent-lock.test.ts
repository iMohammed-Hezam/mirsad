import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const migration = readFileSync(
  new URL(
    "../supabase/migrations/202609060003_cross_department_subtask_parent_lock.sql",
    import.meta.url,
  ),
  "utf8",
);

const functionBody = (name: string) => {
  const match = migration.match(
    new RegExp(
      `create or replace function public\\.${name}\\([\\s\\S]*?\\n\\$\\$;`,
      "i",
    ),
  );
  assert.ok(match, `Missing function ${name}`);
  return match[0];
};

const parentLock = functionBody("lock_detail_task_parent");
const atomicCreate = functionBody("create_task_with_assignees");
const atomicSignature = atomicCreate.slice(0, atomicCreate.indexOf(")\nreturns"));

test("parent lock fix is isolated from schema and RLS policy changes", () => {
  assert.doesNotMatch(migration, /alter table public\.tasks/i);
  assert.doesNotMatch(migration, /(?:create|alter|drop) policy/i);
  assert.doesNotMatch(migration, /grant\s+(?:update|delete|insert)\s+on/i);
  assert.doesNotMatch(migration, /create or replace function public\.delete_pending_/i);
  assert.doesNotMatch(migration, /guard_audited_deleted_at_transition/i);
});

test("only the narrow helper crosses RLS to validate and lock an eligible parent", () => {
  assert.match(parentLock, /returns table\s*\(\s*requesting_department_id uuid,\s*executing_department_id uuid,\s*responsible_supervisor_id uuid\s*\)/i);
  assert.match(parentLock, /security definer/i);
  assert.match(parentLock, /set search_path = ''/i);
  assert.match(parentLock, /v_actor_id uuid := auth\.uid\(\)/i);
  assert.match(parentLock, /profile\.id = v_actor_id[\s\S]*?profile\.is_active/i);
  assert.match(parentLock, /v_actor_role = 'department_supervisor'/i);
  assert.match(parentLock, /parent\.parent_task_id is null/i);
  assert.match(parentLock, /parent\.deleted_at is null/i);
  assert.match(parentLock, /'not_required'::public\.task_routing_status/i);
  assert.match(parentLock, /'routed_external'::public\.task_routing_status/i);
  assert.match(parentLock, /parent\.executing_department_id = p_child_department_id/i);
  assert.match(parentLock, /parent\.responsible_supervisor_id = v_actor_id/i);
  assert.match(parentLock, /public\.is_profile_department_member\(\s*v_actor_id,\s*parent\.executing_department_id/i);
  assert.match(parentLock, /for share of parent/i);
  assert.doesNotMatch(parentLock, /update public\.tasks|delete from public\.tasks|insert into public\.tasks/i);
});

test("helper execution is narrow and excludes anonymous and service callers", () => {
  assert.match(
    migration,
    /revoke all on function public\.lock_detail_task_parent\(uuid, uuid\)\s+from public, anon, authenticated, service_role/i,
  );
  assert.match(
    migration,
    /grant execute on function public\.lock_detail_task_parent\(uuid, uuid\)\s+to authenticated/i,
  );
  assert.doesNotMatch(migration, /grant execute on function public\.lock_detail_task_parent\(uuid, uuid\)[\s\S]*?to (?:anon|service_role)/i);
});

test("atomic create remains an invoker RPC with its existing public signature", () => {
  assert.match(atomicCreate, /security invoker/i);
  assert.doesNotMatch(atomicCreate, /security definer/i);
  for (const argument of [
    "p_title text",
    "p_notes text",
    "p_department_id uuid",
    "p_parent_task_id uuid",
    "p_goal_id uuid",
    "p_planned_date date",
    "p_due_date date",
    "p_priority public.task_priority",
    "p_status public.task_status",
    "p_execution_mode public.task_execution_mode",
    "p_assignee_ids uuid[]",
    "p_timer_enabled boolean",
    "p_estimated_minutes integer",
  ]) {
    assert.match(
      atomicSignature,
      new RegExp(argument.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
    );
  }
  assert.doesNotMatch(atomicSignature, /p_requesting_department_id|p_executing_department_id|p_responsible_supervisor_id/);
});

test("atomic create delegates only parent locking and keeps routing server-derived", () => {
  assert.match(
    atomicCreate,
    /from public\.lock_detail_task_parent\(\s*p_parent_task_id,\s*p_department_id\s*\)/i,
  );
  assert.doesNotMatch(
    atomicCreate,
    /from public\.tasks as parent[\s\S]*?for share of parent/i,
  );
  assert.match(atomicCreate, /v_task_department_id := v_executing_department_id/i);
  assert.match(atomicCreate, /v_goal_id := null/i);
  assert.match(atomicCreate, /v_responsible_supervisor_id is distinct from v_actor_id/i);
  assert.match(atomicCreate, /public\.is_profile_department_member\(\s*v_actor_id,\s*v_executing_department_id/i);
});

test("task and normalized assignees remain one atomic function operation", () => {
  const taskInsertAt = atomicCreate.indexOf("insert into public.tasks");
  const validationAt = atomicCreate.indexOf("public.is_valid_task_assignee");
  const assigneeInsertAt = atomicCreate.indexOf("insert into public.task_assignees");
  const returnAt = atomicCreate.indexOf("return jsonb_build_object");

  assert.ok(taskInsertAt >= 0 && taskInsertAt < validationAt);
  assert.ok(validationAt < assigneeInsertAt);
  assert.ok(assigneeInsertAt < returnAt);
  assert.match(atomicCreate, /unnest\(coalesce\(p_assignee_ids/i);
  assert.match(atomicCreate, /group by item\.profile_id/i);
  assert.equal(atomicCreate.match(/insert into public\.task_assignees/gi)?.length, 1);
  assert.doesNotMatch(atomicCreate, /commit|rollback/i);
});

test("existing deletion and routing contracts are not recreated by the fix", () => {
  for (const contract of [
    "delete_pending_task",
    "delete_pending_goal",
    "service_clear_staging_demo_activity",
    "review_cross_department_task",
  ]) {
    assert.doesNotMatch(
      migration,
      new RegExp(`create or replace function public\\.${contract}\\(`, "i"),
    );
  }
});
