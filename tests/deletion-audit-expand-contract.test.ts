import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { extname, relative, resolve } from "node:path";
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
const repositoryRoot = resolve(import.meta.dirname, "..");
const runtimeRoots = ["app", "src"] as const;
const runtimeExtensions = new Set([".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx"]);
const legacyCallerBaselines = {
  soft_delete_task: {
    maximum: 2,
    files: ["src/data/supabase/adapter.ts"],
  },
  soft_delete_goal: {
    maximum: 1,
    files: ["src/data/supabase/adapter.ts"],
  },
  admin_clear_staging_demo_activity: {
    maximum: 1,
    files: ["app/api/admin/demo-data/route.ts"],
  },
} as const;

type LegacyRpc = keyof typeof legacyCallerBaselines;

type LegacyRuntimeReference = {
  file: string;
  line: number;
  rpc: LegacyRpc;
};

const runtimeFiles = (directory: string): string[] =>
  readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) return runtimeFiles(path);
    return runtimeExtensions.has(extname(entry.name)) ? [path] : [];
  });

const legacyRuntimeReferences = (): LegacyRuntimeReference[] =>
  runtimeRoots.flatMap((root) =>
    runtimeFiles(resolve(repositoryRoot, root)).flatMap((file) => {
      const source = readFileSync(file, "utf8");
      return source.split("\n").flatMap((line, index) =>
        (Object.keys(legacyCallerBaselines) as LegacyRpc[]).flatMap((rpc) =>
          new RegExp(`\\.rpc\\(\\s*["']${rpc}["']`).test(line)
            ? [{ file: relative(repositoryRoot, file), line: index + 1, rpc }]
            : [],
        ),
      );
    }),
  );

const assertLegacyRuntimeReferencesAllowed = (
  references: LegacyRuntimeReference[],
) => {
  for (const [rpc, baseline] of Object.entries(legacyCallerBaselines) as [
    LegacyRpc,
    (typeof legacyCallerBaselines)[LegacyRpc],
  ][]) {
    const rpcReferences = references.filter((reference) => reference.rpc === rpc);
    assert.ok(
      rpcReferences.length <= baseline.maximum,
      `${rpc} exceeds the staging baseline maximum of ${baseline.maximum}`,
    );
    assert.ok(
      rpcReferences.every((reference) =>
        (baseline.files as readonly string[]).includes(reference.file),
      ),
      `${rpc} is referenced from an unexpected runtime file`,
    );
  }
};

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

test("reconciled application stages only remove known baseline legacy callers", () => {
  assertLegacyRuntimeReferencesAllowed(legacyRuntimeReferences());
  assert.doesNotThrow(() => assertLegacyRuntimeReferencesAllowed([]));
});

test("progressive caller guard rejects increases and unexpected runtime files", () => {
  assert.throws(
    () =>
      assertLegacyRuntimeReferencesAllowed([
        { file: "src/data/supabase/adapter.ts", line: 1, rpc: "soft_delete_task" },
        { file: "src/data/supabase/adapter.ts", line: 2, rpc: "soft_delete_task" },
        { file: "src/data/supabase/adapter.ts", line: 3, rpc: "soft_delete_task" },
      ]),
    /exceeds the staging baseline maximum/,
  );
  assert.throws(
    () =>
      assertLegacyRuntimeReferencesAllowed([
        { file: "src/unexpected.ts", line: 1, rpc: "soft_delete_goal" },
      ]),
    /unexpected runtime file/,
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
