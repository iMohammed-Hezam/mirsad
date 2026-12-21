import { act, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import { useSupabaseAuth } from "../../../src/data/supabase/auth";
import { DataContext } from "../../../src/data/providers/context";
import { AppShell } from "../../../src/components/layout/app-shell";
import { emit, resetSdk, row, sdk, sessionFor } from "./auth-client";
import { fixture } from "./boundaries";

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

export async function run() {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  fixture.path = "/admin/users";
  const passed = [];
  let auth, root, mounts;
  const check = (label, actual, wanted) => {
    if (JSON.stringify(actual) !== JSON.stringify(wanted)) {
      throw new Error(label + ": " + JSON.stringify(actual) + " expected " + JSON.stringify(wanted));
    }
    passed.push(label);
  };
  function Protected() {
    useLayoutEffect(() => { mounts++; }, []);
    return <h1 data-protected>إدارة المستخدمين</h1>;
  }
  function Harness() {
    const value = useSupabaseAuth();
    useLayoutEffect(() => { auth = value; }, [value]);
    return <DataContext.Provider value={{
      sessionAccess: { user: value.user, status: value.verification, retry: value.retryVerification },
      isAuthenticated: !!value.user, isLoading: value.isLoading, isHydrated: true,
      settings: {}, departments: [], notifications: [], unreadNotificationCount: 0,
    }}><AppShell><Protected /></AppShell></DataContext.Provider>;
  }
  async function start(session, result, restoreError = null) {
    if (root) await act(() => root.unmount());
    resetSdk(session);
    Object.assign(sdk, { result, restoreError });
    mounts = 0;
    root = createRoot(document.querySelector("#app"));
    await act(() => root.render(<Harness />));
  }
  const view = () => [auth.verification, !!document.querySelector("[data-protected]"),
    document.title.includes("إدارة المستخدمين")];
  const counts = () => [sdk.profiles, sdk.memberships, sdk.passwords, sdk.logouts];
  const callRetry = () => act(async () => { await Promise.all([auth.retryVerification(), auth.retryVerification()]); });
  const net = { data: null, error: { message: "Failed to fetch" } };
  const timeout = { data: null, error: { code: "57014" } };
  const first = sessionFor("first");
  const next = sessionFor("next");
  await start(null, net);
  const slowPassword = deferred();
  sdk.loginBarrier = slowPassword.promise;
  let login, error;
  await act(async () => {
    login = auth.signInWithPassword("first@example.invalid", "mock").catch(e => { error = e.code; });
  });
  await act(async () => { slowPassword.resolve(); await login; });
  check("password and SIGNED_IN share one failed verification",
    [error, ...counts(), sdk.session?.user.id, ...view(), mounts],
    ["VERIFICATION_NETWORK", 1, 1, 1, 0, "first", "error", false, false, 0]);
  sdk.result = timeout;
  await callRetry();
  check("repeated timeout blocks rendering and preserves session", [...counts(), ...view(), mounts],
    [2, 2, 1, 0, "error", false, false, 0]);
  sdk.result = null;
  await act(async () => { document.querySelector("main button").click(); });
  check("explicit UI retry restores authorization without password", [...counts(), ...view(), mounts],
    [3, 3, 1, 0, "allowed", true, true, 1]);

  await start(first, net);
  check("failed profile restoration keeps valid session", [sdk.session?.user.id, ...counts(), ...view()],
    ["first", 1, 1, 0, 0, "error", false, false]);
  sdk.result = null;
  await callRetry();
  check("coalesced recovery reads profile and memberships once", [...counts(), ...view()],
    [2, 2, 0, 0, "allowed", true, true]);
  await start(first, null, { name: "AuthRetryableFetchError" });
  check("failed session lookup does not end a session", [...counts(), ...view()],
    [0, 0, 0, 0, "error", false, false]);
  sdk.restoreError = null;
  await callRetry();
  check("concurrent session retries share one restore", [sdk.restores, ...counts(), ...view()],
    [2, 1, 1, 0, 0, "allowed", true, true]);

  for (const [label, result, status, ends] of [
    ["successful empty read", { data: null, error: null }, "denied", 1],
    ["explicit inactive row", { data: { ...row("first"), is_active: false }, error: null }, "denied", 1],
    ["confirmed expired session", { data: null, error: { code: "session_expired" } }, "unauthenticated", 1],
    ["confirmed permission denial", { data: null, error: { code: "42501" } }, "denied", 1],
    ["indeterminate read", { data: null, error: { status: 500 } }, "error", 0],
  ]) {
    await start(first, result);
    check(label, [...counts(), ...view(), mounts], [1, 1, 0, ends, status, false, false, 0]);
  }

  for (const late of [null, net, { data: null, error: null }]) {
    const hold = deferred();
    await start(first, hold.promise);
    check("pending identity cannot mount protected content", [...view(), mounts], ["pending", false, false, 0]);
    sdk.result = { data: row("next", "employee"), error: null };
    await act(() => emit("SIGNED_IN", next));
    await act(async () => { hold.resolve(late ?? { data: row("first"), error: null }); });
    check("old profile completion after switching is discarded", [auth.user?.id, sdk.session?.user.id,
      sdk.logouts, ...view(), mounts], ["next", "next", 0, "allowed", false, false, 0]);
  }

  const pending = deferred();
  await start(first, pending.promise);
  await act(async () => { await Promise.all([auth.signOut(), auth.signOut()]); });
  await act(async () => { pending.resolve({ data: null, error: null }); });
  check("logout invalidates pending verification and terminates once", [sdk.session, ...counts(), ...view()],
    [null, 1, 1, 0, 1, "unauthenticated", false, false]);

  await start(first, null);
  sdk.result = { data: row("first", "employee"), error: null };
  await act(() => emit("USER_UPDATED", first));
  check("active role revocation clears content and title", [auth.user?.role, ...view(), sdk.logouts],
    ["employee", "allowed", false, false, 0]);
  await start(first, null);
  const previousProfile = auth.user;
  const oldRefresh = deferred();
  sdk.result = oldRefresh.promise;
  await act(() => emit("TOKEN_REFRESHED", first));
  check("routine renewal keeps an already verified page mounted", [...view(), mounts], ["allowed", true, true, 1]);
  const roleChange = deferred();
  sdk.result = roleChange.promise;
  await act(() => emit("USER_UPDATED", first));
  check("an explicit identity update immediately gates the previous role", view(), ["pending", false, false]);
  await act(async () => { oldRefresh.resolve({ data: row("first"), error: null }); });
  check("earlier same-session refresh cannot satisfy a changed identity", view(), ["pending", false, false]);
  await act(async () => { roleChange.resolve({ data: row("first", "employee"), error: null }); });
  await act(() => auth.reconcileVerifiedProfile(previousProfile, previousProfile));
  check("an older workspace verification cannot restore a revoked role",
    [auth.user?.role, ...view(), mounts], ["employee", "allowed", false, false, 1]);
  await start(null, null);
  await act(async () => { await auth.signInWithPassword("first@example.invalid", "mock"); });
  check("successful login reads each identity source once", [...counts(), ...view()],
    [1, 1, 1, 0, "allowed", true, true]);

  await start(null, null);
  const delayedSdk = deferred();
  sdk.beforeLogin = delayedSdk.promise;
  let obsolete, exit;
  await act(async () => {
    obsolete = auth.signInWithPassword("first@example.invalid", "mock").catch(() => undefined);
  });
  await act(async () => { exit = auth.signOut(); });
  await act(async () => { delayedSdk.resolve(); await Promise.all([exit, obsolete]); });
  check("logout wins against a delayed password response", [sdk.session, ...counts(), ...view(), mounts],
    [null, 0, 0, 1, 1, "unauthenticated", false, false, 0]);

  await start(null, null);
  const delayedProfile = deferred();
  sdk.result = delayedProfile.promise;
  await act(async () => {
    obsolete = auth.signInWithPassword("first@example.invalid", "mock").catch(() => undefined);
  });
  sdk.result = null;
  await act(async () => { await auth.signInWithPassword("next@example.invalid", "mock"); });
  await act(async () => { delayedProfile.resolve({ data: null, error: null }); await obsolete; });
  check("a stale password login cannot end the newer account", [auth.user?.id, sdk.session?.user.id, ...counts()],
    ["next", "next", 2, 2, 2, 0]);

  await start(first, { data: row("first", "super_admin"), error: null });
  const support = { id: "support", superAdminId: "first", expiresAt: new Date(Date.now() + 60_000).toISOString(), endedAt: null };
  await act(async () => { await auth.updateSupportSession(async () => support); });
  check("confirmed support uses the returned scope without a profile read",
    [auth.user.verifiedSupport?.id, auth.user.supportAccessActive, sdk.profiles], ["support", true, 1]);
  const oldSupport = deferred();
  let oldResult;
  await act(async () => { oldResult = auth.updateSupportSession(() => oldSupport.promise); });
  sdk.result = null;
  await act(() => emit("SIGNED_IN", next));
  await act(async () => { oldSupport.resolve(support); await oldResult; });
  check("a replacement account ignores the old support response",
    [auth.user.id, !!auth.user.supportAccessActive, sdk.profiles], ["next", false, 2]);
  await act(() => root.unmount());
  return passed;
}
