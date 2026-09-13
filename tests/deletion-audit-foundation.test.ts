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

test("deletion audit stores constrained historical snapshots without private item content", () => {
  assert.match(migration, /create table public\.deletion_audit_logs/);
  for (const column of [
    "entity_type",
    "entity_id",
    "entity_title_snapshot",
    "department_id",
    "department_name_snapshot",
    "state_at_deletion",
    "approval_state_at_deletion",
    "deleted_by",
    "deleted_by_name_snapshot",
    "deleted_by_role",
    "deleted_at",
    "delete_reason_code",
    "delete_reason",
    "delete_mode",
  ]) {
    assert.match(migration, new RegExp(`\\b${column}\\b`));
  }
  assert.match(migration, /entity_type in \('task', 'goal'\)/);
  assert.match(migration, /delete_reason_code in \([\s\S]*?'other'/);
  assert.match(migration, /delete_reason_code <> 'other' or delete_reason is not null/);
  assert.match(migration, /char_length\(btrim\(delete_reason\)\) between 5 and 500/);

  const tableDefinition = migration.match(
    /create table public\.deletion_audit_logs \([\s\S]*?\n\);/,
  )?.[0];
  assert.ok(tableDefinition);
  assert.doesNotMatch(tableDefinition, /task_messages|description|comments|private_notes|token|secret/i);
});

test("audit rows are append-only for clients and readable only by management and super admin", () => {
  assert.match(migration, /alter table public\.deletion_audit_logs enable row level security/);
  assert.match(
    migration,
    /create policy deletion_audit_logs_read_platform[\s\S]*?public\.is_super_admin\(auth\.uid\(\)\)[\s\S]*?current_profile_role\(\) = 'management'/,
  );
  assert.match(
    migration,
    /revoke all on table public\.deletion_audit_logs from public, anon, authenticated/,
  );
  assert.match(
    migration,
    /grant select on table public\.deletion_audit_logs to authenticated/,
  );
  assert.doesNotMatch(migration, /grant (insert|update|delete).*deletion_audit_logs.*authenticated/i);
});

test("task deletion RPC enforces identity, support access, memberships, state, and relations", () => {
  const body = functionBody("delete_pending_task");
  assert.match(body, /security definer/);
  assert.match(body, /set search_path = ''/);
  assert.match(body, /v_actor_id uuid := auth\.uid\(\)/);
  assert.match(body, /profile\.is_active/);
  assert.match(body, /for update of task/);
  assert.match(body, /public\.has_active_support_access\(v_actor_id\)/);
  assert.match(body, /public\.is_profile_department_member\(v_actor_id, v_task\.department_id\)/);
  assert.match(body, /'pending'::public\.task_approval_status/);
  assert.match(body, /'changes_requested'::public\.task_approval_status/);
  assert.match(body, /'rejected'::public\.task_approval_status/);
  assert.doesNotMatch(body.match(/v_task\.approval_status not in \([\s\S]*?\n  \)/)?.[0] ?? "", /approved/);
  assert.match(body, /v_task\.status <> 'not_started'/);
  assert.match(body, /v_task\.completed_at is not null/);
  assert.match(body, /v_task\.routing_status <> 'not_required'/);
  assert.match(body, /child\.parent_task_id = v_task\.id[\s\S]*?child\.deleted_at is null/);
  assert.match(body, /public\.task_time_entries/);
  assert.match(body, /public\.task_time_pauses/);
  assert.match(body, /public\.task_non_completion_reports/);
  assert.match(body, /public\.task_activity_events/);
});

test("goal deletion RPC enforces identity, support access, memberships, state, and relations", () => {
  const body = functionBody("delete_pending_goal");
  assert.match(body, /security definer/);
  assert.match(body, /set search_path = ''/);
  assert.match(body, /v_actor_id uuid := auth\.uid\(\)/);
  assert.match(body, /profile\.is_active/);
  assert.match(body, /for update of goal/);
  assert.match(body, /public\.has_active_support_access\(v_actor_id\)/);
  assert.match(body, /public\.is_profile_department_member\(v_actor_id, v_goal\.department_id\)/);
  assert.match(body, /'draft'::public\.goal_approval_status/);
  assert.match(body, /'pending'::public\.goal_approval_status/);
  assert.match(body, /'changes_requested'::public\.goal_approval_status/);
  assert.match(body, /'rejected'::public\.goal_approval_status/);
  assert.match(body, /v_goal\.status <> 'in_progress'/);
  assert.match(body, /task\.goal_id = v_goal\.id[\s\S]*?task\.deleted_at is null/);
  assert.match(body, /child\.parent_goal_id = v_goal\.id[\s\S]*?child\.deleted_at is null/);
});

test("both deletion RPCs validate reasons and commit soft delete plus audit atomically", () => {
  for (const name of ["delete_pending_task", "delete_pending_goal"]) {
    const body = functionBody(name);
    assert.match(body, /v_reason_code not in/);
    assert.match(body, /v_reason_code = 'other' and v_reason is null/);
    assert.match(body, /char_length\(v_reason\) not between 5 and 500/);
    assert.match(body, /update public\.(tasks|goals)[\s\S]*?set deleted_at = v_deleted_at/);
    assert.match(body, /insert into public\.deletion_audit_logs/);
    assert.match(body, /entity_title_snapshot/);
    assert.match(body, /department_name_snapshot/);
    assert.match(body, /deleted_by_name_snapshot/);
  }
});

test("approval notifications are resolved narrowly without deleting history", () => {
  const task = functionBody("delete_pending_task");
  const goal = functionBody("delete_pending_goal");
  assert.match(task, /update public\.notifications[\s\S]*?task_id = v_task\.id[\s\S]*?task_approval_submitted[\s\S]*?task_approval_resubmitted/);
  assert.match(goal, /update public\.notifications[\s\S]*?goal_id = v_goal\.id[\s\S]*?goal_approval_submitted[\s\S]*?goal_approval_resubmitted/);
  assert.doesNotMatch(task, /delete from public\.notifications/);
  assert.doesNotMatch(goal, /delete from public\.notifications/);
});

test("database guards close direct bypasses while Expand retains baseline legacy RPCs", () => {
  assert.match(migration, /create or replace function public\.guard_audited_deleted_at_transition/);
  assert.match(migration, /before update of deleted_at on public\.tasks/);
  assert.match(migration, /before update of deleted_at on public\.goals/);
  assert.match(migration, /current_user::text is distinct from v_table_owner::text/);
  assert.match(migration, /revoke delete on table public\.goals from public, anon, authenticated/);
  assert.match(migration, /revoke delete on table public\.tasks from public, anon, authenticated/);
  assert.match(functionBody("soft_delete_task", legacyDeleteMigration), /security definer/);
  assert.match(functionBody("soft_delete_goal", legacyDeleteMigration), /security definer/);
  assert.match(legacyDeleteMigration, /grant execute on function public\.soft_delete_task\(uuid\) to authenticated/);
  assert.match(legacyDeleteMigration, /grant execute on function public\.soft_delete_goal\(uuid\) to authenticated/);
  assert.doesNotMatch(migration, /create or replace function public\.soft_delete_task/);
  assert.doesNotMatch(migration, /create or replace function public\.soft_delete_goal/);
  assert.doesNotMatch(migration, /revoke all on function public\.soft_delete_task\(uuid\)/);
  assert.doesNotMatch(migration, /revoke all on function public\.soft_delete_goal\(uuid\)/);
});

test("audit indexes support date, entity, department, and actor filtering", () => {
  assert.match(migration, /deletion_audit_logs_deleted_at_idx[\s\S]*?\(deleted_at desc\)/);
  assert.match(migration, /deletion_audit_logs_entity_time_idx[\s\S]*?\(entity_type, deleted_at desc\)/);
  assert.match(migration, /deletion_audit_logs_department_time_idx[\s\S]*?\(department_id, deleted_at desc\)/);
  assert.match(migration, /deletion_audit_logs_actor_time_idx[\s\S]*?\(deleted_by, deleted_at desc\)/);
});
