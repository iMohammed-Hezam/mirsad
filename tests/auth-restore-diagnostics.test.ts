import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  AUTH_RESTORE_DIAGNOSTIC_CHANNEL,
  AUTH_RESTORE_DIAGNOSTIC_KEYS,
  classifyAuthRestoreError,
  createAuthRestoreAttemptId,
  emitAuthRestoreDiagnostic,
  getAuthRestoreEventName,
  getAuthRestoreRouteCategory,
  sanitizeAuthRestoreDiagnostic,
  type AuthRestoreDiagnosticPayload,
} from "@/lib/auth-restore-diagnostics";

const authSource = readFileSync(
  new URL("../src/data/supabase/auth.ts", import.meta.url),
  "utf8",
);
const appShellSource = readFileSync(
  new URL("../src/components/layout/app-shell.tsx", import.meta.url),
  "utf8",
);
const restorationTestSource = readFileSync(
  new URL("./session-restore-workspace-screen.test.ts", import.meta.url),
  "utf8",
);

const forbiddenDiagnosticFields = [
  "access_token",
  "refresh_token",
  "authorization",
  "cookie",
  "password",
  "email",
  "user_id",
  "profile_id",
  "membership",
  "service_role",
  "secret",
  "jwt",
];

test("diagnostic payload keeps only primitive allowlisted keys", () => {
  const payload = sanitizeAuthRestoreDiagnostic({
    attemptId: "auth-restore-test-1",
    event: "get-session-success",
    sessionPresent: true,
    profileValidation: "pending",
    errorClass: "none",
    errorCategory: "none",
    loadingState: "loading",
    sequence: 1,
    superseded: false,
    unexpected: "discard-me",
    error: new Error("discard-me"),
  });

  assert.deepEqual(Object.keys(payload), [
    "attemptId",
    "event",
    "sessionPresent",
    "profileValidation",
    "errorClass",
    "errorCategory",
    "loadingState",
    "sequence",
    "superseded",
  ]);
  assert.ok(Object.keys(payload).every((key) =>
    AUTH_RESTORE_DIAGNOSTIC_KEYS.includes(key as (typeof AUTH_RESTORE_DIAGNOSTIC_KEYS)[number]),
  ));
  assert.ok(Object.values(payload).every((value) =>
    ["string", "number", "boolean"].includes(typeof value),
  ));
});

test("diagnostic sanitizer drops credentials, identifiers, raw errors, and arbitrary values", () => {
  const input: Record<string, unknown> = {
    attemptId: "auth-restore-test-2",
    event: "profile-validation-error",
    profileValidation: "error",
    errorClass: "postgrest",
    errorCategory: "timeout",
    loadingState: "settled",
    access_token: "dummy-access-value",
    refresh_token: "dummy-refresh-value",
    authorization: "dummy-auth-value",
    cookie: "dummy-cookie-value",
    password: "dummy-password-value",
    email: "person@example.invalid",
    user_id: "dummy-user-value",
    profile_id: "dummy-profile-value",
    membership: ["dummy-membership-value"],
    service_role: "dummy-service-value",
    secret: "dummy-secret-value",
    jwt: "dummy-jwt-value",
    rawError: new Error("dummy-error-value"),
  };
  const serialized = JSON.stringify(sanitizeAuthRestoreDiagnostic(input)).toLowerCase();

  for (const forbidden of forbiddenDiagnosticFields) {
    assert.doesNotMatch(serialized, new RegExp(forbidden, "i"));
  }
  assert.doesNotMatch(serialized, /dummy-|example\.invalid|rawerror/i);
});

test("diagnostic emitter is staging-only and emits a sanitized payload", () => {
  const previousEnvironment = process.env.NEXT_PUBLIC_APP_ENV;
  const calls: Array<{ channel: string; payload: AuthRestoreDiagnosticPayload }> = [];
  const sink = (channel: string, payload: AuthRestoreDiagnosticPayload) => {
    calls.push({ channel, payload });
  };

  try {
    process.env.NEXT_PUBLIC_APP_ENV = "production";
    emitAuthRestoreDiagnostic({
      attemptId: "auth-restore-test-3",
      event: "get-session-error",
      error: new Error("not-emitted"),
    }, sink);
    assert.equal(calls.length, 0);

    process.env.NEXT_PUBLIC_APP_ENV = "staging";
    emitAuthRestoreDiagnostic({
      attemptId: "auth-restore-test-4",
      event: "get-session-error",
      sessionPresent: false,
      errorClass: "auth-api",
      errorCategory: "network",
      error: new Error("discarded"),
    }, sink);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].channel, AUTH_RESTORE_DIAGNOSTIC_CHANNEL);
    assert.equal("error" in calls[0].payload, false);
  } finally {
    if (previousEnvironment === undefined) delete process.env.NEXT_PUBLIC_APP_ENV;
    else process.env.NEXT_PUBLIC_APP_ENV = previousEnvironment;
  }
});

