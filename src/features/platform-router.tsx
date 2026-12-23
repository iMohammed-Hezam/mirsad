"use client";

import { useDashboardCoreState } from "@/data/providers/dashboard-core-state";
import { canCreateTaskInDepartment } from "@/lib/permissions";
import { useSupervisorFormResources } from "@/features/tasks/use-supervisor-form-resources";
import { Suspense } from "react";
import Link from "next/link";
import { Compass } from "lucide-react";
import { ManagementDashboard } from "@/features/dashboard/management-dashboard";
import { DepartmentDashboard } from "@/features/dashboard/department-dashboard";
import { GoalDetailsPage, GoalFormPage, GoalsPage } from "@/features/goals/goals-module";
import { GoalApprovalsPage } from "@/features/goals/goal-approval";
import { AllTasksPage, TaskDetailsPage, TaskFormPage, WeeklyTasksPage } from "@/features/tasks/tasks-module";
import { EmployeeTaskRequestFormPage, TaskApprovalsPage } from "@/features/tasks/task-approval";
import { useTargetedTaskEdit } from "@/features/tasks/use-targeted-task-edit";
import { TaskRoutingPage } from "@/features/tasks/task-routing";
import { CalendarPage } from "@/features/calendar/calendar-page";
import { ReportsPage } from "@/features/reports/reports-page";
import { ArchivePage } from "@/features/archive/archive-page";
import { ProfilePage } from "@/features/profile/profile-page";
import { EmployeeDashboard, MyTasksPage } from "@/features/employee/employee-workspace";
import {
  DatabaseStatusPage,
  DepartmentsAdminPage,
  IntegrationsAdminPage,
  SettingsAdminPage,
  SetupAdminPage,
  UsersAdminPage,
} from "@/features/admin/admin-pages";
import { Card, CardContent } from "@/components/ui";
import { useData } from "@/data/providers/data-provider";
import { HrWorkspacePage, PlatformAccessPage } from "@/features/platform/access-pages";
import { DeletionAuditPage } from "@/features/audit/deletion-audit-page";

export function PlatformRouter({ segments }: { segments: string[] }) {
  const [section = "dashboard", second, third] = segments;

  if (section === "platform") return <PlatformAccessPage />;
  if (section === "hr") return <HrWorkspacePage />;

  if (section === "dashboard") return <ManagementDashboard />;
  if (section === "department") return <DepartmentDashboard />;
  if (section === "employee") return <EmployeeDashboard />;
  if (section === "my-tasks") return <MyTasksPage />;
  if (section === "goal-approvals") return <GoalApprovalsPage />;
  if (section === "task-approvals") return <Suspense fallback={<RouteSkeleton />}><TaskApprovalsPage /></Suspense>;
  if (section === "task-routing") return <TaskRoutingPage />;
  if (section === "deletion-logs" && !second) return <DeletionAuditPage />;

  if (section === "goals") {
    if (!second) return <Suspense fallback={<RouteSkeleton />}><GoalsPage /></Suspense>;
    if (second === "new") return <GoalFormPage />;
    if (third === "edit") return <GoalFormPage goalId={second} />;
    return <GoalDetailsPage goalId={second} />;
  }

  if (section === "weekly") return <WeeklyTasksPage />;
  if (section === "tasks") {
    if (!second) return <Suspense fallback={<RouteSkeleton />}><AllTasksPage /></Suspense>;
    if (second === "new") return <Suspense fallback={<RouteSkeleton />}><TaskFormRoute /></Suspense>;
    if (third === "edit") return <Suspense fallback={<RouteSkeleton />}><TaskFormRoute taskId={second} /></Suspense>;
    return <TaskDetailsPage taskId={second} />;
  }

  if (section === "calendar") return <CalendarPage />;
  if (section === "reports") return <ReportsPage departmentOnly={second === "department"} />;
  if (section === "archive") return <ArchivePage />;
  if (section === "profile") return <ProfilePage />;

  if (section === "admin") {
    if (second === "users") return <UsersAdminPage />;
    if (second === "departments") return <DepartmentsAdminPage />;
    if (second === "settings") return <SettingsAdminPage />;
    if (second === "goal-limits") return <SettingsAdminPage limitsOnly />;
    if (second === "setup") return <SetupAdminPage />;
    if (second === "database") return <DatabaseStatusPage />;
    if (second === "integrations") return <IntegrationsAdminPage />;
  }

  return (
    <Card>
      <CardContent className="py-20 text-center">
        <Compass className="mx-auto h-12 w-12 text-slate-300" />
        <h1 className="mt-5 text-xl font-black text-[#123F5D]">الصفحة غير موجودة</h1>
        <p className="mt-2 text-sm text-slate-400">تعذر العثور على المسار المطلوب داخل مِرصد.</p>
        <Link className="mt-5 inline-flex rounded-xl bg-[#2F80ED] px-4 py-2.5 text-xs font-black text-white" href="/dashboard">العودة إلى لوحة التحكم</Link>
      </CardContent>
    </Card>
  );
}

function TaskFormRoute({ taskId }: { taskId?: string }) {
  const core = useDashboardCoreState();
  return <ScopedTaskFormRoute key={JSON.stringify([core.supervisorFormScope, taskId])}
    taskId={taskId} targetedSupervisor={Boolean(core.supervisorFormScope)} hasWorkspace={Boolean(core.hasFormWorkspace)} />;
}

function ScopedTaskFormRoute({ taskId, targetedSupervisor, hasWorkspace }: {
  taskId?: string; targetedSupervisor: boolean; hasWorkspace: boolean;
}) {
  const { currentUser } = useData();
  const resources = useSupervisorFormResources(currentUser, targetedSupervisor && !hasWorkspace);
  const edit = useTargetedTaskEdit(taskId);
  if (taskId && (edit.status === "idle" || edit.status === "loading")) {
    return <RouteSkeleton />;
  }
  if (taskId && edit.status === "error" && targetedSupervisor) {
    return <Card><CardContent className="py-16 text-center"><p>تعذر العثور على المهمة المطلوبة.</p><button type="button" onClick={edit.reload}>إعادة تحميل المهمة</button></CardContent></Card>;
  }
  if (taskId && (edit.status === "error" || !edit.task)) {
    return (
      <Card>
        <CardContent className="py-16 text-center text-sm text-slate-500">
          تعذر العثور على المهمة المطلوبة.
        </CardContent>
      </Card>
    );
  }
  if (!taskId && targetedSupervisor && !canCreateTaskInDepartment(currentUser, currentUser?.departmentId ?? "")) {
    return <Card><CardContent className="py-16 text-center">ليس لديك صلاحية إنشاء مهمة في هذا القسم.</CardContent></Card>;
  }
  return currentUser?.role === "employee"
    ? <EmployeeTaskRequestFormPage taskId={taskId} targetedTask={edit.task ?? undefined} />
    : <TaskFormPage taskId={taskId} targetedTask={edit.task ?? undefined} supervisorForm={targetedSupervisor ? resources : undefined} />;
}

function RouteSkeleton() {
  return <div className="space-y-4"><div className="h-20 animate-pulse rounded-2xl bg-slate-200" /><div className="h-96 animate-pulse rounded-2xl bg-white" /></div>;
}
