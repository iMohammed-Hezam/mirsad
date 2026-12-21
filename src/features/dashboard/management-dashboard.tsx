"use client";

import type { ColumnDef } from "@tanstack/react-table";
import {
  BadgeCheck,
  BarChart3,
  CalendarCheck2,
  CircleAlert,
  CircleDashed,
  CircleX,
  CheckCircle2,
  ClipboardCheck,
  Clock3,
  Filter,
  Goal as GoalIcon,
  Hourglass,
  Medal,
  PauseCircle,
  RefreshCcw,
  Target,
  Timer,
  TriangleAlert,
  UserRoundCheck,
  Share2,
  Route,
} from "lucide-react";
import { useMemo, useState } from "react";
import Link from "next/link";
import { differenceInCalendarDays, getMonth, getYear, parseISO } from "date-fns";
import { useData } from "@/data/providers/data-provider";
import { useDashboardCoreState } from "@/data/providers/dashboard-core-state";
import { DataTable } from "@/components/data-table";
import { PageHeader } from "@/components/page-header";
import { ApplicationSeasonsCarousel } from "@/features/seasons/application-workspace";
import { StatCard } from "@/components/stat-card";
import { Badge, Card, CardContent, CardHeader, CardTitle, Progress, Select, StatusBadge } from "@/components/ui";
import {
  DashboardCharts,
  type DeadlineComplianceData,
  type DepartmentPerformanceData,
  type GoalsByDepartmentData,
  type GoalTrendData,
  type TaskStatusData,
} from "@/features/dashboard/charts";
import { LiveExecutionPanel } from "@/features/dashboard/live-execution-panel";
import { ARABIC_MONTHS, formatAnnualWeekLabel, formatArabicDate } from "@/lib/date-utils";
import {
  getMonthWeekPeriod,
  getMonthWeeks,
} from "@/lib/calculations";
import { buildFilteredListHref, type DashboardQuery } from "@/lib/dashboard-navigation";
import { percent } from "@/lib/utils";
import { calculateSharedTaskMetrics, isPrimaryTask } from "@/lib/task-hierarchy";
import {
  TASK_PRIORITY_LABELS,
  TASK_STATUS_LABELS,
  type AssigneePerformance,
  type DepartmentPerformance,
  type Goal,
  type Task,
  type TaskPriority,
  type TaskStatus,
} from "@/types";

type Filters = {
  year: string;
  quarter: string;
  month: string;
  week: string;
  department: string;
  owner: string;
  status: string;
  priority: string;
};

function ratingLabel(score: number) {
  if (score >= 90) return { label: "ممتاز", variant: "green" as const };
  if (score >= 80) return { label: "جيد جدًا", variant: "blue" as const };
  if (score >= 65) return { label: "جيد", variant: "amber" as const };
  return { label: "يحتاج متابعة", variant: "red" as const };
}

function filteredByPeriod(date: string, filters: Filters): boolean {
  const parsed = parseISO(date);
  const weekPeriod = filters.week !== "all" ? getMonthWeekPeriod(parsed) : null;
  const year = getYear(parsed);
  const month = getMonth(parsed) + 1;
  if (filters.year !== "all" && year !== Number(filters.year)) return false;
  if (filters.quarter !== "all" && Math.ceil(month / 3) !== Number(filters.quarter)) return false;
  if (filters.month !== "all" && month !== Number(filters.month)) return false;
  if (weekPeriod && weekPeriod.weekNumber !== Number(filters.week)) return false;
  return true;
}

