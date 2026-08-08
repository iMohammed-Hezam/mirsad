"use client";

import {
  ArrowLeft,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  Goal as GoalIcon,
  ListChecks,
} from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { addDays, addMonths, getMonth, isSameDay } from "date-fns";
import { useData } from "@/data/providers/data-provider";
import { PageHeader } from "@/components/page-header";
import { Badge, Button, Card, CardContent, Select } from "@/components/ui";
import { ARABIC_DAYS, ARABIC_MONTHS, formatArabicDate, getWeekDays, monthGridDays, toISODate } from "@/lib/date-utils";
import type { TaskStatus } from "@/types";

type CalendarView = "month" | "week" | "day";
type CalendarEvent = {
  id: string;
  date: string;
  title: string;
  kind: "task" | "goal-start" | "goal-end";
  href: string;
  status?: TaskStatus;
  departmentId: string;
};

function eventTone(event: CalendarEvent) {
  if (event.kind !== "task") return "border-r-[#123F5D] bg-[#E9F0F4] text-[#123F5D]";
  if (event.status === "completed") return "border-r-[#2E8B57] bg-[#E8F6EF] text-[#267648]";
  if (event.status === "not_completed") return "border-r-slate-500 bg-slate-100 text-slate-700";
  if (event.status === "overdue") return "border-r-[#D64545] bg-[#FCECEC] text-[#BD3838]";
  if (event.status === "on_hold") return "border-r-[#D99A1E] bg-[#FFF7E4] text-[#9A6B0F]";
  return "border-r-[#2F80ED] bg-[#EAF3FF] text-[#1B64B8]";
}