test("attempt and route metadata never contain task or user identifiers", () => {
  assert.match(createAuthRestoreAttemptId(), /^auth-restore-[a-z0-9-]+$/);
  assert.equal(getAuthRestoreRouteCategory("/department"), "landing");
  assert.equal(getAuthRestoreRouteCategory("/tasks/task-sensitive-value"), "direct-task");
  assert.equal(getAuthRestoreRouteCategory("/tasks/task-sensitive-value/edit"), "legacy");
  assert.equal(getAuthRestoreRouteCategory("/unknown/value"), "other");
});

test("auth event names are reduced to a fixed safe vocabulary", () => {
  assert.equal(getAuthRestoreEventName("INITIAL_SESSION"), "initial-session-event");
  assert.equal(getAuthRestoreEventName("SIGNED_IN"), "signed-in-event");
  assert.equal(getAuthRestoreEventName("TOKEN_REFRESHED"), "token-refreshed-event");
  assert.equal(getAuthRestoreEventName("UNEXPECTED_VALUE"), "auth-state-event");
});

test("error classification emits categories only and never the raw error", () => {
  assert.deepEqual(
    classifyAuthRestoreError({ name: "PostgrestError", code: "57014", details: "hidden" }),
    { errorClass: "postgrest", errorCategory: "timeout" },
  );
  assert.deepEqual(
    classifyAuthRestoreError({ name: "AuthApiError", status: 403, message: "hidden" }),
    { errorClass: "auth-api", errorCategory: "authorization" },
  );
  assert.deepEqual(
    classifyAuthRestoreError(new TypeError("hidden")),
    { errorClass: "unknown", errorCategory: "network" },
  );
});

test("getSession success and error paths emit diagnostics without changing applySession", () => {
  assert.match(authSource, /event: "get-session-start"/);
  assert.match(authSource, /event: "get-session-error"/);
  assert.match(authSource, /event: data\.session \? "get-session-success" : "get-session-empty"/);
  assert.match(authSource, /void applySession\(data\.session, \{ attemptId: getSessionAttemptId \}\)/);
});

test("profile and membership validation report success or classified failure", () => {
  assert.match(authSource, /event: "profile-validation-success"/);
  assert.match(authSource, /event: "profile-validation-error"/);
  assert.match(authSource, /event: "memberships-validation-success"/);
  assert.match(authSource, /event: "memberships-validation-error"/);
  assert.match(authSource, /classifyAuthRestoreError\(membershipsResult\.error\)/);
});

test("local signout diagnostic precedes the unchanged local signout behavior", () => {
  const applySessionFlow = authSource.slice(authSource.indexOf("const applySession"));
  const diagnosticIndex = applySessionFlow.indexOf('event: "local-signout-triggered"');
  const signoutIndex = applySessionFlow.indexOf('client.auth.signOut({ scope: "local" })');

  assert.ok(diagnosticIndex >= 0);
  assert.ok(signoutIndex > diagnosticIndex);
  assert.match(applySessionFlow, /if \(sequence !== loadSequence\.current\)/);
  assert.match(applySessionFlow, /setState\(\{[\s\S]*session: null,[\s\S]*user: null/);
});

test("AppShell records a categorized login redirect without changing its guard", () => {
  const guard = appShellSource.slice(
    appShellSource.indexOf("useEffect(() =>", appShellSource.indexOf("export function AppShell")),
    appShellSource.indexOf("const contentGate"),
  );

  assert.match(guard, /if \(initialLoading\) return/);
  assert.match(guard, /if \(!isAuthenticated \|\| !currentUser\)/);
  assert.match(guard, /event: "login-redirect-triggered"/);
  assert.match(guard, /routeCategory: getAuthRestoreRouteCategory\(pathname\)/);
  assert.match(guard, /router\.replace\("\/login"\)/);
});

test("direct route restoration characterization remains present", () => {
  assert.match(restorationTestSource, /direct \/tasks\/:id keeps pathname-driven readiness/);
  assert.match(restorationTestSource, /assert\.equal\(gate\.source, "full-snapshot"\)/);
  assert.match(restorationTestSource, /assert\.equal\(restoration\(gate\), "restoring-workspace"\)/);
});
