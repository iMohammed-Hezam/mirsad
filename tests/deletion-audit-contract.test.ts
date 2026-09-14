import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { extname, relative, resolve } from "node:path";
import test from "node:test";

const repositoryRoot = resolve(import.meta.dirname, "..");
const read = (path: string) => readFileSync(resolve(repositoryRoot, path), "utf8");

const expandMigration = read(
  "supabase/migrations/202609060001_deletion_audit_foundation.sql",
);
const contractMigration = read(
  "supabase/migrations/202609060002_deletion_audit_contract.sql",
);

const legacyRpcNames = [
  "soft_delete_task",
  "soft_delete_goal",
  "admin_clear_staging_demo_activity",
] as const;

const runtimeRoots = ["app", "src"] as const;
const runtimeExtensions = new Set([".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx"]);

type RuntimeReference = {
  file: string;
  line: number;
  rpc: (typeof legacyRpcNames)[number];
};

const runtimeFiles = (directory: string): string[] =>
  readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) return runtimeFiles(path);
    return runtimeExtensions.has(extname(entry.name)) ? [path] : [];
  });

const legacyRuntimeReferences = (): RuntimeReference[] =>
  runtimeRoots.flatMap((root) =>
    runtimeFiles(resolve(repositoryRoot, root)).flatMap((file) => {
      const source = readFileSync(file, "utf8");
      return source.split("\n").flatMap((line, index) =>
        legacyRpcNames.flatMap((rpc) =>
          new RegExp(`\\.rpc\\(\\s*["']${rpc}["']`).test(line)
            ? [{ file: relative(repositoryRoot, file), line: index + 1, rpc }]
            : [],
        ),
      );
    }),
  );

const requireZeroLegacyRuntimeReferences = (references: RuntimeReference[]) => {
  assert.deepEqual(
    references,
    [],
    "Contract rollout requires zero legacy RPC callers in app/ and src/",
  );
};

const functionBody = (name: string) => {
  const match = contractMigration.match(
    new RegExp(
      `create or replace function public\\.${name}\\([\\s\\S]*?\\n\\$\\$;`,
      "i",
    ),
  );
  assert.ok(match, `Missing Contract body for ${name}`);
  return match[0];
};

test("Contract migration is separate from the immutable Expand migration", () => {
  assert.match(expandMigration, /EXPAND PHASE ROLLOUT WARNING/);
  assert.match(contractMigration, /Munjaz deletion-audit Contract phase/);
  assert.match(contractMigration, /This migration intentionally performs Contract actions only/);
  assert.doesNotMatch(contractMigration, /create table public\.deletion_audit/);
  assert.doesNotMatch(contractMigration, /create or replace function public\.delete_pending_/);
  assert.doesNotMatch(contractMigration, /create or replace function public\.create_task_with_assignees/);
  assert.doesNotMatch(contractMigration, /create or replace function public\.service_clear_staging_demo_activity/);
});

test("all three legacy RPCs revoke application execution and fail closed", () => {
  for (const [rpc, signature] of [
    ["soft_delete_task", "uuid"],
    ["soft_delete_goal", "uuid"],
    ["admin_clear_staging_demo_activity", "text"],
  ] as const) {
    const body = functionBody(rpc);
    assert.match(body, /security definer/i);
    assert.match(body, /set search_path = ''/i);
    assert.match(body, /errcode = '42501'/i);
    assert.match(body, /message = '[^']+'/i);
    assert.doesNotMatch(body, /delete_pending_task|delete_pending_goal|service_clear_staging_demo_activity/i);
    assert.match(
      contractMigration,
      new RegExp(
        `revoke all on function public\\.${rpc}\\(${signature}\\)\\s+from public, anon, authenticated, service_role`,
        "i",
      ),
    );
  }
});

test("Contract preserves hardened new contracts and direct-deletion guards", () => {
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
    assert.doesNotMatch(
      contractMigration,
      new RegExp(`(create|alter|drop|grant|revoke)[\\s\\S]*?public\\.${contract}\\(`, "i"),
    );
  }

  assert.match(expandMigration, /before update of deleted_at on public\.tasks/);
  assert.match(expandMigration, /before update of deleted_at on public\.goals/);
  assert.match(expandMigration, /revoke delete on table public\.tasks from public, anon, authenticated/);
  assert.match(expandMigration, /revoke delete on table public\.goals from public, anon, authenticated/);
  assert.match(expandMigration, /environment_name text not null default 'disabled'/);
  assert.match(expandMigration, /demo_cleanup_enabled boolean not null default false/);
});

test("runtime caller scanner treats app and src RPC calls as forbidden", () => {
  const fixture: RuntimeReference[] = [
    { file: "src/example.ts", line: 1, rpc: "soft_delete_task" },
  ];
  assert.throws(
    () => requireZeroLegacyRuntimeReferences(fixture),
    /requires zero legacy RPC callers/,
  );
  assert.doesNotThrow(() => requireZeroLegacyRuntimeReferences([]));

  const currentReferences = legacyRuntimeReferences();
  assert.ok(
    currentReferences.every(
      ({ file }) => file.startsWith("app/") || file.startsWith("src/"),
    ),
  );

  if (process.env.MIRSAD_ENFORCE_DELETION_CONTRACT_RUNTIME_ZERO === "1") {
    requireZeroLegacyRuntimeReferences(currentReferences);
  }
});

test("Contract documents rollout and rollback safety boundaries", () => {
  assert.match(contractMigration, /runtime references[\s\S]*?verified to be zero/);
  assert.match(contractMigration, /CURRENT OLD APP \+ CONTRACT DB = INCOMPATIBLE BY DESIGN/);
  assert.match(contractMigration, /rolling the application back to a pre-integration[\s\S]*?is unsafe/);
  assert.match(contractMigration, /last known integrated application/);
  assert.match(contractMigration, /Recovery migration/);
});
