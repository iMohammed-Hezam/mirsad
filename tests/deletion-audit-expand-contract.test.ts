import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path: string) =>
  readFileSync(new URL(path, import.meta.url), "utf8");

const expandMigration = read(
  "../supabase/migrations/202609060001_deletion_audit_foundation.sql",
);
const legacyDeleteMigration = read(
  "../supabase/migrations/202607190003_supervisor_soft_delete.sql",
);
const legacyCleanupMigration = read(
  "../supabase/migrations/202608110001_platform_access_roles.sql",
);
const adapter = read("../src/data/supabase/adapter.ts");
const demoRoute = read("../app/api/admin/demo-data/route.ts");

const occurrences = (source: string, pattern: RegExp) =>
  source.match(pattern)?.length ?? 0;

test("migration is explicitly an Expand phase and defers exact Contract actions", () => {
  assert.match(expandMigration, /EXPAND PHASE ROLLOUT WARNING/);
  assert.match(expandMigration, /not the final deletion-security state/);
  assert.match(expandMigration, /CONTRACT PHASE \(separate future migration, not implemented here\)/);
  assert.match(expandMigration, /Replace soft_delete_task with a fail-closed body/);
  assert.match(expandMigration, /Replace soft_delete_goal with a fail-closed body/);
  assert.match(expandMigration, /Replace admin_clear_staging_demo_activity with a fail-closed body/);
  assert.match(expandMigration, /runtime legacy callers are zero/);
});

test("all legacy and new contracts coexist across the Expand migration chain", () => {
  for (const legacy of ["soft_delete_task", "soft_delete_goal"]) {
    assert.match(
      legacyDeleteMigration,
      new RegExp(`create or replace function public\\.${legacy}\\(`),
    );
    assert.match(
      legacyDeleteMigration,
      new RegExp(`grant execute on function public\\.${legacy}\\(uuid\\) to authenticated`),
    );
    assert.doesNotMatch(
      expandMigration,
      new RegExp(`create or replace function public\\.${legacy}\\(`),
    );
    assert.doesNotMatch(
      expandMigration,
      new RegExp(`revoke all on function public\\.${legacy}\\(uuid\\)`),
    );
  }

  assert.match(
    legacyCleanupMigration,
    /create or replace function public\.admin_clear_staging_demo_activity\(/,
  );
  assert.match(
    legacyCleanupMigration,
    /grant execute on function public\.admin_clear_staging_demo_activity\(text\) to authenticated/,
  );
  assert.doesNotMatch(
    expandMigration,
    /create or replace function public\.admin_clear_staging_demo_activity\(/,
  );
  assert.doesNotMatch(
    expandMigration,
    /revoke all on function public\.admin_clear_staging_demo_activity\(text\)/,
  );

  for (const contract of [
    "create_task_with_assignees",
    "delete_pending_task",
    "delete_pending_goal",
    "service_clear_staging_demo_activity",
  ]) {
    assert.match(
      expandMigration,
      new RegExp(`create or replace function public\\.${contract}\\(`),
    );
  }
  assert.match(expandMigration, /create table public\.deletion_audit_logs/);
  assert.match(expandMigration, /create table public\.deletion_audit_operations/);
});

test("current staging callers retain exactly their baseline RPC dependencies", () => {
  assert.equal(
    occurrences(adapter, /\.rpc\("soft_delete_task"/g),
    2,
    "manual task deletion and old create compensation both use soft_delete_task",
  );
  assert.equal(occurrences(adapter, /\.rpc\("soft_delete_goal"/g), 1);
  assert.equal(
    occurrences(demoRoute, /\.rpc\("admin_clear_staging_demo_activity"/g),
    1,
  );
});

test("direct client bypasses stay blocked while the new service path stays dormant", () => {
  assert.match(
    expandMigration,
    /before update of deleted_at on public\.tasks/,
  );
  assert.match(
    expandMigration,
    /before update of deleted_at on public\.goals/,
  );
  assert.match(
    expandMigration,
    /revoke delete on table public\.tasks from public, anon, authenticated/,
  );
  assert.match(
    expandMigration,
    /revoke delete on table public\.goals from public, anon, authenticated/,
  );
  assert.match(
    expandMigration,
    /environment_name text not null default 'disabled'/,
  );
  assert.match(
    expandMigration,
    /demo_cleanup_enabled boolean not null default false/,
  );
  assert.match(
    expandMigration,
    /revoke all on function public\.service_clear_staging_demo_activity\(uuid, text, text\)[\s\S]*?from public, anon, authenticated/,
  );
  assert.match(
    expandMigration,
    /grant execute on function public\.service_clear_staging_demo_activity\(uuid, text, text\)[\s\S]*?to service_role/,
  );
});

test("Expand documents the temporary unaudited legacy boundary without weakening new audit paths", () => {
  assert.match(
    expandMigration,
    /deletions are not guaranteed to write deletion audit rows/,
  );
  for (const contract of ["delete_pending_task", "delete_pending_goal"]) {
    const body = expandMigration.match(
      new RegExp(
        `create or replace function public\\.${contract}\\([\\s\\S]*?\\n\\$\\$;`,
        "i",
      ),
    )?.[0];
    assert.ok(body, `Missing ${contract}`);
    assert.match(body, /insert into public\.deletion_audit_logs/);
  }
});
