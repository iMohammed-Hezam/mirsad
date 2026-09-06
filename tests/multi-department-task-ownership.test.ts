import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { canReviewTaskApproval, canViewTask, getSupervisorDepartmentIds } from "@/lib/permissions";
import {
  filterTaskApprovalsByDepartment,
  getActiveTaskDepartments,
  getEmployeeTaskDepartmentDefault,
  isTaskDepartmentSelectionAllowed,
} from "@/lib/task-approval";
import { getNotificationHref } from "@/lib/notification-routing";
import type { AppNotification, Department, Task, User } from "@/types";

const now = "2026-09-06T09:00:00.000Z";

function department(id: string, name: string, isActive = true): Department {
  return {
    id,
    name,
    slug: id,
    supervisionMode: "multiple",
    isActive,
    displayOrder: 1,
    createdAt: now,
    updatedAt: now,
  };
}

function user(overrides: Partial<User> = {}): User {
  return {
    id: "employee-1",
    fullName: "موظف متعدد الأقسام",
    email: "employee@example.com",
    username: "employee",
    role: "employee",
    departmentId: "department-a",
    departmentIds: ["department-a"],
    taskTimerEnabled: false,
    isActive: true,
    lastLoginAt: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function task(id: string, departmentId: string): Task {
  return {
    id,
    title: `مهمة ${id}`,
    notes: "",
    day: "sunday",
    plannedDate: "2026-09-06",
    dueDate: "2026-09-07",
    departmentId,
    parentTaskId: null,
    requestingDepartmentId: departmentId,
    executingDepartmentId: departmentId,
    responsibleSupervisorId: null,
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
    assigneeIds: [],
    priority: "medium",
    status: "not_started",
    approvalStatus: "pending",
    submittedAt: now,
    reviewedAt: null,
    reviewedBy: null,
    approvalNote: null,
    completedAt: null,
    timerEnabled: false,
    estimatedMinutes: null,
    delayDays: 0,
    archivedAt: null,
    deletedAt: null,
    createdBy: "employee-1",
    createdAt: now,
    updatedAt: now,
  };
}

const departmentA = department("department-a", "تقنية المعلومات");
const departmentB = department("department-b", "التسويق");
const departmentC = department("department-c", "خدمة العملاء");
const inactiveDepartment = department("department-inactive", "قسم معطل", false);

test("الموظف ذو العضوية الواحدة يستخدم قسمه الوحيد تلقائيًا", () => {
  const available = getActiveTaskDepartments(
    [departmentA.id],
    [departmentA, departmentB, inactiveDepartment],
  );

  assert.deepEqual(available.map(({ id }) => id), [departmentA.id]);
  assert.equal(getEmployeeTaskDepartmentDefault(available), departmentA.id);
  assert.equal(isTaskDepartmentSelectionAllowed(departmentA.id, available), true);
});

test("الموظف متعدد الأقسام يبدأ بلا اختيار ويستطيع اختيار القسم الإضافي", () => {
  const available = getActiveTaskDepartments(
    [departmentA.id, departmentB.id, inactiveDepartment.id],
    [departmentA, departmentB, departmentC, inactiveDepartment],
  );

  assert.deepEqual(available.map(({ id }) => id), [departmentA.id, departmentB.id]);
  assert.equal(getEmployeeTaskDepartmentDefault(available), "");
  assert.equal(isTaskDepartmentSelectionAllowed(departmentB.id, available), true);
  assert.equal(isTaskDepartmentSelectionAllowed(departmentC.id, available), false);
  assert.equal(isTaskDepartmentSelectionAllowed(inactiveDepartment.id, available), false);
});

test("تعديل الطلب المعاد يحافظ على قسم المهمة الأصلي", () => {
  const available = getActiveTaskDepartments(
    [departmentA.id, departmentB.id],
    [departmentA, departmentB],
  );

  assert.equal(
    getEmployeeTaskDepartmentDefault(available, departmentB.id),
    departmentB.id,
  );
});

test("نموذج الموظف يفرض الاختيار الصريح ويمرر القسم المحدد في Payload", () => {
  const source = readFileSync(
    new URL("../src/features/tasks/task-approval.tsx", import.meta.url),
    "utf8",
  );
  const formSource = source.slice(
    source.indexOf("export function EmployeeTaskRequestFormPage"),
    source.indexOf("function TaskRequestCard"),
  );

  assert.match(source, /departmentId: z\.string\(\)\.min\(1, "اختر قسم المهمة"\)/);
  assert.match(formSource, /availableDepartments\.length === 1/);
  assert.match(formSource, /getEmployeeTaskDepartmentDefault/);
  assert.match(formSource, /isTaskDepartmentSelectionAllowed\(values\.departmentId, availableDepartments\)/);
  assert.match(formSource, /form\.setError\("departmentId", \{ message: "اختر قسم المهمة" \}\)/);
  assert.match(formSource, /label="قسم المهمة"/);
  assert.match(formSource, /<option value="">اختر القسم<\/option>/);
  assert.match(formSource, /const payload: SubmitEmployeeTaskInput = \{\s*\.\.\.values/);
});

test("المشرف متعدد الأقسام يرى الطلبين ويستطيع تصفيتهما حسب القسم", () => {
  const supervisor = user({
    id: "supervisor-a-b",
    role: "department_supervisor",
    departmentIds: [departmentA.id, departmentB.id],
  });
  const taskA = task("task-a", departmentA.id);
  const taskB = task("task-b", departmentB.id);
  const taskC = task("task-c", departmentC.id);
  const accessible = [taskA, taskB, taskC].filter(
    (candidate) =>
      canViewTask(supervisor, candidate) &&
      canReviewTaskApproval(supervisor, candidate),
  );
  const supervisedDepartments = getActiveTaskDepartments(
    getSupervisorDepartmentIds(supervisor),
    [departmentA, departmentB, departmentC],
  );

  assert.deepEqual(accessible.map(({ id }) => id), [taskA.id, taskB.id]);
  assert.deepEqual(supervisedDepartments.map(({ id }) => id), [departmentA.id, departmentB.id]);
  assert.deepEqual(
    filterTaskApprovalsByDepartment(accessible, "all").map(({ id }) => id),
    [taskA.id, taskB.id],
  );
  assert.deepEqual(
    filterTaskApprovalsByDepartment(accessible, departmentA.id).map(({ id }) => id),
    [taskA.id],
  );
  assert.deepEqual(
    filterTaskApprovalsByDepartment(accessible, departmentB.id).map(({ id }) => id),
    [taskB.id],
  );
  assert.equal(supervisedDepartments.some(({ id }) => id === departmentC.id), false);
});

test("المشرف ذو القسم الواحد لا يحتاج فلترًا متعدد الأقسام", () => {
  const supervisor = user({
    id: "supervisor-a",
    role: "department_supervisor",
  });
  const supervisedDepartments = getActiveTaskDepartments(
    getSupervisorDepartmentIds(supervisor),
    [departmentA, departmentB],
  );

  assert.deepEqual(supervisedDepartments.map(({ id }) => id), [departmentA.id]);
  assert.equal(canViewTask(supervisor, task("task-b", departmentB.id)), false);
});

test("واجهة الاعتماد تفلتر بعد الصلاحيات وتعرض اسم القسم دون المعرّف", () => {
  const source = readFileSync(
    new URL("../src/features/tasks/task-approval.tsx", import.meta.url),
    "utf8",
  );
  const pageSource = source.slice(source.indexOf("export function TaskApprovalsPage"));

  assert.ok(
    pageSource.indexOf("canReviewTaskApproval(currentUser, task)") <
      pageSource.indexOf("filterTaskApprovalsByDepartment(accessiblePending, departmentFilter)"),
  );
  assert.match(pageSource, /supervisedDepartments\.length > 1/);
  assert.match(pageSource, /<option value="all">كل الأقسام<\/option>/);
  assert.match(pageSource, /supervisedDepartments\.map/);
  assert.match(pageSource, /department\?\.name \?\? "قسم غير معروف"/);
});

test("وضوح القسم موجود في جميع المهام وبطاقات الموظف والتفاصيل", () => {
  const tasksSource = readFileSync(
    new URL("../src/features/tasks/tasks-module.tsx", import.meta.url),
    "utf8",
  );
  const employeeSource = readFileSync(
    new URL("../src/features/employee/employee-workspace.tsx", import.meta.url),
    "utf8",
  );

  assert.match(tasksSource, /accessorKey: "departmentId", header: "القسم"/);
  assert.match(tasksSource, /<Select aria-label="القسم"/);
  assert.match(tasksSource, /eyebrow=\{`\$\{department\?\.name/);
  assert.match(employeeSource, /<Badge variant="outline">\{department\.name\}<\/Badge>/);
});

test("الإشعارات تبقى على وجهة الاعتماد دون تغيير Payload", () => {
  const notification = {
    type: "task_approval_submitted",
    taskId: "task-a",
    taskMessageId: null,
    goalId: null,
  } satisfies Pick<AppNotification, "type" | "taskId" | "taskMessageId" | "goalId">;

  assert.equal(getNotificationHref(notification), "/task-approvals?taskId=task-a");
  assert.equal(
    getNotificationHref({ ...notification, type: "task_approval_resubmitted" }),
    "/task-approvals?taskId=task-a",
  );
});
