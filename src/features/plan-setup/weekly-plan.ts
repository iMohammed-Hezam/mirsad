import { z } from "zod";
import { WEEK_DAYS } from "@/types";
import { differenceInCalendarDays, getMonthWeekPeriod, getWeekDayFromDate, type AnnualWeek } from "@/lib/calculations";
import { formatArabicDate, getWeekDays, safeDate, toISODate } from "@/lib/date-utils";

export type PlanningPeriod = "weekly" | "monthly" | "quarterly" | "yearly";
export const planningPeriods = {
  weekly: { label: "الأسبوعية", ready: true },
  monthly: { label: "الشهرية", ready: false },
  quarterly: { label: "ربع السنوية", ready: false },
  yearly: { label: "السنوية", ready: false },
} as const satisfies Record<PlanningPeriod, { label: string; ready: boolean }>;
const weeklyPeriod = "weekly";
export const statusLabels = {
  draft: "مسودة", pending: "بانتظار الاعتماد", approved: "معتمدة", returned: "معادة للتعديل",
} as const;
export type PlanStatus = keyof typeof statusLabels;

const taskSchema = z.object({
  id: z.string(), title: z.string(), assignee: z.string(), date: z.iso.date(),
});
const scheduleSchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("single") }),
  z.object({ mode: z.literal("daily") }),
  z.object({ mode: z.literal("weekdays"), days: z.array(z.enum(WEEK_DAYS)) }),
]);
export type RoutineSchedule = z.infer<typeof scheduleSchema>;
const routineSchema = z.union([
  taskSchema.extend({ date: z.union([z.iso.date(), z.literal("")]), schedule: scheduleSchema }),
  taskSchema.extend({ daily: z.boolean() }).transform(({ daily, ...task }) => ({
    ...task, schedule: { mode: daily ? "daily" : "single" } as RoutineSchedule,
  })),
]);
export type RoutineTask = z.infer<typeof routineSchema>;

const originalDepartmentId = "dept-marketing";
const originalAuthor = "سارة العتيبي";
const weeklyPlanSchema = z.object({
  departmentId: z.string().default(originalDepartmentId), author: z.string().default(originalAuthor),
  period: z.literal(weeklyPeriod), start: z.iso.date(),
  status: z.enum(["draft", "pending", "approved", "returned"]),
  objectives: z.array(z.object({ id: z.string(), title: z.string(), ownerId: z.string().optional(), goalId: z.string().optional(), tasks: z.array(taskSchema) })),
  routines: z.array(routineSchema), reviewNote: z.string(),
});
export const previewPlansSchema = z.array(weeklyPlanSchema);
export type WeeklyPlan = z.infer<typeof weeklyPlanSchema> & {
  revision?: { id: string; version: number; authorId?: string };
  summary?: { objectives: number; tasks: number; routines: number };
  progress?: { completed: number; total: number };
};
export type PlanPerson = { id: string; name: string };
export type PlanTask = z.infer<typeof taskSchema>;
const marketingMembers = [originalAuthor, "نورة الحربي"];

export function weekRange(start: string) {
  const period = getMonthWeekPeriod(start);
  return `${formatArabicDate(period.startDate, "d MMMM")} – ${formatArabicDate(period.endDate)}`;
}

export function nearestAvailableWeek(available: AnnualWeek[], today: string): AnnualWeek | undefined {
  let nearest: AnnualWeek | undefined;
  let shortestDistance = Infinity;
  for (const week of available) {
    const distance = Math.max(0, differenceInCalendarDays(week.startDate, today), differenceInCalendarDays(today, week.endDate));
    if (distance < shortestDistance || (distance === shortestDistance && week.startDate > today)) {
      nearest = week;
      shortestDistance = distance;
    }
  }
  return nearest;
}

export function planDates(start: string) {
  const week = getMonthWeekPeriod(start);
  return getWeekDays(safeDate(week.startDate)).map(toISODate)
    .filter(date => date >= week.startDate && date <= week.endDate);
}

export function previousRoutinePlan(plans: WeeklyPlan[], departmentId: string, start: string) {
  let nearest: WeeklyPlan | undefined;
  for (const plan of plans) {
    if (plan.departmentId === departmentId && plan.period === "weekly" && plan.start < start &&
        (plan.summary?.routines ?? plan.routines.length) && (!nearest || plan.start > nearest.start)) nearest = plan;
  }
  return nearest;
}

export function copyWeekRoutines(source: WeeklyPlan, targetStart: string): RoutineTask[] {
  const dates = planDates(targetStart);
  return source.routines.map(({ title, assignee, date, schedule }) => {
    // For recurring schedules date is only the editor's in-week anchor.
    // A single-date schedule must keep its weekday or await an explicit choice.
    let targetDate = targetStart;
    if (schedule.mode === "single") {
      const weekday = date ? getWeekDayFromDate(date) : undefined;
      targetDate = dates.find(day => getWeekDayFromDate(day) === weekday) ?? "";
    }
    return { id: crypto.randomUUID(), title, assignee, date: targetDate, schedule: structuredClone(schedule) };
  });
}

export function routineOccurrences(task: RoutineTask, dates: string[]): string[] {
  const { schedule } = task;
  if (schedule.mode === "daily") return dates;
  if (schedule.mode === "single") return dates.filter(date => date === task.date);
  return dates.filter(date => schedule.days.includes(getWeekDayFromDate(date)));
}

export function completeTask(task: PlanTask, dates: string[]) {
  return Boolean(task.title.trim() && task.assignee.trim() && dates.includes(task.date));
}

