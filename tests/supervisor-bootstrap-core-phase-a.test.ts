import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  getDashboardContentGate,
  getWorkspaceRestorationContentGate,
  type DashboardCoreState,
} from "@/data/providers/dashboard-core-state";
import type { User } from "@/types";

const dashboardCoreSource = readFileSync(
  new URL("../src/data/supabase/dashboard-core.ts", import.meta.url),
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
const tasksModuleSource = readFileSync(
  new URL("../src/features/tasks/tasks-module.tsx", import.meta.url),
  "utf8",
);
const diagnosticsSource = readFileSync(
  new URL("../src/lib/runtime-diagnostics.ts", import.meta.url),
  "utf8",
);

const bootstrapSource = dashboardCoreSource.slice(
  dashboardCoreSource.indexOf("async function loadSupervisorBootstrapCore"),
  dashboardCoreSource.indexOf("async function loadSupervisorOperationalDashboard"),
);
const operationalSource = dashboardCoreSource.slice(
  dashboardCoreSource.indexOf("async function loadSupervisorOperationalDashboard"),
  dashboardCoreSource.indexOf("async function loadEmployeeCore"),
);
const taskListPageSource = tasksModuleSource.slice(
  tasksModuleSource.indexOf("export function AllTasksPage"),
  tasksModuleSource.indexOf("const taskSchema"),
);
const taskDetailPageSource = tasksModuleSource.slice(
  tasksModuleSource.indexOf("export function TaskDetailsPage"),
);

function supervisor(id = "supervisor-a"): User {
  return {
    id,
    fullName: "Supervisor",
    email: `${id}@example.invalid`,
    username: id,
    role: "department_supervisor",
    departmentId: "department-a",
    departmentIds: ["department-a"],
    taskTimerEnabled: false,
    isActive: true,
    lastLoginAt: null,
    createdAt: "2026-10-18T00:00:00.000Z",
    updatedAt: "2026-10-18T00:00:00.000Z",
    supportAccessActive: false,
  };
}

function state(
  currentUser: User,
  overrides: Partial<DashboardCoreState> = {},
): DashboardCoreState {
  return {
    enabled: true,
    status: "ready",
    userId: currentUser.id,
    role: "department_supervisor",
    error: null,
    operationalStatus: "idle",
    operationalError: null,
    retry: () => undefined,
    retryOperational: () => undefined,
    ...overrides,
  };
}

test("Supervisor Bootstrap reuses Auth scope and performs only three small bounded reads", () => {
  assert.match(bootstrapSource, /context\.currentUser\.departmentIds/);
  assert.match(bootstrapSource, /\.from\("departments"\)[\s\S]*?\.in\("id", verifiedDepartmentIds\)/);
  assert.match(bootstrapSource, /\.from\("system_settings"\)[\s\S]*?\.eq\("singleton", true\)[\s\S]*?\.limit\(1\)/);
  assert.match(bootstrapSource, /\.from\("goal_approvers"\)[\s\S]*?\.eq\("profile_id", context\.currentUser\.id\)[\s\S]*?\.limit\(1\)/);
  assert.doesNotMatch(
    bootstrapSource,
    /\.from\("(?:tasks|task_assignees|goals|profiles|profile_departments|task_time_entries|task_time_pauses)"\)|app_current_date/,
  );
  assert.match(bootstrapSource, /users: \[context\.currentUser\]/);
  assert.match(bootstrapSource, /\.\.\.emptyOperationalCollections\(\)/);
});

test("Operational Dashboard retains complete legacy data and starts only on /department", () => {
  for (const table of [
    "task_assignees",
    "tasks",
    "goals",
    "profiles",
    "profile_departments",
  ]) {
    assert.match(operationalSource, new RegExp(`\\.from\\("${table}"\\)`), table);
  }
  assert.match(operationalSource, /mapOperationalWork/);
  assert.match(providerSource, /pathname !== "\/department"/);
  assert.match(providerSource, /loadSupervisorOperationalData\(authUser\)/);
  assert.match(
    providerSource,
    /authUser\.role === "department_supervisor" && pathname === "\/department"/,
  );
});

test("targeted Supervisor routes depend only on Bootstrap and isolate operational failure", () => {
  const currentUser = supervisor();
  const failedOperational = state(currentUser, {
    operationalStatus: "error",
    operationalError: "operational failed",
  });
  for (const pathname of [
    "/tasks",
    "/tasks/new",
    "/tasks/task-a",
    "/tasks/task-a/edit",
    "/goals/goal-a",
  ]) {
    assert.deepEqual(getDashboardContentGate({
      currentUser,
      pathname,
      dashboardCore: failedOperational,
      fullSnapshotReady: false,
      fullSnapshotError: "legacy failed",
    }), {
      source: "supervisor-bootstrap",
      status: "ready",
      error: null,
    }, pathname);
  }
});

test("/department stays local-pending or local-error until Operational data is complete", () => {
  const currentUser = supervisor();
  const bootstrapReady = state(currentUser, { operationalStatus: "pending" });
  const pending = getDashboardContentGate({
    currentUser,
    pathname: "/department",
    dashboardCore: bootstrapReady,
    fullSnapshotReady: false,
    fullSnapshotError: null,
  });
  assert.deepEqual(pending, {
    source: "operational-dashboard",
    status: "pending",
    error: null,
  });
  assert.deepEqual(getWorkspaceRestorationContentGate(pending, bootstrapReady), {
    source: "supervisor-bootstrap",
    status: "ready",
    error: null,
  });

  assert.deepEqual(getDashboardContentGate({
    currentUser,
    pathname: "/department",
    dashboardCore: state(currentUser, {
      operationalStatus: "error",
      operationalError: "operational failed",
    }),
    fullSnapshotReady: false,
    fullSnapshotError: null,
  }), {
    source: "operational-dashboard",
    status: "error",
    error: "operational failed",
  });

  assert.deepEqual(getDashboardContentGate({
    currentUser,
    pathname: "/department",
    dashboardCore: state(currentUser, { operationalStatus: "ready" }),
    fullSnapshotReady: false,
    fullSnapshotError: null,
  }), {
    source: "operational-dashboard",
    status: "ready",
    error: null,
  });
});

test("Bootstrap failures and user switches remain isolated", () => {
  const currentUser = supervisor("supervisor-b");
  assert.deepEqual(getDashboardContentGate({
    currentUser,
    pathname: "/tasks",
    dashboardCore: state(currentUser, {
      status: "error",
      error: "bootstrap failed",
    }),
    fullSnapshotReady: false,
    fullSnapshotError: null,
  }), {
    source: "supervisor-bootstrap",
    status: "error",
    error: "bootstrap failed",
  });
  assert.deepEqual(getDashboardContentGate({
    currentUser,
    pathname: "/tasks",
    dashboardCore: state(supervisor("supervisor-a")),
    fullSnapshotReady: false,
    fullSnapshotError: null,
  }), {
    source: "supervisor-bootstrap",
    status: "pending",
    error: null,
  });
  assert.match(providerSource, /supervisorOperationalSequence\.current \+= 1/);
  assert.match(providerSource, /authUserRef\.current\?\.id !== user\.id/);
});

test("targeted Task pages use targeted references instead of broad workspace users", () => {
  assert.match(taskListPageSource, /useTargetedTaskList\(query\)/);
  assert.match(taskListPageSource, /useTargetedNewTaskReferences/);
  assert.doesNotMatch(taskListPageSource, /\ballTasks\b|\ballGoals\b|workspaceUsers/);
  assert.match(taskDetailPageSource, /useTargetedTaskDetail\(taskId\)/);
  assert.match(taskDetailPageSource, /useTargetedNewTaskReferences/);
  assert.doesNotMatch(taskDetailPageSource, /\ballTasks\b|\ballGoals\b|workspaceUsers/);
});

test("navigation permissions use Bootstrap settings and diagnostics stay metadata-only", () => {
  assert.match(appShellSource, /canApproveGoals\(currentUser, settings\)/);
  assert.doesNotMatch(appShellSource, /fullSnapshotReady && canApproveGoals/);
  assert.match(diagnosticsSource, /hostname\.startsWith\("munjaz-staging"\)/);
  assert.doesNotMatch(diagnosticsSource, /password|token|cookie|authorization|rowContents/i);
  assert.match(providerSource, /\[supervisor-bootstrap\]/);
  assert.match(providerSource, /\[supervisor-operational\]/);
});
