"use client";

import {
  Archive,
  FileDown,
  Filter,
  Printer,
  RotateCcw,
  Sheet,
} from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { useData } from "@/data/providers/data-provider";
import { PageHeader } from "@/components/page-header";
import { Badge, Button, Card, CardContent, Select, StatusBadge } from "@/components/ui";
import { exportElementToPdf, exportToExcel, printElement } from "@/features/reports/export";
import { ARABIC_MONTHS, formatAnnualWeekLabel, formatArabicDate } from "@/lib/date-utils";
import {
  getMonthWeekPeriod,
  getMonthWeeks,
} from "@/lib/calculations";
import { GOAL_STATUS_LABELS, TASK_STATUS_LABELS } from "@/types";

type ArchiveItem = {
  id: string;
  kind: "goal" | "task";
  title: string;
  departmentId: string;
  date: string;
  year: number;
  quarter: number;
  month: number;
  week: number;
  status: string;
  archivedAt: string | null;
};

export function ArchivePage() {
  const { currentUser, archivedGoals, archivedTasks, departments, restoreGoal, restoreTask, settings } = useData();
  const areaRef = useRef<HTMLDivElement>(null);
  const [filters, setFilters] = useState({ year: "all", quarter: "all", month: "all", week: "all", department: "all", kind: "all" });
  const items = useMemo<ArchiveItem[]>(() => [
    ...archivedGoals.map((goal) => {
      const fallbackPeriod = getMonthWeekPeriod(goal.type === "weekly" ? goal.startDate : goal.endDate);
      const month = goal.month ?? fallbackPeriod.month;
      return { id: goal.id, kind: "goal" as const, title: goal.title, departmentId: goal.departmentId, date: goal.endDate, year: goal.year, quarter: goal.quarter ?? Math.ceil(month / 3), month, week: goal.weekNumber ?? fallbackPeriod.weekNumber, status: GOAL_STATUS_LABELS[goal.status], archivedAt: goal.archivedAt };
    }),
    ...archivedTasks.map((task) => { const period = getMonthWeekPeriod(task.plannedDate); const year = Number(task.plannedDate.slice(0, 4)); const month = Number(task.plannedDate.slice(5, 7)); return { id: task.id, kind: "task" as const, title: task.title, departmentId: task.departmentId, date: task.plannedDate, year, quarter: Math.ceil(month / 3), month, week: period.weekNumber, status: TASK_STATUS_LABELS[task.status], archivedAt: task.archivedAt }; }),
  ].filter((item) => {
    if (filters.year !== "all" && item.year !== Number(filters.year)) return false;
    if (filters.quarter !== "all" && item.quarter !== Number(filters.quarter)) return false;
    if (filters.month !== "all" && item.month !== Number(filters.month)) return false;
    if (filters.week !== "all" && item.week !== Number(filters.week)) return false;
    if (filters.department !== "all" && item.departmentId !== filters.department) return false;
    if (filters.kind !== "all" && item.kind !== filters.kind) return false;
    return true;
  }).sort((a, b) => b.date.localeCompare(a.date)), [archivedGoals, archivedTasks, filters]);

  const years = Array.from(new Set(items.map((item) => item.year))).sort((a, b) => b - a);
  const monthWeeks = useMemo(() => {
    if (filters.year === "all" || filters.month === "all") return [];
    return getMonthWeeks(Number(filters.year), Number(filters.month));
  }, [filters.month, filters.year]);

  async function exportExcel() {
    try {
      await exportToExcel(items, {
        fileName: "أرشيف-مرصد",
        sheetName: "الأرشيف",
        columns: [
          { header: "نوع البيانات", value: (row) => row.kind === "goal" ? "هدف" : "مهمة" },
          { header: "العنوان", key: "title", width: 42 },
          { header: "القسم", value: (row) => departments.find((department) => department.id === row.departmentId)?.name ?? "—", width: 24 },
          { header: "التاريخ", value: (row) => formatArabicDate(row.date, "d MMM yyyy") },
          { header: "السنة", key: "year" },
          { header: "الربع", key: "quarter" },
          { header: "الشهر", key: "month" },
          { header: "الأسبوع", key: "week" },
          { header: "الحالة", key: "status" },
        ],
      });
      toast.success("تم تصدير بيانات الأرشيف المفلترة");
    } catch (error) { toast.error(error instanceof Error ? error.message : "تعذر التصدير"); }
  }

  return (
    <div>
      <PageHeader
        eyebrow="السجل التاريخي"
        title="الأرشيف"
        description="العودة إلى بيانات الفترات السابقة دون حذفها. لا يمكن تعديل المؤرشف إلا لمدير النظام."
        icon={Archive}
        actions={<><Button variant="outline" leadingIcon={<Sheet className="h-4 w-4" />} onClick={exportExcel}>Excel</Button><Button variant="outline" leadingIcon={<FileDown className="h-4 w-4" />} onClick={() => areaRef.current && exportElementToPdf(areaRef.current, { fileName: "أرشيف-مرصد", orientation: "landscape" })}>PDF</Button><Button variant="secondary" leadingIcon={<Printer className="h-4 w-4" />} onClick={() => areaRef.current && printElement(areaRef.current, { title: "أرشيف مِرصد" })}>طباعة</Button></>}
      />

      <Card className="no-print mb-5"><CardContent className="py-4"><div className="mb-3 flex items-center gap-2 text-xs font-black text-[#123F5D]"><Filter className="h-4 w-4 text-[#2F80ED]" /> تصفية الأرشيف</div><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
        <Select value={filters.year} onChange={(event) => setFilters((current) => ({ ...current, year: event.target.value, week: "all" }))}><option value="all">كل السنوات</option>{years.map((year) => <option key={year} value={year}>{year}</option>)}</Select>
        <Select value={filters.quarter} onChange={(event) => setFilters((current) => ({ ...current, quarter: event.target.value }))}><option value="all">كل الأرباع</option>{[1, 2, 3, 4].map((item) => <option key={item} value={item}>الربع {item}</option>)}</Select>
        <Select value={filters.month} onChange={(event) => setFilters((current) => ({ ...current, month: event.target.value, week: "all" }))}><option value="all">كل الأشهر</option>{ARABIC_MONTHS.map((month, index) => <option key={month} value={index + 1}>{month}</option>)}</Select>
        <Select value={filters.week} onChange={(event) => setFilters((current) => ({ ...current, week: event.target.value }))} disabled={filters.year === "all" || filters.month === "all"}><option value="all">كل الأسابيع</option>{monthWeeks.map((week) => <option key={week.weekNumber} value={week.weekNumber}>{formatAnnualWeekLabel(week)}</option>)}</Select>
        <Select value={filters.department} onChange={(event) => setFilters((current) => ({ ...current, department: event.target.value }))}><option value="all">كل الأقسام</option>{departments.map((department) => <option key={department.id} value={department.id}>{department.name}</option>)}</Select>
        <Select value={filters.kind} onChange={(event) => setFilters((current) => ({ ...current, kind: event.target.value }))}><option value="all">الأهداف والمهام</option><option value="goal">الأهداف فقط</option><option value="task">المهام فقط</option></Select>
      </div></CardContent></Card>

      <div ref={areaRef} className="print-surface overflow-hidden rounded-2xl border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 p-5"><div><h2 className="text-lg font-black text-[#123F5D]">سجل البيانات المؤرشفة</h2><p className="mt-1 text-xs text-slate-400">{settings.systemName} • {items.length} سجل مطابق</p></div><Badge variant="purple" dot>محفوظة تاريخيًا</Badge></div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[850px] text-right text-xs"><thead className="bg-slate-50 text-slate-500"><tr><th className="px-4 py-3">النوع</th><th className="px-4 py-3">العنوان</th><th className="px-4 py-3">القسم</th><th className="px-4 py-3">الفترة</th><th className="px-4 py-3">الحالة</th><th className="px-4 py-3">تاريخ الأرشفة</th>{currentUser?.role === "super_admin" ? <th className="no-print px-4 py-3">الإجراء</th> : null}</tr></thead><tbody>
            {items.map((item) => <tr key={`${item.kind}-${item.id}`} className="border-t border-slate-100"><td className="px-4 py-3"><Badge variant={item.kind === "goal" ? "navy" : "blue"}>{item.kind === "goal" ? "هدف" : "مهمة"}</Badge></td><td className="max-w-80 px-4 py-3 font-black text-[#123F5D]">{item.title}</td><td className="px-4 py-3">{departments.find((department) => department.id === item.departmentId)?.name}</td><td className="px-4 py-3">{item.year} • الربع {item.quarter} • {ARABIC_MONTHS[item.month - 1]} • الأسبوع {item.week}</td><td className="px-4 py-3"><StatusBadge status={item.status} /></td><td className="px-4 py-3">{item.archivedAt ? formatArabicDate(item.archivedAt, "d MMM yyyy") : "—"}</td>{currentUser?.role === "super_admin" ? <td className="no-print px-4 py-3"><Button size="sm" variant="outline" leadingIcon={<RotateCcw className="h-3.5 w-3.5" />} onClick={async () => { try { if (item.kind === "goal") await restoreGoal(item.id); else await restoreTask(item.id); toast.success("تمت استعادة السجل"); } catch (error) { toast.error(error instanceof Error ? error.message : "تعذرت استعادة السجل"); } }}>استعادة</Button></td> : null}</tr>)}
          </tbody></table>
          {items.length === 0 ? <div className="py-20 text-center"><Archive className="mx-auto h-10 w-10 text-slate-300" /><p className="mt-4 text-sm text-slate-400">لا توجد بيانات مؤرشفة مطابقة.</p></div> : null}
        </div>
      </div>
    </div>
  );
}
