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

const legacyCleanupMigration = readFileSync(
  new URL(
    "../supabase/migrations/202608110001_platform_access_roles.sql",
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

test("private environment marker is deny-by-default and not app configurable", () => {
  assert.match(migration, /create schema if not exists private/);
  assert.match(migration, /create table private\.runtime_environment/);
  assert.match(
    migration,
    /environment_name text not null default 'disabled'/,
  );
  assert.match(
    migration,
    /demo_cleanup_enabled boolean not null default false/,
  );
  assert.match(
    migration,
    /check \(not demo_cleanup_enabled or environment_name = 'staging'\)/,
  );
  assert.match(
    migration,
    /revoke all on schema private from public, anon, authenticated, service_role/,
  );
  assert.match(
    migration,
    /revoke all on table private\.runtime_environment[\s\S]*?from public, anon, authenticated, service_role/,
  );
  assert.doesNotMatch(
    migration,
    /values \(\s*true,\s*'staging',\s*true\s*\)/,
  );
});

test("batch audit is narrow, correlated, readable by platform roles, and client immutable", () => {
  assert.match(migration, /create table public\.deletion_audit_operations/);
  for (const column of [
    "requested_cleanup_mode",
    "requested_by",
    "requested_by_name_snapshot",
    "requested_by_role_snapshot",
    "support_session_id",
    "environment_name_snapshot",
    "started_at",
    "completed_at",
    "task_count",
    "goal_count",
    "cleanup_status",
  ]) {
    assert.match(migration, new RegExp(`\\b${column}\\b`));
  }
  assert.match(migration, /requested_cleanup_mode in \('clear', 'reset'\)/);
  assert.match(migration, /alter table public\.deletion_audit_operations enable row level security/);
  assert.match(
    migration,
    /create policy deletion_audit_operations_read_platform[\s\S]*?is_super_admin\(auth\.uid\(\)\)[\s\S]*?current_profile_role\(\) = 'management'/,
  );
  assert.match(
    migration,
    /revoke all on table public\.deletion_audit_operations[\s\S]*?from public, anon, authenticated, service_role/,
  );
  assert.doesNotMatch(
    migration,
    /grant (insert|update|delete).*deletion_audit_operations.*authenticated/i,
  );
  assert.match(
    migration,
    /operation_id uuid[\s\S]*?references public\.deletion_audit_operations\(id\) on delete restrict/,
  );
  assert.match(migration, /deletion_audit_logs_operation_idx/);
});

test("item audit distinguishes soft deletion from correlated maintenance hard deletion", () => {
  assert.match(migration, /delete_mode in \('soft', 'hard'\)/);
  assert.match(migration, /'staging_demo_cleanup'/);
  assert.match(
    migration,
    /delete_mode = 'soft'[\s\S]*?operation_id is null[\s\S]*?delete_reason_code <> 'staging_demo_cleanup'/,
  );
  assert.match(
    migration,
    /delete_mode = 'hard'[\s\S]*?operation_id is not null[\s\S]*?delete_reason_code = 'staging_demo_cleanup'/,
  );

  for (const name of ["delete_pending_task", "delete_pending_goal"]) {
    const body = functionBody(name);
    const allowList = body.match(/v_reason_code not in \([\s\S]*?\n  \)/)?.[0];
    assert.ok(allowList);
    assert.doesNotMatch(allowList, /staging_demo_cleanup/);
    assert.match(body, /'soft'/);
    assert.doesNotMatch(body, /'hard'/);
  }
});

test("maintenance RPC is service-only and revalidates every authoritative guard", () => {
  const body = functionBody("service_clear_staging_demo_activity");
  assert.match(body, /security definer/);
  assert.match(body, /set search_path = ''/);
  assert.match(body, /auth\.role\(\)[\s\S]*?'service_role'/);
  assert.match(body, /profile\.id = p_actor_id[\s\S]*?profile\.is_active/);
  assert.match(body, /v_actor_role <> 'super_admin'::public\.app_role/);
  assert.match(body, /public\.support_access_sessions/);
  assert.match(body, /session\.ended_at is null/);
  assert.match(body, /session\.started_at <= now\(\)/);
  assert.match(body, /session\.expires_at > now\(\)/);
  assert.match(body, /private\.runtime_environment/);
  assert.match(body, /v_environment_name is distinct from 'staging'/);
  assert.match(body, /v_cleanup_enabled is distinct from true/);
  assert.doesNotMatch(body, /public\.system_settings/);
  assert.match(body, /v_cleanup_mode not in \('clear', 'reset'\)/);
  assert.match(body, /pg_catalog\.pg_try_advisory_xact_lock/);
  assert.match(body, /lock table[\s\S]*?in share row exclusive mode/);
  assert.match(body, /v_operation_id uuid := gen_random_uuid\(\)/);
  assert.match(
    migration,
    /revoke all on function public\.service_clear_staging_demo_activity\(uuid, text, text\)[\s\S]*?from public, anon, authenticated/,
  );
  assert.match(
    migration,
    /grant execute on function public\.service_clear_staging_demo_activity\(uuid, text, text\)[\s\S]*?to service_role/,
  );
  assert.doesNotMatch(
    migration,
    /grant execute on function public\.service_clear_staging_demo_activity\([^;]*?to authenticated/,
  );
});

test("maintenance auditing is set-based, precedes deletion, and reconciles counts atomically", () => {
  const body = functionBody("service_clear_staging_demo_activity");
  assert.match(body, /insert into public\.deletion_audit_operations/);
  assert.match(body, /with inserted_task_audits as \([\s\S]*?insert into public\.deletion_audit_logs/);
  assert.match(body, /from public\.tasks as task[\s\S]*?returning 1/);
  assert.match(body, /with inserted_goal_audits as \([\s\S]*?insert into public\.deletion_audit_logs/);
  assert.match(body, /from public\.goals as goal[\s\S]*?returning 1/);
  assert.match(body, /'staging_demo_cleanup'[\s\S]*?'hard'/);
  assert.match(body, /v_task_audit_count <> v_task_count/);
  assert.match(body, /v_goal_audit_count <> v_goal_count/);
  assert.match(body, /v_task_deleted_count <> v_task_count/);
  assert.match(body, /v_goal_deleted_count <> v_goal_count/);
  assert.match(body, /cleanup_status = 'completed'/);
  assert.match(body, /completed_at = clock_timestamp\(\)/);

  const taskAuditAt = body.indexOf("with inserted_task_audits");
  const goalAuditAt = body.indexOf("with inserted_goal_audits");
  const firstDeleteAt = body.indexOf("delete from public.notifications");
  assert.ok(taskAuditAt >= 0 && taskAuditAt < firstDeleteAt);
  assert.ok(goalAuditAt >= 0 && goalAuditAt < firstDeleteAt);
});

test("maintenance cleanup preserves identities and settings while removing operational relationships", () => {
  const body = functionBody("service_clear_staging_demo_activity");
  for (const table of [
    "notifications",
    "task_message_mentions",
    "task_thread_reads",
    "task_messages",
    "task_routing_events",
    "task_approval_events",
    "task_non_completion_reports",
    "task_time_pauses",
    "task_time_entries",
    "task_assignees",
    "task_activity_events",
    "tasks",
    "goal_approval_events",
    "goals",
  ]) {
    assert.match(body, new RegExp(`delete from public\\.${table}`));
  }
  for (const table of [
    "profiles",
    "departments",
    "profile_departments",
    "system_settings",
    "support_access_sessions",
    "goal_approvers",
  ]) {
    assert.doesNotMatch(body, new RegExp(`delete from public\\.${table}`));
  }
  assert.match(body, /'seed_required', v_cleanup_mode = 'reset'/);
});

test("Expand retains baseline legacy cleanup without weakening the new service RPC", () => {
  const body = functionBody(
    "admin_clear_staging_demo_activity",
    legacyCleanupMigration,
  );
  assert.match(body, /security definer/);
  assert.match(body, /public\.is_super_admin\(\)/);
  assert.match(body, /settings\.version = 'staging-demo'/);
  assert.doesNotMatch(body, /service_clear_staging_demo_activity/);
  assert.match(
    legacyCleanupMigration,
    /grant execute on function public\.admin_clear_staging_demo_activity\(text\) to authenticated/,
  );
  assert.doesNotMatch(
    migration,
    /create or replace function public\.admin_clear_staging_demo_activity/,
  );
  assert.doesNotMatch(
    migration,
    /revoke all on function public\.admin_clear_staging_demo_activity\(text\)/,
  );
});
