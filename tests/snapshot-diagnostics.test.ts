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
const appShellSource = readFileSync(
  new URL("../src/components/layout/app-shell.tsx", import.meta.url),
  "utf8",
);

function failureEvent(error: unknown, trigger: SnapshotTrigger = "initial") {
  return createSnapshotDiagnosticEvent({
    attemptId: createSnapshotAttemptId(1),
    trigger,
    loadSequence: 1,
    status: "failure",
    superseded: false,
    error,
  });
}

test("فشل Snapshot request الخام يحفظ اسم العملية دون تغيير fail-fast", async () => {
  const rawError = Object.assign(new TypeError("Failed to fetch"), { code: "FETCH_ERROR" });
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
  await assert.rejects(
    Promise.all([Promise.resolve("unchanged"), withSnapshotOperation(
      SNAPSHOT_OPERATIONS.taskMessages,
      Promise.reject(rawError),
    )]),
  );
  assert.match(snapshotSource, /await Promise\.all\(\[/);
  assert.doesNotMatch(snapshotSource, /Promise\.allSettled/);
});

test("SupabaseAdapterError يحافظ على operation وcode في التشخيص", () => {
  const error = new SupabaseAdapterError(
    SNAPSHOT_OPERATIONS.taskMessages,
    "تعذر تنفيذ العملية في قاعدة البيانات.",
    { code: "PGRST000", details: "not logged", hint: "not logged" },
  );
  const event = failureEvent(error);

  assert.equal(event.operation, "load-task-messages");
  assert.equal(event.errorClass, "SupabaseAdapterError");
  assert.equal(event.errorCode, "PGRST000");
  assert.equal(event.errorClassification, "transient");
  assert.equal(error.details, "not logged");
  assert.equal(error.hint, "not logged");
});

test("الحمولة التشخيصية لا تنقل credentials أو rows أو PII", () => {
  const sensitiveError = Object.assign(new Error("safe failure"), {
    operation: SNAPSHOT_OPERATIONS.taskMessages,
    code: "42501",
    access_token: "token-value-must-not-appear",
    refresh_token: "refresh-value-must-not-appear",
    authorization: "bearer-value-must-not-appear",
    password: "password-value-must-not-appear",
    service_role: "service-role-value-must-not-appear",
    secret: "secret-value-must-not-appear",
    rows: [{ email: "person@example.invalid" }],
  });
  const event = failureEvent(sensitiveError);
  const serialized = JSON.stringify(event).toLowerCase();

  for (const forbiddenKey of [
    "access_token",
    "refresh_token",
    "authorization",
    "password",
    "service_role",
    "secret",
    "rows",
  ]) {
    assert.equal(Object.hasOwn(event, forbiddenKey), false);
  }
  for (const forbiddenValue of ["person@example.invalid", "must-not-appear"]) {
    assert.doesNotMatch(serialized, new RegExp(forbiddenValue));
  }
  assert.equal(event.errorClassification, "authorization");
});

test("الـlogger يستقبل metadata الآمنة فقط ويستخدم failure channel", () => {
  const emitted: Array<{ channel: string; message: string }> = [];
  const event = failureEvent(new SupabaseAdapterError("load-goals", "generic", {
    code: "23514",
    cause: { rows: ["private"] },
  }));
  emitSnapshotDiagnostic(event, {
    debug: (message) => emitted.push({ channel: "debug", message }),
    error: (message) => emitted.push({ channel: "error", message }),
  });

  assert.equal(emitted.length, 1);
  assert.equal(emitted[0]?.channel, "error");
  assert.match(emitted[0]?.message ?? "", /^\[munjaz:snapshot\] \{/);

  const payload = JSON.parse(
    (emitted[0]?.message ?? "").slice("[munjaz:snapshot] ".length),
  ) as Record<string, unknown>;
  assert.deepEqual(Object.keys(payload).sort(), [
    "attemptId",
    "errorClass",
    "errorCode",
    "loadSequence",
    "operation",
    "superseded",
    "trigger",
  ]);
  assert.equal(payload.operation, "load-goals");
  assert.equal(payload.errorCode, "23514");
  assert.equal(payload.trigger, "initial");
  assert.equal(Object.values(payload).every((value) => value === null || [
    "string",
    "number",
    "boolean",
  ].includes(typeof value)), true);
});

test("السطر التشخيصي JSON مسطح ولا يطبع Error object أو حقولًا حساسة", () => {
  const rawError = Object.assign(new Error("must-not-appear"), {
    operation: SNAPSHOT_OPERATIONS.taskMessages,
    code: "FETCH_ERROR",
    access_token: "must-not-appear",
    refresh_token: "must-not-appear",
    authorization: "must-not-appear",
    cookie: "must-not-appear",
    password: "must-not-appear",
    service_role: "must-not-appear",
    secret: "must-not-appear",
    email: "must-not-appear@example.invalid",
    user_id: "must-not-appear",
    details: "must-not-appear",
    hint: "must-not-appear",
    cause: { rows: ["must-not-appear"] },
  });
  const event = failureEvent(rawError, "focus");
  const serialized = serializeSnapshotDiagnostic(event);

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
  assert.equal(payload.operation, "load-task-messages");
  assert.equal(payload.errorCode, "FETCH_ERROR");
  assert.equal(payload.trigger, "focus");
  assert.doesNotMatch(serialized.toLowerCase(), /access_token|refresh_token|authorization|cookie|password|service_role|secret|email|user_id|details|hint|cause|must-not-appear/);
});

test("trigger classification تغطي initial وmanual retry وfocus وpoll وmutation", () => {
  assert.equal(getInitialSnapshotTrigger("navigate"), "initial");
  assert.equal(getInitialSnapshotTrigger("reload"), "manual-retry");
  assert.match(providerSource, /refreshInBackground\("focus"\)/);
  assert.match(providerSource, /refreshInBackground\("poll"\)/);
  assert.match(providerSource, /refreshSnapshot\(\{ trigger: "mutation" \}\)/);
  assert.match(providerSource, /getInitialSnapshotTrigger\(navigationEntry\?\.type\)/);
});

test("attempt sequence يزيد ويكشف superseded دون إضافة cancellation", () => {
  assert.equal(createSnapshotAttemptId(1), "snapshot-1");
  assert.equal(createSnapshotAttemptId(2), "snapshot-2");
  const event = createSnapshotDiagnosticEvent({
    attemptId: createSnapshotAttemptId(2),
    trigger: "poll",
    loadSequence: 2,
    status: "success",
    superseded: true,
  });
  assert.equal(event.superseded, true);
  assert.match(providerSource, /const superseded = sequence !== loadSequence\.current/);
  assert.doesNotMatch(providerSource, /AbortController/);
});

test("الخطأ العام للمستخدم وسلوك عدم Retry يبقيان كما هما", () => {
  const refreshFlow = providerSource.slice(
    providerSource.indexOf("const refreshSnapshot"),
    providerSource.indexOf("useEffect(() =>", providerSource.indexOf("const refreshSnapshot")),
  );
  assert.match(refreshFlow, /const next = await adapter\.loadSnapshot\(\)/);
  assert.equal(refreshFlow.match(/adapter\.loadSnapshot\(\)/g)?.length, 1);
  assert.match(refreshFlow, /setOperationError\(errorMessage\(error\)\)/);
  assert.doesNotMatch(refreshFlow, /retry|backoff/i);
  assert.match(appShellSource, /تعذر تحميل بيانات مساحة العمل/);
  assert.doesNotMatch(appShellSource, /errorClass|errorCode|loadSequence/);
});

test("loadedUserId ما زال يُعيّن بعد الفشل كتوثيق للسلوك الحالي", () => {
  const failureFlow = providerSource.slice(
    providerSource.indexOf("} catch (error) {", providerSource.indexOf("const refreshSnapshot")),
    providerSource.indexOf("} finally {", providerSource.indexOf("const refreshSnapshot")),
  );
  assert.match(failureFlow, /setLoadedUserId\(auth\.user\?\.id \?\? null\)/);
});

test("كل عمليات Full Snapshot مسماة ومغلفة دون تغيير مجموعة الاستعلامات", () => {
  const operations = Object.values(SNAPSHOT_OPERATIONS);
  assert.equal(operations.length, 23);
  assert.equal(new Set(operations).size, operations.length);
  for (const operationKey of Object.keys(SNAPSHOT_OPERATIONS)) {
    assert.match(snapshotSource, new RegExp(`SNAPSHOT_OPERATIONS\\.${operationKey}`));
  }
  // HR has two role-dependent source branches, but only one executes per attempt.
  assert.equal((snapshotSource.match(/withSnapshotOperation\(/g)?.length ?? 0), 24);
});
