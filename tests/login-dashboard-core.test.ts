import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  getDashboardContentGate,
  getWorkspaceRestorationContentGate,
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
    operationalStatus: "idle",
    operationalError: null,
    retry: () => undefined,
    retryOperational: () => undefined,
    ...overrides,
  };
}

test("Dashboard core landing route gate is role-aware and exact", () => {
  assert.equal(isDashboardCoreLandingRoute(user("admin"), "/admin/users"), true);
  assert.equal(isDashboardCoreLandingRoute(user("hr"), "/hr"), true);
  assert.equal(isDashboardCoreLandingRoute(user("super_admin"), "/platform"), true);

  assert.equal(isDashboardCoreLandingRoute(user("admin"), "/admin/settings"), false);
  assert.equal(isDashboardCoreLandingRoute(user("hr"), "/profile"), false);
  assert.equal(isDashboardCoreLandingRoute(user("super_admin"), "/admin/users"), false);
  assert.equal(isDashboardCoreLandingRoute(user("management"), "/dashboard"), true);
  assert.equal(isDashboardCoreLandingRoute(user("department_supervisor"), "/department"), true);
  assert.equal(isDashboardCoreLandingRoute(user("employee"), "/employee"), true);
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
  assert.match(providerSource, /const source: DataStore = currentSnapshot/);
  assert.match(providerSource, /: createCoreCompatibleStore\(/);
  assert.match(providerSource, /recordError:\s*true,[\s\S]*?trigger:\s*"initial"/);
});

test("P3A legacy routes retain Full Snapshot while /tasks uses its targeted core gate", () => {
  const adminLegacy = getDashboardContentGate({
    currentUser: user("admin"),
    pathname: "/admin/settings",
    dashboardCore: coreState({ status: "ready" }),
    fullSnapshotReady: false,
    fullSnapshotError: null,
  });
  const supervisorLegacy = getDashboardContentGate({
    currentUser: user("department_supervisor"),
    pathname: "/tasks",
    dashboardCore: coreState({
      status: "ready",
      userId: "user-department_supervisor",
      role: "department_supervisor",
    }),
    fullSnapshotReady: false,
    fullSnapshotError: "snapshot failed",
  });

  assert.deepEqual(adminLegacy, {
    source: "full-snapshot",
    status: "pending",
    error: null,
  });
  assert.deepEqual(supervisorLegacy, {
    source: "supervisor-bootstrap",
    status: "ready",
    error: null,
  });
  assert.match(
    providerSource,
    /isDashboardCoreRole\(authUser\.role\) \|\|[\s\S]*?!shouldRunLegacySnapshot\(pathname, "initial"\)/,
  );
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

test("P3A does not present fake landing data and delegates notification readiness", () => {
  assert.match(appShellSource, /contentGate\.status === "ready" \? children/);
  assert.match(appShellSource, /جارٍ تحميل بيانات لوحة البداية/);
  assert.match(appShellSource, /disabled=\{notificationPending\}/);
  assert.match(appShellSource, /if \(!notificationReady\) return/);
  assert.doesNotMatch(appShellSource, /disabled=\{!fullSnapshotReady\}/);
});

test("P3A preserves the workspace Snapshot contract while notifications load independently", () => {
  assert.match(providerSource, /isHydrated: loadingState\.fullSnapshotReady/);
  assert.match(providerSource, /const next = await adapter\.loadSnapshot\(\)/);
  assert.match(snapshotSource, /client\.from\("tasks"\)\.select\("\*"\)/);
  assert.doesNotMatch(snapshotSource, /client\.from\("notifications"\)/);
  assert.match(snapshotSource, /notifications: \[\]/);
  assert.match(snapshotSource, /client\.from\("support_access_sessions"\)/);
});

test("P3A does not restart Core loading for same-user token refresh objects", () => {
  assert.match(
    providerSource,
    /\}, \[authUserId, authUserRole, loadDashboardCore\]\);/,
  );
  assert.match(
    providerSource,
    /\}, \[authUserId, authUserRole, pathname, refreshSnapshot\]\);/,
  );
  assert.doesNotMatch(providerSource, /\}, \[auth\.user, loadDashboardCore\]\);/);
});

test("P3B operational landings render from ready core before Full Snapshot", () => {
  const cases = [
    ["management", "/dashboard"],
    ["employee", "/employee"],
  ] as const;

  for (const [role, pathname] of cases) {
    const currentUser = user(role);
    const ready = getDashboardContentGate({
      currentUser,
      pathname,
      dashboardCore: coreState({
        status: "ready",
        userId: currentUser.id,
        role,
      }),
      fullSnapshotReady: false,
      fullSnapshotError: "background snapshot failed",
    });
    const pending = getDashboardContentGate({
      currentUser,
      pathname,
      dashboardCore: coreState({
        status: "pending",
        userId: currentUser.id,
        role,
      }),
      fullSnapshotReady: false,
      fullSnapshotError: null,
    });
    const failed = getDashboardContentGate({
      currentUser,
      pathname,
      dashboardCore: coreState({
        status: "error",
        userId: currentUser.id,
        role,
        error: "core failed",
      }),
      fullSnapshotReady: false,
      fullSnapshotError: null,
    });
    assert.deepEqual(ready, {
      source: "dashboard-core",
      status: "ready",
      error: null,
    });
    assert.equal(pending.status, "pending");
    assert.deepEqual(failed, {
      source: "dashboard-core",
      status: "error",
      error: "core failed",
    });
  }
});

