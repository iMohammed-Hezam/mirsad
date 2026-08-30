import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { getSupabaseLoadingState } from "@/data/providers/supabase-data-provider";
import { canAccessRoute, getDefaultRouteForUser } from "@/lib/permissions";
import type { User, UserRole } from "@/types";

const providerSource = readFileSync(
  new URL("../src/data/providers/supabase-data-provider.tsx", import.meta.url),
  "utf8",
);
const appShellSource = readFileSync(
  new URL("../src/components/layout/app-shell.tsx", import.meta.url),
  "utf8",
);
const authSource = readFileSync(
  new URL("../src/data/supabase/auth.ts", import.meta.url),
  "utf8",
);
const loginSource = readFileSync(
  new URL("../src/features/auth/login-page.tsx", import.meta.url),
  "utf8",
);

function loadingState(
  overrides: Partial<Parameters<typeof getSupabaseLoadingState>[0]> = {},
) {
  return getSupabaseLoadingState({
    authLoading: false,
    authUserId: "user-current",
    snapshotUserId: null,
    loadedUserId: null,
    snapshotLoading: true,
    ...overrides,
  });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function user(role: UserRole, supportAccessActive = false): User {
  return {
    id: `user-${role}`,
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
    supportAccessActive,
  };
}

test("Login P2: اكتمال bootstrap الموثوق يجهز الهيكل قبل Full Snapshot", () => {
  assert.deepEqual(loadingState(), {
    authBootstrapReady: true,
    fullSnapshotReady: false,
    initialLoading: false,
    isRefreshing: false,
  });
  assert.match(authSource, /fetchActiveSupabaseProfile/);
  assert.match(authSource, /profile_departments/);
  assert.match(authSource, /support_access_sessions/);
  assert.match(providerSource, /currentSnapshot\?\.currentUser \?\?/);
  assert.match(providerSource, /auth\.user/);
  assert.match(appShellSource, /if \(initialLoading \|\| !isAuthenticated \|\| !currentUser\)/);
});

test("Login P2: Snapshot المؤجل يبقي الهيكل مرئيًا ويعرض حاجز محتوى محلي", async () => {
  const snapshot = deferred<{ userId: string }>();
  let resolvedSnapshotUserId: string | null = null;
  void snapshot.promise.then((value) => {
    resolvedSnapshotUserId = value.userId;
  });

  assert.equal(loadingState({ snapshotUserId: resolvedSnapshotUserId }).initialLoading, false);
  assert.equal(loadingState({ snapshotUserId: resolvedSnapshotUserId }).fullSnapshotReady, false);
  assert.match(appShellSource, /\{fullSnapshotReady \? children : dataError \?/);
  assert.match(appShellSource, /جارٍ تحميل بيانات مساحة العمل/);
  assert.doesNotMatch(appShellSource, /fullSnapshotReady \|\| !isAuthenticated/);

  snapshot.resolve({ userId: "user-current" });
  await snapshot.promise;
  await Promise.resolve();

  assert.equal(
    loadingState({
      snapshotUserId: resolvedSnapshotUserId,
      loadedUserId: resolvedSnapshotUserId,
      snapshotLoading: false,
    }).fullSnapshotReady,
    true,
  );
});

test("Login P2: فشل Full Snapshot لا يلغي الهوية ولا يعيد المستخدم إلى Login", async () => {
  const snapshot = deferred<never>();
  snapshot.reject(new Error("snapshot failed"));
  await assert.rejects(snapshot.promise, /snapshot failed/);

  const state = loadingState({ snapshotLoading: false });
  assert.equal(state.authBootstrapReady, true);
  assert.equal(state.initialLoading, false);
  assert.equal(state.fullSnapshotReady, false);
  assert.match(appShellSource, /تعذر تحميل بيانات مساحة العمل/);
  assert.match(appShellSource, /ما زال حسابك مسجلًا بأمان/);
  assert.doesNotMatch(providerSource, /catch \(error\)[\s\S]{0,240}auth\.signOut/);
});

test("Login P2: Reload يعيد التحقق من الجلسة والملف قبل تجهيز الهيكل", () => {
  assert.match(authSource, /client\.auth\.getSession\(\)/);
  assert.match(authSource, /void applySession\(data\.session\)/);
  assert.match(authSource, /fetchActiveSupabaseProfile\(client, session\.user\.id\)/);
  assert.match(loginSource, /if \(!isLoading && isAuthenticated && currentUser\)/);
  assert.match(loginSource, /router\.replace\(getDefaultRouteForUser\(currentUser\)\)/);
});

test("Login P2: Logout وتغيير المستخدم يمسحان أو يعزلان بيانات المستخدم السابق", () => {
  const logoutFlow = providerSource.slice(
    providerSource.indexOf("async function logout"),
    providerSource.indexOf("function getGoalById"),
  );
  assert.match(logoutFlow, /await auth\.signOut\(\)/);
  assert.match(logoutFlow, /setSnapshot\(null\)/);
  assert.match(logoutFlow, /setLoadedUserId\(null\)/);
  assert.match(
    providerSource,
    /auth\.user && snapshot\?\.currentUser\.id === auth\.user\.id \? snapshot : null/,
  );
  assert.deepEqual(
    loadingState({
      authUserId: "user-next",
      snapshotUserId: "user-previous",
      loadedUserId: "user-previous",
    }),
    {
      authBootstrapReady: true,
      fullSnapshotReady: false,
      initialLoading: false,
      isRefreshing: false,
    },
  );
});

test("Login P2: المسار الافتراضي والتنقل المحمي يعتمدان على الدور الموثوق", () => {
  assert.equal(getDefaultRouteForUser(user("department_supervisor")), "/department");
  assert.equal(getDefaultRouteForUser(user("management")), "/dashboard");
  assert.equal(getDefaultRouteForUser(user("hr")), "/hr");
  assert.equal(getDefaultRouteForUser(user("super_admin")), "/platform");
  assert.equal(canAccessRoute(user("department_supervisor"), "/dashboard"), true);
  assert.equal(canAccessRoute(user("hr"), "/dashboard"), false);
  assert.equal(canAccessRoute(user("super_admin"), "/dashboard"), false);
  assert.equal(canAccessRoute(user("super_admin", true), "/dashboard"), true);
  assert.match(appShellSource, /fullSnapshotReady && canApproveGoals\(currentUser, settings\)/);
});

test("Login P2: Full Snapshot باقٍ ويستمر بعد bootstrap دون تغيير الاستعلامات", () => {
  assert.match(providerSource, /const next = await adapter\.loadSnapshot\(\)/);
  assert.match(providerSource, /trigger: getInitialSnapshotTrigger\(navigationEntry\?\.type\)/);
  assert.match(providerSource, /\}\)\.catch\(\(\) => undefined\)/);
  assert.match(providerSource, /isHydrated: loadingState\.fullSnapshotReady/);
  assert.match(providerSource, /isLoading,\n\s+isHydrated/);
});
