import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  getDashboardContentGate,
  type DashboardContentGate,
  type DashboardCoreState,
} from "@/data/providers/dashboard-core-state";
import {
  getWorkspaceRestorationPhase,
} from "@/features/auth/workspace-restoration";
import type { User, UserRole } from "@/types";

const appShellSource = readFileSync(
  new URL("../src/components/layout/app-shell.tsx", import.meta.url),
  "utf8",
);
const loginSource = readFileSync(
  new URL("../src/features/auth/login-page.tsx", import.meta.url),
  "utf8",
);
const restorationSource = readFileSync(
  new URL("../src/features/auth/workspace-restoration.tsx", import.meta.url),
  "utf8",
);

const pendingCore: DashboardContentGate = {
  source: "dashboard-core",
  status: "pending",
  error: null,
};
const readyCore: DashboardContentGate = {
  source: "dashboard-core",
  status: "ready",
  error: null,
};
const pendingSnapshot: DashboardContentGate = {
  source: "full-snapshot",
  status: "pending",
  error: null,
};
const readySnapshot: DashboardContentGate = {
  source: "full-snapshot",
  status: "ready",
  error: null,
};

function user(role: UserRole): User {
  return {
    id: `user-${role}`,
    fullName: role,
    email: `${role}@example.invalid`,
    username: role,
    role,
    departmentId: ["department_supervisor", "employee"].includes(role)
      ? "department-1"
      : null,
    departmentIds: ["department_supervisor", "employee"].includes(role)
      ? ["department-1"]
      : [],
    taskTimerEnabled: false,
    isActive: true,
    lastLoginAt: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    supportAccessActive: false,
  };
}

function core(currentUser: User, status: DashboardCoreState["status"]): DashboardCoreState {
  return {
    enabled: true,
    status,
    userId: currentUser.id,
    role: currentUser.role,
    error: status === "error" ? "core failed" : null,
    retry: () => undefined,
  };
}

function restoration(
  contentGate: DashboardContentGate | null,
  overrides: Partial<Parameters<typeof getWorkspaceRestorationPhase>[0]> = {},
) {
  return getWorkspaceRestorationPhase({
    active: true,
    authLoading: false,
    isAuthenticated: true,
    currentUserId: "user-a",
    contentGate,
    ...overrides,
  });
}

test("fresh login keeps its preparation screen and does not activate restoration", () => {
  assert.equal(restoration(readyCore, { active: false }), "ready");
  assert.match(loginSource, /جاري تجهيز مساحة العمل/);
  assert.doesNotMatch(loginSource, /جاري استعادة مساحة العمل/);
  assert.match(appShellSource, /useState\(initialLoading\)/);
});

test("session restore distinguishes session validation from route data readiness", () => {
  assert.equal(
    restoration(null, { authLoading: true, isAuthenticated: false, currentUserId: null }),
    "restoring-session",
  );
  assert.equal(restoration(pendingCore), "restoring-workspace");
  assert.equal(restoration(readyCore), "ready");
  assert.match(restorationSource, /جاري استعادة مساحة العمل/);
  assert.match(restorationSource, /نعيد تحميل بيانات حسابك والصفحة الحالية/);
});

test("landing dashboards wait for Dashboard Core only", () => {
  assert.equal(restoration(pendingCore), "restoring-workspace");
  assert.equal(restoration(readyCore), "ready");
  assert.equal(restoration(readyCore), "ready");
  assert.doesNotMatch(restorationSource, /notificationReady|notificationLoadStatus|fullSnapshotReady/);
});

test("refresh /department preserves the route and uses Supervisor Core", () => {
  const currentUser = user("department_supervisor");
  const gate = getDashboardContentGate({
    currentUser,
    pathname: "/department",
    dashboardCore: core(currentUser, "pending"),
    fullSnapshotReady: false,
    fullSnapshotError: null,
  });
  assert.equal(gate.source, "dashboard-core");
  assert.equal(restoration(gate), "restoring-workspace");
});

