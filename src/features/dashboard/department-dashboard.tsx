"use client";

import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  CalendarClock,
  CheckCircle2,
  CircleX,
  Clock3,
  ClipboardList,
  Flag,
  Goal as GoalIcon,
  LayoutDashboard,
  Sparkles,
  Target,
  UsersRound,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { parseISO } from "date-fns";
import { useData } from "@/data/providers/data-provider";
import { PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/stat-card";
import { Badge, Card, CardContent, CardHeader, CardTitle, Progress, Select, StatusBadge } from "@/components/ui";
import { formatArabicDate, getWeekDays, isWithinDateRange, toISODate } from "@/lib/date-utils";
import { getTaskExecutionSnapshot, isLiveExecutionState, type TaskExecutionState } from "@/lib/task-execution";
import { formatTrackedDuration } from "@/lib/task-timer";
import { initials, percent } from "@/lib/utils";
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

function executionStatePresentation(state: TaskExecutionState) {
  if (state === "working_now") return { label: "يعمل الآن", variant: "green" as const };
  if (state === "paused") return { label: "المؤقت متوقف", variant: "amber" as const };
  if (state === "ongoing_without_timer") return { label: "مهمة جارية", variant: "blue" as const };
  if (state === "paused_without_timer") return { label: "مهمة معلقة", variant: "amber" as const };
  return { label: "المؤقت غير مشغّل", variant: "neutral" as const };
}

function DepartmentLiveExecution({ departmentTasks }: { departmentTasks: Task[] }) {
  const { users, timeEntries, timePauses, taskActivityEvents } = useData();
  const [now, setNow] = useState(() => new Date());
  const rows = departmentTasks
    .filter((task) => ["in_progress", "overdue", "on_hold"].includes(task.status))
    .flatMap((task) => {
      const taskRows = task.assigneeIds.map((profileId) => ({
        task,
        profileId,
        snapshot: getTaskExecutionSnapshot(
          task,
          profileId,
          timeEntries,
          timePauses,
          taskActivityEvents,
          now,
        ),
      }));
      if (task.timerEnabled) {
        return taskRows.filter(({ snapshot }) => isLiveExecutionState(snapshot.state));
      }
      const hasPersonalStart = taskRows.some(({ snapshot }) => snapshot.startSource === "personal");
      return taskRows.filter(
        ({ snapshot }) =>
          isLiveExecutionState(snapshot.state) &&
          (!hasPersonalStart || snapshot.startSource === "personal"),
      );
    })
    .sort((a, b) => {
      const stateOrder: Record<TaskExecutionState, number> = {
        working_now: 0,
        ongoing_without_timer: 1,
        paused: 2,
        paused_without_timer: 3,
        timer_stopped: 4,
        not_started: 5,
        finished: 6,
      };
      return stateOrder[a.snapshot.state] - stateOrder[b.snapshot.state]
        || (b.snapshot.startedAt ?? "").localeCompare(a.snapshot.startedAt ?? "");
    });
  const shouldTick = rows.some(({ snapshot }) =>
    ["working_now", "paused", "ongoing_without_timer", "paused_without_timer"].includes(
      snapshot.state,
    ),
  );

  useEffect(() => {
    if (!shouldTick) return;
    const interval = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(interval);
  }, [shouldTick]);

  const workingNow = rows.filter(({ snapshot }) => snapshot.state === "working_now").length;
  const withoutTimer = new Set(
    rows.filter(({ snapshot }) => snapshot.mode === "without_timer").map(({ task }) => task.id),
  ).size;
  const paused = rows.filter(({ snapshot }) =>
    ["paused", "paused_without_timer", "timer_stopped"].includes(snapshot.state),
  ).length;
  const overExpected = rows.filter(({ snapshot }) => snapshot.isOverExpected).length;

  return (
    <section className="mt-6">
      <Card className="overflow-hidden border-blue-100">
        <CardHeader className="flex-row items-center justify-between bg-gradient-to-l from-blue-50/80 to-white">
          <div>
            <CardTitle>التنفيذ الآن</CardTitle>
            <p className="mt-1 text-xs text-slate-500">حالة الموظفين والمهام الجارية، مع تمييز الوقت الفعلي عن المدة التقديرية.</p>
          </div>
          <Badge variant={workingNow ? "green" : rows.length ? "blue" : "outline"} dot>
            {workingNow ? `${workingNow} يعملون الآن` : rows.length ? `${rows.length} حالات نشطة` : "لا يوجد تنفيذ نشط"}
          </Badge>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
            {[
              ["مؤقت يعمل الآن", workingNow, "text-[#2E8B57]"],
              ["مهام بدون مؤقت", withoutTimer, "text-[#2F80ED]"],
              ["متوقفة أو معلقة", paused, "text-[#D99A1E]"],
              ["تجاوزت المتوقع", overExpected, "text-[#D64545]"],
            ].map(([label, value, tone]) => (
              <div key={String(label)} className="rounded-xl border border-slate-100 bg-slate-50/60 p-3 text-center">
                <p className={`text-xl font-black ${tone}`}>{value}</p>
                <p className="mt-1 text-[10px] text-slate-400">{label}</p>
              </div>
            ))}
          </div>

          {rows.length ? (
            <div className="grid gap-3 xl:grid-cols-2">
              {rows.slice(0, 8).map(({ task, profileId, snapshot }) => {
                const user = users.find((candidate) => candidate.id === profileId);
                const state = executionStatePresentation(snapshot.state);
                const primaryDuration = snapshot.mode === "timer"
                  ? snapshot.trackedSeconds
                  : snapshot.elapsedSeconds;
                return (
                  <Link
                    key={`${task.id}:${profileId}`}
                    href={`/tasks/${task.id}`}
                    className="focus-ring rounded-2xl border border-slate-100 p-4 transition hover:border-blue-200 hover:bg-blue-50/20"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="flex min-w-0 items-center gap-3">
                        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-[#EAF3FF] text-[10px] font-black text-[#2F80ED]">
                          {initials(user?.fullName ?? "مستخدم")}
                        </span>
                        <div className="min-w-0">
                          <p className="truncate text-xs font-black text-[#123F5D]">{user?.fullName ?? "مستخدم"}</p>
                          <p className="mt-1 truncate text-[10px] text-slate-400">{task.title}</p>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge variant={snapshot.mode === "timer" ? "purple" : "outline"}>
                          {snapshot.mode === "timer" ? "مؤقت فعلي" : "بدون مؤقت"}
                        </Badge>
                        <Badge variant={state.variant} dot>{state.label}</Badge>
                      </div>
                    </div>
                    <div className="mt-4 grid grid-cols-3 gap-2 text-center">
                      <div className="rounded-lg bg-slate-50 p-2">
                        <p className="font-mono text-[11px] font-black text-[#123F5D]" dir="ltr">{formatTrackedDuration(primaryDuration)}</p>
                        <p className="mt-1 text-[9px] text-slate-400">{snapshot.mode === "timer" ? "عمل صافي" : "جارية منذ"}</p>
                      </div>
                      <div className="rounded-lg bg-slate-50 p-2">
                        <p className="text-[11px] font-black text-[#123F5D]">{snapshot.startedAt ? formatArabicDate(snapshot.startedAt, "HH:mm") : "—"}</p>
                        <p className="mt-1 text-[9px] text-slate-400">بدأ في</p>
                      </div>
                      <div className="rounded-lg bg-slate-50 p-2">
                        <p className={`text-[11px] font-black ${snapshot.isOverExpected ? "text-[#D64545]" : "text-[#123F5D]"}`}>
                          {snapshot.progressPercent === null ? "—" : `${snapshot.progressPercent}٪`}
                        </p>
                        <p className="mt-1 text-[9px] text-slate-400">من المتوقع</p>
                      </div>
                    </div>
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-400">
                      <p className="flex items-center gap-1.5">
                        <Clock3 className="size-3" />
                        آخر نشاط {snapshot.lastActivityAt ? formatArabicDate(snapshot.lastActivityAt, "d MMM، HH:mm") : "غير مسجل"}
                      </p>
                      {snapshot.mode === "timer" ? (
                        <p>{snapshot.pauseCount} وقفات • {formatTrackedDuration(snapshot.pausedSeconds)} توقف</p>
                      ) : (
                        <p>المدة المعروضة تقديرية</p>
                      )}
                    </div>
                  </Link>
                );
              })}
            </div>
          ) : (
            <div className="rounded-2xl border border-dashed border-slate-200 py-10 text-center">
              <Activity className="mx-auto size-7 text-slate-300" />
              <p className="mt-3 text-xs font-bold text-slate-500">لا توجد مهام قيد التنفيذ الآن.</p>
              <p className="mt-1 text-[10px] text-slate-400">ستظهر هنا تلقائيًا عند بدء موظف لمهمة أو انتقالها إلى قيد التنفيذ.</p>
            </div>
          )}
          {rows.length > 8 ? (
            <Link href="/tasks?status=in_progress" className="focus-ring inline-flex items-center gap-1 text-xs font-bold text-[#2F80ED]">
              عرض كل حالات التنفيذ <ArrowLeft className="size-3.5" />
            </Link>
          ) : null}
        </CardContent>
      </Card>
    </section>
  );
}

export function DepartmentDashboard() {
  const { currentUser, departments, goals, tasks, users, nonCompletionReports } = useData();
  const canSwitchDepartment = currentUser?.role !== "department_supervisor";
  const defaultDepartment = currentUser?.departmentId ?? departments.find((department) => department.isActive)?.id ?? "";
  const [selectedDepartment, setSelectedDepartment] = useState(defaultDepartment);
  const department = departments.find((item) => item.id === selectedDepartment) ?? departments[0];

  const weekDays = getWeekDays(new Date());
  const weekStart = toISODate(weekDays[0]);
  const weekEnd = toISODate(weekDays[6]);
  const departmentGoals = useMemo(
    () => goals.filter((goal) => goal.departmentId === department?.id && !goal.deletedAt && !goal.archivedAt && goal.status !== "cancelled"),
    [department?.id, goals],
  );
  const departmentTasks = useMemo(
    () => tasks.filter((task) => task.departmentId === department?.id && !task.deletedAt && !task.archivedAt && task.status !== "cancelled"),
    [department?.id, tasks],
  );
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

  const assigneeDistribution = users
    .filter((user) => user.departmentId === department?.id && user.isActive)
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

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <StatCard label="أهداف القسم" value={departmentGoals.length} icon={GoalIcon} tone="navy" />
        <StatCard label="نسبة تحقيق الأهداف" value={`${percent(achieved, departmentGoals.length)}٪`} icon={Target} tone="green" />
        <StatCard label="مهام الأسبوع" value={weekTasks.length} icon={ClipboardList} tone="blue" />
        <StatCard label="مهام متأخرة" value={overdue.length} icon={AlertTriangle} tone="red" />
        <StatCard label="لم تُنجز" value={notCompleted.length} icon={CircleX} tone="red" />
      </div>

      <DepartmentLiveExecution departmentTasks={departmentTasks} />

      {currentNonCompletionReports.length ? (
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
