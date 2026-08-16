import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { createElement } from "react";
import { renderToString } from "react-dom/server";

import {
  DataProviderError,
  GoalLimitError,
  ValidationError,
  applyGoalFilters,
  applyTaskFilters,
  useData,
} from "@/data/providers/data-provider";
import { DataContext as neutralDataContext, useData as neutralUseData } from "@/data/providers/context";
import {
  DataProviderError as NeutralDataProviderError,
  GoalLimitError as NeutralGoalLimitError,
  ValidationError as NeutralValidationError,
} from "@/data/providers/errors";
import {
  applyGoalFilters as neutralApplyGoalFilters,
  applyTaskFilters as neutralApplyTaskFilters,
} from "@/data/providers/filters";
import type { Goal, Task } from "@/types";

const mockProviderSource = readFileSync(
  new URL("../src/data/providers/data-provider.tsx", import.meta.url),
  "utf8",
);
const supabaseProviderSource = readFileSync(
  new URL("../src/data/providers/supabase-data-provider.tsx", import.meta.url),
  "utf8",
);
const contextSource = readFileSync(
  new URL("../src/data/providers/context.tsx", import.meta.url),
  "utf8",
);
const errorsSource = readFileSync(
  new URL("../src/data/providers/errors.ts", import.meta.url),
  "utf8",
);
const filtersSource = readFileSync(
  new URL("../src/data/providers/filters.ts", import.meta.url),
  "utf8",
);

function goal(overrides: Partial<Goal> = {}): Goal {
  return {
    id: "goal-1",
    title: "هدف أسبوعي",
    description: "وصف الهدف",
    type: "weekly",
    year: 2026,
    quarter: 3,
    month: 8,
    weekNumber: 33,
    departmentId: "department-requesting",
    ownerId: "user-1",
    parentGoalId: null,
    startDate: "2026-08-08",
    endDate: "2026-08-14",
    status: "in_progress",
    approvalStatus: "approved",
    submittedAt: "2026-08-01T08:00:00.000Z",
    submittedBy: "user-1",
    approvedAt: "2026-08-02T08:00:00.000Z",
    approvedBy: "user-2",
    approvalNote: null,
    taskCount: 0,
    completedTaskCount: 0,
    progress: 0,
    archivedAt: null,
    deletedAt: null,
    createdBy: "user-1",
    createdAt: "2026-08-01T08:00:00.000Z",
    updatedAt: "2026-08-01T08:00:00.000Z",
    ...overrides,
  };
}

function task(overrides: Partial<Task> = {}): Task {
  return {
    id: "task-1",
    title: "مهمة مشتركة",
    notes: "",
    day: "thursday",
    plannedDate: "2026-08-13",
    dueDate: "2026-08-14",
    departmentId: "department-executing",
    parentTaskId: null,
    requestingDepartmentId: "department-requesting",
    executingDepartmentId: "department-executing",
    responsibleSupervisorId: "user-2",
    requestedExecutingDepartmentId: "department-executing",
    routingStatus: "routed_external",
    routingSubmittedAt: "2026-08-10T08:00:00.000Z",
    routingReviewedAt: "2026-08-11T08:00:00.000Z",
    routingReviewedBy: "user-3",
    routingNote: null,
    executionMode: "employee",
    progress: 0,
    detailTaskCount: 0,
    completedDetailTaskCount: 0,
    goalId: null,
    assigneeIds: ["user-1"],
    priority: "high",
    status: "in_progress",
    approvalStatus: "approved",
    submittedAt: "2026-08-10T08:00:00.000Z",
    reviewedAt: "2026-08-11T08:00:00.000Z",
    reviewedBy: "user-3",
    approvalNote: null,
    completedAt: null,
    timerEnabled: false,
    estimatedMinutes: null,
    delayDays: 0,
    archivedAt: null,
    deletedAt: null,
    createdBy: "user-2",
    createdAt: "2026-08-10T08:00:00.000Z",
    updatedAt: "2026-08-11T08:00:00.000Z",
    ...overrides,
  };
}

