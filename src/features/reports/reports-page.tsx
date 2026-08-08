"use client";

import {
  CalendarDays,
  FileBarChart,
  FileDown,
  Filter,
  Goal as GoalIcon,
  Printer,
  Sheet,
  Sparkles,
  UsersRound,
  Share2,
  Send,
  Inbox,
} from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { getMonth, getYear, parseISO } from "date-fns";
import { toast } from "sonner";
import { useData } from "@/data/providers/data-provider";
import { PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/stat-card";
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, Select, StatusBadge } from "@/components/ui";
import { DepartmentPerformanceChart, TaskStatusChart } from "@/features/dashboard/charts";
import { exportElementToPdf, exportToExcel, printElement } from "@/features/reports/export";
import { ARABIC_MONTHS, formatArabicDate } from "@/lib/date-utils";
import {
  calculateDepartmentPerformance,
  getMonthWeekPeriod,
  getMonthWeeks,
} from "@/lib/calculations";
import { percent } from "@/lib/utils";
import { calculateSharedTaskMetrics, isPrimaryTask, isSharedTask } from "@/lib/task-hierarchy";
import { GOAL_STATUS_LABELS, TASK_PRIORITY_LABELS, TASK_STATUS_LABELS, type TaskStatus } from "@/types";

type ReportType = "weekly" | "monthly" | "quarterly" | "annual" | "department" | "assignee" | "goals" | "tasks" | "shared";
type ReportRow = {
  id: string;
  category: "هدف" | "مهمة";
  title: string;
  department: string;
  owner: string;
  period: string;
  status: string;
  metric: string;
};

const reportLabels: Record<ReportType, string> = {
  weekly: "التقرير الأسبوعي",
  monthly: "التقرير الشهري",
  quarterly: "التقرير الربع سنوي",
  annual: "التقرير السنوي",
  department: "تقرير حسب القسم",
  assignee: "تقرير حسب المسؤول",
  goals: "تقرير الأهداف",
  tasks: "تقرير المهام",
  shared: "تقرير الإنجاز المشترك",
};

