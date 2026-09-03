import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { SupabaseAdapterError } from "@/data/supabase/adapter";
import {
  SNAPSHOT_OPERATIONS,
  SnapshotOperationError,
  createSnapshotAttemptId,
  createSnapshotDiagnosticEvent,
  emitSnapshotDiagnostic,
  getInitialSnapshotTrigger,
  serializeSnapshotDiagnostic,
  withSnapshotOperation,
  type SnapshotTrigger,
} from "@/data/supabase/snapshot-diagnostics";

const providerSource = readFileSync(
  new URL("../src/data/providers/supabase-data-provider.tsx", import.meta.url),
  "utf8",
);
const snapshotSource = readFileSync(
  new URL("../src/data/supabase/snapshot.ts", import.meta.url),
  "utf8",
);

function failureEvent(error: unknown, trigger: SnapshotTrigger = "initial") {
  return createSnapshotDiagnosticEvent({
    attemptId: createSnapshotAttemptId(2),
    trigger,
    loadSequence: 2,
    superseded: false,
    error,
  });
}

test("Snapshot request failure records its operation and remains fail-fast", async () => {
  const rawError = Object.assign(new TypeError("Failed to fetch"), {
    code: "FETCH_ERROR",
  });
  const guardedRequest = withSnapshotOperation(
    SNAPSHOT_OPERATIONS.taskMessages,
    Promise.reject(rawError),
  );

  await assert.rejects(guardedRequest, (error: unknown) => {
    assert.ok(error instanceof SnapshotOperationError);
    assert.equal(error.operation, "load-task-messages");
    assert.equal(error.cause, rawError);
    return true;
  });
  await assert.rejects(Promise.all([
    Promise.resolve("unchanged"),
    withSnapshotOperation(
      SNAPSHOT_OPERATIONS.taskMessages,
      Promise.reject(rawError),
    ),
  ]));
  assert.match(snapshotSource, /await Promise\.all\(\[/);
  assert.doesNotMatch(snapshotSource, /Promise\.allSettled/);
});

test("diagnostic event preserves operation, error code, and trigger", () => {
  const event = failureEvent(
    new SupabaseAdapterError("load-goals", "generic", { code: "57014" }),
    "core-background",
  );

  assert.equal(event.operation, "load-goals");
  assert.equal(event.errorClass, "SupabaseAdapterError");
  assert.equal(event.errorCode, "57014");
  assert.equal(event.trigger, "core-background");
});

test("serialized diagnostic is flat parseable JSON with allowed keys only", () => {
  const rawError = Object.assign(new Error("must-not-appear"), {
    operation: SNAPSHOT_OPERATIONS.taskMessages,
    code: "PGRST000",
    details: "must-not-appear",
    hint: "must-not-appear",
    access_token: "must-not-appear",
    refresh_token: "must-not-appear",
    authorization: "must-not-appear",
    cookie: "must-not-appear",
    password: "must-not-appear",
    secret: "must-not-appear",
    service_role: "must-not-appear",
    rows: [{ email: "must-not-appear@example.invalid" }],
  });
  const serialized = serializeSnapshotDiagnostic(failureEvent(rawError, "focus"));

  assert.match(serialized, /^\[munjaz:snapshot\] \{/);
  const payload = JSON.parse(serialized.slice("[munjaz:snapshot] ".length)) as Record<
    string,
    unknown
  >;
  assert.deepEqual(Object.keys(payload).sort(), [
    "attemptId",
    "errorClass",
    "errorCode",
    "loadSequence",
    "operation",
    "superseded",
    "trigger",
  ]);
  assert.equal(Object.values(payload).every((value) => value === null || [
    "string",
    "number",
    "boolean",
  ].includes(typeof value)), true);
  assert.doesNotMatch(
    serialized.toLowerCase(),
    /"(?:message|details|hint|cause|rows|user|email|access_token|refresh_token|authorization|cookie|password|secret|service_role)"|must-not-appear/,
  );
});

test("logger emits only the serialized safe diagnostic payload", () => {
  const messages: string[] = [];
  emitSnapshotDiagnostic(
    failureEvent(new SupabaseAdapterError("load-tasks", "generic", {
      code: "42501",
      details: "private",
      hint: "private",
    }), "manual-retry"),
    { error: (message) => messages.push(message) },
  );

  assert.equal(messages.length, 1);
  const payload = JSON.parse(messages[0]!.slice("[munjaz:snapshot] ".length));
  assert.equal(payload.operation, "load-tasks");
  assert.equal(payload.errorCode, "42501");
  assert.equal(payload.trigger, "manual-retry");
  assert.doesNotMatch(messages[0]!, /private/);
});

test("trigger classification covers every current snapshot entry path", () => {
  assert.equal(getInitialSnapshotTrigger("navigate"), "initial");
  assert.equal(getInitialSnapshotTrigger("reload"), "manual-retry");
  assert.match(providerSource, /trigger: "core-background"/);
  assert.match(providerSource, /refreshInBackground\("focus"\)/);
  assert.match(providerSource, /refreshInBackground\("poll"\)/);
  assert.match(providerSource, /refreshSnapshot\(\{ trigger: "mutation" \}\)/);
  assert.match(providerSource, /getInitialSnapshotTrigger\(navigationEntry\?\.type\)/);
});

test("attempt sequence reports superseded loads without cancellation", () => {
  assert.equal(createSnapshotAttemptId(1), "snapshot-1");
  assert.equal(createSnapshotAttemptId(2), "snapshot-2");
  const event = createSnapshotDiagnosticEvent({
    attemptId: createSnapshotAttemptId(2),
    trigger: "poll",
    loadSequence: 2,
    superseded: true,
    error: new Error("hidden"),
  });
  assert.equal(event.superseded, true);
  assert.match(providerSource, /const superseded = sequence !== loadSequence\.current/);
  assert.doesNotMatch(providerSource, /AbortController/);
});

test("snapshot behavior keeps one load attempt and adds no retry", () => {
  const refreshFlow = providerSource.slice(
    providerSource.indexOf("const refreshSnapshot"),
    providerSource.indexOf("const loadDashboardCore"),
  );
  assert.equal(refreshFlow.match(/adapter\.loadSnapshot\(\)/g)?.length, 1);
  assert.match(refreshFlow, /setOperationError\(errorMessage\(error\)\)/);
  assert.doesNotMatch(refreshFlow, /retry|backoff/i);
});

test("all current snapshot operations are named and task activity remains excluded", () => {
  const operations = Object.values(SNAPSHOT_OPERATIONS);
  assert.equal(operations.length, 22);
  assert.equal(new Set(operations).size, operations.length);
  for (const operationKey of Object.keys(SNAPSHOT_OPERATIONS)) {
    assert.match(snapshotSource, new RegExp(`SNAPSHOT_OPERATIONS\\.${operationKey}`));
  }
  assert.equal(snapshotSource.match(/withSnapshotOperation\(/g)?.length, 23);
  assert.doesNotMatch(snapshotSource, /from\("task_activity_events"\)/);
});
