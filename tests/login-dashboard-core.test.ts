import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  getDashboardContentGate,
  isDashboardCoreLandingRoute,
  type DashboardCoreState,
} from "@/data/providers/dashboard-core-state";
import type { User, UserRole } from "@/types";

const providerSource = readFileSync(
  new URL("../src/data/providers/supabase-data-provider.tsx", import.meta.url),
  "utf8",
);
const appShellSource = readFileSync(
  new URL("../src/components/layout/app-shell.tsx", import.meta.url),
  "utf8",
);
const snapshotSource = readFileSync(
  new URL("../src/data/supabase/snapshot.ts", import.meta.url),
  "utf8",
);

function user(role: UserRole, id = `user-${role}`): User {
  return {
    id,
    fullName: role,
    email: `${role}@example.invalid`,
    username: role,
    role,
    departmentId: role === "department_supervisor" ? "department-1" : null,
    departmentIds: role === "department_supervisor" ? ["department-1"] : [],
    taskTimerEnabled: false,
    isActive: true,
    lastLoginAt: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    supportAccessActive: false,
  };
}

function coreState(
  overrides: Partial<DashboardCoreState> = {},
): DashboardCoreState {
  return {
    enabled: true,
    status: "pending",
    userId: "user-admin",
    role: "admin",
    error: null,
    retry: () => undefined,
    ...overrides,
  };
}

test("P3A landing route gate is role-aware and exact", () => {
  assert.equal(isDashboardCoreLandingRoute(user("admin"), "/admin/users"), true);
  assert.equal(isDashboardCoreLandingRoute(user("hr"), "/hr"), true);
  assert.equal(isDashboardCoreLandingRoute(user("super_admin"), "/platform"), true);

  assert.equal(isDashboardCoreLandingRoute(user("admin"), "/admin/settings"), false);
  assert.equal(isDashboardCoreLandingRoute(user("hr"), "/profile"), false);
  assert.equal(isDashboardCoreLandingRoute(user("super_admin"), "/admin/users"), false);
  assert.equal(isDashboardCoreLandingRoute(user("management"), "/dashboard"), false);
  assert.equal(isDashboardCoreLandingRoute(user("department_supervisor"), "/department"), false);
  assert.equal(isDashboardCoreLandingRoute(user("employee"), "/employee"), false);
});

test("P3A core gate represents pending, ready, error and retry locally", () => {
  const currentUser = user("admin");
  const pending = getDashboardContentGate({
    currentUser,
    pathname: "/admin/users",
    dashboardCore: coreState(),
    fullSnapshotReady: false,
    fullSnapshotError: null,
  });
  const ready = getDashboardContentGate({
    currentUser,
    pathname: "/admin/users",
    dashboardCore: coreState({ status: "ready" }),
    fullSnapshotReady: false,
    fullSnapshotError: null,
  });
  const failed = getDashboardContentGate({
    currentUser,
    pathname: "/admin/users",
    dashboardCore: coreState({ status: "error", error: "core failed" }),
    fullSnapshotReady: false,
    fullSnapshotError: "snapshot failed",
  });

  assert.deepEqual(pending, {
    source: "dashboard-core",
    status: "pending",
    error: null,
  });
  assert.deepEqual(ready, {
    source: "dashboard-core",
    status: "ready",
    error: null,
  });
  assert.deepEqual(failed, {
    source: "dashboard-core",
    status: "error",
    error: "core failed",
  });
  assert.match(appShellSource, /dashboardCoreState\.retry\(\)/);
  assert.match(appShellSource, /تعذر تحميل بيانات لوحة البداية/);
});

