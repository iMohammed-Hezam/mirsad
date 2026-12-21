"use client";

import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  FileBarChart,
  FileDown,
  Goal as GoalIcon,
  ListFilter,
  Printer,
  RotateCcw,
  Sheet,
  Sparkles,
  UsersRound,
  Share2,
  Send,
  Inbox,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { format, getMonth, getYear, parseISO } from "date-fns";
import { toast } from "sonner";
import { useData } from "@/data/providers/data-provider";
import { PageHeader } from "@/components/page-header";
import { Badge, Button, Card, CardContent, Select, StatusBadge } from "@/components/ui";
import { DepartmentPerformanceChart, TaskStatusChart } from "@/features/dashboard/charts";
import { exportElementToPdf, exportToExcel, printElement } from "@/features/reports/export";
import { ARABIC_MONTHS, formatAnnualWeekLabel, formatArabicDate } from "@/lib/date-utils";
import {
  calculateDepartmentPerformance,
  getMonthWeekPeriod,
  getMonthWeeks,
} from "@/lib/calculations";
import { percent } from "@/lib/utils";
import { calculateSharedTaskMetrics, isPrimaryTask, isSharedTask } from "@/lib/task-hierarchy";
import { GOAL_STATUS_LABELS, TASK_PRIORITY_LABELS, TASK_STATUS_LABELS, type TaskStatus } from "@/types";

type ReportContent = "comprehensive" | "goals" | "tasks" | "assignee" | "shared";
type ReportPeriod = "weekly" | "monthly" | "quarterly" | "annual";
type ReportRow = {
  id: string;
  category: "هدف" | "مهمة";
  title: string;
  department: string;
  owner: string;
  period: string;
  status: string;
  metric: string;
  startDate: Date | null;
  endDate: Date | null;
  dueDate: Date | null;
};

const reportContentLabels: Record<ReportContent, string> = {
  comprehensive: "تقرير شامل",
  goals: "الأهداف",
  tasks: "المهام",
  assignee: "أداء المسؤولين",
  shared: "الإنجاز المشترك",
};

const reportPeriodLabels: Record<ReportPeriod, string> = {
  weekly: "أسبوعي",
  monthly: "شهري",
  quarterly: "ربع سنوي",
  annual: "سنوي",
};

function getReportTitle(content: ReportContent, period: ReportPeriod) {
  const periodSuffix: Record<ReportPeriod, string> = {
    weekly: "الأسبوعي",
    monthly: "الشهري",
    quarterly: "للربع السنوي",
    annual: "السنوي",
  };

  if (content === "comprehensive") {
    return `التقرير الشامل ${periodSuffix[period]}`;
  }

  const contentLabel = `تقرير ${reportContentLabels[content]}`;
  return `${contentLabel} ${periodSuffix[period]}`;
}

const metricTones = {
  navy: "bg-[#E9F0F4] text-[#123F5D]",
  blue: "bg-[#EAF3FF] text-[#2F80ED]",
  green: "bg-[#E8F6EF] text-[#2E8B57]",
  amber: "bg-[#FFF7E4] text-[#D99A1E]",
} as const;

