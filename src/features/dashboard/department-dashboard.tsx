"use client";

import {
  AlertTriangle,
  ArrowLeft,
  CalendarClock,
  CheckCircle2,
  CircleX,
  ClipboardList,
  Flag,
  Goal as GoalIcon,
  Hourglass,
  LayoutDashboard,
  RotateCcw,
  Sparkles,
  Share2,
  Send,
  Inbox,
  Route,
  Target,
  UsersRound,
} from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { parseISO } from "date-fns";
import { useData } from "@/data/providers/data-provider";
import { useDashboardCoreState } from "@/data/providers/dashboard-core-state";
import { PageHeader } from "@/components/page-header";
import { ApplicationSeasonsCarousel } from "@/features/seasons/application-workspace";
import { StatCard } from "@/components/stat-card";
import { Badge, Card, CardContent, CardHeader, CardTitle, Progress, Select, StatusBadge } from "@/components/ui";
import { LiveExecutionPanel } from "@/features/dashboard/live-execution-panel";
import { formatArabicDate, getWeekDays, isWithinDateRange, toISODate } from "@/lib/date-utils";
import { buildFilteredListHref } from "@/lib/dashboard-navigation";
import { initials, percent } from "@/lib/utils";
import { calculateSharedTaskMetrics, isPrimaryTask } from "@/lib/task-hierarchy";
import { GOAL_TYPE_LABELS, TASK_PRIORITY_LABELS, TASK_STATUS_LABELS, type GoalType, type Task } from "@/types";

const goalTypeColors: Record<GoalType, "navy" | "blue" | "green" | "amber"> = {
  annual: "navy",
  quarterly: "blue",
  monthly: "green",
  weekly: "amber",
};

function priorityVariant(priority: Task["priority"]) {
  return priority === "high" ? "amber" : priority === "medium" ? "blue" : "neutral";
}

