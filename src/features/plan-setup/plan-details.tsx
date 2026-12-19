import Link from "next/link";
import { useState } from "react";
import { CalendarDays, ChevronDown, Target } from "lucide-react";
import { getMonthWeekPeriod } from "@/lib/calculations";
import { formatArabicDate } from "@/lib/date-utils";
import { PlanBadge } from "./plan-badge";
import { completeTask, routineOccurrences, weekRange, type planCounts, type PlanStatus, type PlanTask, type RoutineTask, type WeeklyPlan } from "./weekly-plan";

export function PlanSummary({ start, status, counts }: {
  start: string; status: PlanStatus; counts: ReturnType<typeof planCounts>;
}) {
  return <section aria-label="ملخص الخطة" className="rounded-xl bg-[var(--blue-soft)] px-3 py-2.5 text-navy sm:px-4">
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <strong className="inline-flex items-center gap-2"><CalendarDays size={17} />الأسبوع {getMonthWeekPeriod(start).weekNumber}</strong>
      <span className="text-xs">{weekRange(start)}</span>
      <span className="ms-auto"><PlanBadge status={status} /></span>
    </div>
    <dl className="mt-2 grid grid-cols-4 gap-y-2 border-t border-primary/15 pt-2 text-center sm:grid-cols-[repeat(4,1fr)_1.6fr]">
      {[
        ["الأهداف", counts.objectives], ["مهام الأهداف", counts.objectiveTasks],
        ["المهام الروتينية", counts.routineTasks], ["المنفذون", counts.people],
      ].map(([label, count]) => <div key={label} className="px-1">
        <dt className="text-xs text-slate-600">{label}</dt><dd className="font-bold tabular-nums">{count}</dd>
      </div>)}
      <div className="col-span-full flex items-center justify-between border-t border-primary/15 pt-1.5 sm:col-span-1 sm:block sm:border-s sm:border-t-0 sm:pt-0">
        <dt className="text-xs font-semibold">مهام التنفيذ المتوقعة</dt><dd className="font-bold tabular-nums">{counts.expectedExecutions}</dd>
      </div>
    </dl>
  </section>;
}

export function PlanTaskTable({ tasks, dates, routines = false, label, names }: {
  tasks: (PlanTask | RoutineTask)[]; dates: string[]; routines?: boolean; names?: Record<string,string>; label: string;
}) {
  if (!tasks.length) return <p className="p-3 text-xs text-slate-500">لا توجد مهام مضافة</p>;
  const headers = routines ? ["المهمة", "التكرار", "مرات التنفيذ", "المنفذ"] : ["المهمة", "تاريخ التنفيذ", "المنفذ"];
  return <div className="overflow-x-auto">
    <table aria-label={label} className="w-full text-start text-xs leading-5 [&_td]:px-1.5 [&_td]:py-1.5 [&_th]:px-1.5 [&_th]:py-1 sm:[&_td]:px-3 sm:[&_th]:px-3">
      <colgroup><col /><col className={routines ? "w-1/4" : "w-1/3"} />{routines && <col className="w-[14%]" />}<col className="w-[24%]" /></colgroup>
      <thead className="bg-slate-50 text-slate-600"><tr>{headers.map(title =>
        <th key={title} scope="col" className={title === "مرات التنفيذ" ? "text-center" : "text-start"}>{title}</th>)}</tr></thead>
      <tbody>{tasks.map(task => {
        const routine = "schedule" in task ? task : undefined;
        const occurrences = routine ? routineOccurrences(routine, dates) : [];
        const schedule = routine?.schedule.mode;
        const recurrence = schedule === "daily" ? "يوميًا" : schedule === "weekdays"
          ? occurrences.map(date => formatArabicDate(date, "EEEE")).join("، ")
          : task.date && formatArabicDate(task.date, "EEEE d MMMM");
        return <tr key={task.id} className="border-t border-slate-100">
          <td className="break-words font-semibold text-navy">{task.title}</td>
          <td className="text-slate-600">{recurrence || "اختر موعدًا ضمن الأسبوع"}</td>
          {routine && <td className="text-center font-semibold tabular-nums">{occurrences.length}</td>}
          <td className="whitespace-nowrap text-slate-700">{(names ? names[task.assignee] : task.assignee.trim()) || "لم يُحدد"}</td>
        </tr>;
      })}</tbody>
    </table>
  </div>;
}

export function ObjectiveGroup({ objective, dates, names }: { objective: WeeklyPlan["objectives"][number]; names?: Record<string,string>; dates: string[] }) {
  const [expanded, setExpanded] = useState(true);
  return <section className="overflow-hidden rounded-xl border border-slate-200">
    <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}
      className="focus-ring flex w-full items-center gap-2 bg-[var(--blue-soft)] px-3 py-2 text-start text-sm font-bold text-navy">
      <Target size={17} className="shrink-0" /><strong className="min-w-0 break-words text-start">{objective.title}</strong><span className="ms-auto shrink-0 text-xs">{objective.tasks.filter(task => completeTask(task, dates)).length} مهام</span>
      <ChevronDown size={16} className={expanded ? "" : "rotate-90"} />
    </button>
    {expanded && names && objective.ownerId && <p className="px-3 pt-2 text-xs">مسؤول الهدف · {names[objective.ownerId] ?? "غير متاح"}</p>}
    {expanded && objective.goalId && <Link className="focus-ring inline-block px-3 py-2 text-xs text-primary underline" href={`/goals/${objective.goalId}`}>عرض الهدف وتقدم التنفيذ</Link>}
    {expanded && <PlanTaskTable names={names} tasks={objective.tasks} dates={dates} label={objective.title} />}
  </section>;
}