function computeDepartmentRows(
  departments: ReturnType<typeof useData>["departments"],
  goals: Goal[],
  tasks: Task[],
): DepartmentPerformance[] {
  return departments
    .filter((department) => department.isActive)
    .map((department) => {
      const departmentGoals = goals.filter((goal) => goal.departmentId === department.id && !["cancelled", "archived"].includes(goal.status));
      const departmentTasks = tasks.filter(
        (task) =>
          (task.requestingDepartmentId === department.id ||
            task.executingDepartmentId === department.id) &&
          task.status !== "cancelled",
      );
      const completed = departmentTasks.filter((task) => task.status === "completed");
      const goalRate = percent(departmentGoals.filter((goal) => goal.status === "achieved").length, departmentGoals.length);
      const taskRate = percent(completed.length, departmentTasks.length);
      const onTimeRate = percent(completed.filter((task) => task.delayDays === 0).length, completed.length);
      const score = Math.round(goalRate * 0.55 + taskRate * 0.3 + onTimeRate * 0.15);
      return {
        rank: 0,
        departmentId: department.id,
        departmentName: department.name,
        totalGoals: departmentGoals.length,
        achievedGoals: departmentGoals.filter((goal) => goal.status === "achieved").length,
        goalAchievementRate: goalRate,
        totalTasks: departmentTasks.length,
        completedTasks: completed.length,
        overdueTasks: departmentTasks.filter((task) => task.status === "overdue").length,
        taskCompletionRate: taskRate,
        onTimeRate,
        score,
        rating: score >= 90 ? "excellent" : score >= 80 ? "very_good" : score >= 65 ? "good" : "needs_attention",
      } satisfies DepartmentPerformance;
    })
    .sort((a, b) => b.goalAchievementRate - a.goalAchievementRate || b.taskCompletionRate - a.taskCompletionRate || b.onTimeRate - a.onTimeRate)
    .map((item, index) => ({ ...item, rank: index + 1 }));
}

function computeAssigneeRows(
  users: ReturnType<typeof useData>["users"],
  tasks: Task[],
): AssigneePerformance[] {
  return users
    .filter((user) => user.isActive)
    .map((user) => {
      const assigned = tasks.filter((task) => task.assigneeIds.includes(user.id) && task.status !== "cancelled");
      const completed = assigned.filter((task) => task.status === "completed");
      const completionRate = percent(completed.length, assigned.length);
      const onTimeRate = percent(completed.filter((task) => task.delayDays === 0).length, completed.length);
      const completionDurations = completed.map((task) =>
        Math.max(
          0,
          differenceInCalendarDays(
            parseISO(task.completedAt ?? task.updatedAt),
            parseISO(task.plannedDate),
          ),
        ),
      );
      const averageCompletionDays = completionDurations.length
        ? Math.round((completionDurations.reduce((sum, days) => sum + days, 0) / completionDurations.length) * 10) / 10
        : 0;
      const score = Math.round(completionRate * 0.7 + onTimeRate * 0.3);
      return {
        userId: user.id,
        userName: user.fullName,
        assignedTasks: assigned.length,
        completedTasks: completed.length,
        overdueTasks: assigned.filter((task) => task.status === "overdue").length,
        inProgressTasks: assigned.filter((task) => task.status === "in_progress").length,
        completionRate,
        onTimeRate,
        averageCompletionDays,
        score,
        rating: score >= 90 ? "excellent" : score >= 80 ? "very_good" : score >= 65 ? "good" : "needs_attention",
      } satisfies AssigneePerformance;
    })
    .filter((item) => item.assignedTasks > 0)
    .sort((a, b) => b.score - a.score);
}

