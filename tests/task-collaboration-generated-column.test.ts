import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const migration = readFileSync(
  new URL(
    "../supabase/migrations/202610170001_task_collaboration_generated_column.sql",
    import.meta.url,
  ),
  "utf8",
);
const delegationMigration = readFileSync(
  new URL(
    "../supabase/migrations/202608010002_task_delegation_and_shared_credit.sql",
    import.meta.url,
  ),
  "utf8",
);
const routingMigration = readFileSync(
  new URL(
    "../supabase/migrations/202608080004_cross_department_task_routing.sql",
    import.meta.url,
  ),
  "utf8",
);
const databaseTest = readFileSync(
  new URL(
    "../supabase/tests/task_collaboration_generated_column_test.sql",
    import.meta.url,
  ),
  "utf8",
);

function isShared(
  requestingDepartmentId: string | null,
  executingDepartmentId: string | null,
  routingStatus: string | null,
): boolean {
  return (
    requestingDepartmentId !== executingDepartmentId ||
    routingStatus !== "not_required"
  );
}

test("migration adds only the deterministic stored collaboration column", () => {
  assert.match(
    migration,
    /alter table public\.tasks\s+add column is_shared boolean\s+generated always as\s*\(/i,
  );
  assert.match(
    migration,
    /requesting_department_id is distinct from executing_department_id/i,
  );
  assert.match(
    migration,
    /routing_status is distinct from\s*'not_required'::public\.task_routing_status/i,
  );
  assert.match(migration, /\) stored;/i);
  assert.doesNotMatch(
    migration,
    /create\s+(?:or replace\s+)?(?:function|trigger|view|policy|index)|drop\s+(?:function|trigger|view|policy|index)/i,
  );
  assert.doesNotMatch(migration, /\b(?:insert|update|delete)\b/i);
  assert.equal(
    migration.match(/alter table public\.tasks/gi)?.length,
    1,
  );
});

test("existing task inputs remain non-null with the routing enum default", () => {
  assert.match(
    delegationMigration,
    /alter column requesting_department_id set not null/i,
  );
  assert.match(
    delegationMigration,
    /alter column executing_department_id set not null/i,
  );
  assert.match(
    routingMigration,
    /routing_status public\.task_routing_status\s+not null default 'not_required'/i,
  );
});

test("canonical truth table includes cross-department not-required children", () => {
  assert.equal(isShared("department-a", "department-a", "not_required"), false);
  assert.equal(isShared("department-a", "department-b", "not_required"), true);
  assert.equal(isShared("department-a", "department-b", "pending_management"), true);
  assert.equal(isShared("department-a", "department-b", "routed_external"), true);
  assert.equal(isShared("department-a", "department-a", "returned_internal"), true);
  assert.equal(isShared("department-a", "department-a", "routed_external"), true);
});

test("database contract test covers equivalence, RLS, pagination and assignee filtering", () => {
  for (const expected of [
    "information_schema.columns",
    "generation_expression",
    "predicate mismatches",
    "cross-department not-required child is shared",
    "visible child does not require visible parent",
    "order by task.created_at, task.id",
    "limit 1 offset 1",
    "join public.task_assignees",
    "task.is_shared",
  ]) {
    assert.match(databaseTest, new RegExp(expected, "i"));
  }
  assert.match(databaseTest, /set local role authenticated/i);
  assert.match(databaseTest, /select \* from finish\(\);\s*rollback;/i);
});