export function planCounts(plan: WeeklyPlan) {
  const dates = planDates(plan.start);
  const objectives = plan.objectives.filter(goal => goal.title.trim());
  const tasks = objectives.flatMap(goal => goal.tasks.filter(task => completeTask(task, dates)));
  const people = new Set(tasks.map(task => task.assignee.trim()));
  let routineTasks = 0;
  let routineExecutions = 0;
  for (const routine of plan.routines) {
    if (!routine.title.trim() || !routine.assignee.trim()) continue;
    const count = routineOccurrences(routine, dates).length;
    if (!count) continue;
    routineTasks++;
    routineExecutions += count;
    people.add(routine.assignee.trim());
  }
  return {
    objectives: objectives.length, objectiveTasks: tasks.length, routineTasks, routineExecutions,
    tasks: tasks.length + routineTasks, expectedExecutions: tasks.length + routineExecutions, people: people.size,
  };
}

export function weeklyPlanValidation(plan: WeeklyPlan, submitting: boolean): string {
  const dates = planDates(plan.start);
  const tasks = [...plan.objectives.flatMap(goal => goal.tasks), ...plan.routines];
  if (plan.objectives.some(goal => !goal.title.trim()) ||
      tasks.some(task => !task.title.trim()) ||
      plan.objectives.some(goal => goal.tasks.some(task => !dates.includes(task.date))) ||
      plan.routines.some(task => !dates.includes(task.date) &&
        (submitting || task.schedule.mode !== "single" || task.date !== ""))) {
    return "أكمل أسماء الأهداف والمهام وحدد تاريخًا ضمن الأسبوع لكل مهمة.";
  }
  if (submitting && (!plan.objectives.length || plan.objectives.some(goal => !goal.tasks.length))) {
    return "للرفع، أضف هدفًا واحدًا على الأقل ومهمة لكل هدف.";
  }
  if (submitting && tasks.some(task => !task.assignee.trim())) return "حدد المنفذ لكل مهمة قبل الرفع.";
  if (submitting && plan.routines.some(task => !routineOccurrences(task, dates).length)) return "اختر يوم تنفيذ لكل مهمة روتينية.";
  return "";
}

export function emptyPlan(start: string, departmentId = originalDepartmentId, author = originalAuthor): WeeklyPlan {
  return { departmentId, author, period: weeklyPeriod, start, status: "draft", objectives: [], routines: [], reviewNote: "" };
}

function samplePlan(start: string, status: PlanStatus): WeeklyPlan {
  const days = getWeekDays(safeDate(start)).map(toISODate);
  function task(title: string, day: number, member: number): PlanTask {
    return { id: title, title, date: days[day], assignee: marketingMembers[member] };
  }
  return {
    ...emptyPlan(start), status,
    objectives: [
      { id: "catalog", title: "تحسين بيانات المنتجات", tasks: [
        task("تحديث بيانات المنتجات الموسمية", 0, 0), task("مراجعة الأسماء والأوصاف", 1, 1), task("رفع تقرير جودة المحتوى", 2, 0),
      ] },
      { id: "experience", title: "تحسين تجربة العميل", tasks: [
        task("تحليل ملاحظات العملاء", 3, 1), task("مراجعة صفحات الهبوط", 4, 0), task("اختبار التحسينات المقترحة", 5, 1),
      ] },
    ],
    routines: [
      { ...task("متابعة البريد الوارد والتعاميم", 0, 0), schedule: { mode: "daily" } },
      { ...task("تحديث لوحة مؤشرات الأداء", 6, 1), schedule: { mode: "single" } },
    ],
    reviewNote: status === "returned" ? "يرجى مراجعة موعد اختبار التحسينات مع فريق المحتوى." : "",
  };
}
export function samplePlans(): WeeklyPlan[] {
  return [
    samplePlan("2026-12-19", "draft"), samplePlan("2026-12-12", "pending"),
    samplePlan("2026-12-05", "approved"), samplePlan("2026-11-28", "returned"), samplePlan("2026-11-21", "approved"),
  ];
}

// Other departments deliberately have overlapping weeks, including unpublished drafts.
function departmentSample(departmentId: string, author: string, start: string, status: PlanStatus, goal: string, title: string): WeeklyPlan {
  return {
    ...emptyPlan(start, departmentId, author), status,
    objectives: [{ id: "objective", title: goal, tasks: [{ id: "task", title, assignee: author, date: start }] }],
  };
}

function otherDepartmentPlans(): WeeklyPlan[] {
  const operations = (start: string, status: PlanStatus) => departmentSample(
    "dept-operations", "خالد القحطاني", start, status, "تسريع تجهيز الطلبات", "مراجعة الطلبات المتأخرة",
  );
  const warehouse = (start: string, status: PlanStatus) => departmentSample(
    "dept-warehouse", "أحمد الزهراني", start, status, "رفع دقة المخزون", "مطابقة أرصدة الجرد",
  );
  return [
    operations("2026-12-19", "draft"), operations("2026-12-12", "pending"),
    operations("2026-12-05", "pending"), operations("2026-11-28", "approved"),
    warehouse("2026-12-12", "approved"), warehouse("2026-12-05", "approved"),
  ];
}

export function restorePreviewPlans(saved: string | null, legacy: string | null) {
  if (saved !== null) return previewPlansSchema.parse(JSON.parse(saved));
  const original = legacy === null ? samplePlans() : previewPlansSchema.parse(JSON.parse(legacy));
  return [...original, ...otherDepartmentPlans()];
}

export function managementPlans(plans: WeeklyPlan[], departments: readonly { id: string }[]) {
  const visibleIds = new Set(departments.map(department => department.id));
  return plans.filter(plan => plan.status !== "draft" && visibleIds.has(plan.departmentId));
}

export function replaceWeeklyPlan(plans: WeeklyPlan[], updated: WeeklyPlan) {
  return [...plans.filter(plan => plan.departmentId !== updated.departmentId || plan.start !== updated.start), updated];
}