test("useData خارج DataContext يحافظ على رسالة الخطأ العربية", () => {
  function Consumer() {
    useData();
    return null;
  }

  assert.throws(
    () => renderToString(createElement(Consumer)),
    (error: unknown) =>
      error instanceof Error &&
      error.message === "يجب استخدام useData داخل DataProvider",
  );
});

test("أخطاء مزود البيانات تحافظ على الأسماء والوراثة والخصائص الحالية", () => {
  const providerError = new DataProviderError("تعذر الحفظ");
  assert.equal(providerError.name, "DataProviderError");
  assert.equal(providerError.message, "تعذر الحفظ");
  assert.equal("code" in providerError, false);
  assert.ok(providerError instanceof Error);

  const validationError = new ValidationError("البيانات غير صحيحة");
  assert.equal(validationError.name, "ValidationError");
  assert.equal(validationError.message, "البيانات غير صحيحة");
  assert.equal("code" in validationError, false);
  assert.ok(validationError instanceof DataProviderError);
  assert.ok(validationError instanceof Error);

  const limitError = new GoalLimitError(15);
  assert.equal(limitError.name, "GoalLimitError");
  assert.equal(
    limitError.message,
    "تم الوصول إلى الحد الأعلى وهو 15 هدفًا لهذا القسم والفترة",
  );
  assert.equal(limitError.limit, 15);
  assert.equal("code" in limitError, false);
  assert.ok(limitError instanceof ValidationError);
  assert.ok(limitError instanceof DataProviderError);
  assert.ok(limitError instanceof Error);
});

test("applyGoalFilters يحافظ على شروط التصفية وترتيب النتائج", () => {
  const matching = goal();
  const archived = goal({ id: "goal-archived", archivedAt: "2026-08-15T08:00:00.000Z" });
  const other = goal({
    id: "goal-other",
    type: "monthly",
    year: 2025,
    quarter: 2,
    month: 5,
    weekNumber: null,
    departmentId: "department-other",
    ownerId: "user-9",
    status: "achieved",
  });
  const goals = [matching, archived, other];

  assert.deepEqual(applyGoalFilters(goals).map(({ id }) => id), ["goal-1", "goal-other"]);
  assert.deepEqual(
    applyGoalFilters(goals, { includeArchived: true }).map(({ id }) => id),
    ["goal-1", "goal-archived", "goal-other"],
  );
  assert.deepEqual(
    applyGoalFilters(goals, {
      year: 2026,
      quarter: 3,
      month: 8,
      weekNumber: 33,
      departmentId: "department-requesting",
      ownerId: "user-1",
      goalStatus: "in_progress",
      goalType: "weekly",
    }).map(({ id }) => id),
    ["goal-1"],
  );
  assert.deepEqual(goals, [matching, archived, other]);
});

test("applyTaskFilters يستبعد غير المعتمد والمؤرشف افتراضيًا", () => {
  const approved = task();
  const archived = task({ id: "task-archived", archivedAt: "2026-08-15T08:00:00.000Z" });
  const pending = task({ id: "task-pending", approvalStatus: "pending" });
  const tasks = [approved, archived, pending];

  assert.deepEqual(applyTaskFilters(tasks).map(({ id }) => id), ["task-1"]);
  assert.deepEqual(
    applyTaskFilters(tasks, { includeArchived: true }).map(({ id }) => id),
    ["task-1", "task-archived"],
  );
  assert.deepEqual(tasks, [approved, archived, pending]);
});

test("applyTaskFilters يحافظ على فلاتر الفترة والحالة والأولوية والمسؤول", () => {
  const matching = task();
  const other = task({
    id: "task-other",
    plannedDate: "2026-05-15",
    dueDate: "2026-05-16",
    status: "completed",
    priority: "low",
    assigneeIds: ["user-9"],
  });
  const tasks = [matching, other];

  assert.deepEqual(
    applyTaskFilters(tasks, {
      year: 2026,
      quarter: 3,
      month: 8,
      weekNumber: 33,
      taskStatus: "in_progress",
      priority: "high",
      assigneeId: "user-1",
    }).map(({ id }) => id),
    ["task-1"],
  );
  assert.deepEqual(
    applyTaskFilters(tasks, { ownerId: "user-9" }).map(({ id }) => id),
    ["task-other"],
  );
});

