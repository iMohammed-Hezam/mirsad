import type {
  AssigneePerformance,
  DashboardMetrics,
  Department,
  DepartmentPerformance,
  Goal,
  GoalDashboardMetrics,
  GoalMetrics,
  GoalStatus,
  PerformanceRating,
  Task,
  TaskDashboardMetrics,
  User,
  WeekDay,
} from "../types";
import { isPrimaryTask, recalculateTaskHierarchy } from "./task-hierarchy";

const DAY_IN_MS = 86_400_000;

function toDateParts(value: string | Date): [number, number, number] {
  if (value instanceof Date) {
    return [value.getFullYear(), value.getMonth() + 1, value.getDate()];
  }

  const dateOnly = value.slice(0, 10);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateOnly);
  if (match) {
    return [Number(match[1]), Number(match[2]), Number(match[3])];
  }

  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    throw new Error(`تاريخ غير صالح: ${value}`);
  }
  return [parsed.getFullYear(), parsed.getMonth() + 1, parsed.getDate()];
}

function toUtcDay(value: string | Date): number {
  const [year, month, day] = toDateParts(value);
  return Date.UTC(year, month - 1, day);
}

/** فرق الأيام التقويمية، من دون التأثر بالتوقيت الصيفي أو ساعة الجهاز. */
export function differenceInCalendarDays(
  later: string | Date,
  earlier: string | Date,
): number {
  return Math.round((toUtcDay(later) - toUtcDay(earlier)) / DAY_IN_MS);
}

export function clampPercentage(value: number): number {
  return Math.min(100, Math.max(0, Math.round(value * 10) / 10));
}

export function getQuarterForMonth(month: number): 1 | 2 | 3 | 4 {
  return Math.min(4, Math.max(1, Math.ceil(month / 3))) as 1 | 2 | 3 | 4;
}

export function getWeekDayFromDate(value: string | Date): WeekDay {
  const [year, month, day] = toDateParts(value);
  const jsDay = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  const days: Record<number, WeekDay> = {
    0: "sunday",
    1: "monday",
    2: "tuesday",
    3: "wednesday",
    4: "thursday",
    5: "friday",
    6: "saturday",
  };
  return days[jsDay];
}

export interface AnnualWeek {
  weekNumber: number;
  year: number;
  month: number;
  startDate: string;
  endDate: string;
}

/** @deprecated استخدم AnnualWeek؛ أبقي الاسم للتوافق مع المستهلكين الحاليين. */
export type MonthWeek = AnnualWeek;

function toIsoDate(value: number): string {
  return new Date(value).toISOString().slice(0, 10);
}

function validateCalendarYear(year: number): void {
  if (!Number.isInteger(year) || year < 2020 || year > 2100) {
    throw new Error("السنة غير صالحة");
  }
}

function validateCalendarMonth(month: number): void {
  if (!Number.isInteger(month) || month < 1 || month > 12) {
    throw new Error("الشهر غير صالح");
  }
}

function firstSaturdayOfYear(year: number): number {
  const firstDay = Date.UTC(year, 0, 1);
  const dayOfWeek = new Date(firstDay).getUTCDay();
  const daysUntilSaturday = (6 - dayOfWeek + 7) % 7;
  return firstDay + daysUntilSaturday * DAY_IN_MS;
}

/**
 * أسابيع السنة التشغيلية. يبدأ الأسبوع يوم السبت وينتهي يوم الجمعة.
 * الأسبوع الأول يبدأ في 1 يناير وقد يكون جزئيًا حتى أول جمعة، ثم تستمر
 * الأسابيع الكاملة حتى آخر السنة؛ لذلك تحتوي السنة على 52 أو 53 أسبوعًا.
 */
