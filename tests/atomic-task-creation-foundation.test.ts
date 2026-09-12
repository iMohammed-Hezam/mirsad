import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const migration = readFileSync(
  new URL(
    "../supabase/migrations/202609060001_deletion_audit_foundation.sql",
    import.meta.url,
  ),
  "utf8",
);

const legacyDeleteMigration = readFileSync(
  new URL(
    "../supabase/migrations/202607190003_supervisor_soft_delete.sql",
    import.meta.url,
  ),
  "utf8",
);

const functionBody = (name: string, source = migration) => {
  const match = source.match(
    new RegExp(
      `create or replace function public\\.${name}\\([\\s\\S]*?\\n\\$\\$;`,
      "i",
    ),
  );
  assert.ok(match, `Missing function ${name}`);
  return match[0];
};

const atomicCreate = functionBody("create_task_with_assignees");
const atomicSignature = atomicCreate.slice(0, atomicCreate.indexOf(")\nreturns"));

test("atomic create RPC is an invoker contract with hardened privileges", () => {
  assert.match(atomicCreate, /returns jsonb/);
  assert.match(atomicCreate, /security invoker/);
  assert.match(atomicCreate, /set search_path = ''/);
  assert.match(
    migration,
    /revoke all on function public\.create_task_with_assignees\([\s\S]*?\) from public, anon, service_role/,
  );
  assert.match(
    migration,
    /grant execute on function public\.create_task_with_assignees\([\s\S]*?\) to authenticated/,
  );
});