function ReportMetric({
  label,
  value,
  icon: Icon,
  tone,
}: {
  label: string;
  value: string | number;
  icon: LucideIcon;
  tone: keyof typeof metricTones;
}) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white px-4 py-3.5">
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="text-[10px] font-bold text-slate-500">{label}</p>
          <p className="mt-1.5 text-2xl font-black tabular-nums text-[#123F5D]">{value}</p>
        </div>
        <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-lg ${metricTones[tone]}`}>
          <Icon className="h-4 w-4" />
        </span>
      </div>
    </div>
  );
}

const REPORT_PAGE_SIZE = 25;

function ReportTable({ rows, paginate, fullDocument }: {
  rows: ReportRow[];
  paginate: boolean;
  fullDocument: boolean;
}) {
  const [requestedPage, setPage] = useState(1);
  const [printing, setPrinting] = useState(false);
  useEffect(() => {
    if (!paginate) return;
    const beforePrint = () => flushSync(() => setPrinting(true));
    const afterPrint = () => setPrinting(false);
    window.addEventListener("beforeprint", beforePrint);
    window.addEventListener("afterprint", afterPrint);
    return () => {
      window.removeEventListener("beforeprint", beforePrint);
      window.removeEventListener("afterprint", afterPrint);
    };
  }, [paginate]);

  const pageCount = Math.ceil(rows.length / REPORT_PAGE_SIZE);
  const page = Math.min(requestedPage, Math.max(1, pageCount));
  const showAll = fullDocument || printing || !paginate;
  const displayedRows = showAll ? rows : rows.slice((page - 1) * REPORT_PAGE_SIZE, page * REPORT_PAGE_SIZE);
  return (
    <div className="mt-5 overflow-x-auto rounded-xl border border-slate-200">
      <table className="w-full min-w-[900px] text-right text-xs">
        <thead className="bg-slate-50 text-slate-500"><tr><th className="px-4 py-3">النوع</th><th className="px-4 py-3">العنوان</th><th className="px-4 py-3">القسم</th><th className="px-4 py-3">المسؤول</th><th className="px-4 py-3">الفترة/الاستحقاق</th><th className="px-4 py-3">الحالة</th><th className="px-4 py-3">المؤشر</th></tr></thead>
        <tbody>{displayedRows.map((row) => <tr key={`${row.category}-${row.id}`} className="border-t border-slate-100" data-pdf-keep-together><td className="px-4 py-3"><Badge variant={row.category === "هدف" ? "navy" : "blue"}>{row.category}</Badge></td><td className="max-w-72 px-4 py-3 font-black text-[#123F5D]">{row.title}</td><td className="px-4 py-3">{row.department}</td><td className="px-4 py-3">{row.owner}</td><td className="px-4 py-3">{row.period}</td><td className="px-4 py-3"><StatusBadge status={row.status} /></td><td className="px-4 py-3">{row.metric}</td></tr>)}</tbody>
      </table>
      {rows.length === 0 ? <p className="py-14 text-center text-sm text-slate-400">لا توجد بيانات مطابقة لفلاتر التقرير.</p> : null}
      {paginate && !showAll && pageCount > 1 && (
        <nav aria-label="صفحات التقرير" className="flex items-center justify-between gap-3 border-t border-slate-100 px-4 py-3 text-xs text-slate-500">
          <span aria-live="polite">صفحة {page} من {pageCount}</span>
          <div className="flex gap-2" dir="ltr">
            <Button size="sm" variant="outline" aria-label="الصفحة السابقة" disabled={page === 1} onClick={() => setPage(page - 1)}>
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <Button size="sm" variant="outline" aria-label="الصفحة التالية" disabled={page === pageCount} onClick={() => setPage(page + 1)}>
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </nav>
      )}
    </div>
  );
}

export function ReportsPage({ departmentOnly = false }: { departmentOnly?: boolean }) {
  const { currentUser, goals, tasks, departments, users, settings } = useData();
  const [fullDocument, setFullDocument] = useState(false);
  const [resetCount, setResetCount] = useState(0);
  const reportRef = useRef<HTMLDivElement>(null);
  const now = new Date();
  const year = now.getFullYear();
  const currentMonth = now.getMonth() + 1;
  const currentQuarter = Math.ceil(currentMonth / 3);
  const currentWeek = getMonthWeekPeriod(now).weekNumber;
  const [reportContent, setReportContent] = useState<ReportContent>("comprehensive");
  const [reportPeriod, setReportPeriod] = useState<ReportPeriod>("monthly");
  const [filters, setFilters] = useState({ year: String(year), quarter: "all", month: String(currentMonth), week: "all", department: currentUser?.departmentId ?? "all", assignee: "all" });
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
    const taskYear = getYear(date);
    const taskMonth = getMonth(date) + 1;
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
    if (reportContent === "shared" && (!isPrimaryTask(task) || !isSharedTask(task))) return false;
    if (reportContent !== "assignee" && !isPrimaryTask(task)) return false;
    return true;
  }), [filters, reportContent, tasks]);

  const monthWeeks = useMemo(() => {
    if (filters.year === "all" || filters.month === "all") return [];
    return getMonthWeeks(Number(filters.year), Number(filters.month));
  }, [filters.month, filters.year]);

  const visibleGoals = reportContent === "tasks" || reportContent === "shared" ? [] : filteredGoals;
  const visibleTasks = reportContent === "goals" ? [] : filteredTasks;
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
      startDate: parseISO(goal.startDate),
      endDate: parseISO(goal.endDate),
      dueDate: null,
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
      startDate: parseISO(task.plannedDate),
      endDate: null,
      dueDate: parseISO(task.dueDate),
    })),
  ];

  const selectedWeek = monthWeeks.find((week) => String(week.weekNumber) === filters.week);
  const departmentLabel = departments.find((department) => department.id === filters.department)?.name ?? "جميع الأقسام";
  const assigneeLabel = users.find((user) => user.id === filters.assignee)?.fullName ?? "جميع المسؤولين";
  const periodLabel = [
    filters.year !== "all" ? filters.year : "كل السنوات",
    filters.quarter !== "all" ? `الربع ${filters.quarter}` : null,
    filters.month !== "all" ? ARABIC_MONTHS[Number(filters.month) - 1] : null,
    filters.week !== "all" ? (selectedWeek ? formatAnnualWeekLabel(selectedWeek) : `الأسبوع ${filters.week}`) : null,
  ].filter(Boolean).join(" • ");
  const reportTitle = getReportTitle(reportContent, reportPeriod);
  const scopeSummary = `${reportTitle} — ${periodLabel || "جميع الفترات"} — ${departmentLabel} — ${assigneeLabel}`;
  const generatedAt = new Date();
  const filePeriod = [
    filters.year !== "all" ? filters.year : "كل-السنوات",
    filters.quarter !== "all" ? `ربع-${filters.quarter}` : null,
    filters.month !== "all" ? `شهر-${String(filters.month).padStart(2, "0")}` : null,
    filters.week !== "all" ? `أسبوع-${filters.week}` : null,
  ].filter(Boolean).join("-");

  const availableYears = Array.from(new Set([
    ...goals.map((goal) => goal.year),
    ...tasks.map((task) => getYear(parseISO(task.plannedDate))),
    year,
  ])).sort((a, b) => b - a);

  function applyPeriod(nextPeriod: ReportPeriod) {
    setReportPeriod(nextPeriod);
    setFilters((current) => {
      if (nextPeriod === "weekly") {
        const selectedYear = current.year === "all" ? year : Number(current.year);
        const selectedMonth = current.month === "all" ? currentMonth : Number(current.month);
        const availableWeeks = getMonthWeeks(selectedYear, selectedMonth);
        const existingWeekIsValid = availableWeeks.some((week) => String(week.weekNumber) === current.week);
        const defaultWeek = selectedYear === year && selectedMonth === currentMonth
          ? availableWeeks.find((week) => week.weekNumber === currentWeek)?.weekNumber
          : availableWeeks[0]?.weekNumber;
        return {
          ...current,
          year: String(selectedYear),
          quarter: "all",
          month: String(selectedMonth),
          week: existingWeekIsValid ? current.week : String(defaultWeek ?? currentWeek),
        };
      }
      if (nextPeriod === "monthly") {
        return { ...current, year: current.year === "all" ? String(year) : current.year, quarter: "all", month: current.month === "all" ? String(currentMonth) : current.month, week: "all" };
      }
      if (nextPeriod === "quarterly") {
        return { ...current, year: current.year === "all" ? String(year) : current.year, quarter: current.quarter === "all" ? String(currentQuarter) : current.quarter, month: "all", week: "all" };
      }
      return { ...current, year: current.year === "all" ? String(year) : current.year, quarter: "all", month: "all", week: "all" };
    });
  }

  function resetReportSettings() {
    setResetCount(count => count + 1);
    setReportContent("comprehensive");
    setReportPeriod("monthly");
    setFilters({
      year: String(year),
      quarter: "all",
      month: String(currentMonth),
      week: "all",
      department: currentUser?.departmentId ?? "all",
      assignee: "all",
    });
  }

  async function excel() {
    setExporting("excel");
    try {
      const exportedAt = new Date();
      await exportToExcel(rows, {
        fileName: `${settings.systemName}-${reportTitle}-${filePeriod}-صادر-${format(exportedAt, "yyyy-MM-dd")}`,
        sheetName: "بيانات التقرير",
        summarySheetName: "ملخص التقرير",
        title: `${settings.systemName} — ${reportTitle}`,
        creator: settings.companyName,
        generatedAt: exportedAt,
        metadata: [
          { label: "اسم النظام", value: settings.systemName },
          { label: "اسم الشركة", value: settings.companyName },
          { label: "محتوى التقرير", value: reportContentLabels[reportContent] },
          { label: "فترة التقرير", value: reportPeriodLabels[reportPeriod] },
          { label: "الفترة", value: periodLabel || "جميع الفترات" },
          { label: "القسم", value: departmentLabel },
          { label: "المسؤول", value: assigneeLabel },
          { label: "عدد السجلات", value: rows.length },
          { label: "إجمالي الأهداف", value: visibleGoals.length },
          { label: "إجمالي المهام", value: visibleTasks.length },
        ],
        columns: [
          { header: "النوع", key: "category", width: 12 },
          { header: "العنوان", key: "title", width: 42 },
          { header: "القسم", key: "department", width: 22 },
          { header: "المسؤول", key: "owner", width: 28 },
          { header: "الفترة/الاستحقاق", key: "period", width: 26 },
          { header: "تاريخ البداية", key: "startDate", width: 16 },
          { header: "تاريخ النهاية", key: "endDate", width: 16 },
          { header: "تاريخ الاستحقاق", key: "dueDate", width: 16 },
          { header: "الحالة", key: "status", width: 16 },
          { header: "المؤشر", key: "metric", width: 20 },
        ],
      });
      toast.success("تم إنشاء ملف Excel وفق الفلاتر الحالية");
    } catch (error) { toast.error(error instanceof Error ? error.message : "تعذر تصدير Excel"); }
    finally { setExporting(null); }
  }

  // Both exporters consume a snapshot. Restore the preview before the browser paints
  // or either exporter awaits fonts, images, or a download.
  function cloneReport(element: HTMLElement) {
    flushSync(() => setFullDocument(true));
    try {
      return element.cloneNode(true) as HTMLElement;
    } finally {
      flushSync(() => setFullDocument(false));
    }
  }

  async function pdf() {
    if (!reportRef.current) return;
    setExporting("pdf");
    try {
      const exportedAt = new Date();
      await exportElementToPdf(reportRef.current, {
        cloneDocument: departmentOnly ? undefined : cloneReport,
        fileName: `${settings.systemName}-${reportTitle}-${filePeriod}-صادر-${format(exportedAt, "yyyy-MM-dd")}`,
        orientation: "landscape",
        scale: 1.7,
        margin: 7,
      });
      toast.success("تم إنشاء تقرير PDF العربي");
    } catch (error) { toast.error(error instanceof Error ? error.message : "تعذر إنشاء PDF"); }
    finally { setExporting(null); }
  }

  async function print() {
    if (!reportRef.current) return;
    setExporting("print");
    try { await printElement(reportRef.current, { cloneDocument: departmentOnly ? undefined : cloneReport, title: `${settings.systemName} — ${reportTitle}` }); }
    catch (error) { toast.error(error instanceof Error ? error.message : "تعذرت الطباعة"); }
    finally { setExporting(null); }
  }

  return (
    <div>
      <PageHeader
        eyebrow="مركز التقارير"
        title={departmentOnly ? "تقرير القسم" : "التقارير"}
        description="حدد نوع التقرير والفترة، راجع النتيجة بصيغة رسمية، ثم صدّر البيانات الظاهرة فقط."
        icon={FileBarChart}
      />

      <Card className="no-print mb-5 overflow-visible">
        <CardContent className="p-4 sm:p-5">
          <div className="flex flex-col gap-4 border-b border-slate-100 pb-5 xl:flex-row xl:items-center xl:justify-between">
            <div className="flex min-w-0 items-center gap-3">
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-[#EAF3FF] text-[#2F80ED]"><ListFilter className="h-5 w-5" /></span>
              <div className="min-w-0">
                <p className="text-[10px] font-bold text-[#2F80ED]">فلتر موحّد</p>
                <h2 className="text-base font-black text-[#123F5D]">إعداد التقرير</h2>
                <p className="mt-1 text-[11px] text-slate-500">اختر المحتوى والفترة والنطاق من مكان واحد.</p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="blue">{rows.length} سجل</Badge>
              <Button size="sm" variant="ghost" leadingIcon={<RotateCcw className="h-3.5 w-3.5" />} onClick={resetReportSettings}>إعادة الضبط</Button>
              <span className="hidden h-7 w-px bg-slate-200 sm:block" />
              <Button variant="outline" leadingIcon={<Sheet className="h-4 w-4" />} loading={exporting === "excel"} onClick={excel}>Excel</Button>
              <Button variant="outline" leadingIcon={<FileDown className="h-4 w-4" />} loading={exporting === "pdf"} onClick={pdf}>PDF</Button>
              <Button variant="secondary" leadingIcon={<Printer className="h-4 w-4" />} loading={exporting === "print"} onClick={print}>طباعة</Button>
            </div>
          </div>

          <div className="grid gap-5 py-5 lg:grid-cols-2">
            <fieldset>
              <legend className="mb-2.5 text-xs font-black text-[#123F5D]">1. محتوى التقرير</legend>
              <div className="flex flex-wrap gap-2">
                {(Object.keys(reportContentLabels) as ReportContent[]).map((content) => (
                  <button
                    key={content}
                    className={`focus-ring rounded-lg px-3 py-2 text-xs font-bold transition ${reportContent === content ? "bg-[#123F5D] text-white shadow-sm" : "bg-slate-50 text-slate-500 hover:bg-[#EAF3FF] hover:text-[#1B64B8]"}`}
                    onClick={() => setReportContent(content)}
                    type="button"
                  >
                    {reportContentLabels[content]}
                  </button>
                ))}
              </div>
            </fieldset>

            <fieldset>
              <legend className="mb-2.5 text-xs font-black text-[#123F5D]">2. فترة التقرير</legend>
              <div className="flex flex-wrap gap-2">
                {(Object.keys(reportPeriodLabels) as ReportPeriod[]).map((period) => (
                  <button
                    key={period}
                    className={`focus-ring rounded-lg px-4 py-2 text-xs font-bold transition ${reportPeriod === period ? "bg-[#2F80ED] text-white shadow-sm" : "bg-slate-50 text-slate-500 hover:bg-[#EAF3FF] hover:text-[#1B64B8]"}`}
                    onClick={() => applyPeriod(period)}
                    type="button"
                  >
                    {reportPeriodLabels[period]}
                  </button>
                ))}
              </div>
            </fieldset>
          </div>

          <fieldset className="border-t border-slate-100 pt-5">
            <legend className="px-2 text-xs font-black text-[#123F5D]">3. نطاق البيانات</legend>
            <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
              <label className="space-y-1.5">
                <span className="text-[10px] font-bold text-slate-500">السنة</span>
                <Select value={filters.year} onChange={(event) => {
                  const nextYear = event.target.value;
                  setFilters((current) => {
                    if (reportPeriod !== "weekly") return { ...current, year: nextYear };
                    const nextWeeks = getMonthWeeks(Number(nextYear), Number(current.month));
                    const validWeek = nextWeeks.some((week) => String(week.weekNumber) === current.week);
                    return { ...current, year: nextYear, week: validWeek ? current.week : String(nextWeeks[0]?.weekNumber ?? currentWeek) };
                  });
                }}>{availableYears.map((item) => <option key={item} value={item}>{item}</option>)}</Select>
              </label>

              {reportPeriod === "quarterly" ? (
                <label className="space-y-1.5">
                  <span className="text-[10px] font-bold text-slate-500">الربع</span>
                  <Select value={filters.quarter} onChange={(event) => setFilters((current) => ({ ...current, quarter: event.target.value }))}>{[1, 2, 3, 4].map((item) => <option key={item} value={item}>الربع {item}</option>)}</Select>
                </label>
              ) : null}

              {reportPeriod === "monthly" || reportPeriod === "weekly" ? (
                <label className="space-y-1.5">
                  <span className="text-[10px] font-bold text-slate-500">الشهر</span>
                  <Select value={filters.month} onChange={(event) => {
                    const nextMonth = event.target.value;
                    setFilters((current) => {
                      if (reportPeriod !== "weekly") return { ...current, month: nextMonth };
                      const nextWeeks = getMonthWeeks(Number(current.year), Number(nextMonth));
                      return { ...current, month: nextMonth, week: String(nextWeeks[0]?.weekNumber ?? currentWeek) };
                    });
                  }}>{ARABIC_MONTHS.map((month, index) => <option key={month} value={index + 1}>{month}</option>)}</Select>
                </label>
              ) : null}

              {reportPeriod === "weekly" ? (
                <label className="space-y-1.5 sm:col-span-2 lg:col-span-1">
                  <span className="text-[10px] font-bold text-slate-500">الأسبوع</span>
                  <Select value={filters.week} onChange={(event) => setFilters((current) => ({ ...current, week: event.target.value }))}>{monthWeeks.map((week) => <option key={week.weekNumber} value={week.weekNumber}>{formatAnnualWeekLabel(week)}</option>)}</Select>
                </label>
              ) : null}

              <label className="space-y-1.5">
                <span className="text-[10px] font-bold text-slate-500">القسم</span>
                <Select value={filters.department} onChange={(event) => setFilters((current) => ({ ...current, department: event.target.value, assignee: "all" }))} disabled={currentUser?.role === "department_supervisor"}><option value="all">كل الأقسام</option>{departments.map((department) => <option key={department.id} value={department.id}>{department.name}</option>)}</Select>
              </label>

              <label className="space-y-1.5">
                <span className="text-[10px] font-bold text-slate-500">المسؤول</span>
                <Select value={filters.assignee} onChange={(event) => setFilters((current) => ({ ...current, assignee: event.target.value }))}><option value="all">كل المسؤولين</option>{users.filter((user) => filters.department === "all" || user.departmentId === filters.department).map((user) => <option key={user.id} value={user.id}>{user.fullName}</option>)}</Select>
              </label>
            </div>
          </fieldset>

          <div className="mt-5 flex items-start gap-3 rounded-xl border border-blue-100 bg-blue-50/60 px-4 py-3">
            <FileBarChart className="mt-0.5 h-4 w-4 shrink-0 text-[#2F80ED]" />
            <div>
              <p className="text-[10px] font-bold text-[#2F80ED]">سيتم إنشاء</p>
              <p className="mt-1 text-xs font-black leading-5 text-[#123F5D]">{scopeSummary}</p>
            </div>
          </div>
        </CardContent>
      </Card>

      <section className="rounded-2xl border border-slate-200 bg-slate-100/70 p-3 sm:p-5">
        <div data-pdf-hidden className="mb-3 flex items-center justify-between gap-3 px-1">
          <div><p className="text-xs font-black text-[#123F5D]">معاينة التقرير</p><p className="mt-1 text-[10px] text-slate-500">هذا المحتوى فقط سيظهر في PDF والطباعة.</p></div>
          <Badge variant="outline">{periodLabel || "جميع الفترات"}</Badge>
        </div>
        <div ref={reportRef} className="print-surface mx-auto max-w-[1320px] overflow-hidden rounded-xl border border-slate-200 bg-white shadow-[0_12px_40px_rgba(15,23,42,0.08)]" dir="rtl" data-report-document>
        <div className="bg-[#123F5D] px-6 py-5 text-white sm:px-7">
          <div className="flex flex-wrap items-start justify-between gap-5">
            <div className="flex items-center gap-3"><span className="grid h-11 w-11 place-items-center rounded-xl bg-white/10"><GoalIcon className="h-5 w-5 text-[#70B0FF]" /></span><div><p className="text-xl font-black">{settings.systemName}</p><p className="text-[10px] text-white/55">{settings.companyName}</p></div></div>
            <div className="min-w-[260px] flex-1 sm:text-center"><p className="text-[10px] font-bold text-[#70B0FF]">تقرير رسمي</p><h2 className="mt-1 text-2xl font-black">{reportTitle}</h2><p className="mt-1.5 text-[10px] text-white/60">{periodLabel || "جميع الفترات"}</p></div>
            <div className="grid min-w-[205px] grid-cols-2 gap-x-4 gap-y-2 rounded-xl bg-white/[0.07] p-3 text-[10px] ring-1 ring-white/10"><div><p className="text-white/45">تاريخ الإنشاء</p><p className="mt-1 font-bold">{formatArabicDate(generatedAt, "d MMMM yyyy")}</p></div><div><p className="text-white/45">الوقت</p><p className="mt-1 font-bold">{formatArabicDate(generatedAt, "HH:mm")}</p></div><div><p className="text-white/45">القسم</p><p className="mt-1 font-bold">{departmentLabel}</p></div><div><p className="text-white/45">المسؤول</p><p className="mt-1 font-bold">{assigneeLabel}</p></div></div>
          </div>
        </div>

        <div className="p-5 sm:p-6">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <ReportMetric label="إجمالي الأهداف" value={visibleGoals.length} icon={GoalIcon} tone="navy" />
            <ReportMetric label="نسبة تحقيق الأهداف" value={`${percent(achieved.length, visibleGoals.length)}٪`} icon={Sparkles} tone="green" />
            <ReportMetric label="إجمالي المهام" value={visibleTasks.length} icon={CalendarDays} tone="blue" />
            <ReportMetric label="نسبة إنجاز المهام" value={`${percent(completed.length, visibleTasks.length)}٪`} icon={UsersRound} tone="green" />
          </div>

          <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <ReportMetric label="المهام المشتركة" value={sharedMetrics.sharedTotal} icon={Share2} tone="blue" />
            <ReportMetric label="المشتركة المكتملة" value={sharedMetrics.sharedCompleted} icon={UsersRound} tone="green" />
            <ReportMetric label={filters.department === "all" ? "الإنجاز الداخلي" : "مهام طلبها القسم"} value={filters.department === "all" ? sharedMetrics.internalCompleted : sharedMetrics.requestedTotal} icon={Send} tone="navy" />
            <ReportMetric label={filters.department === "all" ? "نسبة إنجاز المشتركة" : "مهام نفذها القسم"} value={filters.department === "all" ? `${percent(sharedMetrics.sharedCompleted, sharedMetrics.sharedTotal)}٪` : sharedMetrics.executedTotal} icon={Inbox} tone="amber" />
          </div>

          <Card className="mt-5 border-blue-100 bg-blue-50/35">
            <CardContent className="p-5">
              <div className="flex items-start gap-3"><Sparkles className="mt-0.5 h-5 w-5 shrink-0 text-[#2F80ED]" /><div><h3 className="text-sm font-black text-[#123F5D]">الملخص التنفيذي</h3><p className="mt-2 text-xs leading-6 text-slate-600">شملت الفترة {visibleGoals.length} هدفًا، تحقق منها {achieved.length} بنسبة {percent(achieved.length, visibleGoals.length)}٪. وبلغ إنجاز المهام الرئيسية {completed.length} من أصل {visibleTasks.length} دون مضاعفة مهام الفريق التفصيلية. منها {sharedMetrics.sharedTotal} مهام مشتركة بين الأقسام، اكتمل {sharedMetrics.sharedCompleted} منها.</p></div></div>
            </CardContent>
          </Card>

          <div className="mt-5 grid gap-5 lg:grid-cols-2" data-pdf-keep-together>
            <DepartmentPerformanceChart height={280} data={departmentPerformance.map((item) => ({ department: item.departmentName, goalAchievementRate: item.goalAchievementRate, taskCompletionRate: item.taskCompletionRate, onTimeRate: item.onTimeRate }))} />
            <TaskStatusChart height={280} data={(Object.keys(TASK_STATUS_LABELS) as TaskStatus[]).map((status) => ({ status: TASK_STATUS_LABELS[status], value: visibleTasks.filter((task) => task.status === status).length })).filter((item) => item.value > 0)} />
          </div>

          {supervisorContributions.length ? (
            <div className="mt-5 overflow-x-auto rounded-xl border border-slate-200" data-pdf-keep-together>
              <div className="border-b border-slate-100 bg-slate-50 px-4 py-3">
                <h3 className="text-sm font-black text-[#123F5D]">إسهام المشرفين</h3>
                <p className="mt-1 text-[10px] text-slate-500">يفصل التنفيذ الذاتي عن التفويض الناجح والمهام الواردة من أقسام أخرى.</p>
              </div>
              <table className="w-full min-w-[760px] text-right text-xs">
                <thead className="bg-white text-slate-500"><tr><th className="px-4 py-3">المشرف</th><th className="px-4 py-3">القسم</th><th className="px-4 py-3">نفذها بنفسه</th><th className="px-4 py-3">فوّضها</th><th className="px-4 py-3">تفويض ناجح</th><th className="px-4 py-3">استلمها</th><th className="px-4 py-3">استلمها وأكملها</th></tr></thead>
              <tbody>{supervisorContributions.map((row) => <tr key={row.id} className="border-t border-slate-100" data-pdf-keep-together><td className="px-4 py-3 font-black text-[#123F5D]">{row.name}</td><td className="px-4 py-3">{row.department}</td><td className="px-4 py-3">{row.selfExecuted}</td><td className="px-4 py-3">{row.delegated}</td><td className="px-4 py-3 text-[#2E8B57]">{row.delegatedCompleted}</td><td className="px-4 py-3">{row.received}</td><td className="px-4 py-3 text-[#2E8B57]">{row.receivedCompleted}</td></tr>)}</tbody>
              </table>
            </div>
          ) : null}

          <ReportTable
            key={JSON.stringify([currentUser?.id, reportContent, reportPeriod, filters, resetCount])}
            rows={rows}
            paginate={!departmentOnly}
            fullDocument={fullDocument}
          />

          <footer className="mt-7 flex items-center justify-between border-t border-slate-100 pt-4 text-[9px] text-slate-400"><span>{settings.systemName} — {settings.companyName}</span><span>تم إنشاء التقرير آليًا من البيانات الظاهرة فقط</span></footer>
        </div>
      </div>
      </section>
    </div>
  );
}