export function getYearWeeks(year: number): AnnualWeek[] {
  validateCalendarYear(year);

  const yearStart = Date.UTC(year, 0, 1);
  const yearEnd = Date.UTC(year, 11, 31);
  const firstSaturday = firstSaturdayOfYear(year);
  const firstWeekEnd = Math.min(yearEnd, firstSaturday - DAY_IN_MS);
  const weeks: AnnualWeek[] = [];

  if (firstSaturday > yearStart) {
    weeks.push({
      weekNumber: 1,
      year,
      month: 1,
      startDate: toIsoDate(yearStart),
      endDate: toIsoDate(firstWeekEnd),
    });
  }

  for (let start = firstSaturday; start <= yearEnd; start += 7 * DAY_IN_MS) {
    const weekNumber = weeks.length + 1;
    weeks.push({
      weekNumber,
      year,
      month: new Date(start).getUTCMonth() + 1,
      startDate: toIsoDate(start),
      endDate: toIsoDate(Math.min(start + 6 * DAY_IN_MS, yearEnd)),
    });
  }

  return weeks;
}

/** يعيد فترة أسبوع سنوي محدد. */
export function getYearWeekDateRange(
  year: number,
  weekNumber: number,
): AnnualWeek {
  validateCalendarYear(year);
  if (!Number.isInteger(weekNumber) || weekNumber < 1) {
    throw new Error("رقم الأسبوع غير صالح");
  }

  const range = getYearWeeks(year)[weekNumber - 1];
  if (!range) throw new Error("هذا الأسبوع غير موجود داخل السنة المحددة");
  return range;
}

/** يعيد الأسابيع السنوية التي تتقاطع مع الشهر المحدد. */
export function getMonthWeeks(
  year: number,
  month: number,
): AnnualWeek[] {
  validateCalendarYear(year);
  validateCalendarMonth(month);

  const monthStart = toIsoDate(Date.UTC(year, month - 1, 1));
  const monthEnd = toIsoDate(Date.UTC(year, month, 0));
  return getYearWeeks(year)
    .filter((week) => week.startDate <= monthEnd && week.endDate >= monthStart)
    .map((week) => ({ ...week, month }));
}

/** يتحقق أن الأسبوع السنوي يتقاطع مع الشهر، ثم يعيد فترته الكاملة. */
export function getMonthWeekDateRange(
  year: number,
  month: number,
  weekNumber: number,
): AnnualWeek {
  const range = getMonthWeeks(year, month).find(
    (week) => week.weekNumber === weekNumber,
  );
  if (!range) throw new Error("هذا الأسبوع لا يتقاطع مع الشهر المحدد");
  return range;
}

/** يعيد رقم وفترة الأسبوع السنوي الذي ينتمي إليه التاريخ. */
export function getMonthWeekPeriod(
  value: string | Date,
): AnnualWeek {
  const [year, month, day] = toDateParts(value);
  const date = Date.UTC(year, month - 1, day);
  const normalized = new Date(date);
  if (
    normalized.getUTCFullYear() !== year ||
    normalized.getUTCMonth() !== month - 1 ||
    normalized.getUTCDate() !== day
  ) {
    throw new Error("تاريخ غير صالح");
  }
  const firstSaturday = firstSaturdayOfYear(year);
  const weekNumber = date < firstSaturday
    ? 1
    : Math.floor((date - firstSaturday) / (7 * DAY_IN_MS)) +
      (firstSaturday > Date.UTC(year, 0, 1) ? 2 : 1);
  return { ...getYearWeekDateRange(year, weekNumber), month };
}

export function getMonthWeekNumber(value: string | Date): number {
  return getMonthWeekPeriod(value).weekNumber;
}

export function isDateInMonthWeek(
  value: string | Date,
  year: number,
  month: number,
  weekNumber: number,
): boolean {
  const range = getMonthWeekDateRange(year, month, weekNumber);
  const date = toIsoDate(toUtcDay(value));
  return date >= range.startDate && date <= range.endDate;
}

export function calculateTaskDelay(task: Task, now: Date = new Date()): number {
  if (task.status === "cancelled") return 0;

  if (task.completedAt || task.status === "completed" || task.status === "not_completed") {
    const completedOn = task.completedAt ?? task.updatedAt;
    return Math.max(0, differenceInCalendarDays(completedOn, task.dueDate));
  }

  return Math.max(0, differenceInCalendarDays(now, task.dueDate));
}

