import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";

import ts from "typescript";

import type {
  AppStatusContext,
  DataActionResult,
  DataContextValue,
  DeletionAuditContext,
  DepartmentsContext,
  GoalsContext,
  NotificationsContext,
  PlatformContext,
  SessionContext,
  SettingsContext,
  TasksContext,
  UsersContext,
} from "@/data/providers/types";

type ComposedDataContext =
  & AppStatusContext
  & SessionContext
  & UsersContext
  & DepartmentsContext
  & GoalsContext
  & TasksContext
  & NotificationsContext
  & DeletionAuditContext
  & SettingsContext
  & PlatformContext;

type Exact<A, B> =
  (<T>() => T extends A ? 1 : 2) extends
  (<T>() => T extends B ? 1 : 2)
    ? true
    : false;
type Assert<T extends true> = T;
type DataContextCompositionIsExact = Assert<Exact<DataContextValue, ComposedDataContext>>;
type DataActionResultIsStable = Assert<Exact<DataActionResult<string>, string | Promise<string>>>;

const typeAssertions: [DataContextCompositionIsExact, DataActionResultIsStable] = [true, true];

const providerTypesPath = new URL("../src/data/providers/types.ts", import.meta.url);
const providerTypesSource = readFileSync(providerTypesPath, "utf8");
const sourceFile = ts.createSourceFile(
  providerTypesPath.pathname,
  providerTypesSource,
  ts.ScriptTarget.Latest,
  true,
  ts.ScriptKind.TS,
);

const expectedDataContextMembers = [
  "isLoading",
  "isHydrated",
  "error",
  "dataMode",
  "connectionStatus",
  "sessionAccess",
  "currentUser",
  "isAuthenticated",
  "users",
  "departments",
  "goals",
  "tasks",
  "timeEntries",
  "timePauses",
  "nonCompletionReports",
  "taskActivityEvents",
  "taskMessages",
  "taskThreadReads",
  "taskApprovalEvents",
  "taskRoutingEvents",
  "goalApprovalEvents",
  "notifications",
  "unreadNotificationCount",
  "notificationLoadStatus",
  "notificationLoadError",
  "retryNotifications",
  "archivedGoals",
  "archivedTasks",
  "allUsers",
  "allDepartments",
  "allGoals",
  "allTasks",
  "settings",
  "activeSupportSession",
  "supportAccessSessions",
  "login",
  "loginAsDemo",
  "logout",
  "resetDemoData",
  "clearError",
  "startSupportAccess",
  "endSupportAccess",
  "getGoalById",
  "getTaskById",
  "loadTaskActivityEvents",
  "loadTaskExecutionActivityEvents",
  "loadRecentTaskReminderEvents",
  "getUserById",
  "getDepartmentById",
  "getUsersForDepartment",
  "getAssignableUsers",
  "getGoalMetrics",
  "getDashboardMetrics",
  "getDepartmentPerformance",
  "getAssigneePerformance",
  "createGoal",
  "addGoal",
  "updateGoal",
  "deletePendingGoal",
  "archiveGoal",
  "restoreGoal",
  "cancelGoal",
  "submitGoalForApproval",
  "withdrawGoalApproval",
  "reviewGoalApproval",
  "markNotificationRead",
  "markAllNotificationsRead",
  "listDeletionAuditLogs",
  "createTaskMessage",
  "markTaskThreadRead",
  "createTask",
  "addTask",
  "updateTask",
  "deletePendingTask",
  "archiveTask",
  "restoreTask",
  "cancelTask",
  "setTaskStatus",
  "toggleTaskCompletion",
  "startTaskTimer",
  "pauseTaskTimer",
  "markTaskNotCompleted",
  "recordTaskFirstView",
  "sendTaskReminder",
  "submitEmployeeTask",
  "resubmitEmployeeTask",
  "reviewTaskApproval",
  "submitCrossDepartmentTask",
  "reviewTaskRouting",
  "activateReturnedTask",
  "createUser",
  "addUser",
  "updateUser",
  "setUserActive",
  "createDepartment",
  "addDepartment",
  "updateDepartment",
  "setDepartmentActive",
  "reorderDepartments",
  "updateSettings",
] as const;

const expectedCompatibilityAliases = [
  "addGoal",
  "addTask",
  "addUser",
  "addDepartment",
] as const;