export function ManagementDashboard() {
  const { goals, tasks, allTasks, departments, users, nonCompletionReports, isHydrated } = useData();
  const dashboardCoreState = useDashboardCoreState();
  const currentYear = new Date().getFullYear();
  const [filters, setFilters] = useState<Filters>({
    year: String(currentYear),
    quarter: "all",
    month: "all",
    week: "all",
    department: "all",
    owner: "all",
    status: "all",
    priority: "all",
  });

  const years = useMemo(
    () => Array.from(new Set([...goals.map((goal) => goal.year), ...tasks.map((task) => getYear(parseISO(task.plannedDate))), currentYear])).sort((a, b) => b - a),
    [currentYear, goals, tasks],
  );

  const allowedMonths = useMemo(() => {
    if (filters.quarter === "all") return ARABIC_MONTHS.map((label, index) => ({ label, value: String(index + 1) }));
    const start = (Number(filters.quarter) - 1) * 3;
    return ARABIC_MONTHS.slice(start, start + 3).map((label, index) => ({ label, value: String(start + index + 1) }));
  }, [filters.quarter]);

  const monthWeeks = useMemo(() => {
    if (filters.year === "all" || filters.month === "all") return [];
    return getMonthWeeks(Number(filters.year), Number(filters.month));
  }, [filters.month, filters.year]);

  const visibleGoals = useMemo(
    () =>
      goals.filter((goal) => {
        if (goal.deletedAt || goal.archivedAt || goal.approvalStatus !== "approved") return false;
        if (filters.year !== "all" && goal.year !== Number(filters.year)) return false;
        if (filters.quarter !== "all" && goal.quarter !== Number(filters.quarter)) return false;
        if (filters.month !== "all" && goal.month !== Number(filters.month)) return false;
        if (filters.week !== "all" && goal.weekNumber !== Number(filters.week)) return false;
        if (filters.department !== "all" && goal.departmentId !== filters.department) return false;
        if (filters.owner !== "all" && goal.ownerId !== filters.owner) return false;
        return true;
      }),
    [filters, goals],
  );

  const visibleTasks = useMemo(
    () =>
      tasks.filter((task) => {
        if (task.deletedAt || task.archivedAt) return false;
        if (!filteredByPeriod(task.plannedDate, filters)) return false;
        if (filters.department !== "all") {
          const related = isPrimaryTask(task)
            ? task.requestingDepartmentId === filters.department ||
              task.executingDepartmentId === filters.department
            : task.departmentId === filters.department;
          if (!related) return false;
        }
        if (filters.owner !== "all" && !task.assigneeIds.includes(filters.owner)) return false;
        if (filters.status !== "all" && task.status !== filters.status) return false;
        if (filters.priority !== "all" && task.priority !== filters.priority) return false;
        return true;
      }),
    [filters, tasks],
  );

  const pendingApprovalGoals = goals.filter((goal) => {
    if (goal.deletedAt || goal.archivedAt || goal.approvalStatus !== "pending") return false;
    if (filters.year !== "all" && goal.year !== Number(filters.year)) return false;
    if (filters.quarter !== "all" && goal.quarter !== Number(filters.quarter)) return false;
    if (filters.month !== "all" && goal.month !== Number(filters.month)) return false;
    if (filters.week !== "all" && goal.weekNumber !== Number(filters.week)) return false;
    if (filters.department !== "all" && goal.departmentId !== filters.department) return false;
    if (filters.owner !== "all" && goal.ownerId !== filters.owner) return false;
    return true;
  });
  const pendingRoutingTasks = allTasks.filter(
    (task) => !task.deletedAt && task.routingStatus === "pending_management",
  );

  const goalTotal = visibleGoals.filter((goal) => goal.status !== "cancelled").length;
  const achievedGoals = visibleGoals.filter((goal) => goal.status === "achieved").length;
  const taskActive = visibleTasks.filter((task) => task.status !== "cancelled");
  const primaryTaskActive = taskActive.filter(isPrimaryTask);
  const taskCompleted = primaryTaskActive.filter((task) => task.status === "completed");
  const taskNotCompleted = primaryTaskActive.filter((task) => task.status === "not_completed");
  const sharedMetrics = calculateSharedTaskMetrics(primaryTaskActive);
  const sharedTasks = primaryTaskActive
    .filter((task) => task.requestingDepartmentId !== task.executingDepartmentId)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const visibleTaskIds = new Set(visibleTasks.map((task) => task.id));
  const visibleNonCompletionReports = nonCompletionReports
    .filter((report) => visibleTaskIds.has(report.taskId) && !report.resolvedAt)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const onTimeCompleted = taskCompleted.filter((task) => task.delayDays === 0);
  const completionDurations = taskCompleted.map((task) =>
    Math.max(
      0,
      differenceInCalendarDays(
        parseISO(task.completedAt ?? task.updatedAt),
        parseISO(task.plannedDate),
      ),
    ),
  );
  const averageDuration = completionDurations.length ? Math.round((completionDurations.reduce((sum, value) => sum + value, 0) / completionDurations.length) * 10) / 10 : 0;
  const goalListHref = (overrides: DashboardQuery = {}) => buildFilteredListHref(
    "/goals",
    {
      year: filters.year,
      quarter: filters.quarter,
      month: filters.month,
      week: filters.week,
      department: filters.department,
      owner: filters.owner,
      scope: "active",
      source: "dashboard",
    },
    overrides,
  );
  const taskListHref = (overrides: DashboardQuery = {}) => buildFilteredListHref(
    "/tasks",
    {
      year: filters.year,
      quarter: filters.quarter,
      month: filters.month,
      week: filters.week,
      department: filters.department,
      assignee: filters.owner,
      status: filters.status,
      priority: filters.priority,
      scope: "active",
      source: "dashboard",
    },
    overrides,
  );

  const departmentRows = useMemo(() => computeDepartmentRows(departments, visibleGoals, visibleTasks.filter(isPrimaryTask)), [departments, visibleGoals, visibleTasks]);
  const assigneeRows = useMemo(() => computeAssigneeRows(users, visibleTasks), [users, visibleTasks]);

  const chartData = (() => {
    const departmentPerformance: DepartmentPerformanceData[] = departmentRows.map((item) => ({
      department: item.departmentName,
      goalAchievementRate: item.goalAchievementRate,
      taskCompletionRate: item.taskCompletionRate,
      onTimeRate: item.onTimeRate,
    }));
    const taskStatuses: TaskStatusData[] = (Object.keys(TASK_STATUS_LABELS) as TaskStatus[])
      .map((status) => ({ status: TASK_STATUS_LABELS[status], value: primaryTaskActive.filter((task) => task.status === status).length }))
      .filter((item) => item.value > 0);
    const goalTrend: GoalTrendData[] = ARABIC_MONTHS.map((month, index) => {
      const items = goals.filter((goal) => goal.year === Number(filters.year) && (goal.month === index + 1 || (!goal.month && getMonth(parseISO(goal.startDate)) === index)) && (filters.department === "all" || goal.departmentId === filters.department));
      return { month: month.slice(0, 3), achievementRate: percent(items.filter((goal) => goal.status === "achieved").length, items.length), targetRate: 80 };
    });
    const deadlineCompliance: DeadlineComplianceData[] = [
      { label: "في الموعد", value: onTimeCompleted.length },
      { label: "بعد الموعد", value: taskCompleted.filter((task) => task.delayDays > 0).length },
    ];
    const goalsByDepartment: GoalsByDepartmentData[] = departments.filter((department) => department.isActive).map((department) => {
      const items = visibleGoals.filter((goal) => goal.departmentId === department.id);
      return {
        department: department.name,
        achieved: items.filter((goal) => goal.status === "achieved").length,
        notAchieved: items.filter((goal) => goal.status === "not_achieved").length,
        inProgress: items.filter((goal) => goal.status === "in_progress").length,
      };
    });
    return { departmentPerformance, taskStatuses, goalTrend, deadlineCompliance, goalsByDepartment };
  })();

  const departmentColumns: ColumnDef<DepartmentPerformance, unknown>[] = [
    {
      accessorKey: "rank",
      header: "الترتيب",
      cell: ({ row }) => (
        <span className={`grid h-8 w-8 place-items-center rounded-lg text-xs font-black ${row.original.rank <= 3 ? "bg-[#FFF7E4] text-[#D99A1E]" : "bg-slate-100 text-slate-500"}`}>
          {row.original.rank}
        </span>
      ),
    },
    { accessorKey: "departmentName", header: "القسم", cell: ({ row }) => <span className="font-black text-[#123F5D]">{row.original.departmentName}</span> },
    { accessorKey: "totalGoals", header: "الأهداف" },
    { accessorKey: "achievedGoals", header: "المحققة" },
    {
      accessorKey: "goalAchievementRate",
      header: "تحقيق الأهداف",
      cell: ({ row }) => <div className="w-32"><Progress value={row.original.goalAchievementRate} showValue size="sm" color={row.original.goalAchievementRate >= 80 ? "green" : "blue"} /></div>,
    },
    { accessorKey: "totalTasks", header: "المهام" },
    { accessorKey: "completedTasks", header: "المكتملة" },
    { accessorKey: "overdueTasks", header: "المتأخرة", cell: ({ row }) => <span className={row.original.overdueTasks ? "font-black text-[#D64545]" : "text-slate-400"}>{row.original.overdueTasks}</span> },
    { accessorKey: "taskCompletionRate", header: "إنجاز المهام", cell: ({ row }) => `${row.original.taskCompletionRate}٪` },
    { accessorKey: "onTimeRate", header: "في الموعد", cell: ({ row }) => `${row.original.onTimeRate}٪` },
    { accessorKey: "score", header: "التقييم", cell: ({ row }) => { const rating = ratingLabel(row.original.score); return <Badge variant={rating.variant}>{rating.label}</Badge>; } },
  ];

  return (
    <div>
      <PageHeader
        eyebrow="نظرة تنفيذية"
        title="لوحة الإدارة العامة"
        description="صورة موحدة لأداء الأهداف والمهام عبر جميع الأقسام، قابلة للتصفية حتى مستوى الأسبوع والمسؤول."
        icon={BarChart3}
        actions={
          <button
            className="focus-ring inline-flex h-10 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-xs font-bold text-slate-600 hover:bg-slate-50"
            onClick={() => setFilters({ year: String(currentYear), quarter: "all", month: "all", week: "all", department: "all", owner: "all", status: "all", priority: "all" })}
            type="button"
          >
            <RefreshCcw className="h-4 w-4" /> إعادة الضبط
          </button>
        }
      />

      <Card className="no-print mb-6 overflow-visible">
        <CardContent className="py-4">
          <div className="mb-3 flex items-center gap-2 text-xs font-black text-[#123F5D]">
            <Filter className="h-4 w-4 text-[#2F80ED]" /> تصفية المؤشرات
            <Badge variant="blue" className="mr-auto">الفلاتر مترابطة</Badge>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-8">
            <Select aria-label="السنة" value={filters.year} onChange={(event) => setFilters((current) => ({ ...current, year: event.target.value, week: "all" }))}>
              <option value="all">كل السنوات</option>
              {years.map((year) => <option key={year} value={year}>{year}</option>)}
            </Select>
            <Select aria-label="الربع" value={filters.quarter} onChange={(event) => setFilters((current) => {
              const quarter = event.target.value;
              const monthMatches = current.month === "all" || quarter === "all" || Math.ceil(Number(current.month) / 3) === Number(quarter);
              return { ...current, quarter, month: monthMatches ? current.month : "all", week: monthMatches ? current.week : "all" };
            })}>
              <option value="all">كل الأرباع</option>
              {[1, 2, 3, 4].map((quarter) => <option key={quarter} value={quarter}>الربع {quarter}</option>)}
            </Select>
            <Select aria-label="الشهر" value={filters.month} onChange={(event) => setFilters((current) => ({ ...current, month: event.target.value, week: "all" }))}>
              <option value="all">كل الأشهر</option>
              {allowedMonths.map((month) => <option key={month.value} value={month.value}>{month.label}</option>)}
            </Select>
            <Select aria-label="الأسبوع" value={filters.week} onChange={(event) => setFilters((current) => ({ ...current, week: event.target.value }))} disabled={filters.year === "all" || filters.month === "all"}>
              <option value="all">كل الأسابيع</option>
              {monthWeeks.map((week) => <option key={week.weekNumber} value={week.weekNumber}>{formatAnnualWeekLabel(week)}</option>)}
            </Select>
            <Select aria-label="القسم" value={filters.department} onChange={(event) => setFilters((current) => ({ ...current, department: event.target.value, owner: "all" }))}>
              <option value="all">كل الأقسام</option>
              {departments.filter((department) => department.isActive).map((department) => <option key={department.id} value={department.id}>{department.name}</option>)}
            </Select>
            <Select aria-label="المسؤول" value={filters.owner} onChange={(event) => setFilters((current) => ({ ...current, owner: event.target.value }))}>
              <option value="all">كل المسؤولين</option>
              {users.filter((user) => user.isActive && (filters.department === "all" || user.departmentIds.includes(filters.department))).map((user) => <option key={user.id} value={user.id}>{user.fullName}</option>)}
            </Select>
            <Select aria-label="حالة المهمة" value={filters.status} onChange={(event) => setFilters((current) => ({ ...current, status: event.target.value }))}>
              <option value="all">كل الحالات</option>
              {(Object.keys(TASK_STATUS_LABELS) as TaskStatus[]).map((status) => <option key={status} value={status}>{TASK_STATUS_LABELS[status]}</option>)}
            </Select>
            <Select aria-label="الأولوية" value={filters.priority} onChange={(event) => setFilters((current) => ({ ...current, priority: event.target.value }))}>
              <option value="all">كل الأولويات</option>
              {(Object.keys(TASK_PRIORITY_LABELS) as TaskPriority[]).map((priority) => <option key={priority} value={priority}>{TASK_PRIORITY_LABELS[priority]}</option>)}
            </Select>
          </div>
        </CardContent>
      </Card>

      <ApplicationSeasonsCarousel/>
      <section aria-labelledby="goal-kpis">
        <div className="mb-3 flex items-center gap-2">
          <Target className="h-4.5 w-4.5 text-[#2F80ED]" />
          <h2 id="goal-kpis" className="text-sm font-black text-[#123F5D]">مؤشرات الأهداف</h2>
        </div>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-6">
          <StatCard href={goalListHref()} label="إجمالي الأهداف" value={goalTotal} icon={GoalIcon} tone="navy" />
          <StatCard href={goalListHref({ status: "achieved" })} label="أهداف محققة" value={achievedGoals} icon={BadgeCheck} tone="green" />
          <StatCard href={goalListHref({ status: "not_achieved" })} label="غير محققة" value={visibleGoals.filter((goal) => goal.status === "not_achieved").length} icon={CircleAlert} tone="red" />
          <StatCard href={goalListHref({ status: "in_progress" })} label="قيد التنفيذ" value={visibleGoals.filter((goal) => goal.status === "in_progress").length} icon={CircleDashed} tone="blue" />
          <StatCard href="/goal-approvals" label="بانتظار الاعتماد" value={pendingApprovalGoals.length} icon={Hourglass} tone="amber" />
          <StatCard href={goalListHref({ status: "achieved" })} label="نسبة تحقيق الأهداف" value={`${percent(achievedGoals, goalTotal)}٪`} icon={Target} tone="green" trend={6} />
        </div>
      </section>

      <section className="mt-7" aria-labelledby="task-kpis">
        <div className="mb-3 flex items-center gap-2">
          <ClipboardCheck className="h-4.5 w-4.5 text-[#2F80ED]" />
          <h2 id="task-kpis" className="text-sm font-black text-[#123F5D]">مؤشرات المهام</h2>
        </div>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
          <StatCard href={taskListHref()} label="إجمالي المهام" value={primaryTaskActive.length} icon={ClipboardCheck} tone="navy" />
          <StatCard href={taskListHref({ status: "completed" })} label="مكتملة" value={taskCompleted.length} icon={CalendarCheck2} tone="green" />
          <StatCard href={taskListHref({ status: "not_completed" })} label="لم تُنجز" value={taskNotCompleted.length} icon={CircleX} tone="red" />
          <StatCard href={taskListHref({ status: "overdue" })} label="متأخرة" value={primaryTaskActive.filter((task) => task.status === "overdue").length} icon={TriangleAlert} tone="red" />
          <StatCard href={taskListHref({ status: "in_progress" })} label="قيد التنفيذ" value={primaryTaskActive.filter((task) => task.status === "in_progress").length} icon={Clock3} tone="blue" />
          <StatCard href={taskListHref({ status: "on_hold" })} label="معلقة" value={primaryTaskActive.filter((task) => task.status === "on_hold").length} icon={PauseCircle} tone="amber" />
          <StatCard href={taskListHref({ priority: "high" })} label="أولوية عالية" value={primaryTaskActive.filter((task) => task.priority === "high").length} icon={CircleAlert} tone="amber" />
          <StatCard href={taskListHref({ status: "completed" })} label="نسبة إنجاز المهام" value={`${percent(taskCompleted.length, primaryTaskActive.length)}٪`} icon={UserRoundCheck} tone="green" trend={4} />
          <StatCard href={taskListHref({ status: "completed" })} label="متوسط مدة الإنجاز" value={`${averageDuration} يوم`} icon={Timer} tone="blue" />
          <StatCard href={taskListHref({ status: "completed", timing: "on_time" })} label="الإنجاز في الموعد" value={`${percent(onTimeCompleted.length, taskCompleted.length)}٪`} icon={CalendarCheck2} tone="green" trend={2} />
          <StatCard href="/task-routing" label="بانتظار التوجيه" value={pendingRoutingTasks.length} icon={Route} tone="amber" />
        </div>
      </section>

      <section className="mt-7" aria-labelledby="shared-kpis">
        <div className="mb-3 flex items-center gap-2">
          <Share2 className="h-4.5 w-4.5 text-[#2F80ED]" />
          <h2 id="shared-kpis" className="text-sm font-black text-[#123F5D]">الإنجاز المشترك بين الأقسام</h2>
        </div>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard href={taskListHref({ collaboration: "shared" })} label="مهام مشتركة" value={sharedMetrics.sharedTotal} icon={Share2} tone="blue" />
          <StatCard href={taskListHref({ collaboration: "shared", status: "completed" })} label="مشتركة مكتملة" value={sharedMetrics.sharedCompleted} icon={CheckCircle2} tone="green" />
          <StatCard href={taskListHref({ collaboration: "internal", status: "completed" })} label="إنجاز داخلي" value={sharedMetrics.internalCompleted} icon={ClipboardCheck} tone="navy" />
          <StatCard href={taskListHref({ collaboration: "shared" })} label="نسبة إنجاز المشتركة" value={`${percent(sharedMetrics.sharedCompleted, sharedMetrics.sharedTotal)}٪`} icon={UserRoundCheck} tone="green" />
        </div>
        {sharedTasks.length ? (
          <Card className="mt-4 border-blue-100">
            <CardHeader className="flex-row items-center justify-between"><div><CardTitle>تفاصيل المهام المشتركة</CardTitle><p className="mt-1 text-xs text-slate-500">آخر المهام مع القسم الطالب والمنفذ والمسؤول وموعد الاستحقاق.</p></div><Link className="text-xs font-black text-[#2F80ED]" href={taskListHref({ collaboration: "shared" })}>عرض الكل ←</Link></CardHeader>
            <CardContent className="grid gap-3 lg:grid-cols-2">
              {sharedTasks.slice(0, 6).map((task) => {
                const requesting = departments.find((item) => item.id === task.requestingDepartmentId);
                const executing = departments.find((item) => item.id === task.executingDepartmentId);
                const responsible = users.find((user) => user.id === task.responsibleSupervisorId) ?? users.find((user) => task.assigneeIds.includes(user.id));
                return <Link key={task.id} href={`/tasks/${task.id}`} className="rounded-xl border border-slate-100 p-4 transition hover:border-blue-200 hover:bg-blue-50/25"><div className="flex items-start justify-between gap-3"><div><p className="text-xs font-black text-[#123F5D]">{task.title}</p><p className="mt-1 text-[10px] text-slate-400">{requesting?.name ?? "—"} ← {executing?.name ?? "—"}</p></div><StatusBadge status={TASK_STATUS_LABELS[task.status]} /></div><div className="mt-3 flex flex-wrap gap-2 text-[10px] text-slate-500"><Badge variant="outline">{responsible?.fullName ?? "غير مسندة"}</Badge><span>الاستحقاق {formatArabicDate(task.dueDate, "d MMM yyyy")}</span></div></Link>;
              })}
            </CardContent>
          </Card>
        ) : null}
      </section>

      <LiveExecutionPanel
        tasks={visibleTasks}
        refreshRevision={dashboardCoreState.refreshRevision}
        showDepartment
        description="متابعة التنفيذ الحي عبر جميع الأقسام ضمن الفلاتر الحالية، مع إظهار الموظف والمهمة والقسم."
      />

      {!isHydrated && dashboardCoreState.secondaryStatus === "pending" ? (
        <section className="mt-7" aria-label="جارٍ تحميل تقارير عدم الإنجاز">
          <Card className="border-red-100">
            <CardHeader><CardTitle>مهام أُغلقت دون إنجاز</CardTitle></CardHeader>
            <CardContent><div className="h-24 animate-pulse rounded-xl bg-slate-100" /></CardContent>
          </Card>
        </section>
      ) : !isHydrated && dashboardCoreState.secondaryStatus === "error" ? (
        <section className="mt-7">
          <Card className="border-red-100">
            <CardContent className="py-6 text-center">
              <p className="text-xs font-bold text-[#D64545]">تعذر تحميل أسباب عدم الإنجاز فقط.</p>
              <button className="focus-ring mt-3 rounded-xl border border-slate-200 px-4 py-2 text-xs font-bold text-[#123F5D]" onClick={() => dashboardCoreState.retrySecondary?.()} type="button">إعادة المحاولة</button>
            </CardContent>
          </Card>
        </section>
      ) : visibleNonCompletionReports.length ? (
        <section className="mt-7">
          <Card className="border-red-100">
            <CardHeader className="flex-row items-center justify-between">
              <div><CardTitle>مهام أُغلقت دون إنجاز</CardTitle><p className="mt-1 text-xs text-slate-500">أحدث الأسباب التي سجلها الموظفون ضمن الفلاتر الحالية.</p></div>
              <Badge variant="red">{visibleNonCompletionReports.length} مهمة</Badge>
            </CardHeader>
            <CardContent className="grid gap-3 lg:grid-cols-2">
              {visibleNonCompletionReports.slice(0, 6).map((report) => {
                const task = visibleTasks.find((candidate) => candidate.id === report.taskId);
                const reporter = users.find((user) => user.id === report.profileId);
                const department = departments.find((item) => item.id === task?.departmentId);
                if (!task) return null;
                return (
                  <Link key={report.id} href={`/tasks/${task.id}`} className="rounded-xl border border-red-100 bg-red-50/35 p-4 transition hover:border-red-200 hover:bg-red-50">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-xs font-black text-[#123F5D]">{task.title}</p>
                      <Badge variant="outline">{department?.name ?? "القسم"}</Badge>
                    </div>
                    <p className="mt-2 line-clamp-2 text-xs leading-6 text-slate-600">{report.reason}</p>
                    <p className="mt-2 text-[10px] text-slate-400">{reporter?.fullName ?? "موظف"} • {formatArabicDate(report.createdAt, "d MMM yyyy، HH:mm")}</p>
                  </Link>
                );
              })}
            </CardContent>
          </Card>
        </section>
      ) : null}

      <div className="mt-7">
        <DashboardCharts {...chartData} />
      </div>

      <section className="mt-7">
        <div className="mb-3 flex items-center gap-2">
          <Medal className="h-4.5 w-4.5 text-[#D99A1E]" />
          <h2 className="text-sm font-black text-[#123F5D]">ترتيب أداء الأقسام</h2>
        </div>
        <DataTable columns={departmentColumns} data={departmentRows} pageSize={7} />
      </section>

      <section className="mt-7 grid gap-5 xl:grid-cols-[1.5fr_.5fr]">
        <Card>
          <CardHeader className="flex-row items-center justify-between">
            <div>
              <CardTitle>أداء المسؤولين</CardTitle>
              <p className="mt-1 text-xs text-slate-500">جميع المستخدمين الذين أُسندت إليهم مهام ضمن الفترة.</p>
            </div>
            <span title="التقييم المركب = 70% من نسبة إنجاز المهام + 30% من نسبة الإنجاز في الموعد">
              <Badge variant="outline">المعادلة ⓘ</Badge>
            </span>
          </CardHeader>
          <CardContent className="space-y-3">
            {assigneeRows.slice(0, 6).map((assignee, index) => (
              <div key={assignee.userId} className="grid items-center gap-3 rounded-xl border border-slate-100 p-3 sm:grid-cols-[auto_1fr_auto]">
                <span className="grid h-8 w-8 place-items-center rounded-lg bg-slate-100 text-xs font-black text-slate-500">{index + 1}</span>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="truncate text-xs font-black text-[#123F5D]">{assignee.userName}</p>
                    <p className="text-[10px] text-slate-400">{assignee.completedTasks} من {assignee.assignedTasks} مكتملة</p>
                  </div>
                  <Progress value={assignee.score} color={assignee.score >= 80 ? "green" : "blue"} size="sm" className="mt-2" />
                </div>
                <div className="text-left">
                  <p className="text-xl font-black text-[#123F5D]">{assignee.score}٪</p>
                  <p className="text-[9px] text-slate-400">في الموعد {assignee.onTimeRate}٪</p>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card className="bg-[#123F5D] text-white">
          <CardContent className="flex h-full min-h-72 flex-col justify-between p-6">
            <div>
              <span className="grid h-11 w-11 place-items-center rounded-xl bg-white/10 text-[#70B0FF]"><BarChart3 className="h-5 w-5" /></span>
              <h3 className="mt-5 text-xl font-black">قراءة سريعة</h3>
              <p className="mt-2 text-xs leading-6 text-white/60">
                أفضل ترتيب يذهب للقسم الأعلى في تحقيق الأهداف، ثم إنجاز المهام، ثم الالتزام بالموعد عند التساوي.
              </p>
            </div>
            <div className="mt-8 border-t border-white/10 pt-5">
              <p className="text-[10px] text-white/40">القسم المتصدر</p>
              <p className="mt-1 text-lg font-black">{departmentRows[0]?.departmentName ?? "لا توجد بيانات"}</p>
              <p className="mt-1 text-xs text-[#A9D1FF]">تحقيق أهداف {departmentRows[0]?.goalAchievementRate ?? 0}٪</p>
            </div>
          </CardContent>
        </Card>
      </section>
    </div>
  );
}