test("RPC accepts only task content and assignment inputs", () => {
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
    assert.match(atomicSignature, new RegExp(argument.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  }
  for (const forbidden of [
    "p_created_by",
    "p_approval_status",
    "p_reviewed_by",
    "p_role",
    "p_can_assign",
    "p_requesting_department_id",
    "p_executing_department_id",
    "p_responsible_supervisor_id",
    "p_routing_status",
    "p_progress",
    "p_completed_at",
  ]) {
    assert.doesNotMatch(atomicSignature, new RegExp(forbidden));
  }
});

test("task lifecycle inputs match the existing creation workflow and fail closed", () => {
  const lifecycleGuard = atomicCreate.match(/if p_status not in \([\s\S]*?\n  \) then/)?.[0] ?? "";
  for (const allowed of [
    "not_started",
    "in_progress",
    "completed",
    "on_hold",
    "cancelled",
  ]) {
    assert.match(lifecycleGuard, new RegExp(`'${allowed}'::public\\.task_status`));
  }
  assert.doesNotMatch(lifecycleGuard, /'overdue'|'not_completed'/);
  assert.match(atomicCreate, /when p_status = 'completed'::public\.task_status[\s\S]*?then now\(\)/);
  assert.doesNotMatch(atomicCreate, /p_completed_at/);
});

test("authorization is derived from active profiles, memberships, and support access", () => {
  assert.match(atomicCreate, /v_actor_id uuid := auth\.uid\(\)/);
  assert.match(atomicCreate, /profile\.id = v_actor_id[\s\S]*?profile\.is_active/);
  assert.match(atomicCreate, /v_actor_role = 'department_supervisor'/);
  assert.match(
    atomicCreate,
    /public\.is_profile_department_member\(v_actor_id, p_department_id\)/,
  );
  assert.match(atomicCreate, /v_actor_role = 'super_admin'/);
  assert.match(atomicCreate, /public\.has_active_support_access\(v_actor_id\)/);
  assert.doesNotMatch(atomicSignature, /permission|authorization|support_session/i);
});

test("department, goal, parent, and local execution scope are validated server-side", () => {
  assert.match(atomicCreate, /public\.departments[\s\S]*?department\.is_active/);
  assert.match(atomicCreate, /goal\.department_id = p_department_id/);
  assert.match(atomicCreate, /goal\.approval_status = 'approved'/);
  assert.match(atomicCreate, /goal\.deleted_at is null/);
  assert.match(atomicCreate, /goal\.archived_at is null/);
  assert.match(atomicCreate, /goal\.status <> 'cancelled'/);
  assert.match(atomicCreate, /parent\.parent_task_id is null/);
  assert.match(atomicCreate, /parent\.deleted_at is null/);
  assert.match(
    atomicCreate,
    /v_parent\.responsible_supervisor_id is distinct from v_actor_id/,
  );
  assert.match(atomicCreate, /p_execution_mode not in/);
  assert.match(atomicCreate, /'self'::public\.task_execution_mode/);
  assert.match(atomicCreate, /'employee'::public\.task_execution_mode/);
  assert.doesNotMatch(
    atomicCreate.match(/p_execution_mode not in \([\s\S]*?\n     \)/)?.[0] ?? "",
    /supervisor/,
  );
});

test("assignees are normalized, validated through the authoritative helper, and inserted once", () => {
  assert.match(atomicCreate, /unnest\(coalesce\(p_assignee_ids/);
  assert.match(atomicCreate, /group by item\.profile_id/);
  assert.match(atomicCreate, /cardinality\(v_assignee_ids\) = 0/);
  assert.match(
    atomicCreate,
    /public\.is_valid_task_assignee\(v_task\.id, v_assignee_id\)/,
  );
  assert.equal(
    atomicCreate.match(/insert into public\.task_assignees/g)?.length,
    1,
  );
});

test("task and assignees execute in one function transaction and return the complete adapter payload", () => {
  const taskInsertAt = atomicCreate.indexOf("insert into public.tasks");
  const assigneeInsertAt = atomicCreate.indexOf("insert into public.task_assignees");
  const returnAt = atomicCreate.indexOf("return jsonb_build_object");
  assert.ok(taskInsertAt >= 0 && taskInsertAt < assigneeInsertAt);
  assert.ok(assigneeInsertAt < returnAt);
  assert.match(atomicCreate, /'task', to_jsonb\(v_task\)/);
  assert.match(atomicCreate, /'assignee_ids', to_jsonb\(v_assignee_ids\)/);
  assert.doesNotMatch(atomicCreate, /soft_delete_task|delete from public\.tasks/);
});

test("approval, routing, creator, and ownership fields are server-derived", () => {
  assert.match(atomicCreate, /v_actor_id[\s\S]*?returning \* into v_task/);
  assert.match(
    atomicCreate,
    /v_requesting_department_id := p_department_id;[\s\S]*?v_executing_department_id := p_department_id/,
  );
  assert.match(
    atomicCreate,
    /v_responsible_supervisor_id := case[\s\S]*?'department_supervisor'[\s\S]*?v_actor_id/,
  );
  assert.doesNotMatch(atomicCreate, /set_config\('mirsad\.task_approval_transition'/);
  assert.doesNotMatch(atomicCreate, /set_config\('mirsad\.task_routing_transition'/);
});

test("Expand preserves the current legacy compensation contract without adding a new one", () => {
  assert.match(
    functionBody("soft_delete_task", legacyDeleteMigration),
    /security definer/,
  );
  assert.match(
    legacyDeleteMigration,
    /grant execute on function public\.soft_delete_task\(uuid\) to authenticated/,
  );
  assert.doesNotMatch(
    migration,
    /create or replace function public\.soft_delete_task/,
  );
  assert.doesNotMatch(
    migration,
    /revoke all on function public\.soft_delete_task\(uuid\)/,
  );
  assert.doesNotMatch(migration, /compensat(?:e|ion)_task/i);
});

test("employee and cross-department RPC implementations remain outside this Foundation change", () => {
  assert.doesNotMatch(migration, /create or replace function public\.submit_employee_task/);
  assert.doesNotMatch(migration, /create or replace function public\.review_employee_task/);
  assert.doesNotMatch(migration, /create or replace function public\.submit_cross_department_task/);
  assert.doesNotMatch(migration, /create or replace function public\.activate_returned_task/);
});
