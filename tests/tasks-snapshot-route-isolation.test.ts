import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  getDashboardContentGate,
  type DashboardCoreState,
} from "@/data/providers/dashboard-core-state";
import {
  isDirectTargetedTaskDetailRoute,
  isExactTargetedTaskListRoute,
  isTargetedNewTaskRoute,
  isTargetedTaskEditRoute,
  shouldRunLegacySnapshot,
  type LegacySnapshotTrigger,
} from "@/data/providers/snapshot-route-policy";
import { parseTaskListRouteState } from "@/features/tasks/task-list-route-state";
import type { User } from "@/types";

const providerSource = readFileSync(
  new URL("../src/data/providers/supabase-data-provider.tsx", import.meta.url),
  "utf8",
);
const taskHookSource = readFileSync(
  new URL("../src/features/tasks/use-targeted-task-list.ts", import.meta.url),
  "utf8",
);
const tasksModuleSource = readFileSync(
  new URL("../src/features/tasks/tasks-module.tsx", import.meta.url),
  "utf8",
);

const exactTaskPageSource = tasksModuleSource.slice(
  tasksModuleSource.indexOf("export function AllTasksPage"),
  tasksModuleSource.indexOf("const taskSchema"),
);
const initialSnapshotFlow = providerSource.slice(
  providerSource.indexOf("const exactTargetedTaskListRoute"),
  providerSource.indexOf("const executionScope"),
);
const pollingFlow = providerSource.slice(
  providerSource.indexOf("const refreshInBackground"),
  providerSource.indexOf("const source: DataStore"),
);
const reminderFlow = providerSource.slice(
  providerSource.indexOf("async function sendTaskReminder"),
  providerSource.indexOf("async function submitEmployeeTask"),
);

function supervisor(): User {
  return {
    id: "supervisor-a",
    fullName: "Supervisor",
    email: "supervisor@example.invalid",
    username: "supervisor-a",
    role: "department_supervisor",
    departmentId: "dept-a",
    departmentIds: ["dept-a"],
    taskTimerEnabled: false,
    isActive: true,
    lastLoginAt: null,
    createdAt: "2026-10-17T00:00:00.000Z",
    updatedAt: "2026-10-17T00:00:00.000Z",
    supportAccessActive: false,
  };
}

function readyCore(currentUser: User): DashboardCoreState {
  return {
    enabled: true,
    status: "ready",
    userId: currentUser.id,
    role: currentUser.role,
    error: null,
    retry: () => undefined,
  };
}

test("exact /tasks classification suppresses only the list route", () => {
  assert.equal(isExactTargetedTaskListRoute("/tasks"), true);
  assert.equal(
    isExactTargetedTaskListRoute(new URL("https://example.invalid/tasks?page=3").pathname),
    true,
  );
  for (const pathname of [
    "/tasks/new",
    "/tasks/task-1",
    "/tasks/task-1/edit",
    "/tasks/",
    "/goals",
  ]) {
    assert.equal(isExactTargetedTaskListRoute(pathname), false, pathname);
  }
});

test("direct task detail classification excludes new and edit routes", () => {
  assert.equal(isDirectTargetedTaskDetailRoute("/tasks/task-1"), true);
  assert.equal(isDirectTargetedTaskDetailRoute("/tasks/notification-task"), true);
  for (const pathname of [
    "/tasks",
    "/tasks/new",
    "/tasks/task-1/edit",
    "/tasks/task-1/history",
    "/goals/task-1",
  ]) {
    assert.equal(isDirectTargetedTaskDetailRoute(pathname), false, pathname);
  }
});

test("new task classification is exact and does not include edit routes", () => {
  assert.equal(isTargetedNewTaskRoute("/tasks/new"), true);
  for (const pathname of [
    "/tasks",
    "/tasks/new/",
    "/tasks/task-1",
    "/tasks/task-1/edit",
    "/goals/new",
  ]) {
    assert.equal(isTargetedNewTaskRoute(pathname), false, pathname);
  }
});

test("task edit classification is exact and excludes nested or reserved routes", () => {
  assert.equal(isTargetedTaskEditRoute("/tasks/task-1/edit"), true);
  for (const pathname of [
    "/tasks",
    "/tasks/new",
    "/tasks/new/edit",
    "/tasks/task-1",
    "/tasks/task-1/edit/history",
  ]) {
    assert.equal(isTargetedTaskEditRoute(pathname), false, pathname);
  }
});

test("initial, poll, focus and reminder Snapshot triggers are suppressed only on exact /tasks", () => {
  const suppressed: LegacySnapshotTrigger[] = ["initial", "poll", "focus", "reminder"];
  for (const trigger of suppressed) {
    assert.equal(shouldRunLegacySnapshot("/tasks", trigger), false, trigger);
    assert.equal(shouldRunLegacySnapshot("/tasks/new", trigger), false, trigger);
    assert.equal(shouldRunLegacySnapshot("/tasks/task-1", trigger), false, trigger);
    assert.equal(shouldRunLegacySnapshot("/tasks/task-1/edit", trigger), false, trigger);
    assert.equal(shouldRunLegacySnapshot("/goals", trigger), true, trigger);
  }
  assert.equal(shouldRunLegacySnapshot("/tasks", "mutation"), true);
  assert.equal(
    Array.from({ length: 5 }, () => shouldRunLegacySnapshot("/tasks", "poll"))
      .filter(Boolean).length,
    0,
  );
});