export function CalendarPage() {
  const { currentUser, tasks, goals, departments } = useData();
  const [view, setView] = useState<CalendarView>("month");
  const [currentDate, setCurrentDate] = useState(new Date());
  const [departmentId, setDepartmentId] = useState(currentUser?.departmentId ?? "all");

  const events = useMemo<CalendarEvent[]>(() => {
    const taskEvents = tasks.filter((task) => !task.deletedAt && !task.archivedAt && (departmentId === "all" || task.departmentId === departmentId)).flatMap((task) => {
      const planned: CalendarEvent = { id: `task-${task.id}`, date: task.plannedDate, title: task.title, kind: "task", href: `/tasks/${task.id}`, status: task.status, departmentId: task.departmentId };
      if (task.dueDate !== task.plannedDate) return [planned, { ...planned, id: `due-${task.id}`, date: task.dueDate, title: `استحقاق: ${task.title}` }];
      return [planned];
    });
    const goalEvents = goals.filter((goal) => goal.approvalStatus === "approved" && !goal.deletedAt && !goal.archivedAt && (departmentId === "all" || goal.departmentId === departmentId)).flatMap((goal) => [
      { id: `goal-start-${goal.id}`, date: goal.startDate, title: `بداية: ${goal.title}`, kind: "goal-start" as const, href: `/goals/${goal.id}`, departmentId: goal.departmentId },
      { id: `goal-end-${goal.id}`, date: goal.endDate, title: `نهاية: ${goal.title}`, kind: "goal-end" as const, href: `/goals/${goal.id}`, departmentId: goal.departmentId },
    ]);
    return [...taskEvents, ...goalEvents];
  }, [departmentId, goals, tasks]);

  const visibleDays = view === "month" ? monthGridDays(currentDate) : view === "week" ? getWeekDays(currentDate) : [currentDate];
  const heading = view === "month" ? `${ARABIC_MONTHS[getMonth(currentDate)]} ${currentDate.getFullYear()}` : view === "week" ? `${formatArabicDate(visibleDays[0], "d MMM")} — ${formatArabicDate(visibleDays[6], "d MMM yyyy")}` : formatArabicDate(currentDate, "EEEE، d MMMM yyyy");

  function navigate(direction: -1 | 1) {
    setCurrentDate((date) => view === "month" ? addMonths(date, direction) : addDays(date, direction * (view === "week" ? 7 : 1)));
  }

  function DayEvents({ day, compact = false }: { day: Date; compact?: boolean }) {
    const dayEvents = events.filter((event) => event.date === toISODate(day));
    return (
      <div className="mt-2 space-y-1.5">
        {dayEvents.slice(0, compact ? 3 : undefined).map((event) => (
          <Link key={event.id} href={event.href} title={event.title} className={`focus-ring block truncate rounded-lg border-r-4 px-2 py-1.5 text-[9px] font-bold transition hover:brightness-95 ${eventTone(event)}`}>
            {event.title}
          </Link>
        ))}
        {compact && dayEvents.length > 3 ? <p className="px-2 text-[9px] font-bold text-slate-400">+ {dayEvents.length - 3} أحداث أخرى</p> : null}
      </div>
    );
  }

  return (
    <div>
      <PageHeader eyebrow="الجدول الزمني" title="التقويم" description="اجمع تواريخ المهام واستحقاقاتها وبدايات الأهداف ونهاياتها في عرض واحد يخضع لصلاحيات حسابك." icon={CalendarDays} />

      <Card className="no-print mb-5 overflow-visible">
        <CardContent className="py-4">
          <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-center">
            <div className="flex items-center gap-2" dir="ltr">
              <Button variant="outline" size="icon" aria-label="السابق" onClick={() => navigate(-1)}><ChevronLeft className="h-4 w-4" /></Button>
              <Button variant="outline" size="icon" aria-label="التالي" onClick={() => navigate(1)}><ChevronRight className="h-4 w-4" /></Button>
              <Button variant="ghost" size="sm" onClick={() => setCurrentDate(new Date())}>اليوم</Button>
            </div>
            <h2 className="text-center text-base font-black text-[#123F5D]">{heading}</h2>
            <div className="flex flex-wrap items-center justify-end gap-2">
              <Select className="min-w-36" value={departmentId} onChange={(event) => setDepartmentId(event.target.value)} disabled={currentUser?.role === "department_supervisor"}>
                {currentUser?.role !== "department_supervisor" ? <option value="all">كل الأقسام</option> : null}
                {departments.map((department) => <option key={department.id} value={department.id}>{department.name}</option>)}
              </Select>
              <div className="flex rounded-xl bg-slate-100 p-1">
                {(["month", "week", "day"] as CalendarView[]).map((item) => <button key={item} className={`focus-ring rounded-lg px-3 py-2 text-xs font-bold ${view === item ? "bg-white text-[#2F80ED] shadow-sm" : "text-slate-500"}`} onClick={() => setView(item)} type="button">{item === "month" ? "شهري" : item === "week" ? "أسبوعي" : "يومي"}</button>)}
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      <div className="mb-4 flex flex-wrap gap-2 text-[10px]"><Badge variant="green" dot>مهمة مكتملة</Badge><Badge variant="red" dot>مهمة متأخرة</Badge><Badge variant="blue" dot>مهمة نشطة</Badge><Badge variant="navy" dot>هدف</Badge></div>

      {view === "month" ? (
        <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
          <div className="min-w-[850px]">
            <div className="grid grid-cols-7 border-b border-slate-200 bg-slate-50">{ARABIC_DAYS.map((day) => <div key={day} className="px-3 py-3 text-center text-xs font-black text-[#123F5D]">{day}</div>)}</div>
            <div className="grid grid-cols-7">
              {visibleDays.map((day) => {
                const outside = getMonth(day) !== getMonth(currentDate);
                const today = isSameDay(day, new Date());
                return <div key={toISODate(day)} className={`min-h-32 border-b border-l border-slate-100 p-2.5 ${outside ? "bg-slate-50/60" : "bg-white"}`}><button className={`grid h-7 w-7 place-items-center rounded-lg text-xs font-black ${today ? "bg-[#2F80ED] text-white" : outside ? "text-slate-300" : "text-[#123F5D]"}`} onClick={() => { setCurrentDate(day); setView("day"); }} type="button">{day.getDate()}</button><DayEvents day={day} compact /></div>;
              })}
            </div>
          </div>
        </div>
      ) : view === "week" ? (
        <div className="overflow-x-auto"><div className="grid min-w-[980px] grid-cols-7 gap-3">{visibleDays.map((day, index) => <section key={toISODate(day)} className={`min-h-[520px] rounded-2xl border p-3 ${isSameDay(day, new Date()) ? "border-blue-300 bg-blue-50/25" : "border-slate-200 bg-white"}`}><div className="border-b border-slate-100 pb-3 text-center"><p className="text-xs font-black text-[#123F5D]">{ARABIC_DAYS[index]}</p><p className="mt-1 text-[10px] text-slate-400">{formatArabicDate(day, "d MMM")}</p></div><DayEvents day={day} /></section>)}</div></div>
      ) : (
        <Card>
          <CardContent className="p-5">
            {events.filter((event) => event.date === toISODate(currentDate)).length ? (
              <div className="space-y-3">{events.filter((event) => event.date === toISODate(currentDate)).map((event) => <Link key={event.id} href={event.href} className={`focus-ring flex items-center gap-3 rounded-xl border-r-4 p-4 ${eventTone(event)}`}><span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-white/70">{event.kind === "task" ? event.status === "overdue" ? <CircleAlert className="h-5 w-5" /> : <ListChecks className="h-5 w-5" /> : <GoalIcon className="h-5 w-5" />}</span><div className="min-w-0 flex-1"><p className="text-sm font-black">{event.title}</p><p className="mt-1 text-[10px] opacity-70">{event.kind === "task" ? "مهمة" : "موعد هدف"} • {departments.find((department) => department.id === event.departmentId)?.name}</p></div><ArrowLeft className="h-4 w-4" /></Link>)}</div>
            ) : <div className="py-20 text-center"><CalendarDays className="mx-auto h-10 w-10 text-slate-300" /><p className="mt-4 text-sm text-slate-400">لا توجد أحداث في هذا اليوم.</p></div>}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
