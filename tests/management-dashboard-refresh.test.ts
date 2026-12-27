// Runs the actual providers, App Shell and execution widget against an in-memory
// PostgREST transport. Set CHROME_BIN when Chromium is installed elsewhere.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, globSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { before, describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { build } from "esbuild";

const here = fileURLToPath(new URL(".", import.meta.url));
const fixtures = path.join(here, "fixtures", "management-dashboard");
const browserCache = path.join(homedir(), "Library/Caches/ms-playwright");
const cachedShells = existsSync(browserCache) ? globSync("chromium_headless_shell-*/**/chrome-headless-shell", {
  cwd: browserCache,
}).sort((a, b) => b.localeCompare(a, undefined, { numeric: true })).map(name => path.join(browserCache, name)) : [];
const chrome = [process.env.CHROME_BIN, ...cachedShells, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/google-chrome"].find(
  (candidate): candidate is string => Boolean(candidate && existsSync(candidate))
);

async function observe(entry = "scenarios", entryPoint = "run") {
  const boundary = path.join(fixtures, "boundaries.jsx");
  const bundle = await build({
    stdin: { contents: `import { ${entryPoint} as run } from "./${entry}.jsx";
      const result = document.querySelector("#result");
      run().then(data => result.textContent = encodeURIComponent(JSON.stringify(data)))
        .catch(error => result.textContent = "ERROR " + error.stack);`, resolveDir: fixtures },
    bundle: true, write: false, platform: "browser", jsx: "automatic",
    define: { "process.env.NODE_ENV": '"development"', "process.env": JSON.stringify({ NEXT_PUBLIC_SUPABASE_URL: "https://fixture.invalid", NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "fixture" }) },
    alias: { "next/link": boundary, "next/navigation": boundary,
      "@/data/supabase/client": boundary, "@/data/supabase/auth": boundary },
    plugins: [{ name: "fixture-identity", setup(build) {
      build.onResolve({ filter: /^\.\/client$/ }, args =>
        args.importer.endsWith("/data/supabase/auth.ts") ? { path: path.join(fixtures, "auth-client.js") } : undefined);
      build.onResolve({ filter: /^\.\/auth$/ }, args =>
        args.importer.endsWith("/data/supabase/adapter.ts") ? { path: boundary } : undefined);
    } }],
  });
  const dir = await mkdtemp(path.join(here, "..", "node_modules", ".dashboard-test-"));
  try {
    const html = path.join(dir, "index.html");
    await writeFile(path.join(dir, "test.js"), bundle.outputFiles[0].contents);
    await writeFile(html, '<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'self\'; style-src \'unsafe-inline\'; connect-src \'none\'"><div id="app"></div><pre id="result">pending</pre><script src="test.js"></script>');
    const { stdout } = await promisify(execFile)(chrome!, [
      "--headless", "--no-first-run", "--disable-background-networking", "--disable-sync",
      "--disable-component-update", "--host-resolver-rules=MAP * ~NOTFOUND", "--disable-extensions",
      "--user-data-dir=" + path.join(dir, "profile"), "--allow-file-access-from-files",
      "--dump-dom", "--virtual-time-budget=420000", pathToFileURL(html).href,
    ], { timeout: 45000, maxBuffer: 2_000_000 });
    const payload = stdout.match(/<pre id="result">([^<]*)<\/pre>/)?.[1];
    assert.ok(payload && payload !== "pending", "Browser did not finish the offline fixture");
    assert.ok(!payload.startsWith("ERROR"), payload);
    return JSON.parse(decodeURIComponent(payload)) as Record<string, unknown>;
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}

describe("management dashboard refresh contracts", {
  skip: chrome ? false : "A local Chromium executable is required (set CHROME_BIN)",
}, () => {
  let result: Record<string, unknown>;
  before(async () => { result = await observe(); });
  function check(name: string, keys: string | string[], expected: unknown) {
    it(name, () => assert.deepEqual(typeof keys === "string" ? result[keys] : keys.map(key => result[key]), expected));
  }
  check("returning to tasks during supervisor verification never publishes a previous Core", "pendingReturnToTasks", [true, true, true]);
  check("overlapping supervisor checks retain neutral navigation and mask workspace data", "workspacePending",
    [true, true, false, false, false, "مُنجز", 1]);
  check("an RPC timeout keeps navigation and blocks protected children until retry", "workspaceFailed",
    [true, "error", false, false, 1]);
  check("an explicit supervisor retry restores the complete dashboard", "workspaceRetried", [true, true, "ready"]);
  check("authenticated login reaches the management dashboard", "bootstrapReady", true);
  check("Core and dashboard content become ready with a pending legacy read", "coreReady", true);
  check("login to dashboard reads each of the nine Core sources once", "bootstrap",
    Object.fromEntries(["profiles", "profile_departments", "departments", "goals", "tasks",
      "task_assignees", "system_settings", "goal_approvers", "app_current_date"].map(name => [name, 1])));
  for (const trigger of ["login", "poll", "focus", "returnNavigation"]) {
    check("management dashboard starts zero full snapshots on " + trigger, trigger, [0, 0]);
  }
  check("a visible poll refreshes dashboard data", "pollData", "Revision 2");
  check("Core-selected approver sees the approval link", "approvalAllowed", true);
  check("the authorized link survives Core, targeted and legacy navigation with one permission read",
    "approvalNavigation", [[true, true, true, true, true, true], 1, ["/reports"]]);
  check("targeted routes pick up revocation and re-grant and coalesce overlapping permission checks",
    "approvalChanges", [false, "لا تملك صلاحية اعتماد الأهداف", 1, 1, true]);
  check("a replacement session cannot inherit a grant or publish a late same-account response",
    "approvalReplacement", [1, 1, false, false]);
  check("sign-out clears the grant, sign-in validates each account, and a selected supervisor can navigate",
    "approvalSignIn", [true, false, false, true, true]);
  check("disabling goal approval removes the supervisor link on a targeted route", "approvalDisabled", false);
  check("a visible poll restores a grant and a failed permission read denies until a successful retry",
    "approvalRetry", [true, false, true]);
  check("ordinary token renewal preserves the validated grant", "approvalRenewal", [true, 0]);
  check("platform support needs both an active support session and the approval feature",
    "approvalSupport", [[1, true], true, false, false]);
  check("an unsupported role has no approval link or authorization request", "approvalRestricted", [false, 0]);
  for (const role of ["management", "department_supervisor"]) {
    check(role + " waits only on the approval route and recovers after a failed permission check",
      role + "GoalGate", [true, [false, false, "مُنجز"], [false, false, "مُنجز"], [true, true, true],
        [false, false, "مُنجز"], 3]);
  }
  check("unselected management user has no approval link", "approvalDenied", [true, 0, false]);
  check("direct approvals route permits the selected user and denies the unselected user",
    ["approvalPageAllowed", "approvalPageDenied"], ["طلبات اعتماد الأهداف", "لا تملك صلاحية اعتماد الأهداف"]);
  check("overlapping focus events share one validated Core read and keep the dashboard ready",
    "concurrentFocus", [true, 1, 1, 1]);
  check("a refreshed approval list removes a revoked navigation grant", "approvalRevoked", [true, false]);
  check("unverified identity closes the dashboard gate before Core queries", "identityDenied", ["error", false, false, 0]);
  check("a subsequent verified focus can recover the dashboard", "identityRecovered", ["ready", true, 1]);
  check("a delayed report page cannot replace a newer report for the same task",
    "lateReport", [1, ["Report revision 3"], ["Report revision 3"]]);
  check("leaving during a return refresh still hydrates the destination legacy route",
    "interruptedReturn", [1, true, true]);
  check("Realtime delivers only the subscribed recipient's insert", "realtime",
    ["recipient_id=eq.management", true, false]);
  check("notifications catch up on focus independently of legacy", ["notificationCatchup", "freshNotifications"], [true, true]);
  check("both secondary widgets load before legacy completes", ["initialReport", "initialEvents"],
    [["Report revision 1"], ["management-event-1"]]);
  check("stale dashboard focus refreshes report reasons for unchanged task IDs", "freshReport", ["Report revision 2"]);
  check("stale dashboard focus refreshes execution history for unchanged task IDs", "freshEvents", ["management-event-2"]);
  check("timer entries and pauses load before legacy completes", "initialTimers", [["task_time_entries-1"], ["task_time_pauses-1"]]);
  check("stale dashboard focus refreshes timer entries and pauses for unchanged tasks", "freshTimers", [["task_time_entries-2"], ["task_time_pauses-2"]]);
  check("return navigation publishes newer history while the original request is outstanding",
    ["sameSessionPending", "newerEvents"], [1, ["management-event-2"]]);
  check("late same-session history cannot replace newer data after navigation",
    "afterOlderEvents", ["management-event-2"]);
  const secondSession = ["second", ["second-event-1"], ["second-notice-1"]];
  check("the new session gets its own data before the previous response arrives",
    ["delayedRequests", "beforeLateResponse"], [1, secondSession]);
  check("late execution data from a signed-out session cannot replace the new session's data",
    "afterLateResponse", secondSession);
  const freshExecutionRows = [["management-event-2"], ["task_time_entries-2"], ["task_time_pauses-2"]];
  check("a newer read owns events, entries and pauses in Dashboard Core", "coreGeneration",
    [1, false, 0, ...freshExecutionRows]);
  check("a newer read owns events, entries and pauses with a hydrated legacy store", "snapshotGeneration",
    [1, true, 0, ...freshExecutionRows]);
  check("same-account session replacement invalidates a pending read", "replacedSession", [1, 0, [], [], []]);
  check("changing and restoring department membership invalidates a pending read", "changedMembership", [1, 0, [], [], []]);
  check("ordinary token renewal preserves a pending read in the same session", "renewedToken",
    [1, 1, ["management-event-1"], ["task_time_entries-1"], ["task_time_pauses-1"]]);
  check("legacy report route waits for its snapshot and then renders", ["legacyPending", "legacyReady"],
    [[1, false], [true, true, "Revision 1"]]);
  check("focus on the legacy report route refreshes its store", "legacyFocus", ["/reports", "focus", "Revision 2"]);
  check("a delayed legacy route response cannot overwrite fresh dashboard settings on return",
    ["oldRoutePending", "beforeOldRoute", "afterOldRoute"], [1, "Revision 3", "Revision 3"]);
  for (const role of ["admin", "hr", "department_supervisor", "employee", "super_admin"]) {
    check(role + " retains landing readiness and complete hydration with the old database",
      role, [role, "ready", true, true, 1]);
  }
  check("mock management dashboard retains seeded content without backend requests",
    "mock", ["mock", "management", true, true, true, 0]);
  check("supervisor focus 122 ms before poll starts one legacy read and catches up notifications",
    "supervisorOverlap", [122, ["focus"], 1, 1, true, true]);
  check("supervisor releases its refresh slot after failure and success",
    "supervisorRecovery", ["Revision 1", "Revision 2", "Revision 3", 3]);
  check("supervisor focus 200 ms after poll shares the snapshot and still receives notifications",
    "supervisorPollFirst", [200, 1, 0, ["poll"], true, "ready", "Revision 3", "ready"]);
  check("the shared supervisor poll reads tasks once after the other queries drain", "supervisorPollTaskReads", 1);
  check("management focus 122 ms before poll shares one Core read",
    "managementFocusFirst", [-122, 1, 1, [], true, "ready", "Revision 3", "ready"]);
  check("management focus 200 ms after poll shares pending reports and recovers after failure",
    "managementPollFirst", [200, 1, 1, [], true, "error", "Revision 3", "ready"]);
  check("management legacy routes also share a scheduled snapshot",
    "managementLegacy", [200, 1, 1, ["poll"], true, "ready", "Revision 3", "ready"]);
  check("pending execution activity shares the scheduled refresh until the widget settles",
    "managementExecution", [1, 1, 2, ["management-event-3"]]);
  for (const boundary of ["managementSession", "managementReturn"]) {
    check(boundary + " permits a fresh Core and rejects the older completion",
      boundary, [1, "Revision 3", "Revision 3", ["Report revision 3"]]);
  }
  check("a post-mutation read publishes before the older scheduled response and stays current",
    "mutationDuringFocus", [1, ["focus", "mutation"], "Revision 3", "Revision 3"]);
  for (const boundary of ["supervisorSession", "supervisorScope", "supervisorRoute", "supervisorInbound", "managementLegacyRoute"]) {
    check(boundary + " discards a pending snapshot and permits a fresh read",
      boundary, [1, ["supervisorSession", "supervisorScope"].includes(boundary) ? "Revision 4" : "Revision 1", "Revision 3"]);
  }
  check("a new supervisor visit owns its pending read when the prior visit finishes",
    "supervisorReturn", [1, 1, "Revision 2"]);
  const complete = [1007, 1483, true];
  const primary = [1006, 1482, false];
  const taskPages = Array.from({ length: 4 }, (_, page) => ["tasks", page === 0]);
  const assigneePages = Array.from({ length: 6 }, (_, page) => ["task_assignees", page === 0]);
  check("supervisor drains other reads, rejects a cold page failure and retries the whole workspace in order",
    "supervisorColdRetry", [[0, false, false], [1, taskPages.slice(0, 2)],
      [false, false, ...primary, true, 2], [...taskPages, ...assigneePages], true]);
  for (const workspace of ["largeManagement", "largeSupervisor"]) {
    check(workspace + " preserves complete Core through Legacy hydration, page failure, retry, poll and navigation",
      workspace, [1, workspace === "largeSupervisor" ? primary : complete, [true, ...complete], 1, ["Revision 1", ...complete],
        ["Revision 2", ...complete], ["poll", ...complete], complete]);
  }
  check("planning, meeting and approval links coexist and meeting notices follow recipient, role and scope",
    "integratedNavigation", [[[true, true, true], ["my-department"]], [true, true, true],
      [true, true, true], false, true]);
  check("all backend operations were offline fixture reads", "unexpectedOperations", []);
});

it("real auth hook and AppShell enforce session verification with a local SDK double", {
  skip: chrome ? false : "A local Chromium executable is required",
}, async () => {
  const assertions = await observe("auth-scenarios");
  assert.ok(Array.isArray(assertions) && assertions.length >= 20);
});

it("employee refresh group, route and session boundaries and confirmed writes stay independent", {
  skip: chrome ? false : "A local Chromium executable is required",
}, async () => {
  const r = await observe("scenarios", "runEmployeeRefresh");
  for (const ms of [40, 122, 200]) assert.deepEqual(r["focus" + ms], [1, ["focus"]]);
  assert.deepEqual(r["poll-122"], [1, ["focus"]]);
  assert.deepEqual(r.poll200, [1, ["poll"]]);
  assert.deepEqual(r.initial, [1, ["initial"], false]);
  assert.deepEqual(r.coldNavigation, [true, "Revision 2", ["/employee", "/my-tasks"]]);
  assert.equal(r.hidden, 0);
  assert.deepEqual(r.notifications, [true, false, 1]);
  assert.deepEqual(r.recovery, [2, "Revision 1", "Revision 3"]);
  for (const key of ["membership", "department", "role", "session", "route", "account"]) {
    assert.deepEqual(r[key], [1, ["focus", "initial", "focus"], key === "account" ? "second-employee" : "employee", "Revision 3"], key);
  }
  assert.deepEqual(r.logout, [1, ["focus"], null, null]);
  assert.deepEqual(r.token, [1, ["focus"], "employee", "Revision 2"]);
  assert.deepEqual(r.lateWrite, ["replacement", false, 0]);
  assert.equal(r.immediateWrite, "confirmed locally");
  assert.deepEqual(r.beforeDrain, ["focus"]);
  assert.deepEqual(r.afterDrain, [["focus", "mutation", "mutation"], "Revision 4"]);
});

it("a confirmed employee timer survives an older empty Core probe", {
  skip: chrome ? false : "A local Chromium executable is required",
}, async () => {
  const r = await observe("scenarios", "runEmployeeTimerRace");
  assert.deepEqual(r.initial, [false, "ready", 0]);
  assert.equal(r.held, 1);
  assert.deepEqual(r.confirmed, [[["running", null]], "in_progress"]);
  assert.deepEqual(r.after, r.confirmed);
  assert.deepEqual(r.states, [[1, "on_hold", 0, 1], [1, "in_progress", 1, 0], [1, "completed", 0, 0]]);
  assert.equal(r.probes, 3); // Initial load, overlapping read, fresh follow-up.
});