test("P3A keeps a ready landing dashboard visible across background snapshot state", () => {
  const currentUser = user("admin");
  const dashboardCore = coreState({ status: "ready" });

  const whilePending = getDashboardContentGate({
    currentUser,
    pathname: "/admin/users",
    dashboardCore,
    fullSnapshotReady: false,
    fullSnapshotError: null,
  });
  const afterFailure = getDashboardContentGate({
    currentUser,
    pathname: "/admin/users",
    dashboardCore,
    fullSnapshotReady: false,
    fullSnapshotError: "snapshot failed",
  });
  const afterHydration = getDashboardContentGate({
    currentUser,
    pathname: "/admin/users",
    dashboardCore,
    fullSnapshotReady: true,
    fullSnapshotError: null,
  });

  assert.equal(whilePending.status, "ready");
  assert.equal(afterFailure.status, "ready");
  assert.equal(afterHydration.status, "ready");
  assert.equal(afterHydration.source, "dashboard-core");
  assert.match(providerSource, /currentSnapshot \?\? createCoreCompatibleStore/);
  assert.match(providerSource, /refreshSnapshot\(\{ background: true, recordError: true \}\)/);
});

test("P3A legacy routes and unsupported roles retain the Full Snapshot gate", () => {
  const adminLegacy = getDashboardContentGate({
    currentUser: user("admin"),
    pathname: "/admin/settings",
    dashboardCore: coreState({ status: "ready" }),
    fullSnapshotReady: false,
    fullSnapshotError: null,
  });
  const supervisorLanding = getDashboardContentGate({
    currentUser: user("department_supervisor"),
    pathname: "/department",
    dashboardCore: coreState({ enabled: false, userId: null, role: null }),
    fullSnapshotReady: false,
    fullSnapshotError: "snapshot failed",
  });

  assert.deepEqual(adminLegacy, {
    source: "full-snapshot",
    status: "pending",
    error: null,
  });
  assert.deepEqual(supervisorLanding, {
    source: "full-snapshot",
    status: "error",
    error: "snapshot failed",
  });
  assert.match(providerSource, /if \(isDashboardCoreRole\(authUser\.role\)\) return/);
});

test("P3A rejects previous-user core state before rendering data", () => {
  const nextAdmin = user("admin", "admin-b");
  const previousAdminCore = coreState({
    status: "ready",
    userId: "admin-a",
  });
  const previousSuperCore = coreState({
    status: "ready",
    userId: "super-a",
    role: "super_admin",
  });

  assert.equal(
    getDashboardContentGate({
      currentUser: nextAdmin,
      pathname: "/admin/users",
      dashboardCore: previousAdminCore,
      fullSnapshotReady: false,
      fullSnapshotError: null,
    }).status,
    "pending",
  );
  assert.equal(
    getDashboardContentGate({
      currentUser: user("hr", "hr-b"),
      pathname: "/hr",
      dashboardCore: previousSuperCore,
      fullSnapshotReady: false,
      fullSnapshotError: null,
    }).status,
    "pending",
  );
  assert.match(providerSource, /dashboardCore\?\.currentUser\.id === auth\.user\.id/);
  assert.match(providerSource, /dashboardCoreSequence\.current \+= 1/);
  assert.match(providerSource, /setDashboardCore\(null\)/);
});

test("P3A does not present fake landing data or premature notifications", () => {
  assert.match(appShellSource, /contentGate\.status === "ready" \? children/);
  assert.match(appShellSource, /جارٍ تحميل بيانات لوحة البداية/);
  assert.match(appShellSource, /disabled=\{!fullSnapshotReady\}/);
  assert.match(appShellSource, /if \(!fullSnapshotReady\) return/);
});

test("P3A preserves the existing Full Snapshot contract and operation set", () => {
  assert.match(providerSource, /isHydrated: loadingState\.fullSnapshotReady/);
  assert.match(providerSource, /const next = await adapter\.loadSnapshot\(\)/);
  assert.match(snapshotSource, /client\.from\("tasks"\)\.select\("\*"\)/);
  assert.match(snapshotSource, /client\.from\("notifications"\)\.select\("\*"\)/);
  assert.match(snapshotSource, /client\.from\("support_access_sessions"\)/);
});

test("P3A does not restart Core loading for same-user token refresh objects", () => {
  assert.match(
    providerSource,
    /\}, \[authUserId, authUserRole, loadDashboardCore\]\);/,
  );
  assert.match(
    providerSource,
    /\}, \[authUserId, authUserRole, refreshSnapshot\]\);/,
  );
  assert.doesNotMatch(providerSource, /\}, \[auth\.user, loadDashboardCore\]\);/);
});