/**
 * يطبّق حالة التأخير المحسوبة من دون تغيير الكائن الأصلي.
 * المهمة المعلقة تصبح متأخرة كذلك إذا تجاوزت الاستحقاق، وفق قواعد النظام.
 */
export function normalizeTask(task: Task, now: Date = new Date()): Task {
  if (
    task.approvalStatus !== "approved" ||
    !["not_required", "routed_external"].includes(task.routingStatus)
  ) {
    return { ...task, status: "not_started", delayDays: 0 };
  }
  const delayDays = calculateTaskDelay(task, now);
  let status = task.status;

  if (
    status !== "cancelled" &&
    status !== "completed" &&
    status !== "not_completed" &&
    delayDays > 0
  ) {
    status = "overdue";
  }

  return { ...task, status, delayDays };
}

export type GoalTaskProgressInput = Pick<
  Task,
  | "parentTaskId"
  | "status"
  | "progress"
  | "approvalStatus"
  | "routingStatus"
  | "archivedAt"
  | "deletedAt"
>;

export interface GoalTaskProgressSummary {
  totalTasks: number;
  completedTasks: number;
  progress: number;
}

export function calculateGoalTaskProgressSummary(
  tasks: readonly GoalTaskProgressInput[],
): GoalTaskProgressSummary {
  const eligible = tasks.filter(
    (task) =>
      isPrimaryTask(task) &&
      task.deletedAt === null &&
      task.archivedAt === null &&
      task.status !== "cancelled" &&
      task.approvalStatus === "approved" &&
      ["not_required", "routed_external"].includes(task.routingStatus),
  );
  const completedTasks = eligible.filter((task) => task.status === "completed").length;
  const totalTasks = eligible.length;
  const progress = totalTasks === 0
    ? 0
    : clampPercentage(
        eligible.reduce(
          (sum, task) =>
            sum +
            (task.status === "completed"
              ? 100
              : clampPercentage(Number.isFinite(task.progress) ? task.progress : 0)),
          0,
        ) / totalTasks,
      );

  return { totalTasks, completedTasks, progress };
}

export function calculateGoalMetrics(
  goal: Goal,
  tasks: readonly Task[],
  now: Date = new Date(),
): GoalMetrics {
  const summary = calculateGoalTaskProgressSummary(
    tasks.filter((task) => task.goalId === goal.id),
  );
  const status = deriveGoalStatus(goal, summary.progress, now);

  return {
    totalTasks: summary.totalTasks,
    completedTasks: summary.completedTasks,
    progress: summary.progress,
    status,
    progressLabel: `${summary.completedTasks} من ${summary.totalTasks} مهام مكتملة`,
  };
}

export function deriveGoalStatus(
  goal: Pick<Goal, "status" | "approvalStatus" | "archivedAt" | "endDate">,
  progress: number,
  now: Date = new Date(),
): GoalStatus {
  if (goal.status === "cancelled") return "cancelled";
  if (goal.archivedAt !== null || goal.status === "archived") return "archived";
  if (goal.approvalStatus !== "approved") return goal.status;
  if (progress === 100) return "achieved";
  if (differenceInCalendarDays(now, goal.endDate) > 0) return "not_achieved";
  return "in_progress";
}

/** يعيد نسخة متسقة من الأهداف والمهام بعد تطبيق كل الحقول المشتقة. */
export function recalculateStoreMetrics(
  goals: readonly Goal[],
  tasks: readonly Task[],
  now: Date = new Date(),
): { goals: Goal[]; tasks: Task[] } {
  const normalizedTasks = recalculateTaskHierarchy(
    tasks.map((task) => normalizeTask(task, now)),
    now.toISOString(),
  ).map((task) => normalizeTask(task, now));
  const normalizedGoals = goals.map((goal) => {
    const metrics = calculateGoalMetrics(goal, normalizedTasks, now);
    return {
      ...goal,
      taskCount: metrics.totalTasks,
      completedTaskCount: metrics.completedTasks,
      progress: metrics.progress,
      status: metrics.status,
    };
  });

  return { goals: normalizedGoals, tasks: normalizedTasks };
}