test("applyTaskFilters يطابق طرفي المهمة الرئيسية المشتركة وقسم المهمة التفصيلية", () => {
  const primary = task();
  const detail = task({
    id: "task-detail",
    parentTaskId: "task-parent",
    departmentId: "department-detail",
    requestingDepartmentId: "department-requesting",
    executingDepartmentId: "department-executing",
  });
  const tasks = [primary, detail];

  assert.deepEqual(
    applyTaskFilters(tasks, { departmentId: "department-requesting" }).map(({ id }) => id),
    ["task-1"],
  );
  assert.deepEqual(
    applyTaskFilters(tasks, { departmentId: "department-executing" }).map(({ id }) => id),
    ["task-1"],
  );
  assert.deepEqual(
    applyTaskFilters(tasks, { departmentId: "department-detail" }).map(({ id }) => id),
    ["task-detail"],
  );
});

test("المسار القديم يعيد تصدير نفس رموز الوحدات المحايدة", async () => {
  const oldModule = await import("@/data/providers/data-provider");

  assert.strictEqual(oldModule.DataContext, neutralDataContext);
  assert.strictEqual(oldModule.useData, neutralUseData);
  assert.strictEqual(oldModule.DataProviderError, NeutralDataProviderError);
  assert.strictEqual(oldModule.ValidationError, NeutralValidationError);
  assert.strictEqual(oldModule.GoalLimitError, NeutralGoalLimitError);
  assert.strictEqual(oldModule.applyGoalFilters, neutralApplyGoalFilters);
  assert.strictEqual(oldModule.applyTaskFilters, neutralApplyTaskFilters);
});

test("SupabaseDataProvider يعتمد على الوحدات المحايدة لا على Mock Provider", () => {
  assert.doesNotMatch(supabaseProviderSource, /from\s+["']\.\/data-provider["']/);
  assert.doesNotMatch(
    supabaseProviderSource,
    /from\s+["']@\/data\/providers\/data-provider["']/,
  );
  assert.match(supabaseProviderSource, /from\s+["']\.\/context["']/);
  assert.match(supabaseProviderSource, /from\s+["']\.\/errors["']/);
  assert.match(supabaseProviderSource, /from\s+["']\.\/filters["']/);
});

test("التعريفات المنقولة موجودة مرة واحدة وخارج Mock Provider", () => {
  assert.doesNotMatch(mockProviderSource, /const\s+DataContext\s*=\s*createContext/);
  assert.doesNotMatch(mockProviderSource, /class\s+DataProviderError\s+extends/);
  assert.doesNotMatch(mockProviderSource, /class\s+ValidationError\s+extends/);
  assert.doesNotMatch(mockProviderSource, /class\s+GoalLimitError\s+extends/);
  assert.doesNotMatch(mockProviderSource, /function\s+applyGoalFilters\s*\(/);
  assert.doesNotMatch(mockProviderSource, /function\s+applyTaskFilters\s*\(/);

  assert.equal((contextSource.match(/createContext<DataContextValue\s*\|\s*undefined>/g) ?? []).length, 1);
  assert.equal((errorsSource.match(/class\s+DataProviderError\s+extends/g) ?? []).length, 1);
  assert.equal((errorsSource.match(/class\s+ValidationError\s+extends/g) ?? []).length, 1);
  assert.equal((errorsSource.match(/class\s+GoalLimitError\s+extends/g) ?? []).length, 1);
  assert.equal((filtersSource.match(/function\s+applyGoalFilters\s*\(/g) ?? []).length, 1);
  assert.equal((filtersSource.match(/function\s+applyTaskFilters\s*\(/g) ?? []).length, 1);
});
