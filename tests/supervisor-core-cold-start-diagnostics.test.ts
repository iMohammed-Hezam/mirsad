import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const coreSource = readFileSync(
  new URL("../src/data/supabase/dashboard-core.ts", import.meta.url),
  "utf8",
);
const providerSource = readFileSync(
  new URL("../src/data/providers/supabase-data-provider.tsx", import.meta.url),
  "utf8",
);
const authSource = readFileSync(
  new URL("../src/data/supabase/auth.ts", import.meta.url),
  "utf8",
);
const diagnosticsSource = readFileSync(
  new URL("../src/lib/runtime-diagnostics.ts", import.meta.url),
  "utf8",
);

test("supervisor cold-start diagnostics measure every existing query without changing scope", () => {
  for (const operation of [
    "task-assignees",
    "system-settings",
    "goal-approvers",
    "app-current-date",
    "profile-departments",
    "goals",
    "tasks",
    "profiles",
    "departments",
  ]) {
    assert.match(coreSource, new RegExp(`measureSupervisorQuery\\([\\s\\S]*?"${operation}"`));
  }

  assert.match(coreSource, /client\.from\("task_assignees"\)\.select\("\*"\)/);
  assert.match(coreSource, /const goalsQuery = client\.from\("goals"\)\.select\("\*"\)/);
  assert.match(coreSource, /client[\s\S]*?\.from\("tasks"\)[\s\S]*?\.select\("\*"\)/);
  assert.match(coreSource, /Promise\.all\(\[/);
  assert.doesNotMatch(coreSource, /\.range\(/);
});

test("diagnostics expose query, mapping, core and auth timing metadata", () => {
  assert.match(coreSource, /\[dashboard-core-query\]/);
  assert.match(coreSource, /operation: "map-operational-work"/);
  assert.match(coreSource, /operation: "recalculate-store-metrics"/);
  assert.match(providerSource, /\[dashboard-core-load\]/);
  assert.match(providerSource, /diagnosticsLoadId: loadId/);
  assert.match(authSource, /\[auth-restore\]/);
  assert.match(authSource, /operation: "get-session"/);
});

test("runtime diagnostics are restricted to localhost and staging hosts", () => {
  assert.match(diagnosticsSource, /hostname === "localhost"/);
  assert.match(diagnosticsSource, /hostname\.startsWith\("munjaz-staging"\)/);
  assert.doesNotMatch(diagnosticsSource, /token|authorization|cookie|password/i);
});