function activeGoals(goals: readonly Goal[]): Goal[] {
  return goals.filter(
    (goal) =>
      goal.deletedAt === null &&
      goal.approvalStatus === "approved" &&
      goal.status !== "cancelled" &&
      !goal.archivedAt,
  );
}

function effectiveTasks(tasks: readonly Task[], now: Date): Task[] {
  return tasks
    .filter(
      (task) => task.deletedAt === null && task.status !== "cancelled" && !task.archivedAt,
    )
    .filter(
      (task) =>
        task.approvalStatus === "approved" &&
        ["not_required", "routed_external"].includes(task.routingStatus),
    )
    .map((task) => normalizeTask(task, now));
}

export function calculateGoalDashboardMetrics(
  goals: readonly Goal[],
): GoalDashboardMetrics {
  const included = activeGoals(goals);
  const achieved = included.filter((goal) => goal.status === "achieved").length;
  const notAchieved = included.filter((goal) => goal.status === "not_achieved").length;
  const inProgress = included.filter((goal) => goal.status === "in_progress").length;

  return {
    total: included.length,
    achieved,
    notAchieved,
    inProgress,
    achievementRate:
      included.length === 0 ? 0 : clampPercentage((achieved / included.length) * 100),
  };
}

export function calculateTaskDashboardMetrics(
  tasks: readonly Task[],
  now: Date = new Date(),
): TaskDashboardMetrics {
  const included = effectiveTasks(tasks, now);
  const completedTasks = included.filter((task) => task.status === "completed");
  const onTimeTasks = completedTasks.filter((task) => task.delayDays === 0);
  const totalCompletionDays = completedTasks.reduce(
    (sum, task) =>
      sum + Math.max(0, differenceInCalendarDays(task.completedAt ?? task.updatedAt, task.plannedDate)),
    0,
  );

  return {
    total: included.length,
    completed: completedTasks.length,
    notCompleted: included.filter((task) => task.status === "not_completed").length,
    overdue: included.filter((task) => task.status === "overdue").length,
    inProgress: included.filter((task) => task.status === "in_progress").length,
    notStarted: included.filter((task) => task.status === "not_started").length,
    onHold: included.filter((task) => task.status === "on_hold").length,
    highPriority: included.filter((task) => task.priority === "high").length,
    completionRate:
      included.length === 0
        ? 0
        : clampPercentage((completedTasks.length / included.length) * 100),
    averageCompletionDays:
      completedTasks.length === 0
        ? 0
        : Math.round((totalCompletionDays / completedTasks.length) * 10) / 10,
    onTimeRate:
      completedTasks.length === 0
        ? 0
        : clampPercentage((onTimeTasks.length / completedTasks.length) * 100),
  };
}

export function calculateDashboardMetrics(
  goals: readonly Goal[],
  tasks: readonly Task[],
  now: Date = new Date(),
): DashboardMetrics {
  const recalculated = recalculateStoreMetrics(goals, tasks, now);
  return {
    goals: calculateGoalDashboardMetrics(recalculated.goals),
    tasks: calculateTaskDashboardMetrics(recalculated.tasks.filter(isPrimaryTask), now),
  };
}

export function getPerformanceRating(score: number): PerformanceRating {
  if (score >= 90) return "excellent";
  if (score >= 80) return "very_good";
  if (score >= 65) return "good";
  return "needs_attention";
}