test("task lists and details use Core; verified supervisor forms own their route reads", () => {
  const currentUser = supervisor();
  const core = readyCore(currentUser);
  const exact = getDashboardContentGate({
    currentUser,
    pathname: "/tasks",
    dashboardCore: core,
    fullSnapshotReady: false,
    fullSnapshotError: "legacy snapshot failed",
  });
  assert.deepEqual(exact, { source: "dashboard-core", status: "ready", error: null });

  assert.deepEqual(getDashboardContentGate({
    currentUser,
    pathname: "/tasks/task-1",
    dashboardCore: core,
    fullSnapshotReady: false,
    fullSnapshotError: "legacy snapshot failed",
  }), { source: "dashboard-core", status: "ready", error: null });

  assert.deepEqual(getDashboardContentGate({
    currentUser,
    pathname: "/tasks/new",
    dashboardCore: { ...core, status: "pending", supervisorFormScope: "same-session" },
    fullSnapshotReady: false,
    fullSnapshotError: "legacy snapshot failed",
  }), { source: "supervisor-form", status: "ready", error: null });

  assert.deepEqual(getDashboardContentGate({
    currentUser,
    pathname: "/tasks/task-1/edit",
    dashboardCore: { ...core, status: "pending", supervisorFormScope: "same-session" },
    fullSnapshotReady: false,
    fullSnapshotError: "legacy snapshot failed",
  }), { source: "supervisor-form", status: "ready", error: null });

  for (const pathname of ["/goals"]) {
    assert.deepEqual(getDashboardContentGate({
      currentUser,
      pathname,
      dashboardCore: { ...core, status: "pending", supervisorFormScope: "same-session" },
      fullSnapshotReady: false,
      fullSnapshotError: null,
    }), { source: "full-snapshot", status: "pending", error: null });
  }
});

test("provider starts the initial Snapshot from route policy instead of Dashboard Core", () => {
  const dashboardCoreFlow = providerSource.slice(
    providerSource.indexOf("const loadDashboardCore"),
    providerSource.indexOf("const exactTargetedTaskListRoute"),
  );
  assert.doesNotMatch(dashboardCoreFlow, /refreshSnapshot/);
  assert.match(initialSnapshotFlow, /exactTargetedTaskListRoute/);
  assert.match(initialSnapshotFlow, /trigger:\s*"initial"/);
  assert.match(initialSnapshotFlow, /dashboardCoreLoad\.status !== "ready"/);
});

test("targeted task routes install no periodic or Snapshot focus lifecycle", () => {
  assert.match(providerSource, /loadedUserId !== auth\.user\.id \|\|[\s\S]*?suppressLegacyTaskSnapshot/);
  assert.match(pollingFlow, /window\.setInterval\(refreshInBackground, 30_000\)/);
  assert.match(pollingFlow, /trigger:\s*"poll"/);
  assert.match(pollingFlow, /trigger:\s*"focus"/);
  assert.doesNotMatch(taskHookSource, /setInterval|30_000/);
});

test("focus notification catch-up and Realtime remain independent from Snapshot suppression", () => {
  assert.match(pollingFlow, /const catchUpOnFocus/);
  assert.match(pollingFlow, /loadNotificationsForUser\(focusUserId, \{ background: true \}\)/);
  assert.match(providerSource, /subscribeToNotificationInserts\(\{/);
  const notificationFocusFlow = pollingFlow.slice(pollingFlow.indexOf("const catchUpOnFocus"));
  assert.doesNotMatch(notificationFocusFlow, /refreshSnapshot/);
});

test("reminder skips only its legacy follow-up Snapshot on exact /tasks", () => {
  assert.match(reminderFlow, /shouldRunLegacySnapshot\(pathnameRef\.current, "reminder"\)/);
  assert.match(reminderFlow, /trigger:\s*"reminder"/);
  assert.match(reminderFlow, /return events/);
});

test("page three and targeted list state remain URL/local-state owned", () => {
  assert.equal(parseTaskListRouteState(new URLSearchParams("page=3")).page, 3);
  assert.match(exactTaskPageSource, /useTargetedTaskList\(query\)/);
  assert.match(exactTaskPageSource, /taskList\.data\?\.items/);
  assert.doesNotMatch(exactTaskPageSource, /\ballTasks\b|snapshot\.tasks|snapshot\.goals/);
  assert.doesNotMatch(taskHookSource, /refreshSnapshot/);
});

test("legacy in-flight Snapshot state cannot replace the targeted list or route state", () => {
  assert.doesNotMatch(taskHookSource, /snapshot|loadedUserId/);
  assert.match(taskHookSource, /sequenceRef/);
  assert.match(exactTaskPageSource, /router\.replace\(/);
  assert.doesNotMatch(exactTaskPageSource, /router\.push\(/);
});

test("Support and session isolation inputs remain part of targeted reads", () => {
  assert.match(taskHookSource, /supportAccessActive:\s*currentUser\.supportAccessActive/);
  assert.match(taskHookSource, /supportSessionId:\s*activeSupportSession\?\.id/);
  assert.match(taskHookSource, /userId:\s*currentUser\.id/);
  assert.match(providerSource, /setSnapshot\(null\)/);
  assert.match(providerSource, /setLoadedUserId\(null\)/);
});

test("Snapshot instrumentation contains route, trigger and timing metadata only", () => {
  assert.match(providerSource, /\[legacy-snapshot\]/);
  assert.match(providerSource, /activeRoute/);
  assert.match(providerSource, /durationMs/);
  assert.match(providerSource, /errorCode/);
  assert.doesNotMatch(providerSource, /logLegacySnapshotMetric\([\s\S]{0,220}(token|email|authorization|cookie|row)/i);
  assert.match(taskHookSource, /\[task-list-read\]/);
  assert.match(taskHookSource, /activeRoute/);
});