test("P2A-Core Supervisor landing exposes Bootstrap before operational data", () => {
  const currentUser = user("department_supervisor");
  const bootstrapReady = coreState({
    status: "ready",
    userId: currentUser.id,
    role: currentUser.role,
    operationalStatus: "pending",
  });
  const pending = getDashboardContentGate({
    currentUser,
    pathname: "/department",
    dashboardCore: bootstrapReady,
    fullSnapshotReady: false,
    fullSnapshotError: "background snapshot failed",
  });
  assert.deepEqual(pending, {
    source: "operational-dashboard",
    status: "pending",
    error: null,
  });
  assert.deepEqual(
    getWorkspaceRestorationContentGate(pending, bootstrapReady),
    { source: "supervisor-bootstrap", status: "ready", error: null },
  );

  assert.deepEqual(getDashboardContentGate({
    currentUser,
    pathname: "/department",
    dashboardCore: {
      ...bootstrapReady,
      operationalStatus: "error",
      operationalError: "operational failed",
    },
    fullSnapshotReady: false,
    fullSnapshotError: null,
  }), {
    source: "operational-dashboard",
    status: "error",
    error: "operational failed",
  });
});

test("P3B operational legacy routes never treat partial Core as a Full Snapshot", () => {
  const cases = [
    ["management", "/reports"],
    ["employee", "/my-tasks"],
  ] as const;

  for (const [role, pathname] of cases) {
    const currentUser = user(role);
    const gate = getDashboardContentGate({
      currentUser,
      pathname,
      dashboardCore: coreState({
        status: "ready",
        userId: currentUser.id,
        role,
      }),
      fullSnapshotReady: false,
      fullSnapshotError: null,
    });
    assert.deepEqual(gate, {
      source: "full-snapshot",
      status: "pending",
      error: null,
    });
  }

  const supervisor = user("department_supervisor");
  assert.deepEqual(getDashboardContentGate({
    currentUser: supervisor,
    pathname: "/tasks",
    dashboardCore: coreState({
      status: "ready",
      userId: supervisor.id,
      role: supervisor.role,
    }),
    fullSnapshotReady: false,
    fullSnapshotError: "snapshot failed",
  }), {
    source: "supervisor-bootstrap",
    status: "ready",
    error: null,
  });
});

test("P3B isolates operational Core and secondary failures without fake landing values", () => {
  const supervisor = user("department_supervisor", "supervisor-a");
  const employee = user("employee", "employee-b");
  const staleSupervisorCore = coreState({
    status: "ready",
    userId: supervisor.id,
    role: "department_supervisor",
  });

  assert.equal(
    getDashboardContentGate({
      currentUser: employee,
      pathname: "/employee",
      dashboardCore: staleSupervisorCore,
      fullSnapshotReady: false,
      fullSnapshotError: null,
    }).status,
    "pending",
  );
  assert.equal(
    getDashboardContentGate({
      currentUser: user("management", "management-c"),
      pathname: "/dashboard",
      dashboardCore: coreState({
        status: "ready",
        userId: employee.id,
        role: "employee",
      }),
      fullSnapshotReady: false,
      fullSnapshotError: null,
    }).status,
    "pending",
  );
  assert.match(providerSource, /secondaryStatus: "pending"/);
  assert.match(providerSource, /secondaryStatus: "error"/);
  assert.match(providerSource, /loadDashboardSecondary\(next, sequence\)/);
  assert.match(providerSource, /dashboardCore\?\.currentUser\.id === auth\.user\.id/);
  assert.match(appShellSource, /contentGate\.status === "ready" \? children/);
  assert.match(appShellSource, /جارٍ تحميل لوحة الإدارة/);
  assert.match(appShellSource, /جارٍ تحميل لوحة القسم/);
  assert.match(appShellSource, /جارٍ تحميل لوحة الموظف/);
});

test("P3B keeps notifications outside Dashboard Core and task execution activity targeted", () => {
  assert.match(providerSource, /notifications: \[\]/);
  assert.match(providerSource, /loadNotificationsForUser/);
  assert.match(appShellSource, /if \(!notificationReady\) return/);
  assert.match(providerSource, /getTaskExecutionActivityEvents\(scopedTaskIds\)/);
  assert.match(providerSource, /getTaskExecutionTimeEntries\(scopedTaskIds\)/);
  assert.match(providerSource, /getTaskExecutionTimePauses\(scopedTaskIds\)/);
  assert.doesNotMatch(snapshotSource, /from\("task_activity_events"\)/);
});

test("P3B leaves established mutation and targeted detail paths in place", () => {
  for (const operation of [
    "createTask",
    "startTaskTimer",
    "pauseTaskTimer",
    "setTaskStatus",
    "markNotificationRead",
    "createTaskMessage",
    "recordTaskFirstView",
  ]) {
    assert.match(providerSource, new RegExp(`async function ${operation}\\b`));
  }
  assert.match(providerSource, /mutateWithTargetedTaskActivity/);
  assert.match(providerSource, /loadTaskActivityEvents\(taskId\)\.catch/);
});