test("refresh /dashboard preserves the route and uses Management Core", () => {
  const currentUser = user("management");
  const gate = getDashboardContentGate({
    currentUser,
    pathname: "/dashboard",
    dashboardCore: core(currentUser, "ready"),
    fullSnapshotReady: false,
    fullSnapshotError: null,
  });
  assert.equal(gate.source, "dashboard-core");
  assert.equal(restoration(gate), "ready");
});

test("refresh /employee preserves the route and uses Employee Core", () => {
  const currentUser = user("employee");
  const gate = getDashboardContentGate({
    currentUser,
    pathname: "/employee",
    dashboardCore: core(currentUser, "ready"),
    fullSnapshotReady: false,
    fullSnapshotError: null,
  });
  assert.equal(gate.source, "dashboard-core");
  assert.equal(restoration(gate), "ready");
});

test("pending notifications do not participate in restoration readiness", () => {
  assert.equal(restoration(readyCore), "ready");
  assert.doesNotMatch(restorationSource, /notificationReady|notificationLoadStatus/);
});

test("a pending Full Snapshot does not block a ready landing Core", () => {
  const currentUser = user("management");
  const gate = getDashboardContentGate({
    currentUser,
    pathname: "/dashboard",
    dashboardCore: core(currentUser, "ready"),
    fullSnapshotReady: false,
    fullSnapshotError: null,
  });
  assert.deepEqual(gate, { source: "dashboard-core", status: "ready", error: null });
  assert.equal(restoration(gate), "ready");
});

