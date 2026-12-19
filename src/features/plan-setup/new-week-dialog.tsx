import { useState } from "react";
import { Button, Checkbox, FormField, Modal, Select } from "@/components/ui";
import { getMonthWeekPeriod, getMonthWeeks } from "@/lib/calculations";
import { ARABIC_MONTHS, formatAnnualWeekLabel, formatArabicDate } from "@/lib/date-utils";
import { nearestAvailableWeek, previousRoutinePlan, statusLabels, type WeeklyPlan } from "./weekly-plan";

const firstYear = 2020;
const lastYear = 2100;
const years = Array.from({ length: lastYear - firstYear + 1 }, (_, index) => firstYear + index);

export function NewWeekDialog({ departmentId, departmentPlans, timeZone, onCreate, onClose }: {
  departmentId: string; departmentPlans: WeeklyPlan[]; timeZone: string;
  onCreate: (start: string, source?: WeeklyPlan) => void; onClose: () => void;
}) {
  const [today] = useState(() => new Intl.DateTimeFormat("sv-SE", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
  }).format(new Date()));
  const current = getMonthWeekPeriod(today);
  const [year, setYear] = useState(current.year);
  const [month, setMonth] = useState(current.month);
  const [chosenStart, setChosenStart] = useState("");
  const [copyRoutines, setCopyRoutines] = useState(false);
  const weeks = getMonthWeeks(year, month);
  const existing = new Map(departmentPlans.map(plan => [plan.start, plan.status]));
  const available = weeks.filter(week => !existing.has(week.startDate));
  const selected = available.find(week => week.startDate === chosenStart) ?? nearestAvailableWeek(available, today);

  const source = selected && previousRoutinePlan(departmentPlans, departmentId, selected.startDate);

  return <Modal open onOpenChange={onClose} title="خطة أسبوعية جديدة" size="md"
    footer={<Button disabled={!selected} onClick={() => { if (selected) onCreate(selected.startDate, copyRoutines ? source : undefined); }}>إنشاء الخطة</Button>}>
    <div className="grid grid-cols-2 gap-4">
      <FormField label="السنة" htmlFor="plan-year">
        <Select id="plan-year" value={year} onChange={event => { setYear(Number(event.target.value)); setChosenStart(""); }}>
          {years.map(value => <option value={value} key={value}>{value}</option>)}
        </Select>
      </FormField>
      <FormField label="الشهر" htmlFor="plan-month">
        <Select id="plan-month" value={month} onChange={event => { setMonth(Number(event.target.value)); setChosenStart(""); }}>
          {ARABIC_MONTHS.map((label, index) => <option value={index + 1} key={label}>{label}</option>)}
        </Select>
      </FormField>
      <FormField className="col-span-2 min-w-0" label="الأسبوع" htmlFor="plan-week">
        <Select id="plan-week" value={selected?.startDate ?? ""} onChange={event => setChosenStart(event.target.value)}
          aria-describedby="plan-week-summary">
          {!selected && <option value="" disabled>لا يوجد أسبوع متاح</option>}
          {weeks.map(week => {
            const status = existing.get(week.startDate);
            return <option value={week.startDate} key={week.startDate} disabled={!!status}>
              الأسبوع {week.weekNumber} · {formatArabicDate(week.startDate, "d/M")} – {formatArabicDate(week.endDate, "d/M")} · {status ? statusLabels[status] : "متاح"}
            </option>;
          })}
        </Select>
        <p id="plan-week-summary" role="status" className="text-xs leading-5 text-slate-600">
          {selected ? formatAnnualWeekLabel(selected) : "للقسم خطة في كل أسبوع من هذا الشهر. اختر شهرًا أو سنة أخرى."}
        </p>
      </FormField>
      <div className="col-span-2 space-y-1 border-t border-slate-100 pt-3">
        <Checkbox label="نسخ المهام الروتينية من الخطة السابقة" disabled={!source}
          checked={Boolean(source && copyRoutines)} aria-describedby="plan-copy-source"
          onChange={event => setCopyRoutines(event.target.checked)} />
        <p id="plan-copy-source" aria-live="polite" className="ps-7 text-xs text-slate-600">
          {source ? `المصدر: ${formatAnnualWeekLabel(getMonthWeekPeriod(source.start))} · عدد المهام الروتينية: ${source.summary?.routines ?? source.routines.length}`
            : "النسخ غير متاح. لا توجد خطة سابقة لهذا القسم تحتوي على مهام روتينية لهذا الاختيار."}
        </p>
      </div>
    </div>
  </Modal>;
}