export function calculateDepartmentPerformance(
  departments: readonly Department[],
  goals: readonly Goal[],
  tasks: readonly Task[],
  now: Date = new Date(),
): DepartmentPerformance[] {
  const rows = departments.map((department) => {
    const departmentGoals = goals.filter((goal) => goal.departmentId === department.id);
    const departmentTasks = tasks.filter(
      (task) =>
        isPrimaryTask(task) &&
        (task.requestingDepartmentId === department.id ||
          task.executingDepartmentId === department.id),
    );
    const goalMetrics = calculateGoalDashboardMetrics(departmentGoals);
    const taskMetrics = calculateTaskDashboardMetrics(departmentTasks, now);
    const score = clampPercentage(
      goalMetrics.achievementRate * 0.6 + taskMetrics.completionRate * 0.4,
    );

    return {
      rank: 0,
      departmentId: department.id,
      departmentName: department.name,
      totalGoals: goalMetrics.total,
      achievedGoals: goalMetrics.achieved,
      goalAchievementRate: goalMetrics.achievementRate,
      totalTasks: taskMetrics.total,
      completedTasks: taskMetrics.completed,
      overdueTasks: taskMetrics.overdue,
      taskCompletionRate: taskMetrics.completionRate,
      onTimeRate: taskMetrics.onTimeRate,
      score,
      rating: getPerformanceRating(score),
    } satisfies DepartmentPerformance;
  });

  return rows
    .sort(
      (a, b) =>
        b.goalAchievementRate - a.goalAchievementRate ||
        b.taskCompletionRate - a.taskCompletionRate ||
        b.onTimeRate - a.onTimeRate ||
        a.departmentName.localeCompare(b.departmentName, "ar"),
    )
    .map((row, index) => ({ ...row, rank: index + 1 }));
}

export function calculateAssigneePerformance(
  users: readonly User[],
  tasks: readonly Task[],
  now: Date = new Date(),
): AssigneePerformance[] {
  return users
    .map((user) => {
      const assigned = tasks.filter(
        (task) =>
          task.assigneeIds.includes(user.id) &&
          task.deletedAt === null &&
          task.status !== "cancelled" &&
          !task.archivedAt,
      );
      const metrics = calculateTaskDashboardMetrics(assigned, now);
      const score = clampPercentage(metrics.completionRate * 0.7 + metrics.onTimeRate * 0.3);

      return {
        userId: user.id,
        userName: user.fullName,
        assignedTasks: metrics.total,
        completedTasks: metrics.completed,
        overdueTasks: metrics.overdue,
        inProgressTasks: metrics.inProgress,
        completionRate: metrics.completionRate,
        onTimeRate: metrics.onTimeRate,
        averageCompletionDays: metrics.averageCompletionDays,
        score,
        rating: getPerformanceRating(score),
      } satisfies AssigneePerformance;
    })
    .filter((row) => row.assignedTasks > 0)
    .sort((a, b) => b.score - a.score || b.completionRate - a.completionRate);
}

export interface MonthlyGoalTrendPoint {
  month: number;
  label: string;
  progress: number;
  achieved: number;
  total: number;
}

const ARABIC_MONTHS = [
  "يناير",
  "فبراير",
  "مارس",
  "أبريل",
  "مايو",
  "يونيو",
  "يوليو",
  "أغسطس",
  "سبتمبر",
  "أكتوبر",
  "نوفمبر",
  "ديسمبر",
] as const;

export function calculateMonthlyGoalTrend(
  goals: readonly Goal[],
  year: number,
): MonthlyGoalTrendPoint[] {
  return ARABIC_MONTHS.map((label, index) => {
    const month = index + 1;
    const monthGoals = activeGoals(goals).filter(
      (goal) =>
        goal.year === year &&
        (goal.month === month ||
          (goal.month === null &&
            new Date(`${goal.endDate}T12:00:00`).getMonth() + 1 === month)),
    );
    const achieved = monthGoals.filter((goal) => goal.status === "achieved").length;
    const progress =
      monthGoals.length === 0
        ? 0
        : clampPercentage(
            monthGoals.reduce((sum, goal) => sum + goal.progress, 0) / monthGoals.length,
          );

    return { month, label, progress, achieved, total: monthGoals.length };
  });
}