test("direct and legacy routes wait for their existing Full Snapshot gate", () => {
  assert.equal(restoration(pendingSnapshot), "restoring-workspace");
  assert.equal(restoration(readySnapshot), "ready");
  assert.match(appShellSource, /getDashboardContentGate\(\{/);
  assert.match(appShellSource, /pathname,/);
});

test("direct /tasks/:id uses targeted dashboard-core readiness instead of Full Snapshot", () => {
  const currentUser = user("department_supervisor");
  const gate = getDashboardContentGate({
    currentUser,
    pathname: "/tasks/task-1",
    dashboardCore: core(currentUser, "ready"),
    fullSnapshotReady: false,
    fullSnapshotError: null,
  });
  assert.equal(gate.source, "dashboard-core");
  assert.equal(restoration(gate), "ready");
  assert.match(appShellSource, /currentUser,[\s\S]{0,80}pathname,/);
});

test("targeted lists and detail routes retain Dashboard Core restore readiness", () => {
  const currentUser = user("department_supervisor");
  const dashboardCore = core(currentUser, "ready");

  for (const pathname of [
    "/tasks",
    "/tasks/task-1",
    "/goals/goal-1",
  ]) {
    const gate = getDashboardContentGate({
      currentUser,
      pathname,
      dashboardCore,
      fullSnapshotReady: false,
      fullSnapshotError: "legacy snapshot failed",
    });
    assert.deepEqual(
      gate,
      { source: "dashboard-core", status: "ready", error: null },
      pathname,
    );
    assert.equal(restoration(gate), "ready", pathname);
  }
});

test("only verified supervisor form visits can mount independently of workspace readiness", () => {
  const supervisor = user("department_supervisor");
  for (const pathname of ["/tasks/new", "/tasks/task-1/edit"]) {
    const gate = (currentUser: User, state: DashboardCoreState) => getDashboardContentGate({
      currentUser, pathname, dashboardCore: state, fullSnapshotReady: false, fullSnapshotError: null,
    });
    const pending = core(supervisor, "pending");
    assert.equal(gate(supervisor, pending).status, "pending");
    const verified = { ...pending, supervisorFormScope: "verified-visit" };
    assert.deepEqual(gate(supervisor, verified), { source: "supervisor-form", status: "ready", error: null });
    assert.equal(gate({ ...supervisor, departmentIds: [] }, verified).status, "error");
    assert.equal(gate(user("employee"), pending).source, "dashboard-core");
    assert.equal(gate(supervisor, { ...pending, enabled: false }).source, "full-snapshot");
  }
});

test("unmigrated Goal routes remain gated by the legacy Full Snapshot", () => {
  const currentUser = user("department_supervisor");
  const dashboardCore = core(currentUser, "ready");

  for (const pathname of [
    "/goals",
    "/goals/new",
    "/goals/goal-1/edit",
    "/goal-approvals",
    "/dashboard",
  ]) {
    const gate = getDashboardContentGate({
      currentUser,
      pathname,
      dashboardCore,
      fullSnapshotReady: false,
      fullSnapshotError: null,
    });
    assert.deepEqual(
      gate,
      { source: "full-snapshot", status: "pending", error: null },
      pathname,
    );
    assert.equal(restoration(gate), "restoring-workspace", pathname);
  }
});

test("restoration replaces local loading until the current route is ready", () => {
  const restorationReturn = appShellSource.indexOf('if (restorationPhase !== "ready"');
  const shellReturn = appShellSource.indexOf('return (\n    <div className="min-h-screen');
  assert.ok(restorationReturn >= 0);
  assert.ok(shellReturn > restorationReturn);
  assert.match(appShellSource, /restorationPhase === "ready"[\s\S]*setSessionRestoreActive\(false\)/);
  assert.match(appShellSource, /جارٍ تحميل لوحة القسم/);
});

test("restore errors keep the session and offer route-aware retry", () => {
  assert.equal(
    restoration({ source: "dashboard-core", status: "error", error: "core failed" }),
    "restore-error",
  );
  assert.equal(
    restoration({ source: "full-snapshot", status: "error", error: "snapshot failed" }),
    "restore-error",
  );
  assert.match(restorationSource, /تعذر استعادة مساحة العمل/);
  assert.match(appShellSource, /contentGate\?\.source === "dashboard-core"/);
  assert.match(appShellSource, /dashboardCoreState\.retry\(\)/);
  assert.match(appShellSource, /window\.location\.reload\(\)/);
  assert.doesNotMatch(restorationSource, /logout|signOut/);
});

test("expired sessions keep the established login redirect without an auth loop", () => {
  assert.equal(
    restoration(null, { isAuthenticated: false, currentUserId: null }),
    "restoring-session",
  );
  assert.match(appShellSource, /sessionAccess.status === "unauthenticated"[^{}]+\{\s*redirect = "\/login"/);
  assert.match(appShellSource, /if \(redirect\) router.replace\(redirect\)/);
  assert.doesNotMatch(restorationSource, /router|\/login/);
});

test("session failure has one protected-route login redirect and no restoration redirect", () => {
  assert.match(appShellSource, /failed=\{sessionAccess.status === "error"/);
  assert.match(appShellSource, /sessionAccess.retry/);
  assert.equal(appShellSource.match(/redirect = "\/login"/g)?.length, 1);
  assert.doesNotMatch(restorationSource, /useRouter|router\.replace|router\.push/);
});

test("current-user gates preserve logout and user-switch isolation", () => {
  assert.equal(restoration(null, { currentUserId: null }), "restoring-session");
  assert.match(appShellSource, /currentUserId: currentUser\?\.id \?\? null/);
  assert.match(appShellSource, /await logout\(\)/);
});

test("restoration is accessible and has no fake timing or progress", () => {
  assert.match(restorationSource, /role="status"/);
  assert.match(restorationSource, /aria-live="polite"/);
  assert.match(restorationSource, /animate-spin/);
  assert.doesNotMatch(restorationSource, /setTimeout|setInterval|countdown|progress bar|\d+%/i);
  assert.doesNotMatch(restorationSource, /fake|percentage|نسبة الاستعادة|ثانية متبقية/);
});