const expectedDomainMembers = {
  AppStatusContext: [
    "isLoading",
    "isHydrated",
    "error",
    "dataMode",
    "connectionStatus",
    "clearError",
  ],
  SessionContext: [
    "sessionAccess",
    "currentUser",
    "isAuthenticated",
    "login",
    "loginAsDemo",
    "logout",
  ],
  UsersContext: [
    "users",
    "allUsers",
    "getUserById",
    "getUsersForDepartment",
    "getAssignableUsers",
    "getAssigneePerformance",
    "createUser",
    "addUser",
    "updateUser",
    "setUserActive",
  ],
  DepartmentsContext: [
    "departments",
    "allDepartments",
    "getDepartmentById",
    "getDepartmentPerformance",
    "createDepartment",
    "addDepartment",
    "updateDepartment",
    "setDepartmentActive",
    "reorderDepartments",
  ],
  GoalsContext: [
    "goals",
    "goalApprovalEvents",
    "archivedGoals",
    "allGoals",
    "getGoalById",
    "getGoalMetrics",
    "createGoal",
    "addGoal",
    "updateGoal",
    "deletePendingGoal",
    "archiveGoal",
    "restoreGoal",
    "cancelGoal",
    "submitGoalForApproval",
    "withdrawGoalApproval",
    "reviewGoalApproval",
  ],
  TasksContext: [
    "tasks",
    "timeEntries",
    "timePauses",
    "nonCompletionReports",
    "taskActivityEvents",
    "taskMessages",
    "taskThreadReads",
    "taskApprovalEvents",
    "taskRoutingEvents",
    "archivedTasks",
    "allTasks",
    "getTaskById",
    "loadTaskActivityEvents",
    "loadTaskExecutionActivityEvents",
    "loadRecentTaskReminderEvents",
    "createTaskMessage",
    "markTaskThreadRead",
    "createTask",
    "addTask",
    "updateTask",
    "deletePendingTask",
    "archiveTask",
    "restoreTask",
    "cancelTask",
    "setTaskStatus",
    "toggleTaskCompletion",
    "startTaskTimer",
    "pauseTaskTimer",
    "markTaskNotCompleted",
    "recordTaskFirstView",
    "sendTaskReminder",
    "submitEmployeeTask",
    "resubmitEmployeeTask",
    "reviewTaskApproval",
    "submitCrossDepartmentTask",
    "reviewTaskRouting",
    "activateReturnedTask",
  ],
  NotificationsContext: [
    "notifications",
    "unreadNotificationCount",
    "notificationLoadStatus",
    "notificationLoadError",
    "retryNotifications",
    "markNotificationRead",
    "markAllNotificationsRead",
  ],
  DeletionAuditContext: [
    "listDeletionAuditLogs",
  ],
  SettingsContext: [
    "settings",
    "updateSettings",
  ],
  PlatformContext: [
    "activeSupportSession",
    "supportAccessSessions",
    "resetDemoData",
    "startSupportAccess",
    "endSupportAccess",
    "getDashboardMetrics",
  ],
} as const;

const domainInterfaceNames = Object.keys(expectedDomainMembers) as Array<
  keyof typeof expectedDomainMembers
>;

function normalizeTypeText(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function digest(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function findInterface(name: string): ts.InterfaceDeclaration {
  const declaration = sourceFile.statements.find(
    (statement): statement is ts.InterfaceDeclaration =>
      ts.isInterfaceDeclaration(statement) && statement.name.text === name,
  );
  assert.ok(declaration, `${name} interface must exist`);
  return declaration;
}

function findTypeAlias(name: string): ts.TypeAliasDeclaration {
  const declaration = sourceFile.statements.find(
    (statement): statement is ts.TypeAliasDeclaration =>
      ts.isTypeAliasDeclaration(statement) && statement.name.text === name,
  );
  assert.ok(declaration, `${name} type alias must exist`);
  return declaration;
}

function memberSnapshot(declaration: ts.InterfaceDeclaration) {
  return declaration.members.map((member) => {
    assert.ok(
      ts.isPropertySignature(member) || ts.isMethodSignature(member),
      "contract members must be property or method signatures",
    );
    assert.ok(member.type, "contract members must declare a type");
    return {
      name: member.name.getText(sourceFile),
      optional: Boolean(member.questionToken),
      type: normalizeTypeText(member.type.getText(sourceFile)),
    };
  });
}

test("DataContextValue المركب يحافظ على كامل العقد الحالي", () => {
  const snapshot = domainInterfaceNames.flatMap((name) =>
    memberSnapshot(findInterface(name)),
  );
  const sortedSnapshot = [...snapshot].sort(({ name: left }, { name: right }) =>
    left.localeCompare(right),
  );

  assert.equal(snapshot.length, 100);
  assert.equal(new Set(snapshot.map(({ name }) => name)).size, 100);
  assert.deepEqual(
    sortedSnapshot.map(({ name }) => name),
    [...expectedDataContextMembers].sort((left, right) => left.localeCompare(right)),
  );
  assert.equal(
    digest(sortedSnapshot.filter(member => member.name !== "sessionAccess")),
    "ebf15b7fd0348e5674c8d8bfca13fbb0edbc27e415052f414dd49a0333b9a2d4",
  );
  assert.deepEqual(
    snapshot.filter(({ optional }) => optional).map(({ name }) => name),
    [],
  );
});

test("Domain interfaces تحتوي التقسيم المعتمد دون تداخل", () => {
  for (const name of domainInterfaceNames) {
    assert.deepEqual(
      memberSnapshot(findInterface(name)).map(({ name: memberName }) => memberName),
      expectedDomainMembers[name],
    );
  }

  const dataContextValue = findTypeAlias("DataContextValue");
  assert.ok(ts.isIntersectionTypeNode(dataContextValue.type));
  assert.deepEqual(
    dataContextValue.type.types.map((type) => type.getText(sourceFile)),
    domainInterfaceNames,
  );
  assert.deepEqual(typeAssertions, [true, true]);
});

test("Compatibility aliases تبقى ضمن DataContextValue", () => {
  const memberNames = new Set(
    domainInterfaceNames.flatMap((name) =>
      memberSnapshot(findInterface(name)).map(({ name: memberName }) => memberName),
    ),
  );

  for (const alias of expectedCompatibilityAliases) {
    assert.ok(memberNames.has(alias), `${alias} compatibility alias must remain`);
  }
});

test("DataActionResult وDataFilters يحافظان على العقد الحالي", () => {
  const dataActionResult = findTypeAlias("DataActionResult");
  const filters = memberSnapshot(findInterface("DataFilters"));

  assert.equal(normalizeTypeText(dataActionResult.type.getText(sourceFile)), "T | Promise<T>");
  assert.equal(
    digest(filters),
    "c67fee4c530a42af11ca11b328622ad44ad1da8b05881da2a1b00e8dd1b71da7",
  );
});
