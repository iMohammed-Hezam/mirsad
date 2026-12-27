import { act, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import { AppProviders } from "../../../src/components/providers";
import { AppShell } from "../../../src/components/layout/app-shell";
import { useData } from "../../../src/data/providers/data-provider";
import { useDashboardCoreState } from "../../../src/data/providers/dashboard-core-state";
import { ManagementDashboard } from "../../../src/features/dashboard/management-dashboard";
import { GoalApprovalsPage } from "../../../src/features/goals/goal-approval";
import { SupabaseDataAdapter } from "../../../src/data/supabase/adapter";
import { fixture, notification, signIn, taskId } from "./boundaries";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const observations = {};
const starts = [];
const logInfo = console.info.bind(console);
console.info = (label, ...args) => {
  if (label !== "[legacy-snapshot]") return logInfo(label, ...args);
  const metric = JSON.parse(args[0]);
  if (metric.event === "start") starts.push(metric);
};
let root, data, core, sampledWorkspaceSizes;
function Probe() {
  const value = useData();
  const state = useDashboardCoreState();
  useLayoutEffect(() => {
    data = value;
    core = state;
    sampledWorkspaceSizes?.push(value.allTasks.length);
  }, [value, state]);
  return null;
}

async function settle() {
  // Separate turns let React commit effects that schedule another zero timer.
  for (let i = 0; i < 4; i++) await act(() => new Promise(resolve => setTimeout(resolve, 5)));
}

async function render(path) {
  fixture.path = path;
  const content = path === "/dashboard" ? <ManagementDashboard />
    : path === "/goal-approvals" ? <GoalApprovalsPage /> : null;
  await act(() => root.render(
    <AppProviders>
      <Probe />
      {path !== "/login" && <AppShell><div data-ready="yes">{content}</div></AppShell>}
    </AppProviders>,
  ));
  await settle();
}

async function reset() {
  if (root) await act(() => root.unmount());
  document.querySelector("#app").replaceChildren();
  root = createRoot(document.querySelector("#app"));
  Object.assign(fixture, { user: null, mode: "supabase", large: null, meetingNotices: null, revision: 1, selected: true, approvalsEnabled: true, hold: null, identityValid: true });
  fixture.requests.length = 0;
  starts.length = 0;
}

function hold(matches, fail = false) {
  let release;
  const promise = new Promise(resolve => { release = resolve; });
  const gate = { matches, fail, hits: 0, promise };
  fixture.hold = gate;
  return async () => {
    if (fixture.hold === gate) fixture.hold = null;
    release();
    await settle();
  };
}

function legacyReads() {
  return fixture.requests.filter(({ name, params }) => name === "task_messages" &&
    params.get("select") === "*" && !params.has("task_id") &&
    (!params.has("limit") || (params.get("order") === "created_at.asc,id.asc" && params.get("offset") === "0"))).length;
}
function ready() { return Boolean(document.querySelector("[data-ready]")); }
function approval() { return Boolean(document.querySelector('nav a[href="/goal-approvals"]')); }
function noticeIds() { return data.notifications.map(n => n.id); }
function events() { return data.taskActivityEvents.map(event => event.id); }
function renderedReports() {
  return [...document.querySelectorAll('a[href="/tasks/' + taskId + '"] p')]
    .map(node => node.textContent).filter(text => text.startsWith("Report revision "));
}
function timerRows() {
  return [data.timeEntries.map(entry => entry.id), data.timePauses.map(pause => pause.id)];
}
function focus() { window.dispatchEvent(new Event("focus")); }

async function observeBootstrapAndRefresh() {
  await reset();
  await render("/login");
  signIn("management");
  await render("/login");
  await render("/dashboard");
  observations.bootstrapReady = ready() && core.status === "ready";
  const names = ["profiles", "profile_departments", "departments", "goals", "tasks",
    "task_assignees", "system_settings", "goal_approvers", "app_current_date"];
  observations.bootstrap = Object.fromEntries(names.map(name => [name, fixture.requests.filter(
    request => request.name === name && request.params.get("select") !== "seasons_enabled" &&
      !request.params.has("id") && !request.params.has("profile_id")
  ).length]));
  // A full snapshot reads the unfiltered conversation history. The positive
  // legacy-route control below verifies the same marker in this run.
  observations.login = [starts.length, legacyReads()];
  let before = { starts: starts.length, reads: legacyReads() };
  fixture.revision++;
  // Chromium advances its virtual clock, including Date and the real poll timer.
  await act(() => new Promise(resolve => setTimeout(resolve, 30_100)));

  await settle();
  observations.pollData = data.settings.systemName;
  observations.poll = [starts.length - before.starts, legacyReads() - before.reads];
  before = { starts: starts.length, reads: legacyReads() };
  focus();
  await settle();
  observations.focus = [starts.length - before.starts, legacyReads() - before.reads];
  observations.notificationCatchup = noticeIds().includes("management-notice-2");

  await render("/tasks");
  before = { starts: starts.length, reads: legacyReads() };
  await render("/dashboard");
  observations.returnNavigation = [starts.length - before.starts, legacyReads() - before.reads];
}

async function observeDashboardWithoutLegacy() {
  await reset();
  signIn("management");
  const releaseLegacy = hold(name => name === "task_messages");
  await render("/dashboard");
  observations.coreReady = ready() && core.status === "ready";
  observations.approvalAllowed = approval();
  observations.initialReport = renderedReports();
  observations.initialEvents = events();
  observations.initialTimers = timerRows();
  const channel = [...fixture.channels][0];
  if (!channel) throw new Error("Missing notification channel");
  channel.insert({ new: notification("foreign", "outsider") });
  channel.insert({ new: notification("insert") });
  await settle();
  observations.realtime = [channel.filter.filter, noticeIds().includes("insert"), noticeIds().includes("foreign")];
  fixture.revision = 2;
  // Simulate a long absence before focus so a freshness window can expire.
  const originalNow = Date.now;
  Date.now = () => originalNow() + 3_600_000;
  focus();
  await settle();
  observations.freshReport = renderedReports();
  observations.freshEvents = events();
  observations.freshTimers = timerRows();
  observations.freshNotifications = noticeIds().includes("management-notice-2");
  Date.now = originalNow;
  await releaseLegacy();
  await render("/goal-approvals");
  observations.approvalPageAllowed = document.querySelector("main h1")?.textContent;
}

async function observeManagementRefreshOwnership() {
  await reset();
  signIn("management");
  await render("/dashboard");
  fixture.requests.length = 0;
  fixture.selected = false;
  const finishCore = hold(name => name === "tasks");
  focus();
  await settle();
  focus();
  await settle();
  const count = name => fixture.requests.filter(request => request.name === name).length;
  observations.concurrentFocus = [ready(), fixture.hold.hits, count("auth-user"), count("active-profile")];
  await finishCore();
  observations.approvalRevoked = [ready(), approval()];

  fixture.identityValid = false;
  fixture.requests.length = 0;
  focus();
  await settle();
  observations.identityDenied = [core.status, ready(), approval(), count("tasks")];
  fixture.identityValid = true;
  focus();
  await settle();
  observations.identityRecovered = [core.status, ready(), count("active-profile")];

  // The first scope and its task IDs are valid throughout. Only the newer
  // Core generation should be able to replace the report widget's data.
  fixture.revision = 2;
  const finishReports = hold((name, params) => name === "task_non_completion_reports" && params.get("select") === "*,tasks!inner()");
  focus();
  await settle();
  const held = fixture.hold.hits;
  fixture.hold = null;
  fixture.revision = 3;
  core.retry();
  await settle();
  const newest = renderedReports();
  await finishReports();
  observations.lateReport = [held, newest, renderedReports()];

  // Leaving during a returning dashboard's pending Core must still let a
  // legacy consumer hydrate, even when the old dashboard request finishes last.
  await render("/tasks");
  const finishReturningCore = hold(name => name === "tasks");
  await render("/dashboard");
  const heldCore = fixture.hold.hits;
  fixture.hold = null;
  await render("/reports");
  const hydrated = data.isHydrated && ready();
  await finishReturningCore();
  observations.interruptedReturn = [heldCore, hydrated, data.isHydrated && ready()];
}

async function observeGoalApprovalNavigation() {
  await reset();
  signIn("management");
  const permissionReads = () => fixture.requests.filter(row => row.name === "is_goal_approver").length;
  const routes = ["/dashboard", "/tasks", "/tasks/" + taskId, "/goals/example", "/reports", "/goal-approvals"];
  const links = [];
  for (const route of routes) {
    await render(route);
    links.push(approval());
  }
  observations.approvalNavigation = [links, permissionReads(), starts.map(event => event.activeRoute)];

  await render("/tasks");
  fixture.selected = false;
  focus();
  await settle();
  const revoked = approval();
  await render("/goal-approvals");
  const denied = document.querySelector("main h1")?.textContent;
  await render("/tasks");
  fixture.selected = true;
  const before = permissionReads();
  const release = hold(name => name === "is_goal_approver");
  focus();
  await settle();
  focus();
  await settle();
  const held = fixture.hold.hits;
  await release();
  observations.approvalChanges = [revoked, denied, held, permissionReads() - before, approval()];

  // A response already in flight belongs to the old session, even when the
  // replacement session signs in as the same account on the same route.
  const releaseOld = hold(name => name === "is_goal_approver");
  focus();
  await settle();
  const oldHits = fixture.hold.hits;
  fixture.hold = null;
  signIn("management");
  fixture.selected = false;
  const releaseNew = hold(name => name === "is_goal_approver");
  await render("/tasks");
  const pending = approval();
  const newHits = fixture.hold.hits;
  await releaseNew();
  await releaseOld();
  observations.approvalReplacement = [oldHits, newHits, pending, approval()];

  fixture.selected = true;
  focus();
  await settle();
  const beforeOut = approval();
  const releaseSignedOut = hold(name => name === "is_goal_approver");
  focus();
  await settle();
  await act(() => data.logout());
  await render("/tasks");
  const signedOut = approval();
  fixture.hold = null;
  signIn("management", "different-account");
  fixture.selected = false;
  await render("/tasks");
  await releaseSignedOut();
  const deniedNew = approval();
  await act(() => data.logout());
  await render("/login");
  signIn("department_supervisor");
  fixture.selected = true;
  await render("/department");
  const supervisorLanding = approval();
  await render("/tasks/new");
  observations.approvalSignIn = [beforeOut, signedOut, deniedNew, supervisorLanding, approval()];
  fixture.approvalsEnabled = false;
  focus();
  await settle();
  observations.approvalDisabled = approval();

  fixture.approvalsEnabled = true;
  await act(() => new Promise(resolve => setTimeout(resolve, 30_100)));
  await settle();
  const afterPoll = approval();
  const fail = hold(name => name === "is_goal_approver", true);
  focus();
  await settle();
  await fail();
  const afterFailure = approval();
  focus();
  await settle();
  observations.approvalRetry = [afterPoll, afterFailure, approval()];

  const beforeRenew = permissionReads();
  fixture.tokenRevision++;
  await render("/tasks/new");
  observations.approvalRenewal = [approval(), permissionReads() - beforeRenew];

  signIn("super_admin");
  fixture.user = { ...fixture.user, supportAccessActive: true };
  const releaseSupportRows = hold(name => name === "support_access_sessions");
  await render("/platform");
  const pendingSupportRows = [fixture.hold.hits, approval()];
  await releaseSupportRows();
  const activeSupport = approval();
  fixture.approvalsEnabled = false;
  focus();
  await settle();
  const featureOff = approval();
  fixture.user = { ...fixture.user, supportAccessActive: false };
  fixture.approvalsEnabled = true;
  await render("/platform");
  observations.approvalSupport = [pendingSupportRows, activeSupport, featureOff, approval()];

  // Existing role routes still restrict access even for a listed approver.
  signIn("employee");
  fixture.approvalsEnabled = true;
  const prior = permissionReads();
  await render("/employee");
  observations.approvalRestricted = [approval(), permissionReads() - prior];
}

async function observeDeniedApprover() {
  await reset();
  signIn("management");
  fixture.selected = false;
  const releaseDenied = hold(name => name === "task_messages");
  await render("/dashboard");
  observations.approvalDenied = [ready(), data.settings.goalApproverIds.length, approval()];
  await releaseDenied();
  await render("/goal-approvals");
  observations.approvalPageDenied = document.querySelector("main h1")?.textContent;
}

async function observeOutOfOrderReads() {
  // Two reads for the same task and identity can complete in reverse order
  // when navigation remounts the execution widget.
  await reset();
  signIn("management");
  const releaseEarlier = hold(name => name === "task_activity_events");
  await render("/dashboard");
  observations.sameSessionPending = fixture.hold.hits;
  fixture.hold = null;
  await render("/tasks");
  fixture.revision = 2;
  await render("/dashboard");
  observations.newerEvents = events();
  await releaseEarlier();
  observations.afterOlderEvents = events();
}

async function observeSessionChange() {
  await reset();
  signIn("management", "first");
  const releaseOld = hold((name, params) => name === "task_activity_events" && params.has("task_id"));
  await render("/dashboard");
  observations.delayedRequests = fixture.hold.hits;
  // Hold only the first identity's already-started read.
  fixture.hold = null;
  await render("/tasks");
  fixture.user = null;
  await render("/login");
  signIn("management", "second");
  await render("/dashboard");
  observations.beforeLateResponse = [data.currentUser?.id, events(), noticeIds()];
  await releaseOld();
  observations.afterLateResponse = [data.currentUser?.id, events(), noticeIds()];
}

// No widget mounts on these routes. Drive the public loader twice to test
// request generations separately from route cleanup or component unmount.
async function observeSupersededExecution(path) {
  await reset();
  signIn("management");
  await render(path);
  const release = hold(name => name === "task_activity_events");
  const previous = data.loadTaskExecutionActivityEvents([taskId]);
  await settle();
  const held = fixture.hold.hits;
  fixture.hold = null;
  fixture.revision++;
  await act(() => data.loadTaskExecutionActivityEvents([taskId]));
  await release();
  return [held, data.isHydrated, (await previous).length, events(), ...timerRows()];
}

async function observePendingExecution(changeScope) {
  await reset();
  signIn("management");
  await render("/tasks");
  const release = hold(name => name === "task_activity_events");
  const pending = data.loadTaskExecutionActivityEvents([taskId]);
  await settle();
  const held = fixture.hold.hits;
  await changeScope();
  await render("/tasks");
  await release();
  return [held, (await pending).length, events(), ...timerRows()];
}

async function observeLegacyRoute() {
  await reset();
  signIn("management");
  await render("/tasks");
  const releaseRoute = hold(name => name === "task_messages");
  await render("/reports");
  observations.legacyPending = [fixture.hold.hits, ready()];
  await releaseRoute();
  observations.legacyReady = [data.isHydrated, ready(), data.settings.systemName];
  fixture.revision++;
  focus();
  await settle();
  observations.legacyFocus = [starts.at(-1)?.activeRoute, starts.at(-1)?.trigger, data.settings.systemName];

  // Freeze a legacy route's response, return to the dashboard, and allow a
  // refresh cycle with newer server data before delivering the older response.
  await render("/tasks");
  const releaseOldRoute = hold(name => name === "task_messages");
  await render("/reports");
  observations.oldRoutePending = fixture.hold.hits;
  fixture.hold = null;
  fixture.revision++;
  await render("/dashboard");
  await act(() => new Promise(resolve => setTimeout(resolve, 30_100)));
  await settle();
  observations.beforeOldRoute = data.settings.systemName;
  await releaseOldRoute();
  observations.afterOldRoute = data.settings.systemName;
}

const isLegacyMessages = name => name === "task_messages";

// Chromium advances its real focus and interval handlers on a virtual clock.
async function renderWithPoll(path) {
  const setInterval = window.setInterval;
  const clock = {};
  window.setInterval = (callback, delay, ...args) => {
    if (delay !== 30_000) return setInterval.call(window, callback, delay, ...args);
    clock.deadline = Date.now() + delay;
    return setInterval.call(window, () => { clock.poll = Date.now(); callback(...args); }, delay);
  };
  try {
    await render(path);
  } finally {
    window.setInterval = setInterval;
  }
  if (!clock.deadline) throw new Error("Poll was not registered on " + path);
  return clock;
}

async function overlap(clock, focusOffset) {
  const remaining = clock.deadline - Date.now();
  await act(() => new Promise(resolve => {
    setTimeout(() => { clock.focus = Date.now(); focus(); }, remaining + focusOffset);
    setTimeout(resolve, remaining + Math.max(0, focusOffset) + 10);
  }));
  await settle();
  return clock.focus - clock.poll;
}

async function observeReturnToTasksDuringVerification() {
  await reset();
  signIn("department_supervisor");
  // Seed a genuine Core on a route that still consumes it.
  await render("/my-tasks");
  const priorSize = data.allTasks.length;
  const originalFetch = globalThis.fetch;
  let releaseRpc;
  const barrier = new Promise(resolve => { releaseRpc = resolve; });
  globalThis.fetch = async (input, options) => {
    if (String(input).endsWith("/rpc/read_supervisor_workspace")) await barrier;
    return originalFetch(input, options);
  };
  try {
    await render("/department");
    const releaseTasks = hold(name => name === "tasks");
    try {
      sampledWorkspaceSizes = [];
      await render("/tasks");
      observations.pendingReturnToTasks = [priorSize > 0, sampledWorkspaceSizes.length > 0,
        sampledWorkspaceSizes.every(count => count === 0)];
    } finally {
      sampledWorkspaceSizes = null;
      await releaseTasks();
    }
  } finally {
    releaseRpc();
    globalThis.fetch = originalFetch;
    await settle();
  }
}

async function observeSupervisorDashboardRevalidation() {
  await reset();
  signIn("department_supervisor");
  await render("/department");
  const header = document.querySelector("[data-app-header]");
  const previousFetch = globalThis.fetch;
  let release, calls = 0;
  const wait = new Promise(resolve => { release = resolve; });
  globalThis.fetch = async (input, options) => {
    if (!String(input).endsWith("/rpc/read_supervisor_workspace")) return previousFetch(input, options);
    calls++;
    await wait;
    return Response.json({ code: "57014" }, { status: 500 });
  };
  try {
    focus();
    await settle();
    focus();
    await settle();
    observations.workspacePending = [
      !!header && header === document.querySelector("[data-app-header]"),
      !!document.querySelector('aside a[href="/tasks"]'), ready(), data.isHydrated,
      !!document.querySelector('button[aria-label="قائمة المستخدم"]'), document.title, calls,
    ];
    release();
    await settle();
    observations.workspaceFailed = [
      header === document.querySelector("[data-app-header]"), core.status, ready(),
      data.isHydrated, calls,
    ];
  } finally {
    release();
    globalThis.fetch = previousFetch;
  }
  await act(async () => { core.retry(); });
  await settle();
  observations.workspaceRetried = [ready(), data.isHydrated, core.status];
}

async function observeSupervisorPoll() {
  await reset();
  signIn("department_supervisor");
  const clock = await renderWithPoll("/department/execution");
  const before = starts.length;
  const reads = legacyReads();
  const release = hold(isLegacyMessages, true);
  fixture.revision++;
  const offset = await overlap(clock, -122);
  observations.supervisorOverlap = [
    -offset, starts.slice(before).map(start => start.trigger), legacyReads() - reads, fixture.hold.hits,
    noticeIds().includes("department_supervisor-notice-2"), ready(),
  ];
  await release();
  const afterFailure = data.settings.systemName;
  focus();
  await settle();
  const afterRetry = data.settings.systemName;
  fixture.revision++;
  focus();
  await settle();
  observations.supervisorRecovery = [
    afterFailure, afterRetry, data.settings.systemName, legacyReads() - reads,
  ];
}

async function observePollOverlap(role, path, offset, matches, fail = false) {
  await reset();
  signIn(role);
  const clock = await renderWithPoll(path);
  const before = starts.length;
  fixture.requests.length = 0;
  const release = hold(matches, fail);
  fixture.revision = 2;
  const elapsed = await overlap(clock, offset);
  const counts = [
    elapsed, fixture.hold.hits, fixture.requests.filter(r => r.name === "tasks").length,
    starts.slice(before).map(start => start.trigger), noticeIds().includes(role + "-notice-2"),
  ];
  await release();
  if (role === "department_supervisor") {
    observations.supervisorPollTaskReads = fixture.requests.filter(r => r.name === "tasks").length;
  }
  const reportStatus = core.secondaryStatus;
  fixture.revision = 3;
  focus();
  await settle();
  return [...counts, reportStatus, data.settings.systemName, core.secondaryStatus];
}

async function observeManagementExecutionOverlap() {
  await reset();
  signIn("management");
  await render("/dashboard");
  fixture.requests.length = 0;
  const release = hold(name => name === "task_activity_events");
  fixture.revision = 2;
  focus();
  await settle();
  focus();
  await settle();
  const held = fixture.hold.hits;
  const reads = () => fixture.requests.filter(request => request.name === "auth-user").length;
  const during = reads();
  await release();
  fixture.revision = 3;
  focus();
  await settle();
  return [held, during, reads(), events()];
}

async function observeManagementBoundary(replaceSession) {
  await reset();
  signIn("management");
  await render("/dashboard");
  fixture.revision = 2;
  const release = hold(name => name === "tasks");
  focus();
  await settle();
  const held = fixture.hold.hits;
  fixture.hold = null;
  fixture.revision = 3;
  if (replaceSession) fixture.sessionNumber++;
  else await render("/login");
  await render("/dashboard");
  focus();
  await settle();
  const fresh = data.settings.systemName;
  await release();
  return [held, fresh, data.settings.systemName, renderedReports()];
}

async function observeMutationDuringScheduledRead() {
  await reset();
  signIn("department_supervisor");
  await render("/department/execution");
  const before = starts.length;
  const release = hold(isLegacyMessages);
  fixture.revision = 2;
  focus();
  await settle();
  const hits = fixture.hold.hits;
  fixture.hold = null;
  // Simulate only the successful write. The provider's authorization,
  // mutation follow-up, adapter reads and state publication all run normally.
  const original = SupabaseDataAdapter.prototype.createGoal;
  SupabaseDataAdapter.prototype.createGoal = async () => ({ id: "offline-goal" });
  try {
    fixture.revision = 3;
    await act(() => data.createGoal({ departmentId: "department" }));
  } finally {
    SupabaseDataAdapter.prototype.createGoal = original;
  }
  await settle();
  const fresh = data.settings.systemName;
  await release();
  return [hits, starts.slice(before).map(start => start.trigger), fresh, data.settings.systemName];
}

async function observeSnapshotBoundary(change, startPath = "/department/execution", role = "department_supervisor") {
  await reset();
  signIn(role);
  await render(startPath);
  fixture.revision = 2;
  const releaseOld = hold(isLegacyMessages);
  focus();
  await settle();
  const oldHits = fixture.hold.hits;
  fixture.revision = 4; // New-scope reads and the held old-scope response must be distinguishable.
  await change();
  await releaseOld();
  const afterLateResponse = data.settings.systemName;
  fixture.revision = 3;
  focus();
  await settle();
  return [oldHits, afterLateResponse, data.settings.systemName];
}

async function observeSupervisorReturnFlight() {
  await reset();
  signIn("department_supervisor");
  await render("/department/execution");
  const releaseOld = hold(isLegacyMessages);
  focus();
  await settle();
  await render("/calendar");
  await render("/department/execution");
  const releaseNew = hold(isLegacyMessages);
  fixture.revision++;
  focus();
  await settle();
  const newHits = fixture.hold.hits;
  await releaseOld();
  focus();
  await settle();
  const heldAfterOldFinished = fixture.hold.hits;
  await releaseNew();
  return [newHits, heldAfterOldFinished, data.settings.systemName];
}

// Use the real provider and adapter with deterministic transport barriers. Only
// the write is doubled: it returns a confirmed task, as the employee RPC does.
export async function runEmployeeRefresh() {
  const result = {};
  async function startEmployee() {
    await reset();
    signIn("employee");
    await render("/employee");
  }
  for (const gap of [40, 122, 200]) {
    await startEmployee();
    const before = starts.length;
    const release = hold(isLegacyMessages);
    focus();
    await act(() => new Promise(resolve => setTimeout(resolve, gap)));
    focus();
    focus();
    await settle();
    result["focus" + gap] = [fixture.hold.hits, starts.slice(before).map(s => s.trigger)];
    await release();
  }
  for (const offset of [-122, 200]) {
    await reset();
    signIn("employee");
    const clock = await renderWithPoll("/employee");
    const before = starts.length;
    const release = hold(isLegacyMessages);
    await overlap(clock, offset);
    result["poll" + offset] = [fixture.hold.hits, starts.slice(before).map(s => s.trigger)];
    await release();
  }

  await reset();
  signIn("employee");
  let release = hold(isLegacyMessages);
  await render("/employee");
  focus();
  await settle();
  result.initial = [fixture.hold.hits, starts.map(s => s.trigger), data.isHydrated];
  fixture.hold = null;
  fixture.revision = 2;
  await render("/my-tasks");
  await release();
  result.coldNavigation = [data.isHydrated, data.settings.systemName, starts.map(s => s.activeRoute)];

  await startEmployee();
  const before = starts.length;
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
  try {
    focus();
    await act(() => new Promise(resolve => setTimeout(resolve, 30100)));
    result.hidden = starts.length - before;
  } finally { delete document.visibilityState; }
  release = hold(isLegacyMessages, true);
  focus();
  await settle();
  const channel = [...fixture.channels][0];
  channel.insert({ new: notification("private-update") });
  channel.insert({ new: notification("other-user", "another-account") });
  await settle();
  result.notifications = [noticeIds().includes("private-update"), noticeIds().includes("other-user"), fixture.hold.hits];
  await release();
  const afterFailure = data.settings.systemName;
  fixture.revision = 3;
  focus();
  await settle();
  result.recovery = [starts.length - before, afterFailure, data.settings.systemName];

  for (const boundary of ["route", "membership", "department", "role", "session", "account", "logout", "token"]) {
    await startEmployee();
    const start = starts.length;
    release = hold(isLegacyMessages);
    fixture.revision = 2;
    focus();
    await settle();
    const hits = fixture.hold.hits;
    fixture.hold = null;
    fixture.revision = 3;
    if (boundary === "route") await render("/tasks");
    if (boundary === "membership") fixture.user = { ...fixture.user, departmentIds: ["department", "secondary"] };
    if (boundary === "account") signIn("employee", "second-employee");
    if (boundary === "department") fixture.user = { ...fixture.user, departmentId: "other", departmentIds: ["other"] };
    if (boundary === "role") fixture.user = { ...fixture.user, role: "department_supervisor" };
    if (boundary === "session") fixture.sessionNumber++;
    if (boundary === "token") fixture.tokenRevision++;
    if (boundary === "logout") fixture.user = null;
    await render(fixture.user ? "/employee" : "/login");
    focus();
    await settle();
    await release();
    result[boundary] = [hits, starts.slice(start).map(s => s.trigger), data.currentUser?.id ?? null,
      data.isHydrated ? data.settings.systemName : null];
  }

  await startEmployee();
  const original = SupabaseDataAdapter.prototype.submitEmployeeTask;
  const triggers = starts.length;
  const confirmed = { ...data.allTasks[0], title: "confirmed locally" };
  SupabaseDataAdapter.prototype.submitEmployeeTask = async () => confirmed;
  try {
    release = hold(isLegacyMessages, true);
    focus();
    await settle();
    fixture.revision = 3;
    await act(async () => {
      await data.submitEmployeeTask({ departmentId: "department" });
      await data.submitEmployeeTask({ departmentId: "department" });
    });
    result.immediateWrite = data.allTasks.find(task => task.id === confirmed.id)?.title;
    focus();
    await settle();
    result.beforeDrain = starts.slice(triggers).map(s => s.trigger);
    // Hold the trailing refresh too. A later committed write requires one
    // further read; it cannot be covered by the already-started follow-up.
    const releaseSecond = hold(isLegacyMessages);
    await release();
    await act(() => data.submitEmployeeTask({ departmentId: "department" }));
    fixture.revision = 4;
    await releaseSecond();
    result.afterDrain = [starts.slice(triggers).map(s => s.trigger), data.settings.systemName];
    await startEmployee();
    let finishWrite;
    SupabaseDataAdapter.prototype.submitEmployeeTask = () => new Promise(resolve => { finishWrite = resolve; });
    const oldWrite = data.submitEmployeeTask({ departmentId: "department" });
    signIn("employee", "replacement");
    await render("/employee");
    const beforeLate = starts.length;
    finishWrite(confirmed);
    await act(() => oldWrite);
    result.lateWrite = [data.currentUser?.id, data.allTasks.some(task => task.title === confirmed.title), starts.length - beforeLate];
  } finally { SupabaseDataAdapter.prototype.submitEmployeeTask = original; }
  await act(() => root.unmount());
  return result;
}

// Read barriers capture the old wire result before a confirmed local write.
export async function runEmployeeTimerRace() {
  await reset();
  signIn("employee");
  const stamp = "2026-07-14T08:00:00Z";
  const tasks = Array.from({ length: 97 }, (_, i) => ({
    id: "00000000-0000-4000-8000-" + String(i + 1).padStart(12, "0"),
    title: "Timer task", department_id: "department", created_by: fixture.user.id,
    status: "not_started", approval_status: "approved", planned_date: "2026-07-14",
    due_date: "2099-12-31", archived_at: null, deleted_at: null, created_at: stamp,
    updated_at: stamp, timer_enabled: true,
  }));
  fixture.large = { tasks, task_assignees: [
    { id: taskId, task_id: taskId, profile_id: fixture.user.id, created_at: stamp },
  ] };
  fixture.timerHistory = { task_time_entries: [], task_time_pauses: [] };
  const adapter = SupabaseDataAdapter.prototype;
  const { startTaskTimer, pauseTaskTimer, setEmployeeTaskStatus } = adapter;
  const history = fixture.timerHistory;
  const dbEntry = (id, stoppedAt) => ({ id, task_id: taskId, profile_id: fixture.user.id,
    started_at: stamp, stopped_at: stoppedAt, duration_seconds: stoppedAt ? 60 : 0, created_at: stamp });
  const domainEntry = row => ({ id: row.id, taskId, profileId: row.profile_id, startedAt: stamp,
    stoppedAt: row.stopped_at, durationSeconds: row.duration_seconds, createdAt: stamp });
  try {
    await render("/tasks");
    const initial = [data.isHydrated, core.status, data.timeEntries.length];
    const release = hold((name, params) => name === "task_time_entries" && params.get("select") === "id");
    core.retry();
    await settle();
    const held = fixture.hold.hits;
    adapter.startTaskTimer = async () => {
      const row = dbEntry(history.task_time_entries.length ? "second" : "running", null);
      history.task_time_entries.push(row);
      history.task_time_pauses = history.task_time_pauses.map(p => ({ ...p, ended_at: stamp }));
      tasks[0].status = "in_progress";
      return domainEntry(row);
    };
    adapter.pauseTaskTimer = async () => {
      const row = dbEntry("running", stamp);
      history.task_time_entries = [row];
      history.task_time_pauses = [{ ...row, id: "pause", ended_at: null }];
      tasks[0].status = "on_hold";
      return domainEntry(row);
    };
    adapter.setEmployeeTaskStatus = async () => {
      history.task_time_entries = history.task_time_entries.map(e => dbEntry(e.id, stamp));
      tasks[0].status = "completed";
      tasks[0].completed_at = stamp;
      return { ...data.allTasks[0], status: "completed", completedAt: stamp };
    };
    await act(() => data.startTaskTimer(taskId));
    const visible = () => [data.timeEntries.map(row => [row.id, row.stoppedAt]), data.allTasks.find(t => t.id === taskId)?.status];
    const confirmed = visible();
    await release();
    const probes = fixture.requests.filter(r => r.name === "task_time_entries" && r.params.get("select") === "id").length;
    const after = visible();
    const states = [];
    for (const actOnTimer of [() => data.pauseTaskTimer(taskId), () => data.startTaskTimer(taskId),
      () => data.setTaskStatus(taskId, "completed")]) {
      const releaseOlder = hold((name, params) => name === "task_time_entries" &&
        params.get("select") === "*,eligible:tasks!inner(mine:task_assignees())");
      core.retry();
      await settle();
      const hit = fixture.hold.hits;
      await act(actOnTimer);
      await releaseOlder();
      states.push([hit, data.allTasks[0].status, data.timeEntries.filter(e => !e.stoppedAt).length,
        data.timePauses.filter(p => !p.endedAt).length]);
    }
    return { initial, held, confirmed, after, probes, states };
  } finally {
    Object.assign(adapter, { startTaskTimer, pauseTaskTimer, setEmployeeTaskStatus });
    fixture.timerHistory = null;
    await act(() => root.unmount());
  }
}

async function observeOtherRoles() {
  for (const [role, path] of Object.entries({
    admin: "/admin/users", hr: "/hr", department_supervisor: "/department",
    employee: "/employee", super_admin: "/platform",
  })) {
    await reset();
    signIn(role);
    await render(path);
    observations[role] = [data.currentUser?.role, core.status, ready(), data.isHydrated, legacyReads()];
  }
}

async function observeMockMode() {
  await reset();
  fixture.mode = "mock";
  await render("/login");
  await act(() => data.loginAsDemo("management"));
  await render("/dashboard");
  observations.mock = [data.dataMode, data.currentUser?.role, ready(), data.isHydrated, data.tasks.length > 0, fixture.requests.length];
}

async function observeIntegratedNavigation() {
  await reset();
  signIn("department_supervisor");
  const actor = fixture.user.id;
  function notice(id, type, recipient = actor) {
    return { ...notification(id, recipient), notification_type: type };
  }
  fixture.meetingNotices = [
    notice("my-department", "meeting_output_approved"),
    notice("management-only", "meeting_output_submitted"),
    notice("foreign-recipient", "meeting_output_approved", "another-user"),
  ];
  const nav = () => ["/plan-setup", "/meeting-outputs", "/goal-approvals"].map(
    href => Boolean(document.querySelector(`a[href="${href}"]`)));
  await render("/department");
  const first = [nav(), noticeIds().filter(id => fixture.meetingNotices.some(row => row.id === id))];
  await render("/plan-setup");
  const planning = nav();
  await render("/meeting-outputs");
  const meetings = nav();
  const release = hold(name => name === "notifications");
  fixture.meetingNotices = [notice("new-department", "meeting_output_approved")];
  fixture.user = { ...fixture.user, departmentId: "other", departmentIds: ["other"] };
  await render("/meeting-outputs");
  const pending = noticeIds().includes("my-department");
  await release();
  return [first, planning, meetings, pending, noticeIds().includes("new-department")];
}

async function observeLargeWorkspace(role, route) {
  await reset();
  signIn(role);
  const actor = fixture.user.id;
  const id = n => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
  const stamp = "2026-07-14T08:00:00Z";
  const tasks = Array.from({ length: 1007 }, (_, n) => ({
    id: id(n + 1), title: "Task " + n, department_id: "department", status: "completed",
    priority: "high", created_by: actor, approval_status: "approved", deleted_at: null,
    archived_at: null, created_at: stamp, updated_at: stamp, planned_date: "2026-07-14",
    due_date: "2026-07-14", timer_enabled: false,
  }));
  const pairs = Array.from({ length: 1483 }, (_, n) => ({
    id: id(n + 1), task_id: tasks[n % tasks.length].id,
    profile_id: n < tasks.length ? actor : "colleague", created_at: stamp,
  }));
  const supervisor = role === "department_supervisor";
  if (supervisor) {
    fixture.user = { ...fixture.user, departmentIds: ["department", "second"] };
    tasks.at(-1).department_id = "second";
    pairs[tasks.length - 1].profile_id = "colleague";
  }
  fixture.large = { tasks, task_assignees: pairs };
  const expected = pairs.map(r => r.task_id + ":" + r.profile_id).sort().join();
  const sample = () => {
    const actual = data.allTasks.flatMap(task => task.assigneeIds.map(user => task.id + ":" + user)).sort();
    return [data.allTasks.length, actual.length, actual.join() === expected];
  };
  const release = hold(isLegacyMessages);
  await render(route);
  const before = sample();
  const held = fixture.hold.hits;
  if (supervisor) {
    const workPages = () => fixture.requests.filter(({ name, params }) =>
      ["tasks", "task_assignees"].includes(name) && params.get("order") === "created_at.asc,id.asc");
    const waiting = [workPages().length, data.isHydrated, ready()];
    const failTasks = hold((name, params) => name === "tasks" && params.get("or")?.includes("id.gt"), true);
    await release();
    const duringTasks = [fixture.hold.hits, workPages().map(r => [r.name, r.counted])];
    await failTasks();
    const rejected = [data.isHydrated, ready(), ...sample(), Boolean(data.error), workPages().length];
    const firstRetryPage = workPages().length;
    focus();
    await settle();
    observations.supervisorColdRetry = [waiting, duringTasks, rejected,
      workPages().slice(firstRetryPage).map(r => [r.name, r.counted]), ready()];
  } else {
    await release();
  }
  const hydrated = [data.isHydrated, ...sample()];
  fixture.revision = 2;
  const fail = hold((name, params) => name === "task_assignees" && params.get("or")?.includes("id.gt"), true);
  focus();
  await settle();
  const failedPage = fixture.hold.hits;
  await fail();
  const failed = [data.settings.systemName, ...sample()];
  focus();
  await settle();
  const retried = [data.settings.systemName, ...sample()];
  await act(() => new Promise(resolve => setTimeout(resolve, 30_100)));
  await settle();
  const poll = [starts.at(-1)?.trigger, ...sample()];
  await render(role === "management" ? "/dashboard" : "/department");
  await render(route);
  return [held, before, hydrated, failedPage, failed, retried, poll, sample()];
}

async function goalVerificationGate(role) {
  await reset();
  signIn(role);
  const reads = () => fixture.requests.filter(request => request.name === "is_goal_approver").length;
  const ui = () => [ready(), Boolean(document.querySelector("header")), document.title];
  const release = hold(name => name === "is_goal_approver", true);
  await render("/tasks");
  const unrelatedReady = ready();
  await render("/goal-approvals");
  const pending = ui();
  await release();
  const error = ui();
  await act(async () => { document.querySelector("main button").click(); });
  await settle();
  const recovered = [ready(), approval(), document.title.includes("اعتماد الأهداف")];
  fixture.selected = false;
  focus();
  await settle();
  return [unrelatedReady, pending, error, recovered, [ready(), approval(), document.title], reads()];
}

export async function run() {
  await observeBootstrapAndRefresh();
  await observeDashboardWithoutLegacy();
  await observeDeniedApprover();
  await observeGoalApprovalNavigation();
  for (const role of ["management", "department_supervisor"]) {
    observations[role + "GoalGate"] = await goalVerificationGate(role);
  }
  await observeManagementRefreshOwnership();
  await observeOutOfOrderReads();
  await observeSessionChange();
  observations.coreGeneration = await observeSupersededExecution("/tasks");
  observations.snapshotGeneration = await observeSupersededExecution("/reports");
  observations.replacedSession = await observePendingExecution(() => { fixture.sessionNumber++; });
  observations.renewedToken = await observePendingExecution(() => { fixture.tokenRevision++; });
  observations.changedMembership = await observePendingExecution(async () => {
    const original = fixture.user;
    fixture.user = { ...original, departmentIds: [...original.departmentIds, "other"] };
    await render("/tasks");
    fixture.user = original;
  });
  await observeLegacyRoute();
  await observeReturnToTasksDuringVerification();
  await observeSupervisorDashboardRevalidation();
  await observeSupervisorPoll();
  observations.supervisorPollFirst = await observePollOverlap("department_supervisor", "/department/execution", 200, isLegacyMessages);
  observations.managementFocusFirst = await observePollOverlap("management", "/dashboard", -122, name => name === "tasks");
  observations.managementPollFirst = await observePollOverlap("management", "/dashboard", 200,
    (name, params) => name === "task_non_completion_reports" && params.get("select") === "*,tasks!inner()", true);
  observations.managementLegacy = await observePollOverlap("management", "/reports", 200, isLegacyMessages);
  observations.managementLegacyRoute = await observeSnapshotBoundary(() => render("/calendar"), "/reports", "management");
  observations.managementExecution = await observeManagementExecutionOverlap();
  observations.managementReturn = await observeManagementBoundary(false);
  observations.managementSession = await observeManagementBoundary(true);
  observations.mutationDuringFocus = await observeMutationDuringScheduledRead();
  observations.supervisorSession = await observeSnapshotBoundary(async () => {
    fixture.sessionNumber++;
    await render("/department/execution");
  });
  observations.supervisorScope = await observeSnapshotBoundary(async () => {
    fixture.user = { ...fixture.user, departmentIds: [...fixture.user.departmentIds, "second"] };
    await render("/department/execution");
  });
  observations.supervisorRoute = await observeSnapshotBoundary(() => render("/calendar"));
  observations.supervisorInbound = await observeSnapshotBoundary(() => render("/department/execution"), "/calendar");
  observations.supervisorReturn = await observeSupervisorReturnFlight();
  observations.largeSupervisor = await observeLargeWorkspace("department_supervisor", "/department/execution");
  observations.largeManagement = await observeLargeWorkspace("management", "/reports");
  observations.integratedNavigation = await observeIntegratedNavigation();
  await observeOtherRoles();
  await observeMockMode();
  await act(() => root.unmount());
  observations.unexpectedOperations = fixture.violations;
  return observations;
}
