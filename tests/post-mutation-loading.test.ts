import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { getSupabaseLoadingState } from "@/data/providers/supabase-data-provider";

const providerSource = readFileSync(
  new URL("../src/data/providers/supabase-data-provider.tsx", import.meta.url),
  "utf8",
);
const appShellSource = readFileSync(
  new URL("../src/components/layout/app-shell.tsx", import.meta.url),
  "utf8",
);
const restorationSource = readFileSync(
  new URL("../src/features/auth/workspace-restoration.tsx", import.meta.url),
  "utf8",
);

const refreshFlow = providerSource.slice(
  providerSource.indexOf("const refreshSnapshot"),
  providerSource.indexOf("useEffect(() => {", providerSource.indexOf("const refreshSnapshot")),
);
const mutateFlow = providerSource.slice(
  providerSource.indexOf("async function mutate"),
  providerSource.indexOf("function assertGoalLimit"),
);
const backgroundFlow = providerSource.slice(
  providerSource.indexOf("const refreshInBackground"),
  providerSource.indexOf("const source: DataStore"),
);
const loadingFlow = providerSource.slice(
  providerSource.indexOf("const loadingState ="),
  providerSource.indexOf("const combinedError"),
);

function loadingState(overrides: Partial<Parameters<typeof getSupabaseLoadingState>[0]> = {}) {
  return getSupabaseLoadingState({
    authLoading: false,
    authUserId: "user-current",
    snapshotUserId: "user-current",
    loadedUserId: "user-current",
    snapshotLoading: false,
    ...overrides,
  });
}

test("التحقق من الجلسة والهوية فقط يمر عبر حاجز التحميل العام", () => {
  assert.deepEqual(
    loadingState({
      authLoading: true,
      authUserId: null,
      snapshotUserId: null,
      loadedUserId: null,
    }),
    {
      authBootstrapReady: false,
      fullSnapshotReady: false,
      initialLoading: true,
      isRefreshing: false,
    },
  );
  assert.match(loadingFlow, /authLoading: auth\.isLoading/);
  assert.match(appShellSource, /isLoading: initialLoading/);
  assert.match(appShellSource, /if \(initialLoading \|\| !isAuthenticated \|\| !currentUser\)/);
  assert.match(appShellSource, /WorkspaceRestorationScreen/);
  assert.match(restorationSource, /جاري استعادة مساحة العمل/);
});

test("التحديث الأمامي يستمر في رفع حالة تحميل snapshot", () => {
  assert.match(refreshFlow, /if \(!options\.background\) \{\s*foregroundSequence\.current = sequence;\s*setSnapshotLoading\(true\)/);
  assert.match(refreshFlow, /setSnapshotLoading\(false\)/);
  assert.match(loadingFlow, /snapshotLoading/);
});

test("generic mutate يطلب refreshSnapshot مرة واحدة للعمليات غير المستهدفة", () => {
  assert.equal(mutateFlow.match(/refreshSnapshot\(\)/g)?.length, 1);
  assert.match(mutateFlow, /const result = await operation\(\)/);
  assert.match(mutateFlow, /await refreshSnapshot\(\)/);
});

test("التحديث الخلفي لا يشغل حالة التحميل العام", () => {
  assert.match(
    backgroundFlow,
    /refreshSnapshot\(\{ background: true, trigger: "poll" \}\)/,
  );
  assert.doesNotMatch(backgroundFlow, /setSnapshotLoading/);
});

test("refreshSnapshot يحتفظ بالـsnapshot الحالي حتى وصول البديل", () => {
  assert.match(refreshFlow, /const next = await adapter\.loadSnapshot\(\)/);
  assert.match(refreshFlow, /setSnapshot\(\(current\) =>/);
  assert.match(
    refreshFlow,
    /mergeSnapshotPreservingConfirmedNotificationReads\(current, compatibleNext\)/,
  );
  assert.doesNotMatch(refreshFlow, /setSnapshot\(null\)/);
});

test("mutation refresh مع snapshot صالح يبقي مساحة العمل ويكشف حالة refresh", () => {
  assert.deepEqual(
    loadingState({ snapshotLoading: true }),
    {
      authBootstrapReady: true,
      fullSnapshotReady: true,
      initialLoading: false,
      isRefreshing: true,
    },
  );
  assert.equal(mutateFlow.match(/refreshSnapshot\(\)/g)?.length, 1);
});

test("التحديث الخلفي مع snapshot صالح لا يشغل الحاجز الكامل", () => {
  assert.deepEqual(
    loadingState(),
    {
      authBootstrapReady: true,
      fullSnapshotReady: true,
      initialLoading: false,
      isRefreshing: false,
    },
  );
  assert.match(
    backgroundFlow,
    /refreshSnapshot\(\{ background: true, trigger: "poll" \}\)/,
  );
  assert.doesNotMatch(backgroundFlow, /setSnapshotLoading/);
});

test("تغيير مستخدم الجلسة يبقي الهوية الجديدة ويعزل snapshot المستخدم السابق", () => {
  assert.deepEqual(
    loadingState({
      authUserId: "user-next",
      snapshotUserId: "user-previous",
      loadedUserId: "user-previous",
      snapshotLoading: true,
    }),
    {
      authBootstrapReady: true,
      fullSnapshotReady: false,
      initialLoading: false,
      isRefreshing: false,
    },
  );
});

test("فشل refresh يحتفظ بالـsnapshot الحالي ولا يعيد الحاجز الكامل", () => {
  assert.doesNotMatch(refreshFlow, /setSnapshot\(null\)/);
  assert.deepEqual(
    loadingState({ snapshotLoading: false }),
    {
      authBootstrapReady: true,
      fullSnapshotReady: true,
      initialLoading: false,
      isRefreshing: false,
    },
  );
});

test("AppShell يحجب الهيكل اعتمادًا على auth bootstrap ويفوض جاهزية المحتوى إلى البوابة", () => {
  const loadingGateIndex = appShellSource.indexOf(
    "if (initialLoading || !isAuthenticated || !currentUser)",
  );
  const shellContentIndex = appShellSource.indexOf("return (", loadingGateIndex + 1);

  assert.ok(loadingGateIndex >= 0);
  assert.ok(shellContentIndex > loadingGateIndex);
  assert.doesNotMatch(appShellSource, /if \(isLoading \|\| !isAuthenticated/);
  assert.match(appShellSource, /isHydrated: fullSnapshotReady/);
  assert.match(appShellSource, /contentGate\.status === "ready" \? children/);
  assert.match(appShellSource, /جارٍ تحميل بيانات مساحة العمل/);
});