export function DepartmentDashboard() {
  const { currentUser, departments, goals, tasks, allTasks, users, nonCompletionReports, isHydrated } = useData();
  const dashboardCoreState = useDashboardCoreState();
  const canSwitchDepartment = currentUser?.role !== "department_supervisor";
  const defaultDepartment = currentUser?.departmentId ?? departments.find((department) => department.isActive)?.id ?? "";
  const [selectedDepartment, setSelectedDepartment] = useState(defaultDepartment);
  const department = departments.find((item) => item.id === selectedDepartment) ?? departments[0];
  const departmentId = department?.id ?? "";

  const weekDays = getWeekDays(new Date());
  const weekStart = toISODate(weekDays[0]);
  const weekEnd = toISODate(weekDays[6]);
  const pendingDepartmentGoals = useMemo(
    () => goals.filter((goal) => goal.departmentId === departmentId && !goal.deletedAt && !goal.archivedAt && goal.approvalStatus === "pending"),
    [departmentId, goals],
  );
  const changesRequestedGoals = useMemo(
    () => goals.filter((goal) => goal.departmentId === departmentId && !goal.deletedAt && !goal.archivedAt && goal.approvalStatus === "changes_requested"),
    [departmentId, goals],
  );
  const pendingRoutingTasks = allTasks.filter(
    (task) =>
      !task.deletedAt &&
      task.requestingDepartmentId === departmentId &&
      task.routingStatus === "pending_management",
  );
  const returnedRoutingTasks = allTasks.filter(
    (task) =>
      !task.deletedAt &&
      task.requestingDepartmentId === departmentId &&
      task.routingStatus === "returned_internal",
  );
  const departmentGoals = useMemo(
    () => goals.filter((goal) => goal.departmentId === departmentId && !goal.deletedAt && !goal.archivedAt && goal.status !== "cancelled" && goal.approvalStatus === "approved"),
    [departmentId, goals],
  );
  const departmentTasks = useMemo(
    () => tasks.filter(
      (task) =>
        !task.deletedAt &&
        !task.archivedAt &&
        task.status !== "cancelled" &&
        (task.departmentId === departmentId ||
          (isPrimaryTask(task) &&
            (task.requestingDepartmentId === departmentId ||
              task.executingDepartmentId === departmentId))),
    ),
    [departmentId, tasks],
  );
  const departmentPrimaryTasks = departmentTasks.filter(
    (task) =>
      isPrimaryTask(task) &&
      (task.requestingDepartmentId === departmentId ||
        task.executingDepartmentId === departmentId),
  );
  const sharedMetrics = calculateSharedTaskMetrics(departmentPrimaryTasks, departmentId);
  const sharedTasks = departmentPrimaryTasks
    .filter((task) => task.requestingDepartmentId !== task.executingDepartmentId)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const weekTasks = departmentTasks.filter((task) => isWithinDateRange(task.plannedDate, weekStart, weekEnd));
  const achieved = departmentGoals.filter((goal) => goal.status === "achieved").length;
  const overdue = departmentTasks.filter((task) => task.status === "overdue");
  const notCompleted = departmentTasks.filter((task) => task.status === "not_completed");
  const notCompletedTaskIds = new Set(notCompleted.map((task) => task.id));
  const currentNonCompletionReports = nonCompletionReports
    .filter((report) => notCompletedTaskIds.has(report.taskId) && !report.resolvedAt)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const highPriority = weekTasks.filter((task) => task.priority === "high" && !["completed", "not_completed"].includes(task.status));
  const upcoming = departmentTasks
    .filter((task) => !["completed", "not_completed", "cancelled"].includes(task.status) && parseISO(task.dueDate) >= new Date())
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
    .slice(0, 5);
  const latest = [...departmentTasks].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 6);
  const departmentGoalHref = (status?: string) => buildFilteredListHref(
    "/goals",
    { department: departmentId, status, scope: "active", source: "department" },
  );
  const departmentTaskHref = (filters: Record<string, string> = {}) => buildFilteredListHref(
    "/tasks",
    { department: departmentId, scope: "active", source: "department", ...filters },
  );

  const assigneeDistribution = users
    .filter((user) => user.departmentIds.includes(departmentId) && user.isActive)
    .map((user) => ({
      user,
      count: departmentTasks.filter((task) => task.assigneeIds.includes(user.id)).length,
      completed: departmentTasks.filter((task) => task.assigneeIds.includes(user.id) && task.status === "completed").length,
    }))
    .sort((a, b) => b.count - a.count);

  if (!department) {
    return (
      <Card><CardContent className="py-16 text-center text-sm text-slate-500">لا يوجد قسم متاح لهذا الحساب.</CardContent></Card>
    );
  }

  return (
    <div>
      <PageHeader
        eyebrow="مساحة القسم"
        title={`لوحة ${department.name}`}
        description={`متابعة أهداف القسم ومهامه للفترة من ${formatArabicDate(weekStart, "d MMM")} إلى ${formatArabicDate(weekEnd, "d MMM yyyy")}.`}
        icon={LayoutDashboard}
        actions={
          canSwitchDepartment ? (
            <Select aria-label="اختيار القسم" className="min-w-44" value={department.id} onChange={(event) => setSelectedDepartment(event.target.value)}>
              {departments.filter((item) => item.isActive).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </Select>
          ) : (
            <Badge variant="navy" dot>{department.name}</Badge>
          )
        }
      />

      <ApplicationSeasonsCarousel/>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7">
        <StatCard href={departmentGoalHref()} label="أهداف القسم" value={departmentGoals.length} icon={GoalIcon} tone="navy" />
        <StatCard href={departmentGoalHref("achieved")} label="نسبة تحقيق الأهداف" value={`${percent(achieved, departmentGoals.length)}٪`} icon={Target} tone="green" />
        <StatCard href={buildFilteredListHref("/goals", { department: departmentId, approval: "pending" })} label="بانتظار الاعتماد" value={pendingDepartmentGoals.length} icon={Hourglass} tone="amber" />
        <StatCard href={buildFilteredListHref("/goals", { department: departmentId, approval: "changes_requested" })} label="أهداف تحتاج تعديل" value={changesRequestedGoals.length} icon={RotateCcw} tone="amber" />
        <StatCard href={departmentTaskHref({ dateFrom: weekStart, dateTo: weekEnd })} label="مهام الأسبوع" value={weekTasks.length} icon={ClipboardList} tone="blue" />
        <StatCard href={departmentTaskHref({ status: "overdue" })} label="مهام متأخرة" value={overdue.length} icon={AlertTriangle} tone="red" />
        <StatCard href={departmentTaskHref({ status: "not_completed" })} label="لم تُنجز" value={notCompleted.length} icon={CircleX} tone="red" />
      </div>

      <section className="mt-6">
        <div className="mb-3 flex items-center gap-2">
          <Share2 className="h-4 w-4 text-[#2F80ED]" />
          <h2 className="text-sm font-black text-[#123F5D]">مساهمة القسم والمهام المشتركة</h2>
        </div>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          <StatCard href={departmentTaskHref({ collaboration: "requested" })} label="طلبها القسم" value={sharedMetrics.requestedTotal} icon={Send} tone="navy" />
          <StatCard href={departmentTaskHref({ collaboration: "executed" })} label="نفذها القسم" value={sharedMetrics.executedTotal} icon={CheckCircle2} tone="green" />
          <StatCard href={departmentTaskHref({ collaboration: "incoming" })} label="واردة من أقسام أخرى" value={sharedMetrics.inboundTotal} icon={Inbox} tone="blue" />
          <StatCard href={departmentTaskHref({ collaboration: "outgoing" })} label="صادرة لأقسام أخرى" value={sharedMetrics.outboundTotal} icon={Send} tone="amber" />
          <StatCard href={departmentTaskHref({ collaboration: "shared", status: "completed" })} label="مشتركة مكتملة" value={sharedMetrics.sharedCompleted} icon={Share2} tone="green" />
        </div>
        {sharedTasks.length ? (
          <Card className="mt-4 border-blue-100">
            <CardHeader className="flex-row items-center justify-between"><div><CardTitle>تفاصيل المهام المشتركة</CardTitle><p className="mt-1 text-xs text-slate-500">القسم الطالب والمنفذ والمسؤول وموعد الاستحقاق في بطاقة واحدة.</p></div><Link className="text-xs font-black text-[#2F80ED]" href={departmentTaskHref({ collaboration: "shared" })}>عرض الكل ←</Link></CardHeader>
            <CardContent className="grid gap-3 lg:grid-cols-2">
              {sharedTasks.slice(0, 4).map((task) => {
                const requesting = departments.find((item) => item.id === task.requestingDepartmentId);
                const executing = departments.find((item) => item.id === task.executingDepartmentId);
                const responsible = users.find((user) => user.id === task.responsibleSupervisorId) ?? users.find((user) => task.assigneeIds.includes(user.id));
                return <Link key={task.id} href={`/tasks/${task.id}`} className="rounded-xl border border-slate-100 p-4 transition hover:border-blue-200 hover:bg-blue-50/25"><div className="flex items-start justify-between gap-3"><div><p className="text-xs font-black text-[#123F5D]">{task.title}</p><p className="mt-1 text-[10px] text-slate-400">{requesting?.name ?? "—"} ← {executing?.name ?? "—"}</p></div><StatusBadge status={TASK_STATUS_LABELS[task.status]} /></div><div className="mt-3 flex flex-wrap items-center gap-2 text-[10px] text-slate-500"><Badge variant="outline">{responsible?.fullName ?? "غير مسندة"}</Badge><span>الاستحقاق {formatArabicDate(task.dueDate, "d MMM yyyy")}</span></div></Link>;
              })}
            </CardContent>
          </Card>
        ) : null}
      </section>

      {pendingRoutingTasks.length || returnedRoutingTasks.length ? (
        <section className="mt-6">
          <Card className="border-amber-100">
            <CardHeader className="flex-row items-center justify-between">
              <div><CardTitle>طلبات مشاركة الأقسام</CardTitle><p className="mt-1 text-xs text-slate-500">متابعة ما أرسلته للإدارة وما أعيد إلى قسمك للتجهيز.</p></div>
              <Route className="h-5 w-5 text-[#D99A1E]" />
            </CardHeader>
            <CardContent className="grid gap-3 sm:grid-cols-2">
              {[...returnedRoutingTasks, ...pendingRoutingTasks].map((task) => (
                <Link key={task.id} href={`/tasks/${task.id}`} className="rounded-xl border border-slate-100 p-4 transition hover:border-amber-200">
                  <div className="flex items-start justify-between gap-2"><p className="text-xs font-black text-[#123F5D]">{task.title}</p><Badge variant={task.routingStatus === "returned_internal" ? "amber" : "blue"}>{task.routingStatus === "returned_internal" ? "أعيدت للقسم" : "بانتظار الإدارة"}</Badge></div>
                  {task.routingNote ? <p className="mt-2 line-clamp-2 text-xs leading-6 text-amber-700">{task.routingNote}</p> : null}
                  <p className="mt-2 text-[10px] font-bold text-[#2F80ED]">فتح التفاصيل ←</p>
                </Link>
              ))}
            </CardContent>
          </Card>
        </section>
      ) : null}

      <LiveExecutionPanel tasks={departmentTasks} />

      {!isHydrated && dashboardCoreState.secondaryStatus === "pending" ? (
        <section className="mt-6" aria-label="جارٍ تحميل تقارير عدم الإنجاز">
          <Card className="border-red-100">
            <CardHeader><CardTitle>تحتاج متابعة المشرف</CardTitle></CardHeader>
            <CardContent><div className="h-24 animate-pulse rounded-xl bg-slate-100" /></CardContent>
          </Card>
        </section>
      ) : !isHydrated && dashboardCoreState.secondaryStatus === "error" ? (
        <section className="mt-6">
          <Card className="border-red-100">
            <CardContent className="py-6 text-center">
              <p className="text-xs font-bold text-[#D64545]">تعذر تحميل أسباب عدم الإنجاز فقط.</p>
              <button className="focus-ring mt-3 rounded-xl border border-slate-200 px-4 py-2 text-xs font-bold text-[#123F5D]" onClick={() => dashboardCoreState.retrySecondary?.()} type="button">إعادة المحاولة</button>
            </CardContent>
          </Card>
        </section>
      ) : currentNonCompletionReports.length ? (
        <section className="mt-6">
          <Card className="border-red-100">
            <CardHeader className="flex-row items-center justify-between">
              <div><CardTitle>تحتاج متابعة المشرف</CardTitle><p className="mt-1 text-xs text-slate-500">مهام أغلقها الموظفون دون إنجاز مع الأسباب المسجلة.</p></div>
              <Badge variant="red">{currentNonCompletionReports.length} مهمة</Badge>
            </CardHeader>
            <CardContent className="grid gap-3 lg:grid-cols-2">
              {currentNonCompletionReports.slice(0, 6).map((report) => {
                const task = notCompleted.find((candidate) => candidate.id === report.taskId);
                const reporter = users.find((user) => user.id === report.profileId);
                if (!task) return null;
                return (
                  <Link key={report.id} href={`/tasks/${task.id}`} className="rounded-xl border border-red-100 bg-red-50/30 p-4 transition hover:border-red-200">
                    <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-xs font-black text-[#123F5D]">{task.title}</p><Badge variant="red">لم تُنجز</Badge></div>
                    <p className="mt-2 line-clamp-2 text-xs leading-6 text-slate-600">{report.reason}</p>
                    <p className="mt-2 text-[10px] text-slate-400">{reporter?.fullName ?? "موظف"} • {formatArabicDate(report.createdAt, "d MMM yyyy، HH:mm")}</p>
                  </Link>
                );
              })}
            </CardContent>
          </Card>
        </section>
      ) : null}

      <section className="mt-6 grid gap-5 xl:grid-cols-[1.15fr_.85fr]">
        <Card>
          <CardHeader className="flex-row items-center justify-between">
            <div>
              <CardTitle>تقدم أهداف القسم</CardTitle>
              <p className="mt-1 text-xs text-slate-500">من السنوي وحتى الأسبوعي، محسوب من المهام المرتبطة.</p>
            </div>
            <Link className="focus-ring inline-flex items-center gap-1 rounded-lg text-xs font-bold text-[#2F80ED]" href="/goals">
              كل الأهداف <ArrowLeft className="h-3.5 w-3.5" />
            </Link>
          </CardHeader>
          <CardContent className="grid gap-4 md:grid-cols-2">
            {(["annual", "quarterly", "monthly", "weekly"] as GoalType[]).map((type) => {
              const items = departmentGoals.filter((goal) => goal.type === type);
              const average = items.length ? Math.round(items.reduce((sum, goal) => sum + goal.progress, 0) / items.length) : 0;
              return (
                <div key={type} className="rounded-xl border border-slate-100 bg-slate-50/55 p-4">
                  <div className="mb-4 flex items-center justify-between">
                    <span className="text-xs font-black text-[#123F5D]">أهداف {GOAL_TYPE_LABELS[type]}</span>
                    <Badge variant={type === "annual" ? "navy" : type === "quarterly" ? "blue" : type === "monthly" ? "green" : "amber"}>{items.length} أهداف</Badge>
                  </div>
                  <Progress value={average} showValue color={goalTypeColors[type]} />
                  <p className="mt-3 text-[10px] text-slate-400">{items.filter((goal) => goal.status === "achieved").length} محققة • {items.filter((goal) => goal.status === "in_progress").length} قيد التنفيذ</p>
                </div>
              );
            })}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex-row items-center justify-between">
            <div>
              <CardTitle>المهام على المسؤولين</CardTitle>
              <p className="mt-1 text-xs text-slate-500">توزيع الحمل ونسبة الإنجاز لكل مسؤول.</p>
            </div>
            <UsersRound className="h-5 w-5 text-[#2F80ED]" />
          </CardHeader>
          <CardContent className="space-y-3">
            {assigneeDistribution.map(({ user, count, completed }) => (
              <div key={user.id} className="flex items-center gap-3 rounded-xl border border-slate-100 p-3">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-[#EAF3FF] text-[10px] font-black text-[#2F80ED]">{initials(user.fullName)}</span>
                <div className="min-w-0 flex-1">
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <p className="truncate text-xs font-black text-[#123F5D]">{user.fullName}</p>
                    <span className="text-[10px] text-slate-400">{completed}/{count}</span>
                  </div>
                  <Progress value={percent(completed, count)} size="sm" color="blue" />
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      </section>

      <section className="mt-6 grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader className="flex-row items-center justify-between">
            <div>
              <CardTitle>مهام قريبة الاستحقاق</CardTitle>
              <p className="mt-1 text-xs text-slate-500">المهام النشطة الأقرب إلى موعدها النهائي.</p>
            </div>
            <CalendarClock className="h-5 w-5 text-[#D99A1E]" />
          </CardHeader>
          <CardContent className="space-y-2">
            {upcoming.length ? upcoming.map((task) => (
              <Link key={task.id} href={`/tasks/${task.id}`} className="focus-ring flex items-center gap-3 rounded-xl border border-slate-100 p-3 transition hover:border-[#2F80ED]/30 hover:bg-blue-50/25">
                <span className={`h-10 w-1 rounded-full ${task.priority === "high" ? "bg-[#D99A1E]" : "bg-[#2F80ED]"}`} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-black text-[#123F5D]">{task.title}</p>
                  <p className="mt-1 text-[10px] text-slate-400">يستحق {formatArabicDate(task.dueDate, "EEEE، d MMM")}</p>
                </div>
                <Badge variant={priorityVariant(task.priority)}>{TASK_PRIORITY_LABELS[task.priority]}</Badge>
              </Link>
            )) : <p className="py-10 text-center text-sm text-slate-400">لا توجد مهام قريبة الاستحقاق.</p>}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex-row items-center justify-between">
            <div>
              <CardTitle>أحدث المهام</CardTitle>
              <p className="mt-1 text-xs text-slate-500">آخر ما أُضيف أو حُدث داخل القسم.</p>
            </div>
            <Sparkles className="h-5 w-5 text-[#2F80ED]" />
          </CardHeader>
          <CardContent className="space-y-2">
            {latest.map((task) => (
              <Link key={task.id} href={`/tasks/${task.id}`} className="focus-ring flex items-center gap-3 rounded-xl px-2 py-2.5 transition hover:bg-slate-50">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-slate-100 text-slate-500"><CheckCircle2 className="h-4 w-4" /></span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-black text-[#123F5D]">{task.title}</p>
                  <p className="mt-1 text-[10px] text-slate-400">{formatArabicDate(task.plannedDate, "d MMM yyyy")}</p>
                </div>
                <StatusBadge status={TASK_STATUS_LABELS[task.status]} />
              </Link>
            ))}
          </CardContent>
        </Card>
      </section>

      {highPriority.length ? (
        <section className="mt-6 rounded-2xl border border-amber-200 bg-[#FFF7E4] p-5">
          <div className="flex items-start gap-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-white text-[#D99A1E]"><Flag className="h-5 w-5" /></span>
            <div>
              <h2 className="text-sm font-black text-[#7B5611]">{highPriority.length} مهام عالية الأولوية هذا الأسبوع</h2>
              <p className="mt-1 text-xs leading-5 text-[#9C741F]">راجع المهام المهمة مبكرًا لتقليل مخاطر التأخير والمحافظة على تقدم الأهداف المرتبطة.</p>
            </div>
          </div>
        </section>
      ) : null}
    </div>
  );
}
