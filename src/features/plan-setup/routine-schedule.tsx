import { useId } from "react";
import { Button, Select } from "@/components/ui";
import { getWeekDayFromDate } from "@/lib/calculations";
import { formatArabicDate } from "@/lib/date-utils";
import { WEEK_DAY_LABELS } from "@/types";
import { routineOccurrences, type RoutineTask } from "./weekly-plan";

const labels = { single: "يوم محدد", daily: "يوميًا", weekdays: "أيام محددة" } as const;

export function ExecutionDate({ dates, value, onChange }: {
  dates: string[]; value: string; onChange: (date: string) => void;
}) {
  const id = useId();
  return <div className="grid min-w-0 gap-1 text-xs font-semibold text-slate-700">
    <label htmlFor={id}>تاريخ التنفيذ</label>
    <Select id={id} value={value} onChange={event => onChange(event.target.value)}>
      {!value && <option value="" disabled>اختر تاريخ التنفيذ</option>}
      {dates.map(date => <option key={date} value={date}>{formatArabicDate(date, "EEEE d MMMM")}</option>)}
    </Select>
  </div>;
}

export function RoutineSummary({ task, dates }: { task: RoutineTask; dates: string[] }) {
  const occurrences = routineOccurrences(task, dates);
  return <div className="space-y-1 text-xs leading-5">
    <span className="font-semibold text-navy">{labels[task.schedule.mode]} · مرات التنفيذ: {occurrences.length}</span>
    {!occurrences.length && <p className="text-amber-800">اختر موعدًا متاحًا ضمن هذا الأسبوع لإكمال الجدولة.</p>}
    {!!occurrences.length && <p className="text-slate-600">{occurrences.map(date => formatArabicDate(date, "EEEE d/M")).join("، ")}</p>}
  </div>;
}

export function RoutineScheduleFields({ task, dates, onChange }: {
  task: RoutineTask; dates: string[]; onChange: (task: RoutineTask) => void;
}) {
  const id = useId();
  const { schedule } = task;
  return <div className="space-y-3 border-t border-slate-200 pt-3">
    <div className="grid gap-3 sm:grid-cols-2">
      <div className="grid min-w-0 gap-1 text-xs font-semibold text-slate-700">
        <label htmlFor={id}>جدولة الروتين</label>
        <Select id={id} value={schedule.mode} onChange={event => {
          const mode = event.target.value;
          if (mode === "single" || mode === "daily") onChange({ ...task, date: task.date || dates[0], schedule: { mode } });
          if (mode === "weekdays") onChange({ ...task, date: task.date || dates[0], schedule: { mode, days: [] } });
        }}>
          {Object.entries(labels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </Select>
      </div>
      {schedule.mode === "single" && <ExecutionDate dates={dates} value={task.date} onChange={date => onChange({ ...task, date })} />}
    </div>
    {schedule.mode === "weekdays" && <fieldset>
      <legend className="mb-1 text-xs font-semibold text-slate-700">أيام التنفيذ</legend>
      <div className="flex flex-wrap gap-2">{schedule.days.filter(day => !dates.some(date => getWeekDayFromDate(date) === day)).map(day =>
          <Button key={day} variant="outline" size="sm" onClick={() => onChange({...task,schedule:{mode:"weekdays",days:schedule.days.filter(d=>d!==day)}})}>
            إزالة {WEEK_DAY_LABELS[day]} غير المتاح</Button>)}
        {dates.map(date => {
        const day = getWeekDayFromDate(date);
        const checked = schedule.days.includes(day);
        return <label key={date} className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs text-navy">
          <input type="checkbox" checked={checked} className="accent-[var(--blue)]" onChange={() => onChange({
            ...task, schedule: { mode: "weekdays", days: checked ? schedule.days.filter(value => value !== day) : [...schedule.days, day] },
          })} />{WEEK_DAY_LABELS[day]}
        </label>;
      })}</div>
    </fieldset>}
    <div aria-live="polite"><RoutineSummary task={task} dates={dates} /></div>
  </div>;
}
