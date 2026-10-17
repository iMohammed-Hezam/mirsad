import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  canEmployeeUpdateTaskStatus,
  canTaskExecutorUpdateStatus,
  getEmployeeTaskStatusOptions,
} from "../src/lib/employee-tasks";
import { canEditTask, canViewTask } from "../src/lib/permissions";
import type { Task, User } from "../src/types";

const now = "2026-07-20T09:00:00.000Z";

const employee: User = {
  id: "employee-1",
  fullName: "نورة الحربي",
  email: "noura@example.com",
  username: "noura",
  role: "employee",
  departmentId: "marketing",
  departmentIds: ["marketing"],
  taskTimerEnabled: false,
  isActive: true,
  lastLoginAt: null,
  createdAt: now,
  updatedAt: now,
};

const supervisor: User = {
  ...employee,
  id: "supervisor-operations",
  fullName: "مشرف التشغيل",
  email: "operations.supervisor@example.com",
  username: "operations-supervisor",
  role: "department_supervisor",
  departmentId: "operations",
  departmentIds: ["operations"],
};

function task(overrides: Partial<Task> = {}): Task {
  return {
    id: "task-1",
    title: "إعداد خطة المحتوى",
    notes: "",
    day: "monday",
    plannedDate: "2026-07-20",
    dueDate: "2026-07-21",
    departmentId: "marketing",
    parentTaskId: null,
    requestingDepartmentId: "marketing",
    executingDepartmentId: "marketing",
    responsibleSupervisorId: "supervisor-1",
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
    assigneeIds: [employee.id],
    priority: "high",
    status: "not_started",
    approvalStatus: "approved",
    submittedAt: now,
    reviewedAt: now,
    reviewedBy: "supervisor-1",
    approvalNote: null,
    completedAt: null,
    timerEnabled: false,
    estimatedMinutes: null,
    delayDays: 0,
    archivedAt: null,
    deletedAt: null,
    createdBy: "supervisor-1",
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

test("الموظف يرى المهمة المسندة فقط ولا يمتلك صلاحية تعديل بياناتها", () => {
  assert.equal(canViewTask(employee, task()), true);
  assert.equal(canViewTask(employee, task({ assigneeIds: ["another-user"] })), false);
  assert.equal(canEditTask(employee, task()), false);
});

test("المشرف ينفذ مهمة مسندة من قسم آخر دون أن يديرها", () => {
  const crossDepartmentTask = task({
    departmentId: "marketing",
    assigneeIds: [supervisor.id],
  });

  assert.equal(canViewTask(supervisor, crossDepartmentTask), true);
  assert.equal(canEditTask(supervisor, crossDepartmentTask), false);
  assert.equal(
    canTaskExecutorUpdateStatus(supervisor, crossDepartmentTask, "in_progress"),
    true,
  );
  assert.equal(
    canTaskExecutorUpdateStatus(supervisor, crossDepartmentTask, "cancelled"),
    false,
  );
});

test("انتقالات حالة الموظف محصورة في البدء والتعليق والإكمال", () => {
  assert.deepEqual(getEmployeeTaskStatusOptions(task()), ["in_progress", "on_hold", "completed"]);
  assert.deepEqual(getEmployeeTaskStatusOptions(task({ status: "in_progress" })), ["on_hold", "completed"]);
  assert.deepEqual(getEmployeeTaskStatusOptions(task({ status: "overdue" })), ["completed"]);
  assert.deepEqual(getEmployeeTaskStatusOptions(task({ status: "completed" })), []);
  assert.equal(canEmployeeUpdateTaskStatus(employee, task(), "in_progress"), true);
  assert.equal(canEmployeeUpdateTaskStatus(employee, task(), "cancelled"), false);
});

test("واجهة الموظف ومساراتها موجودة في التطبيق", () => {
  const page = readFileSync(
    new URL("../src/features/employee/employee-workspace.tsx", import.meta.url),
    "utf8",
  );
  const router = readFileSync(
    new URL("../src/features/platform-router.tsx", import.meta.url),
    "utf8",
  );
  assert.match(page, /مساحة الموظف/);
  assert.match(page, /مهامي/);
  assert.match(page, /EmployeeTaskStatusActions/);
  assert.match(router, /section === "employee"/);
  assert.match(router, /section === "my-tasks"/);
});

test("ترحيل Supabase يفرض الإسناد ويستخدم دالة حالة ضيقة", () => {
  const migration = readFileSync(
    new URL(
      "../supabase/migrations/202607200003_employee_workspace.sql",
      import.meta.url,
    ),
    "utf8",
  );
  assert.match(migration, /is_task_assignee/);
  assert.match(migration, /employee_set_assigned_task_status/);
  assert.match(migration, /current_profile_role\(\) = 'employee'/);
  assert.match(migration, /returns setof public\.tasks/);
  assert.doesNotMatch(migration, /grant (insert|update|delete) on public\.tasks to authenticated/i);
});

test("حالة لم تُنجز لا تسمح بتغيير إضافي من الموظف", () => {
  assert.deepEqual(getEmployeeTaskStatusOptions(task({ status: "not_completed" })), []);
  assert.equal(canEmployeeUpdateTaskStatus(employee, task(), "not_completed"), false);
});

test("ترحيل عدم الإنجاز يفرض السبب ويغلق المؤقت ويحفظ السجل", () => {
  const migration = readFileSync(
    new URL(
      "../supabase/migrations/202607220002_task_non_completion.sql",
      import.meta.url,
    ),
    "utf8",
  );
  assert.match(migration, /task_non_completion_reports/);
  assert.match(migration, /employee_mark_task_not_completed/);
  assert.match(migration, /char_length\(v_reason\)/);
  assert.match(migration, /'completed', 'not_completed', 'cancelled'/);
  assert.match(migration, /resolve_task_non_completion_reports/);
});

test("المشرف والإدارة يريان وقت التنفيذ وأسباب عدم الإنجاز", () => {
  const tasksModule = readFileSync(
    new URL("../src/features/tasks/tasks-module.tsx", import.meta.url),
    "utf8",
  );
  const departmentDashboard = readFileSync(
    new URL("../src/features/dashboard/department-dashboard.tsx", import.meta.url),
    "utf8",
  );
  const managementDashboard = readFileSync(
    new URL("../src/features/dashboard/management-dashboard.tsx", import.meta.url),
    "utf8",
  );
  assert.match(tasksModule, /التنفيذ الآن ومدة العمل/);
  assert.match(tasksModule, /أسباب عدم الإنجاز/);
  assert.match(departmentDashboard, /تحتاج متابعة المشرف/);
  assert.match(managementDashboard, /مهام أُغلقت دون إنجاز/);
});

test("الموظف لا يستطيع إعادة فتح المهمة غير المنجزة من الخادم", () => {
  const migration = readFileSync(
    new URL(
      "../supabase/migrations/202607220003_protect_not_completed_reopen.sql",
      import.meta.url,
    ),
    "utf8",
  );
  assert.match(migration, /protect_not_completed_reopen/);
  assert.match(migration, /current_profile_role\(\) = 'employee'/);
});

test("نافذة سبب عدم الإنجاز تحافظ على تركيز حقل الكتابة", () => {
  const employeeWorkspace = readFileSync(
    new URL("../src/features/employee/employee-workspace.tsx", import.meta.url),
    "utf8",
  );
  const modal = readFileSync(
    new URL("../src/components/ui/modal.tsx", import.meta.url),
    "utf8",
  );
  assert.match(employeeWorkspace, /data-modal-autofocus/);
  assert.match(modal, /onOpenChangeRef/);
  assert.match(modal, /\[data-modal-autofocus\]/);
  assert.doesNotMatch(modal, /\[mounted, onOpenChange, open\]/);
});

test("سياسة قراءة المهام لا تعيد قراءة السجل أثناء إنشاء مهمة جديدة", () => {
  const migration = readFileSync(
    new URL(
      "../supabase/migrations/202607200004_task_insert_returning_fix.sql",
      import.meta.url,
    ),
    "utf8",
  );
  assert.match(migration, /public\.can_read_department\(department_id\)/);
  assert.match(migration, /public\.is_task_assignee\(id, auth\.uid\(\)\)/);
  assert.doesNotMatch(migration, /using \(public\.can_read_task\(id\)\)/);
});

test("سياسة المهام النهائية تحافظ على INSERT RETURNING بعد إضافة التفويض", () => {
  const migration = readFileSync(
    new URL(
      "../supabase/migrations/202608040001_task_insert_returning_rls_fix.sql",
      import.meta.url,
    ),
    "utf8",
  );

  assert.match(migration, /public\.can_read_department\(department_id\)/);
  assert.match(migration, /requesting_department_id = public\.current_profile_department_id\(\)/);
  assert.match(migration, /public\.is_task_assignee\(id, auth\.uid\(\)\)/);
  assert.doesNotMatch(migration, /using \(public\.can_read_task\(id\)\)/);
});

test("سجل أحداث المهمة غير قابل للتعديل ويسجل أول فتح مرة واحدة", () => {
  const migration = readFileSync(
    new URL(
      "../supabase/migrations/202607310001_task_activity_timeline.sql",
      import.meta.url,
    ),
    "utf8",
  );

  assert.match(migration, /create table if not exists public\.task_activity_events/);
  assert.match(migration, /task_activity_events_first_view_once_idx/);
  assert.match(migration, /create policy task_activity_events_read/);
  assert.match(migration, /create or replace function public\.record_task_first_view/);
  assert.match(migration, /task_assignees_log_activity/);
  assert.match(migration, /task_time_entries_log_activity/);
  assert.match(migration, /tasks_log_status_activity/);
  assert.match(migration, /revoke all on table public\.task_activity_events from anon, authenticated/);
  assert.doesNotMatch(
    migration,
    /grant (insert|update|delete) on table public\.task_activity_events to authenticated/i,
  );
});

test("تفاصيل المهمة تعرض الخط الزمني وتسجل أول فتح للموظف", () => {
  const tasksModule = readFileSync(
    new URL("../src/features/tasks/tasks-module.tsx", import.meta.url),
    "utf8",
  );

  assert.match(tasksModule, /الخط الزمني للمهمة/);
  assert.match(tasksModule, /detailActions\.recordTaskFirstView\(targetedTask\)/);
  assert.match(tasksModule, /activityLoaderRef\.current\(taskId\)/);
  assert.match(tasksModule, /event\.eventType === "first_viewed"/);
  assert.match(tasksModule, /يعرض إسنادك وإجراءاتك الشخصية فقط/);
});

test("ترحيل منفذ المهمة يفصل بين إدارة القسم والتنفيذ الشخصي", () => {
  const migration = readFileSync(
    new URL(
      "../supabase/migrations/202608010001_supervisor_task_execution.sql",
      import.meta.url,
    ),
    "utf8",
  );

  assert.match(migration, /current_profile_role\(\) in \('employee', 'department_supervisor'\)/);
  assert.match(migration, /can_read_assigned_task_department/);
  assert.match(migration, /can_executor_read_task_profile/);
  assert.match(migration, /profile_id = auth\.uid\(\)/);
  assert.match(migration, /employee_set_assigned_task_status/);
  assert.match(migration, /employee_start_task_timer/);
  assert.match(migration, /record_task_first_view/);
  assert.doesNotMatch(
    migration,
    /grant (insert|update|delete) on (table )?public\.tasks to authenticated/i,
  );
});

test("واجهة المشرف تفصل مهامه الشخصية عن مهام قسمه", () => {
  const workspace = readFileSync(
    new URL("../src/features/employee/employee-workspace.tsx", import.meta.url),
    "utf8",
  );
  const shell = readFileSync(
    new URL("../src/components/layout/app-shell.tsx", import.meta.url),
    "utf8",
  );

  assert.match(workspace, /task\.assigneeIds\.includes\(currentUser\.id\)/);
  assert.match(workspace, /مساحتك التنفيذية كمشرف/);
  assert.match(workspace, /صلاحية الإدارة تبقى محصورة في قسمك/);
  assert.match(shell, /supervisorExecutionNav/);
  assert.match(shell, /href: "\/my-tasks"/);
});
