import assert from "node:assert/strict";
import test from "node:test";

import {
  calculateSharedTaskMetrics,
  recalculateTaskHierarchy,
} from "../src/lib/task-hierarchy";
import type { Task } from "../src/types";

const now = "2026-08-01T09:00:00.000Z";

function task(id: string, overrides: Partial<Task> = {}): Task {
  return {
    id,
    title: id,
    notes: "",
    day: "saturday",
    plannedDate: "2026-08-01",
    dueDate: "2026-08-02",
    departmentId: "marketing",
    parentTaskId: null,
    requestingDepartmentId: "marketing",
    executingDepartmentId: "marketing",
    responsibleSupervisorId: "marketing-supervisor",
    requestedExecutingDepartmentId: null,
    routingStatus: "not_required",
    routingSubmittedAt: null,
    routingReviewedAt: null,
    routingReviewedBy: null,
    routingNote: null,
    executionMode: "employee",
    progress: 0,
    detailTaskCount: 0,
    completedDetailTaskCount: 0,
    goalId: null,
    assigneeIds: ["employee-1"],
    priority: "medium",
    status: "not_started",
    approvalStatus: "approved",
    submittedAt: now,
    reviewedAt: now,
    reviewedBy: "marketing-supervisor",
    approvalNote: null,
    completedAt: null,
    timerEnabled: false,
    estimatedMinutes: null,
    delayDays: 0,
    archivedAt: null,
    deletedAt: null,
    createdBy: "marketing-supervisor",
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

test("تقدم المهمة الرئيسية مشتق من التفاصيل الفعالة والملغى مستبعد", () => {
  const parent = task("parent", {
    executingDepartmentId: "operations",
    responsibleSupervisorId: "operations-supervisor",
    executionMode: "supervisor",
    assigneeIds: ["operations-supervisor"],
  });
  const tasks = recalculateTaskHierarchy([
    parent,
    task("child-completed", {
      parentTaskId: parent.id,
      departmentId: "operations",
      requestingDepartmentId: "marketing",
      executingDepartmentId: "operations",
      status: "completed",
      completedAt: now,
      goalId: "must-be-cleared",
    }),
    task("child-open", {
      parentTaskId: parent.id,
      departmentId: "operations",
      requestingDepartmentId: "marketing",
      executingDepartmentId: "operations",
      status: "in_progress",
    }),
    task("child-cancelled", {
      parentTaskId: parent.id,
      departmentId: "operations",
      requestingDepartmentId: "marketing",
      executingDepartmentId: "operations",
      status: "cancelled",
    }),
  ], now);

  const result = tasks.find((candidate) => candidate.id === parent.id);
  assert.equal(result?.detailTaskCount, 2);
  assert.equal(result?.completedDetailTaskCount, 1);
  assert.equal(result?.progress, 50);
  assert.equal(result?.status, "in_progress");
  assert.equal(tasks.find((candidate) => candidate.id === "child-completed")?.goalId, null);
});

test("المهمة المشتركة تعد مرة عالميًا وتظهر مساهمة للقسمين", () => {
  const shared = task("shared", {
    requestingDepartmentId: "marketing",
    executingDepartmentId: "operations",
    responsibleSupervisorId: "operations-supervisor",
    executionMode: "supervisor",
    status: "completed",
    completedAt: now,
  });
  const child = task("child", {
    parentTaskId: shared.id,
    departmentId: "operations",
    requestingDepartmentId: "marketing",
    executingDepartmentId: "operations",
    status: "completed",
    completedAt: now,
  });

  assert.equal(calculateSharedTaskMetrics([shared, child]).totalUnique, 1);
  assert.equal(calculateSharedTaskMetrics([shared, child], "marketing").outboundTotal, 1);
  assert.equal(calculateSharedTaskMetrics([shared, child], "operations").inboundTotal, 1);
  assert.equal(calculateSharedTaskMetrics([shared, child], "operations").executedCompleted, 1);
});
