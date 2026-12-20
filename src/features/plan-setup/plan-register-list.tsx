import { useState } from "react";
import { CalendarDays, ChevronLeft, ClipboardList } from "lucide-react";
import { Button, Card, EmptyState } from "@/components/ui";
import { getMonthWeekPeriod } from "@/lib/calculations";
import { dayNameFromDate, formatArabicDate } from "@/lib/date-utils";
import { PlanBadge } from "./plan-badge";
import { planCounts, statusLabels, weekRange, type PlanStatus, type WeeklyPlan } from "./weekly-plan";

const rowLayout = "grid grid-cols-[3rem_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 sm:grid-cols-[4rem_minmax(0,1.4fr)_minmax(5rem,.8fr)_minmax(7rem,.8fr)_1rem]";
const statuses = Object.keys(statusLabels) as PlanStatus[];

export function PlanRegisterList({ plans, title, supervisorName, management, queue, departmentNames, initialFilter, onOpen }: {
  plans: WeeklyPlan[]; title: string; supervisorName?: string; management: boolean; queue: boolean;
  initialFilter: PlanStatus | "all"; departmentNames: Map<string, string>; onOpen: (plan: WeeklyPlan) => void;
}) {
  const [filter, setFilter] = useState(initialFilter);
  const [limit,setLimit] = useState(30);
  const all = [...plans].sort((a, b) => b.start.localeCompare(a.start));
  const visible = all.filter(plan => filter === "all" || plan.status === filter);
  const page = visible.slice(0, limit);
  const months = [...new Set(page.map(plan => plan.start.slice(0, 7)))];

  return <Card className="overflow-hidden">
      <div className="space-y-3 px-4 py-4 sm:px-5">
        <div className="flex items-center justify-between gap-2"><h2 className="font-bold text-navy">{title}</h2>
          <span className="shrink-0 text-xs text-slate-500">{queue ? all.length : visible.length + " من " + all.length} خطط</span></div>
        {supervisorName && <p className="text-sm text-slate-600">المشرف المسؤول · {supervisorName}</p>}
        {!queue && <div role="group" aria-label="تصفية حسب حالة الخطة" className="flex flex-wrap gap-1.5">
          {(["all", ...statuses.filter(status => !management || status !== "draft")] as const).map(status =>
            <Button key={status} size="sm" variant={filter === status ? "secondary" : "ghost"}
              aria-pressed={filter === status} onClick={() => {setFilter(status);setLimit(30);}}>
              {status === "all" ? "الكل" : statusLabels[status]}
              <span className="opacity-75">{status === "all" ? all.length : all.filter(plan => plan.status === status).length}</span>
            </Button>)}
        </div>}
      </div>
      <div className={rowLayout + " hidden border-y border-slate-100 bg-slate-50 px-5 py-2 text-xs font-semibold text-slate-500 sm:grid"}>
        <span>الأسبوع</span><span>نطاق الخطة</span><span>محتوى الخطة</span><span>الحالة</span>
      </div>
      {months.map(month => <section key={month}>
        <h3 className="flex items-center gap-2 bg-[var(--blue-soft)] px-4 py-1.5 text-xs font-bold text-navy sm:px-5"><CalendarDays size={14} />{formatArabicDate(month + "-01", "MMMM yyyy")}</h3>
        {page.filter(plan => plan.start.startsWith(month)).map(plan => {
          const week = getMonthWeekPeriod(plan.start);
          const counts = plan.summary ?? planCounts(plan);
          return <button key={plan.departmentId + "/" + plan.start} type="button" data-week-start={plan.start} onClick={() => onOpen(plan)}
            aria-label={`فتح خطة الأسبوع ${week.weekNumber}، ${statusLabels[plan.status]}${queue ? "، " + departmentNames.get(plan.departmentId) : ""}`}
            className={rowLayout + " focus-ring w-full border-b border-slate-100 px-4 py-2.5 text-start hover:bg-slate-50 sm:px-5"}>
            <span className="row-span-2 grid w-12 place-items-center rounded-lg bg-[var(--blue-soft)] py-1 text-navy sm:row-span-1">
              <strong className="text-lg leading-5">{week.weekNumber}</strong><small className="text-[10px]">أسبوع</small></span>
            <span><strong className="block text-xs sm:text-sm">{weekRange(plan.start)}</strong>
              <small className="block text-xs text-slate-500">{queue && <b className="me-1 text-navy">{departmentNames.get(plan.departmentId)} ·</b>}{dayNameFromDate(plan.start)} إلى {dayNameFromDate(week.endDate)}</small></span>
            <span className="col-start-2 row-start-2 flex items-center gap-2 text-xs sm:col-auto sm:row-auto">
              <ClipboardList size={16} className="hidden text-primary sm:block" /><span><b>{counts.tasks} مهام</b><small className="ms-2 text-slate-500 sm:ms-0 sm:block">{counts.objectives} أهداف</small></span></span>
            <span className="col-start-3 row-start-1 sm:col-auto sm:row-auto"><PlanBadge status={plan.status} /></span>
            <ChevronLeft size={16} className="justify-self-end text-slate-400" />
          </button>;
        })}
      </section>)}
      {page.length < visible.length && <Button className="m-3" size="sm" variant="outline" onClick={()=>setLimit(n=>n+30)}>عرض المزيد</Button>}
      {!visible.length && <EmptyState compact title={queue ? "لا توجد خطط بانتظار الاعتماد" : "لا توجد خطط بهذه الحالة"} description="" />}
    </Card>;
}