export function ReportsPage({ departmentOnly = false }: { departmentOnly?: boolean }) {
  const { currentUser, goals, tasks, departments, users, settings } = useData();
  const reportRef = useRef<HTMLDivElement>(null);
  const year = new Date().getFullYear();
  const [reportType, setReportType] = useState<ReportType>(departmentOnly ? "department" : "monthly");
  const [filters, setFilters] = useState({ year: String(year), quarter: "all", month: String(new Date().getMonth() + 1), week: "all", department: currentUser?.departmentId ?? "all", assignee: "all" });
  const [exporting, setExporting] = useState<"excel" | "pdf" | "print" | null>(null);

  const filteredGoals = useMemo(() => goals.filter((goal) => {
    if (goal.deletedAt || goal.archivedAt || goal.status === "cancelled" || goal.approvalStatus !== "approved") return false;
    if (filters.year !== "all" && goal.year !== Number(filters.year)) return false;
    if (filters.quarter !== "all" && goal.quarter !== Number(filters.quarter)) return false;
    if (filters.month !== "all" && goal.month !== Number(filters.month)) return false;
    if (filters.week !== "all" && goal.weekNumber !== Number(filters.week)) return false;
    if (filters.department !== "all" && goal.departmentId !== filters.department) return false;
    if (filters.assignee !== "all" && goal.ownerId !== filters.assignee) return false;
    return true;
  }), [filters, goals]);

  const filteredTasks = useMemo(() => tasks.filter((task) => {
    if (task.deletedAt || task.archivedAt || task.status === "cancelled") return false;
    const date = parseISO(task.plannedDate);
    const weekPeriod = filters.week !== "all" ? getMonthWeekPeriod(date) : null;
    const taskYear = weekPeriod?.year ?? getYear(date);
    const taskMonth = weekPeriod?.month ?? getMonth(date) + 1;
    if (filters.year !== "all" && taskYear !== Number(filters.year)) return false;
    if (filters.quarter !== "all" && Math.ceil(taskMonth / 3) !== Number(filters.quarter)) return false;
    if (filters.month !== "all" && taskMonth !== Number(filters.month)) return false;
    if (weekPeriod && weekPeriod.weekNumber !== Number(filters.week)) return false;
    if (filters.department !== "all") {
      const relatedToDepartment = isPrimaryTask(task)
        ? task.requestingDepartmentId === filters.department ||
          task.executingDepartmentId === filters.department
        : task.departmentId === filters.department;
      if (!relatedToDepartment) return false;
    }
    if (filters.assignee !== "all" && !task.assigneeIds.includes(filters.assignee)) return false;
    if (reportType === "shared" && (!isPrimaryTask(task) || !isSharedTask(task))) return false;
    if (reportType !== "assignee" && !isPrimaryTask(task)) return false;
    return true;
  }), [filters, reportType, tasks]);

  const monthWeeks = useMemo(() => {
    if (filters.year === "all" || filters.month === "all") return [];
    return getMonthWeeks(Number(filters.year), Number(filters.month));
  }, [filters.month, filters.year]);

  const visibleGoals = reportType === "tasks" || reportType === "shared" ? [] : filteredGoals;
  const visibleTasks = reportType === "goals" ? [] : filteredTasks;
  const completed = visibleTasks.filter((task) => task.status === "completed");
  const achieved = visibleGoals.filter((goal) => goal.status === "achieved");
  const departmentPerformance = calculateDepartmentPerformance(departments, visibleGoals, visibleTasks);
  const sharedMetrics = calculateSharedTaskMetrics(
    visibleTasks,
    filters.department === "all" ? undefined : filters.department,
  );
  const supervisorContributions = users
    .filter((user) => user.role === "department_supervisor")
    .map((user) => {
      const created = visibleTasks.filter(
        (task) => isPrimaryTask(task) && task.createdBy === user.id,
      );
      const received = visibleTasks.filter(
        (task) =>
          isPrimaryTask(task) &&
          task.responsibleSupervisorId === user.id &&
          task.createdBy !== user.id,
      );
      return {
        id: user.id,
        name: user.fullName,
        department: departments.find((department) => department.id === user.departmentId)?.name ?? "—",
        selfExecuted: created.filter(
          (task) => task.executionMode === "self" && task.status === "completed",
        ).length,
        delegated: created.filter((task) => task.executionMode !== "self").length,
        delegatedCompleted: created.filter(
          (task) => task.executionMode !== "self" && task.status === "completed",
        ).length,
        received: received.length,
        receivedCompleted: received.filter((task) => task.status === "completed").length,
      };
    })
    .filter(
      (row) =>
        row.selfExecuted + row.delegated + row.received > 0,
    )
    .sort(
      (a, b) =>
        b.delegatedCompleted + b.receivedCompleted + b.selfExecuted -
        (a.delegatedCompleted + a.receivedCompleted + a.selfExecuted),
    );
  const rows: ReportRow[] = [
    ...visibleGoals.map((goal): ReportRow => ({
      id: goal.id,
      category: "هدف",
      title: goal.title,
      department: departments.find((department) => department.id === goal.departmentId)?.name ?? "—",
      owner: users.find((user) => user.id === goal.ownerId)?.fullName ?? "—",
      period: `${formatArabicDate(goal.startDate, "d MMM")} — ${formatArabicDate(goal.endDate, "d MMM yyyy")}`,
      status: GOAL_STATUS_LABELS[goal.status],
      metric: `${goal.progress}٪ (${goal.completedTaskCount}/${goal.taskCount})`,
    })),
    ...visibleTasks.map((task): ReportRow => ({
      id: task.id,
      category: "مهمة",
      title: task.title,
      department: isSharedTask(task)
        ? `${departments.find((department) => department.id === task.requestingDepartmentId)?.name ?? "—"} ← ${departments.find((department) => department.id === task.executingDepartmentId)?.name ?? "—"}`
        : departments.find((department) => department.id === task.departmentId)?.name ?? "—",
      owner: task.assigneeIds.map((id) => users.find((user) => user.id === id)?.fullName).filter(Boolean).join("، ") || "—",
      period: formatArabicDate(task.dueDate, "d MMM yyyy"),
      status: TASK_STATUS_LABELS[task.status],
      metric: task.delayDays ? `تأخير ${task.delayDays} يوم` : TASK_PRIORITY_LABELS[task.priority],
    })),
  ];

  const periodLabel = [
    filters.year !== "all" ? filters.year : "كل السنوات",
    filters.quarter !== "all" ? `الربع ${filters.quarter}` : null,
    filters.month !== "all" ? ARABIC_MONTHS[Number(filters.month) - 1] : null,
    filters.week !== "all" ? `الأسبوع ${filters.week}` : null,
  ].filter(Boolean).join(" • ");

  async function excel() {
    setExporting("excel");
    try {
      await exportToExcel(rows, {
        fileName: `مرصد-${reportLabels[reportType]}-${filters.year}`,
        sheetName: "بيانات التقرير",
        title: `${settings.systemName} — ${reportLabels[reportType]}`,
        creator: settings.companyName,
        columns: [
          { header: "النوع", key: "category", width: 12 },
          { header: "العنوان", key: "title", width: 42 },
          { header: "القسم", key: "department", width: 22 },
          { header: "المسؤول", key: "owner", width: 28 },
          { header: "الفترة/الاستحقاق", key: "period", width: 26 },
          { header: "الحالة", key: "status", width: 16 },
          { header: "المؤشر", key: "metric", width: 20 },
        ],
      });
      toast.success("تم إنشاء ملف Excel وفق الفلاتر الحالية");
    } catch (error) { toast.error(error instanceof Error ? error.message : "تعذر تصدير Excel"); }
    finally { setExporting(null); }
  }

  async function pdf() {
    if (!reportRef.current) return;
    setExporting("pdf");
    try {
      await exportElementToPdf(reportRef.current, { fileName: `مرصد-${reportLabels[reportType]}-${filters.year}`, orientation: "landscape", scale: 1.7 });
      toast.success("تم إنشاء تقرير PDF العربي");
    } catch (error) { toast.error(error instanceof Error ? error.message : "تعذر إنشاء PDF"); }
    finally { setExporting(null); }
  }

  async function print() {
    if (!reportRef.current) return;
    setExporting("print");
    try { await printElement(reportRef.current, { title: `${settings.systemName} — ${reportLabels[reportType]}` }); }
    catch (error) { toast.error(error instanceof Error ? error.message : "تعذرت الطباعة"); }
    finally { setExporting(null); }
  }

  return (
    <div>
      <PageHeader
        eyebrow="مركز التقارير"
        title={departmentOnly ? "تقرير القسم" : "التقارير"}
        description="تقارير رسمية مبنية على البيانات المفلترة فقط، جاهزة للتصدير إلى Excel وPDF والطباعة."
        icon={FileBarChart}
        actions={<><Button variant="outline" leadingIcon={<Sheet className="h-4 w-4" />} loading={exporting === "excel"} onClick={excel}>Excel</Button><Button variant="outline" leadingIcon={<FileDown className="h-4 w-4" />} loading={exporting === "pdf"} onClick={pdf}>PDF</Button><Button variant="secondary" leadingIcon={<Printer className="h-4 w-4" />} loading={exporting === "print"} onClick={print}>طباعة</Button></>}
      />

      <div className="no-print mb-5 grid gap-4 xl:grid-cols-[260px_1fr]">
        <Card>
          <CardHeader><CardTitle>نوع التقرير</CardTitle></CardHeader>
          <CardContent className="space-y-1 p-3">
            {(Object.keys(reportLabels) as ReportType[]).map((type) => <button key={type} className={`focus-ring flex w-full items-center gap-2 rounded-xl px-3 py-2.5 text-right text-xs font-bold transition ${reportType === type ? "bg-[#EAF3FF] text-[#1B64B8]" : "text-slate-500 hover:bg-slate-50"}`} onClick={() => setReportType(type)} type="button"><FileBarChart className="h-4 w-4" />{reportLabels[type]}</button>)}
          </CardContent>
        </Card>
        <Card>
          <CardContent className="py-4">
            <div className="mb-3 flex items-center gap-2 text-xs font-black text-[#123F5D]"><Filter className="h-4 w-4 text-[#2F80ED]" /> فلاتر التقرير <Badge className="mr-auto" variant="blue">{rows.length} سجل</Badge></div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
              <Select value={filters.year} onChange={(event) => setFilters((current) => ({ ...current, year: event.target.value, week: "all" }))}><option value="all">كل السنوات</option>{Array.from(new Set([...goals.map((goal) => goal.year), year])).sort((a, b) => b - a).map((item) => <option key={item} value={item}>{item}</option>)}</Select>
              <Select value={filters.quarter} onChange={(event) => setFilters((current) => ({ ...current, quarter: event.target.value }))}><option value="all">كل الأرباع</option>{[1, 2, 3, 4].map((item) => <option key={item} value={item}>الربع {item}</option>)}</Select>
              <Select value={filters.month} onChange={(event) => setFilters((current) => ({ ...current, month: event.target.value, week: "all" }))}><option value="all">كل الأشهر</option>{ARABIC_MONTHS.map((month, index) => <option key={month} value={index + 1}>{month}</option>)}</Select>
              <Select value={filters.week} onChange={(event) => setFilters((current) => ({ ...current, week: event.target.value }))} disabled={filters.year === "all" || filters.month === "all"}><option value="all">كل الأسابيع</option>{monthWeeks.map((week) => <option key={week.weekNumber} value={week.weekNumber}>الأسبوع {week.weekNumber} — {formatArabicDate(week.startDate, "d MMM")} إلى {formatArabicDate(week.endDate, "d MMM")}</option>)}</Select>
              <Select value={filters.department} onChange={(event) => setFilters((current) => ({ ...current, department: event.target.value, assignee: "all" }))} disabled={currentUser?.role === "department_supervisor"}><option value="all">كل الأقسام</option>{departments.map((department) => <option key={department.id} value={department.id}>{department.name}</option>)}</Select>
              <Select value={filters.assignee} onChange={(event) => setFilters((current) => ({ ...current, assignee: event.target.value }))}><option value="all">كل المسؤولين</option>{users.filter((user) => filters.department === "all" || user.departmentId === filters.department).map((user) => <option key={user.id} value={user.id}>{user.fullName}</option>)}</Select>
            </div>
          </CardContent>
        </Card>
      </div>

      <div ref={reportRef} className="print-surface overflow-hidden rounded-2xl border border-slate-200 bg-white" dir="rtl">
        <div className="bg-[#123F5D] p-6 text-white sm:p-8">
          <div className="flex flex-wrap items-start justify-between gap-5">
            <div><div className="flex items-center gap-3"><span className="grid h-11 w-11 place-items-center rounded-xl bg-white/10"><GoalIcon className="h-5 w-5 text-[#70B0FF]" /></span><div><p className="text-2xl font-black">{settings.systemName}</p><p className="text-[10px] text-white/50">{settings.companyName}</p></div></div><h2 className="mt-8 text-3xl font-black">{reportLabels[reportType]}</h2><p className="mt-2 text-xs text-white/55">{periodLabel || "جميع الفترات"}</p></div>
            <div className="rounded-xl bg-white/[0.07] p-4 text-left text-xs ring-1 ring-white/10"><p className="text-white/45">تاريخ الإنشاء</p><p className="mt-1 font-bold">{formatArabicDate(new Date(), "d MMMM yyyy، HH:mm")}</p><p className="mt-3 text-white/45">القسم</p><p className="mt-1 font-bold">{departments.find((department) => department.id === filters.department)?.name ?? "جميع الأقسام"}</p></div>
          </div>
        </div>

        <div className="p-5 sm:p-7">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard label="إجمالي الأهداف" value={visibleGoals.length} icon={GoalIcon} tone="navy" />
            <StatCard label="نسبة تحقيق الأهداف" value={`${percent(achieved.length, visibleGoals.length)}٪`} icon={Sparkles} tone="green" />
            <StatCard label="إجمالي المهام" value={visibleTasks.length} icon={CalendarDays} tone="blue" />
            <StatCard label="نسبة إنجاز المهام" value={`${percent(completed.length, visibleTasks.length)}٪`} icon={UsersRound} tone="green" />
          </div>

          <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard label="المهام المشتركة" value={sharedMetrics.sharedTotal} icon={Share2} tone="blue" />
            <StatCard label="المشتركة المكتملة" value={sharedMetrics.sharedCompleted} icon={UsersRound} tone="green" />
            <StatCard label={filters.department === "all" ? "الإنجاز الداخلي" : "مهام طلبها القسم"} value={filters.department === "all" ? sharedMetrics.internalCompleted : sharedMetrics.requestedTotal} icon={Send} tone="navy" />
            <StatCard label={filters.department === "all" ? "نسبة إنجاز المشتركة" : "مهام نفذها القسم"} value={filters.department === "all" ? `${percent(sharedMetrics.sharedCompleted, sharedMetrics.sharedTotal)}٪` : sharedMetrics.executedTotal} icon={Inbox} tone="amber" />
          </div>

          <Card className="mt-5 border-blue-100 bg-blue-50/35">
            <CardContent className="p-5">
              <div className="flex items-start gap-3"><Sparkles className="mt-0.5 h-5 w-5 shrink-0 text-[#2F80ED]" /><div><h3 className="text-sm font-black text-[#123F5D]">الملخص التنفيذي</h3><p className="mt-2 text-xs leading-6 text-slate-600">شملت الفترة {visibleGoals.length} هدفًا، تحقق منها {achieved.length} بنسبة {percent(achieved.length, visibleGoals.length)}٪. وبلغ إنجاز المهام الرئيسية {completed.length} من أصل {visibleTasks.length} دون مضاعفة مهام الفريق التفصيلية. منها {sharedMetrics.sharedTotal} مهام مشتركة بين الأقسام، اكتمل {sharedMetrics.sharedCompleted} منها.</p></div></div>
            </CardContent>
          </Card>

          <div className="mt-5 grid gap-5 lg:grid-cols-2">
            <DepartmentPerformanceChart height={280} data={departmentPerformance.map((item) => ({ department: item.departmentName, goalAchievementRate: item.goalAchievementRate, taskCompletionRate: item.taskCompletionRate, onTimeRate: item.onTimeRate }))} />
            <TaskStatusChart height={280} data={(Object.keys(TASK_STATUS_LABELS) as TaskStatus[]).map((status) => ({ status: TASK_STATUS_LABELS[status], value: visibleTasks.filter((task) => task.status === status).length })).filter((item) => item.value > 0)} />
          </div>

          {supervisorContributions.length ? (
            <div className="mt-5 overflow-x-auto rounded-xl border border-slate-200">
              <div className="border-b border-slate-100 bg-slate-50 px-4 py-3">
                <h3 className="text-sm font-black text-[#123F5D]">إسهام المشرفين</h3>
                <p className="mt-1 text-[10px] text-slate-500">يفصل التنفيذ الذاتي عن التفويض الناجح والمهام الواردة من أقسام أخرى.</p>
              </div>
              <table className="w-full min-w-[760px] text-right text-xs">
                <thead className="bg-white text-slate-500"><tr><th className="px-4 py-3">المشرف</th><th className="px-4 py-3">القسم</th><th className="px-4 py-3">نفذها بنفسه</th><th className="px-4 py-3">فوّضها</th><th className="px-4 py-3">تفويض ناجح</th><th className="px-4 py-3">استلمها</th><th className="px-4 py-3">استلمها وأكملها</th></tr></thead>
                <tbody>{supervisorContributions.map((row) => <tr key={row.id} className="border-t border-slate-100"><td className="px-4 py-3 font-black text-[#123F5D]">{row.name}</td><td className="px-4 py-3">{row.department}</td><td className="px-4 py-3">{row.selfExecuted}</td><td className="px-4 py-3">{row.delegated}</td><td className="px-4 py-3 text-[#2E8B57]">{row.delegatedCompleted}</td><td className="px-4 py-3">{row.received}</td><td className="px-4 py-3 text-[#2E8B57]">{row.receivedCompleted}</td></tr>)}</tbody>
              </table>
            </div>
          ) : null}

          <div className="mt-5 overflow-x-auto rounded-xl border border-slate-200">
            <table className="w-full min-w-[900px] text-right text-xs">
              <thead className="bg-slate-50 text-slate-500"><tr><th className="px-4 py-3">النوع</th><th className="px-4 py-3">العنوان</th><th className="px-4 py-3">القسم</th><th className="px-4 py-3">المسؤول</th><th className="px-4 py-3">الفترة/الاستحقاق</th><th className="px-4 py-3">الحالة</th><th className="px-4 py-3">المؤشر</th></tr></thead>
              <tbody>{rows.map((row) => <tr key={`${row.category}-${row.id}`} className="border-t border-slate-100"><td className="px-4 py-3"><Badge variant={row.category === "هدف" ? "navy" : "blue"}>{row.category}</Badge></td><td className="max-w-72 px-4 py-3 font-black text-[#123F5D]">{row.title}</td><td className="px-4 py-3">{row.department}</td><td className="px-4 py-3">{row.owner}</td><td className="px-4 py-3">{row.period}</td><td className="px-4 py-3"><StatusBadge status={row.status} /></td><td className="px-4 py-3">{row.metric}</td></tr>)}</tbody>
            </table>
            {rows.length === 0 ? <p className="py-14 text-center text-sm text-slate-400">لا توجد بيانات مطابقة لفلاتر التقرير.</p> : null}
          </div>

          <footer className="mt-7 flex items-center justify-between border-t border-slate-100 pt-4 text-[9px] text-slate-400"><span>{settings.systemName} — {settings.companyName}</span><span>تم إنشاء التقرير آليًا من البيانات الظاهرة فقط</span></footer>
        </div>
      </div>
    </div>
  );
}
