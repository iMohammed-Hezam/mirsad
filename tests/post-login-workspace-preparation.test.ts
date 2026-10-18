import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  getPostLoginPreparationState,
  type FreshLoginTarget,
  type LoginFlowPhase,
} from "@/features/auth/login-page";
import type { DashboardCoreState } from "@/data/providers/dashboard-core-state";
import { getDefaultRouteForUser } from "@/lib/permissions";
import type { User, UserRole } from "@/types";

const loginSource = readFileSync(
  new URL("../src/features/auth/login-page.tsx", import.meta.url),
  "utf8",
);
const providerSource = readFileSync(
  new URL("../src/data/providers/supabase-data-provider.tsx", import.meta.url),
  "utf8",
);
const appShellSource = readFileSync(
  new URL("../src/components/layout/app-shell.tsx", import.meta.url),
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

function target(currentUser: User): FreshLoginTarget {
  return { userId: currentUser.id, role: currentUser.role };
}

function core(
  currentUser: User,
  overrides: Partial<DashboardCoreState> = {},
): DashboardCoreState {
  return {
    enabled: true,
    status: "pending",
    userId: currentUser.id,
    role: currentUser.role,
    error: null,
    operationalStatus: "idle",
    operationalError: null,
    retry: () => undefined,
    retryOperational: () => undefined,
    ...overrides,
  };
}

function preparation(
  currentUser: User | null,
  dashboardCore: DashboardCoreState,
  overrides: {
    phase?: LoginFlowPhase;
    target?: FreshLoginTarget | null;
    dataMode?: "mock" | "supabase";
  } = {},
) {
  return getPostLoginPreparationState({
    phase: overrides.phase ?? "preparing",
    target:
      overrides.target === undefined
        ? currentUser
          ? target(currentUser)
          : null
        : overrides.target,
    currentUser,
    dashboardCore,
    dataMode: overrides.dataMode ?? "supabase",
  });
}

test("fresh authentication replaces the form with a dedicated preparation state", () => {
  const currentUser = user("department_supervisor");
  assert.equal(preparation(currentUser, core(currentUser)), "pending");
  assert.match(loginSource, /setFlowPhase\("authenticating"\)/);
  assert.match(loginSource, /setFreshLoginTarget\(\{ userId: result\.user\.id, role: result\.user\.role \}\)/);
  assert.match(loginSource, /setFlowPhase\("preparing"\)/);
  assert.match(loginSource, /if \(flowPhase === "preparing"\)/);
  assert.match(loginSource, /جاري تجهيز مساحة العمل/);
});

test("pending Core blocks redirect until the current user's matching Core is ready", () => {
  const currentUser = user("management");
  assert.equal(preparation(currentUser, core(currentUser)), "pending");
  assert.equal(
    preparation(
      currentUser,
      core(currentUser, { status: "ready", userId: "previous-user" }),
    ),
    "pending",
  );
  assert.equal(
    preparation(
      currentUser,
      core(currentUser, { status: "ready", role: "admin" }),
    ),
    "pending",
  );
  assert.equal(preparation(currentUser, core(currentUser, { status: "ready" })), "ready");
});

test("Core failure stays on preparation and retry targets Dashboard Core only", () => {
  const currentUser = user("admin");
  assert.equal(
    preparation(currentUser, core(currentUser, { status: "error", error: "core failed" })),
    "error",
  );
  assert.match(loginSource, /تعذر تجهيز مساحة العمل/);
  assert.match(loginSource, /onClick=\{\(\) => dashboardCoreState\.retry\(\)\}/);
  const preparationScreen = loginSource.slice(
    loginSource.indexOf('if (flowPhase === "preparing")'),
    loginSource.indexOf("return (", loginSource.indexOf('if (flowPhase === "preparing")') + 1),
  );
  assert.doesNotMatch(preparationScreen, /logout\(|login\(|location\.reload|router\.refresh/);
});

test("notifications and Full Snapshot never participate in the fresh-login gate", () => {
  assert.doesNotMatch(loginSource, /notificationLoadStatus|notificationReady|fullSnapshotReady|isHydrated/);
  assert.match(providerSource, /void loadNotificationsForUser\(authUserId\)/);
  assert.match(providerSource, /recordError:\s*true,[\s\S]*?trigger:\s*"initial"/);
  assert.match(appShellSource, /disabled=\{notificationPending\}/);
  assert.doesNotMatch(appShellSource, /disabled=\{!fullSnapshotReady\}/);
});

test("session restore uses the existing redirect and does not activate fresh-login preparation", () => {
  const currentUser = user("hr");
  assert.equal(
    preparation(currentUser, core(currentUser, { status: "ready" }), {
      phase: "form",
      target: null,
    }),
    "inactive",
  );
  assert.match(loginSource, /flowPhase === "form"[\s\S]{0,180}isAuthenticated/);
  assert.match(loginSource, /router\.replace\(getDefaultRouteForUser\(currentUser\)\)/);
});

test("auth failure remains on the login form", () => {
  assert.match(loginSource, /if \(result === false\)[\s\S]{0,180}setFlowPhase\("form"\)/);
  assert.match(loginSource, /catch \(error\) \{[\s\S]{0,320}setFlowPhase\("form"\)/);
  assert.match(loginSource, /بيانات الدخول غير صحيحة أو أن الحساب معطل/);
});

test("all six roles keep the established default landing routes", () => {
  const expected: Array<[UserRole, string]> = [
    ["super_admin", "/platform"],
    ["admin", "/admin/users"],
    ["hr", "/hr"],
    ["management", "/dashboard"],
    ["department_supervisor", "/department"],
    ["employee", "/employee"],
  ];
  for (const [role, route] of expected) {
    const currentUser = user(role);
    assert.equal(preparation(currentUser, core(currentUser, { status: "ready" })), "ready");
    assert.equal(getDefaultRouteForUser(currentUser), route);
  }
});

test("logout and user switching cannot reuse a previous user's Core or role", () => {
  const firstUser = user("admin", "admin-a");
  const secondUser = user("hr", "hr-b");
  const staleCore = core(firstUser, { status: "ready" });
  assert.equal(preparation(secondUser, staleCore), "pending");
  assert.equal(
    preparation(secondUser, core(secondUser, { status: "ready" }), {
      target: target(firstUser),
    }),
    "pending",
  );
  assert.match(providerSource, /setDashboardCore\(null\)/);
  assert.match(providerSource, /updateNotificationLoad\(EMPTY_NOTIFICATION_LOAD_STATE\)/);
});

test("Mock mode takes the synchronous fast path without inventing readiness data", () => {
  const currentUser = user("employee");
  assert.equal(
    preparation(currentUser, core(currentUser), { dataMode: "mock" }),
    "ready",
  );
});

test("preparation screen has accessible status semantics and no artificial progress", () => {
  assert.match(loginSource, /aria-live="polite"/);
  assert.match(loginSource, /role="status"/);
  assert.match(loginSource, /نجهز لوحة البداية والبيانات الأساسية لحسابك/);
  assert.doesNotMatch(loginSource, /setTimeout|countdown|progress bar|\d+%/i);
  assert.doesNotMatch(loginSource, /fake|percentage|نسبة التجهيز|ثانية متبقية/);
});

test("legacy routes, task loading, notification fast paths and established providers stay untouched", () => {
  assert.doesNotMatch(loginSource, /usePathname|\/tasks\/|markNotificationRead|loadTaskActivityEvents/);
  assert.match(providerSource, /markNotificationRead/);
  assert.match(providerSource, /loadTaskActivityEvents/);
  assert.match(providerSource, /const next = await adapter\.loadSnapshot\(\)/);
});
