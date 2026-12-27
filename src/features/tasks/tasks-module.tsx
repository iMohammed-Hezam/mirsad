"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import type { ColumnDef, SortingState } from "@tanstack/react-table";
import {
  Archive,
  BellRing,
  ArrowLeft,
  ArrowRight,
  CalendarCheck,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Circle,
  Clock3,
  Edit3,
  Eye,
  Filter,
  Flag,
  Goal as GoalIcon,
  LayoutGrid,
  ListChecks,
  GitBranch,
  MoreHorizontal,
  Plus,
  RotateCcw,
  Route,
  Save,
  Play,
  Table2,
  Trash2,
  UserRound,
  UsersRound,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { eachDayOfInterval, parseISO } from "date-fns";
import {
  taskListGoalLabel,
  type TaskListItem,
  type TaskListSortField,
} from "@/data/tasks";
import { useData } from "@/data/providers/data-provider";
import { useDashboardCoreState } from "@/data/providers/dashboard-core-state";
import { useTaskListActions } from "@/data/providers/task-list-actions";
import {
  useTaskDetailActions,
  type TaskDetailActions,
} from "@/data/providers/task-detail-actions";
import { DataTable } from "@/components/data-table";
import { PageHeader } from "@/components/page-header";
import {
  Badge,
  Breadcrumb,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Checkbox,
  FormField,
  Input,
  Modal,
  Progress,
  Select,
  StatusBadge,
  Textarea,
} from "@/components/ui";
import { ARABIC_MONTHS, formatAnnualWeekLabel, formatArabicDate, isWithinDateRange, toISODate } from "@/lib/date-utils";
import {
  getMonthWeekPeriod,
  getMonthWeeks,
  getYearWeekDateRange,
  getYearWeeks,
  getWeekDayFromDate,
} from "@/lib/calculations";
import { canActivateReturnedTask, canDeletePendingTask, canEditTask, hasPermission } from "@/lib/permissions";
import { isTaskExecutor } from "@/lib/employee-tasks";
import { EmployeeTaskStatusActions, TaskTimerPanel } from "@/features/employee/employee-workspace";
import { TaskApprovalBadge } from "@/features/tasks/task-approval";
import { TaskConversation } from "@/features/tasks/task-conversation";
import { TaskReminderButton } from "@/features/tasks/task-reminder";
import { PendingTaskDeletionDialog } from "@/features/tasks/pending-task-deletion-dialog";
import {
  isTaskListSortField,
  parseTaskListRouteState,
  previousPageAfterEmptyTaskListReconciliation,
  TASK_LIST_SEARCH_DEBOUNCE_MS,
  taskListRouteStateToQuery,
  type TaskListFilters,
  type TaskListRouteState,
  writeTaskListRouteState,
} from "@/features/tasks/task-list-route-state";
import { useTargetedTaskList } from "@/features/tasks/use-targeted-task-list";
import {
  useTargetedTaskDetail,
  type TaskDetailSectionStatus,
} from "@/features/tasks/use-targeted-task-detail";
import { useGoalApprovalDecision } from "@/data/providers/goal-approval-access";
import type { useSupervisorFormResources } from "./use-supervisor-form-resources";
import { useTargetedNewTaskReferences } from "@/features/tasks/use-targeted-new-task-references";
import {
  formatTrackedDuration,
} from "@/lib/task-timer";
import { getTaskExecutionSnapshot, type TaskExecutionState } from "@/lib/task-execution";
import { canSupervisorRouteDirectly, isSharedTask } from "@/lib/task-collaboration";
import {
  TASK_PRIORITY_LABELS,
  TASK_APPROVAL_STATUS_LABELS,
  TASK_ACTIVITY_EVENT_LABELS,
  TASK_APPROVAL_EVENT_LABELS,
  TASK_ROUTING_EVENT_LABELS,
  TASK_ROUTING_STATUS_LABELS,
  TASK_STATUS_LABELS,
  WEEK_DAY_LABELS,
  type CreateTaskInput,
  type Task,
  type TaskActivityEvent,
  type TaskPauseEntry,
  type TaskApprovalStatus,
  type TaskPriority,
  type TaskStatus,
  type TaskTimeEntry,
} from "@/types";

function priorityVariant(priority: TaskPriority) {
  return priority === "high" ? "amber" : priority === "medium" ? "blue" : "neutral";
}

function activityDescription(
  event: TaskActivityEvent,
  users: ReturnType<typeof useData>["users"],
): string {
  const actor = users.find((user) => user.id === event.actorId)?.fullName;
  const subject = users.find((user) => user.id === event.subjectProfileId)?.fullName;
  const actorName = actor ?? (event.metadata.historical ? "السجل السابق" : "النظام");
  if (event.eventType === "assigned") {
    return `${actorName} أسند المهمة إلى ${subject ?? "أحد المسؤولين"}`;
  }
  if (event.eventType === "unassigned") {
    return `${actorName} ألغى إسناد ${subject ?? "أحد المسؤولين"}`;
  }
  if (event.eventType === "first_viewed") {
    return `${actorName} فتح صفحة تفاصيل المهمة لأول مرة`;
  }
  if (event.eventType === "reopened") {
    return `${actorName} أعاد المهمة إلى دورة التنفيذ`;
  }
  if (event.eventType === "reminder_sent") {
    const message = typeof event.metadata.message === "string" ? event.metadata.message : "متابعة حالة المهمة";
    return `${actorName} نبّه ${subject ?? "الموظف"}: ${message}`;
  }
  return `${actorName} — ${TASK_ACTIVITY_EVENT_LABELS[event.eventType]}`;
}

type TaskActivityLoadState = "loading" | "loaded" | "error";

function TaskActivityTimeline({
  task,
  events,
  loadState,
  onRetry,
}: {
  task: Task;
  events: TaskActivityEvent[];
  loadState: TaskActivityLoadState;
  onRetry: () => void;
}) {
  const { currentUser, users } = useData();
  const iconForEvent = (event: TaskActivityEvent) => {
    if (event.eventType === "assigned" || event.eventType === "unassigned") return UsersRound;
    if (event.eventType === "first_viewed") return Eye;
    if (event.eventType === "started" || event.eventType === "resumed") return Play;
    if (event.eventType === "completed") return CheckCircle2;
    if (event.eventType === "reopened") return RotateCcw;
    if (event.eventType === "reminder_sent") return BellRing;
    return Clock3;
  };
  const toneForEvent = (event: TaskActivityEvent) => {
    if (event.eventType === "completed") return "bg-emerald-100 text-[#2E8B57]";
    if (event.eventType === "not_completed" || event.eventType === "unassigned") {
      return "bg-red-100 text-[#D64545]";
    }
    if (event.eventType === "paused") return "bg-amber-100 text-[#D99A1E]";
    if (event.eventType === "reminder_sent") return "bg-amber-100 text-[#D99A1E]";
    return "bg-blue-100 text-[#2F80ED]";
  };

  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between">
        <div>
          <CardTitle>الخط الزمني للمهمة</CardTitle>
          <p className="mt-1 text-xs text-slate-500">
            {currentUser?.role === "employee" ||
            (currentUser?.role === "department_supervisor" && currentUser.departmentId !== task.departmentId)
              ? "يعرض إسنادك وإجراءاتك الشخصية فقط."
              : "سجل زمني محفوظ للإسناد والفتح والتنفيذ والإغلاق."}
          </p>
        </div>
        <Badge variant="outline">{events.length} أحداث</Badge>
      </CardHeader>
      <CardContent>
        {loadState === "loading" ? (
          <div className="space-y-3" aria-live="polite">
            {[0, 1, 2].map((item) => (
              <div key={item} className="h-16 animate-pulse rounded-xl bg-slate-100" />
            ))}
            <p className="text-center text-xs text-slate-400">جارٍ تحميل سجل المهمة...</p>
          </div>
        ) : loadState === "error" ? (
          <div className="rounded-xl border border-red-100 bg-red-50/50 px-4 py-6 text-center">
            <p className="text-xs font-bold text-[#D64545]">تعذر تحميل الخط الزمني لهذه المهمة.</p>
            <Button className="mt-3" size="sm" variant="outline" onClick={onRetry}>
              إعادة المحاولة
            </Button>
          </div>
        ) : events.length ? (
          <ol className="relative space-y-0 before:absolute before:bottom-5 before:right-4 before:top-5 before:w-px before:bg-slate-200">
            {events.map((event) => {
              const Icon = iconForEvent(event);
              return (
                <li key={event.id} className="relative flex gap-3 pb-5 last:pb-0">
                  <span className={`relative z-10 grid size-8 shrink-0 place-items-center rounded-full ring-4 ring-white ${toneForEvent(event)}`}>
                    <Icon className="size-4" aria-hidden="true" />
                  </span>
                  <div className="min-w-0 flex-1 rounded-xl border border-slate-100 bg-slate-50/70 px-4 py-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <p className="text-xs font-black text-[#123F5D]">
                        {TASK_ACTIVITY_EVENT_LABELS[event.eventType]}
                      </p>
                      <time className="text-[10px] text-slate-400" dateTime={event.occurredAt}>
                        {formatArabicDate(event.occurredAt, "d MMMM yyyy، HH:mm")}
                      </time>
                    </div>
                    <p className="mt-1 text-[11px] leading-5 text-slate-500">
                      {activityDescription(event, users)}
                    </p>
                  </div>
                </li>
              );
            })}
          </ol>
        ) : (
          <p className="rounded-xl bg-slate-50 px-4 py-8 text-center text-xs text-slate-400">
            لا توجد أحداث مسجلة لهذه المهمة حتى الآن.
          </p>
        )}
      </CardContent>
    </Card>
  );
}

function TaskExecutionSummary({
  summary,
  task,
  events,
  loadState,
  timeEntries,
  timePauses,
}: {
  summary?: import("@/data/tasks/timer-history").TimerSummary;
  task: Task;
  events: TaskActivityEvent[];
  loadState: TaskActivityLoadState;
  timeEntries: TaskTimeEntry[];
  timePauses: TaskPauseEntry[];
}) {
  const { users } = useData();
  const [now, setNow] = useState(() => new Date());
  const taskEntries = timeEntries.filter((entry) => entry.taskId === task.id);
  const taskPauses = timePauses.filter((pause) => pause.taskId === task.id);
  const taskEvents = events;
  const executions = task.assigneeIds.map((assigneeId) => ({
    assigneeId,
    snapshot: getTaskExecutionSnapshot(
      task,
      assigneeId,
      taskEntries,
      taskPauses,
      taskEvents,
      now,
      summary,
    ),
  }));
  const hasLiveTimer = executions.some(({ snapshot }) => snapshot.state === "working_now");
  const hasOngoingWithoutTimer = executions.some(
    ({ snapshot }) => snapshot.state === "ongoing_without_timer",
  );
  const hasPausedExecution = executions.some(({ snapshot }) =>
    ["paused", "paused_without_timer", "timer_stopped"].includes(snapshot.state),
  );
  const shouldTick = executions.some(({ snapshot }) =>
    ["working_now", "paused", "ongoing_without_timer", "paused_without_timer"].includes(
      snapshot.state,
    ),
  );

  useEffect(() => {
    if (!shouldTick) return;
    const interval = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(interval);
  }, [shouldTick]);

  if (loadState === "loading") {
    return <div className="h-40 animate-pulse rounded-2xl border border-slate-100 bg-slate-50" />;
  }

  if (loadState === "error") return null;

  if (
    !task.timerEnabled &&
    !executions.some(({ snapshot }) => snapshot.startedAt) &&
    !["in_progress", "overdue", "on_hold"].includes(task.status)
  ) return null;

  const headerStatus = hasLiveTimer
    ? { label: "يوجد موظف يعمل الآن", variant: "green" as const }
    : hasOngoingWithoutTimer
      ? { label: "مهمة جارية بدون مؤقت", variant: "blue" as const }
      : hasPausedExecution
        ? { label: "التنفيذ متوقف", variant: "amber" as const }
        : { label: "سجل محفوظ", variant: "outline" as const };

  const statePresentation = (state: TaskExecutionState) => {
    if (state === "working_now") return { label: "يعمل الآن", variant: "green" as const };
    if (state === "paused") return { label: "المؤقت متوقف مؤقتًا", variant: "amber" as const };
    if (state === "ongoing_without_timer") return { label: "المهمة قيد التنفيذ", variant: "blue" as const };
    if (state === "paused_without_timer") return { label: "المهمة معلقة", variant: "amber" as const };
    if (state === "timer_stopped") return { label: "المؤقت غير مشغّل", variant: "neutral" as const };
    if (state === "finished") return { label: "انتهى التنفيذ", variant: "outline" as const };
    return { label: "لم يبدأ التنفيذ", variant: "neutral" as const };
  };

  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between">
        <div>
          <CardTitle>التنفيذ الآن ومدة العمل</CardTitle>
          <p className="mt-1 text-xs text-slate-500">الوقت الفعلي للمؤقت، والمدة التقديرية للمهام التي تعمل بدونه.</p>
        </div>
        <Badge variant={headerStatus.variant} dot>{headerStatus.label}</Badge>
      </CardHeader>
      <CardContent className="space-y-3">
        {executions.map(({ assigneeId, snapshot }) => {
          const user = users.find((candidate) => candidate.id === assigneeId);
          const state = statePresentation(snapshot.state);
          const metrics = snapshot.mode === "timer"
            ? [
                ["وقت العمل الصافي", formatTrackedDuration(snapshot.trackedSeconds)],
                ["مدة التوقف", formatTrackedDuration(snapshot.pausedSeconds)],
                ["عدد الوقفات", String(snapshot.pauseCount)],
                ["المدة الكلية", formatTrackedDuration(snapshot.elapsedSeconds)],
              ]
            : [
                ["جارية منذ", formatTrackedDuration(snapshot.elapsedSeconds)],
                ["وقت البدء", snapshot.startedAt ? formatArabicDate(snapshot.startedAt, "HH:mm") : "—"],
                ["آخر نشاط", snapshot.lastActivityAt ? formatArabicDate(snapshot.lastActivityAt, "d MMM، HH:mm") : "—"],
                ["نوع القياس", "تقديري"],
              ];
          return (
            <div key={assigneeId} className="rounded-2xl border border-slate-100 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-sm font-black text-[#123F5D]">{user?.fullName ?? "مستخدم"}</p>
                  <p className="mt-1 text-[10px] text-slate-400">{user?.jobTitle ?? "مسؤول عن المهمة"}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant={snapshot.mode === "timer" ? "purple" : "outline"}>
                    {snapshot.mode === "timer" ? "مؤقت فعلي" : "بدون مؤقت"}
                  </Badge>
                  <Badge variant={state.variant} dot>{state.label}</Badge>
                </div>
              </div>
              <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
                {metrics.map(([label, value]) => (
                  <div key={label} className="rounded-xl bg-slate-50 p-3 text-center">
                    <p className={label === "نوع القياس" ? "text-xs font-black text-[#123F5D]" : "font-mono text-xs font-black text-[#123F5D]"} dir={label === "عدد الوقفات" || label === "نوع القياس" ? "rtl" : "ltr"}>{value}</p>
                    <p className="mt-1 text-[9px] text-slate-400">{label}</p>
                  </div>
                ))}
              </div>
              {snapshot.progressPercent !== null ? (
                <p className={`mt-3 text-[10px] font-bold ${snapshot.isOverExpected ? "text-[#D64545]" : "text-[#2E8B57]"}`}>
                  {snapshot.mode === "timer" ? "استُخدم" : "انقضى"} {snapshot.progressPercent}٪ من المدة المتوقعة ({task.estimatedMinutes} دقيقة)
                </p>
              ) : null}
              {snapshot.mode === "without_timer" && snapshot.startedAt ? (
                <p className="mt-2 text-[10px] leading-5 text-slate-400">
                  {snapshot.startSource === "fallback"
                    ? "احتساب تقديري من آخر تحديث لعدم وجود حدث بدء سابق."
                    : "هذه مدة منذ تسجيل البدء، وليست وقت عمل صافيًا للموظف."}
                </p>
              ) : null}
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}

function taskAccent(task: Task) {
  if (task.status === "completed") return "border-r-[#2E8B57]";
  if (task.status === "not_completed") return "border-r-slate-500";
  if (task.status === "overdue") return "border-r-[#D64545]";
  if (task.status === "on_hold") return "border-r-[#D99A1E]";
  return "border-r-[#2F80ED]";
}

function TaskActions({
  task,
  onArchived,
  onChanged,
}: {
  task: TaskListItem;
  onArchived?: (taskId: string) => void;
  onChanged?: () => void;
}) {
  const { currentUser } = useData();
  const { toggleTaskCompletion, archiveTask } = useTaskListActions();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const editable = canEditTask(currentUser, task);
  const deletable = canDeletePendingTask(currentUser, task);
  return (
    <>
      <div className="flex items-center gap-1">
        <Link aria-label="عرض المهمة" className="focus-ring rounded-lg p-2 text-slate-500 hover:bg-slate-100" href={`/tasks/${task.id}`}><Eye className="h-4 w-4" /></Link>
        <TaskReminderButton task={task} compact />
        {editable ? (
          <>
            <button
              aria-label={["completed", "not_completed"].includes(task.status) ? "إعادة المهمة لقيد التنفيذ" : "إكمال المهمة"}
              className={`focus-ring rounded-lg p-2 ${["completed", "not_completed"].includes(task.status) ? "text-[#D99A1E] hover:bg-amber-50" : "text-[#2E8B57] hover:bg-emerald-50"}`}
              onClick={async () => { try { await toggleTaskCompletion(task); toast.success(["completed", "not_completed"].includes(task.status) ? "أعيدت المهمة إلى قيد التنفيذ" : "تم إكمال المهمة"); onChanged?.(); } catch (error) { toast.error(error instanceof Error ? error.message : "تعذر تحديث المهمة"); } }}
              type="button"
            >
              {["completed", "not_completed"].includes(task.status) ? <RotateCcw className="h-4 w-4" /> : <Check className="h-4 w-4" />}
            </button>
            <Link aria-label="تعديل المهمة" className="focus-ring rounded-lg p-2 text-[#2F80ED] hover:bg-blue-50" href={`/tasks/${task.id}/edit`}><Edit3 className="h-4 w-4" /></Link>
            <button
              aria-label="أرشفة المهمة"
              className="focus-ring rounded-lg p-2 text-[#D99A1E] hover:bg-amber-50"
              onClick={async () => {
                try {
                  await archiveTask(task);
                  if (onArchived) {
                    try {
                      onArchived(task.id);
                    } catch {
                      // The confirmed server archive remains successful even if
                      // targeted list reconciliation cannot run locally.
                    }
                  } else {
                    onChanged?.();
                  }
                  toast.success("تمت أرشفة المهمة");
                } catch (error) {
                  toast.error(error instanceof Error ? error.message : "تعذرت أرشفة المهمة");
                }
              }}
              type="button"
            >
              <Archive className="h-4 w-4" />
            </button>
          </>
        ) : null}
        {deletable ? (
          <button aria-label="حذف المهمة" className="focus-ring rounded-lg p-2 text-[#D64545] hover:bg-red-50" onClick={() => setConfirmDelete(true)} type="button"><Trash2 className="h-4 w-4" /></button>
        ) : null}
      </div>
      <PendingTaskDeletionDialog
        task={task}
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        onDeleted={onChanged}
      />
    </>
  );
}

function buildTaskColumns(
  departments: ReturnType<typeof useData>["departments"],
  users: ReturnType<typeof useData>["users"],
  goals: ReturnType<typeof useData>["goals"],
  options: {
    serverManaged?: boolean;
    distinguishHiddenAssignee?: boolean;
    onArchived?: (taskId: string) => void;
    onChanged?: () => void;
  } = {},
): ColumnDef<TaskListItem, unknown>[] {
  return [
    {
      accessorKey: "title",
      header: "المهمة",
      cell: ({ row }) => (
        <div className="max-w-72">
          <div className="flex flex-wrap items-center gap-2">
            <Link className="font-black text-[#123F5D] hover:text-[#2F80ED]" href={`/tasks/${row.original.id}`}>{row.original.title}</Link>
            {isSharedTask(row.original) ? <Badge variant="purple">مشتركة بين الأقسام</Badge> : null}
          </div>
          <p className="mt-1 line-clamp-1 text-[10px] text-slate-400">
            {options.serverManaged
              ? taskListGoalLabel(row.original)
              : goals.find((goal) => goal.id === row.original.goalId)?.title ?? "مهمة مستقلة"}
          </p>
        </div>
      ),
    },
    { accessorKey: "plannedDate", header: "اليوم", cell: ({ row }) => <div><p className="font-bold text-slate-700">{WEEK_DAY_LABELS[row.original.day]}</p><p className="text-[10px] text-slate-400">{formatArabicDate(row.original.plannedDate, "d MMM")}</p></div> },
    { accessorKey: "departmentId", header: "القسم", cell: ({ row }) => {
      const requesting = departments.find((item) => item.id === row.original.requestingDepartmentId)?.name ?? "—";
      const executing = departments.find((item) => item.id === row.original.executingDepartmentId)?.name ?? "—";
      return isSharedTask(row.original)
        ? <div className="text-xs"><p className="font-bold text-[#123F5D]">{requesting} ← {executing}</p><p className="mt-1 text-[10px] text-slate-400">طالب ← منفذ</p></div>
        : requesting;
    } },
    { accessorKey: "assigneeIds", header: "المسؤولون", enableSorting: !options.serverManaged, cell: ({ row }) => {
      const names = row.original.assigneeIds.map(id =>
        users.find(user => user.id === id)?.fullName ?? (options.distinguishHiddenAssignee ? "اسم المسؤول غير متاح" : null));
      return <div className="max-w-48 text-xs">{names.filter(Boolean).join("، ") || "غير مسندة"}</div>;
    } },
    { accessorKey: "priority", header: "الأولوية", cell: ({ row }) => <Badge variant={priorityVariant(row.original.priority)}>{TASK_PRIORITY_LABELS[row.original.priority]}</Badge> },
    { accessorKey: "status", header: "الحالة", cell: ({ row }) => row.original.approvalStatus === "pending" ? <TaskApprovalBadge status={row.original.approvalStatus} /> : <StatusBadge status={TASK_STATUS_LABELS[row.original.status]} /> },
    { accessorKey: "dueDate", header: "الاستحقاق", cell: ({ row }) => <div><p>{formatArabicDate(row.original.dueDate, "d MMM yyyy")}</p>{row.original.delayDays > 0 ? <p className="mt-1 text-[10px] font-bold text-[#D64545]">تأخير {row.original.delayDays} يوم</p> : null}</div> },
    { id: "actions", header: "الإجراءات", enableSorting: false, cell: ({ row }) => <TaskActions task={row.original} onArchived={options.onArchived} onChanged={options.onChanged} /> },
  ];
}

export function WeeklyTasksPage() {
  const { currentUser, tasks, departments, users, goals, toggleTaskCompletion } = useData();
  const [selectedPeriod, setSelectedPeriod] = useState(() => getMonthWeekPeriod(new Date()));
  const [view, setView] = useState<"board" | "table">("board");
  const defaultDepartment = currentUser?.departmentId ?? "all";
  const [departmentId, setDepartmentId] = useState(defaultDepartment);
  const days = eachDayOfInterval({
    start: parseISO(selectedPeriod.startDate),
    end: parseISO(selectedPeriod.endDate),
  });
  const weekStart = selectedPeriod.startDate;
  const weekEnd = selectedPeriod.endDate;
  const canCreate = hasPermission(currentUser, "tasks:create");
  const visible = tasks.filter((task) => !task.deletedAt && !task.archivedAt && isWithinDateRange(task.plannedDate, weekStart, weekEnd) && (departmentId === "all" || task.departmentId === departmentId));
  const columns = useMemo(() => buildTaskColumns(departments, users, goals), [departments, goals, users]);
  const selectedMonth = selectedPeriod.month - 1;
  const selectedYear = selectedPeriod.year;
  const selectedWeek = selectedPeriod.weekNumber;
  const monthWeeks = getMonthWeeks(selectedYear, selectedPeriod.month);

  function setCalendarPeriod(targetYear: number, targetMonth: number, targetWeek: number) {
    const weeks = getMonthWeeks(targetYear, targetMonth + 1);
    const period = weeks.find((week) => week.weekNumber === targetWeek) ?? weeks[0];
    setSelectedPeriod(period);
  }

  function setCalendarMonth(value: number) {
    setCalendarPeriod(selectedYear, value, selectedWeek);
  }
  function setCalendarYear(value: number) {
    setCalendarPeriod(value, selectedMonth, selectedWeek);
  }
  function setCalendarWeek(value: number) {
    setCalendarPeriod(selectedYear, selectedMonth, value);
  }

  function moveCalendarWeek(direction: -1 | 1) {
    const targetWeek = selectedWeek + direction;
    const yearWeeks = getYearWeeks(selectedYear);
    if (targetWeek >= 1 && targetWeek <= yearWeeks.length) {
      const period = getYearWeekDateRange(selectedYear, targetWeek);
      setSelectedPeriod(period);
      return;
    }
    const targetYear = selectedYear + direction;
    const targetWeeks = getYearWeeks(targetYear);
    setSelectedPeriod(direction === 1 ? targetWeeks[0] : targetWeeks[targetWeeks.length - 1]);
  }

  return (
    <div>
      <PageHeader
        eyebrow="التخطيط الأسبوعي"
        title="المهام الأسبوعية"
        description="خطط المهام بحسب رقم الأسبوع السنوي، من السبت إلى الجمعة، مع إبقاء أسماء الشهور بالعربية."
        icon={CalendarCheck}
        actions={canCreate ? <Link className="focus-ring inline-flex h-10 items-center gap-2 rounded-xl bg-[#2F80ED] px-4 text-xs font-black text-white" href="/tasks/new"><Plus className="h-4 w-4" /> إضافة مهمة</Link> : <Badge variant="outline">عرض فقط</Badge>}
      />

      <Card className="no-print mb-5 overflow-visible">
        <CardContent className="py-4">
          <div className="grid gap-3 md:grid-cols-[auto_1fr_auto] md:items-center">
            <div className="flex items-center gap-2" dir="ltr">
              <Button variant="outline" size="icon" aria-label="الأسبوع السابق" onClick={() => moveCalendarWeek(-1)}><ChevronLeft className="h-4 w-4" /></Button>
              <Button variant="outline" size="icon" aria-label="الأسبوع التالي" onClick={() => moveCalendarWeek(1)}><ChevronRight className="h-4 w-4" /></Button>
            </div>
            <div className="text-center"><p className="text-sm font-black text-[#123F5D]">{formatAnnualWeekLabel(selectedPeriod)}</p><p className="mt-1 text-[10px] text-slate-400">ترقيم سنوي • من السبت إلى الجمعة</p></div>
            <div className="flex items-center justify-end gap-1 rounded-xl bg-slate-100 p-1">
              <button className={`focus-ring inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-bold ${view === "board" ? "bg-white text-[#2F80ED] shadow-sm" : "text-slate-500"}`} onClick={() => setView("board")} type="button"><LayoutGrid className="h-3.5 w-3.5" /> الأيام</button>
              <button className={`focus-ring inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-bold ${view === "table" ? "bg-white text-[#2F80ED] shadow-sm" : "text-slate-500"}`} onClick={() => setView("table")} type="button"><Table2 className="h-3.5 w-3.5" /> الجدول</button>
            </div>
          </div>
          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Select aria-label="السنة" value={selectedYear} onChange={(event) => setCalendarYear(Number(event.target.value))}>{Array.from({ length: 5 }, (_, index) => selectedYear - 2 + index).map((year) => <option key={year} value={year}>{year}</option>)}</Select>
            <Select aria-label="الشهر" value={selectedMonth} onChange={(event) => setCalendarMonth(Number(event.target.value))}>{ARABIC_MONTHS.map((month, index) => <option key={month} value={index}>{month}</option>)}</Select>
            <Select aria-label="الأسبوع" value={selectedWeek} onChange={(event) => setCalendarWeek(Number(event.target.value))}>{monthWeeks.map((week) => <option key={week.weekNumber} value={week.weekNumber}>{formatAnnualWeekLabel(week)}</option>)}</Select>
            <Select aria-label="القسم" value={departmentId} onChange={(event) => setDepartmentId(event.target.value)} disabled={currentUser?.role === "department_supervisor"}>
              {currentUser?.role !== "department_supervisor" ? <option value="all">كل الأقسام</option> : null}
              {departments.filter((department) => department.isActive).map((department) => <option key={department.id} value={department.id}>{department.name}</option>)}
            </Select>
          </div>
        </CardContent>
      </Card>

      <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
        {days.map((day) => {
          const count = visible.filter((task) => task.plannedDate === toISODate(day)).length;
          return <div key={toISODate(day)} className="surface flex items-center justify-between px-3 py-2.5"><div><p className="text-[10px] text-slate-400">{WEEK_DAY_LABELS[getWeekDayFromDate(day)]}</p><p className="text-xs font-black text-[#123F5D]">{formatArabicDate(day, "d MMM")}</p></div><Badge variant={count ? "blue" : "neutral"}>{count}</Badge></div>;
        })}
      </div>

      {view === "table" ? <DataTable columns={columns} data={visible} emptyMessage="لا توجد مهام في الأسبوع المحدد." /> : (
        <div className="overflow-x-auto pb-3">
          <div className="grid gap-3" style={{ gridTemplateColumns: `repeat(${days.length}, minmax(190px, 1fr))`, minWidth: `${days.length * 200}px` }}>
            {days.map((day) => {
              const date = toISODate(day);
              const dayTasks = visible.filter((task) => task.plannedDate === date);
              return (
                <section key={date} className="min-h-[480px] rounded-2xl border border-slate-200 bg-slate-100/55 p-2.5">
                  <div className="mb-3 flex items-center justify-between px-1"><div><h2 className="text-xs font-black text-[#123F5D]">{WEEK_DAY_LABELS[getWeekDayFromDate(day)]}</h2><p className="mt-0.5 text-[9px] text-slate-400">{formatArabicDate(day, "d MMM")}</p></div><Badge variant="outline">{dayTasks.length}</Badge></div>
                  <div className="space-y-2.5">
                    {dayTasks.map((task) => {
                      const editable = canEditTask(currentUser, task);
                      return (
                        <article key={task.id} className={`rounded-xl border border-slate-200 border-r-4 bg-white p-3 shadow-sm ${taskAccent(task)}`}>
                          <div className="flex items-start justify-between gap-2">
                            <Badge variant={priorityVariant(task.priority)} className="px-2 py-0.5 text-[9px]">{TASK_PRIORITY_LABELS[task.priority]}</Badge>
                            <Link aria-label="تفاصيل المهمة" className="rounded-md p-1 text-slate-400 hover:bg-slate-100" href={`/tasks/${task.id}`}><MoreHorizontal className="h-4 w-4" /></Link>
                          </div>
                          <Link href={`/tasks/${task.id}`} className="mt-2 block text-[11px] font-black leading-5 text-[#123F5D] hover:text-[#2F80ED]">{task.title}</Link>
                          <p className="mt-2 line-clamp-2 text-[9px] leading-4 text-slate-400">{task.notes || "لا توجد ملاحظات"}</p>
                          <div className="mt-3 flex items-center justify-between gap-2 border-t border-slate-100 pt-2.5">
                            <span className="flex -space-x-1.5 space-x-reverse">{task.assigneeIds.slice(0, 3).map((id) => <span key={id} title={users.find((user) => user.id === id)?.fullName} className="grid h-6 w-6 place-items-center rounded-full border-2 border-white bg-[#EAF3FF] text-[7px] font-black text-[#2F80ED]">{users.find((user) => user.id === id)?.fullName.slice(0, 1)}</span>)}</span>
                            {editable ? <button aria-label={["completed", "not_completed"].includes(task.status) ? "إعادة فتح المهمة" : "إكمال المهمة"} className={`focus-ring grid h-7 w-7 place-items-center rounded-lg ${["completed", "not_completed"].includes(task.status) ? "bg-[#E8F6EF] text-[#2E8B57]" : "bg-slate-100 text-slate-400 hover:text-[#2E8B57]"}`} onClick={async () => { try { await toggleTaskCompletion(task.id); toast.success(["completed", "not_completed"].includes(task.status) ? "أعيد فتح المهمة" : "تم إكمال المهمة"); } catch (error) { toast.error(error instanceof Error ? error.message : "تعذر تحديث المهمة"); } }} type="button">{["completed", "not_completed"].includes(task.status) ? <CheckCircle2 className="h-4 w-4" /> : <Circle className="h-4 w-4" />}</button> : <StatusBadge status={TASK_STATUS_LABELS[task.status]} className="px-1.5 py-0.5 text-[8px]" />}
                          </div>
                        </article>
                      );
                    })}
                    {dayTasks.length === 0 ? <div className="rounded-xl border border-dashed border-slate-200 bg-white/40 py-8 text-center text-[10px] text-slate-400">لا مهام</div> : null}
                  </div>
                </section>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

function DebouncedTaskSearch({
  value,
  onCommit,
}: {
  value: string;
  onCommit: (value: string) => void;
}) {
  const [input, setInput] = useState(value);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onCommitRef = useRef(onCommit);

  useEffect(() => {
    onCommitRef.current = onCommit;
  }, [onCommit]);

  useEffect(() => () => {
    if (timerRef.current) clearTimeout(timerRef.current);
  }, []);

  return (
    <Input
      aria-label="البحث في المهام"
      placeholder="ابحث باسم المهمة"
      value={input}
      onChange={(event) => {
        const next = event.target.value;
        setInput(next);
        if (timerRef.current) clearTimeout(timerRef.current);
        timerRef.current = setTimeout(
          () => onCommitRef.current(next),
          TASK_LIST_SEARCH_DEBOUNCE_MS,
        );
      }}
    />
  );
}

export function AllTasksPage() {
  const { supervisorList } = useDashboardCoreState();
  return <TaskListContent key={supervisorList?.key ?? "standard"} />;
}

function TaskListContent() {
  const { supervisorList } = useDashboardCoreState();
  const { currentUser, departments, users } = useData();
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const searchParamsKey = searchParams.toString();
  const routeState = useMemo(
    () => parseTaskListRouteState(new URLSearchParams(searchParamsKey)),
    [searchParamsKey],
  );
  const filters = routeState.filters;
  const departmentIdsKey = (currentUser?.departmentIds ?? []).join(",");
  const query = useMemo(
    () => taskListRouteStateToQuery(
      routeState,
      departmentIdsKey ? departmentIdsKey.split(",") : [],
    ),
    [departmentIdsKey, routeState],
  );
  const taskList = useTargetedTaskList(query);
  const canCreate = hasPermission(currentUser, "tasks:create");

  const replaceRouteState = useCallback((next: TaskListRouteState) => {
    const params = writeTaskListRouteState(
      new URLSearchParams(searchParamsKey),
      next,
    );
    const queryString = params.toString();
    router.replace(queryString ? `${pathname}?${queryString}` : pathname, { scroll: false });
  }, [pathname, router, searchParamsKey]);

  function setFilters(
    updater: TaskListFilters | ((current: TaskListFilters) => TaskListFilters),
  ) {
    const nextFilters = typeof updater === "function"
      ? updater(routeState.filters)
      : updater;
    replaceRouteState({ ...routeState, page: 1, filters: nextFilters });
  }

  useEffect(() => {
    if (!taskList.data) return;
    const previousPage = previousPageAfterEmptyTaskListReconciliation({
      page: routeState.page,
      itemCount: taskList.data.items.length,
      reconciliationRequested: taskList.reconciliationRequested,
    });
    if (previousPage !== null) {
      replaceRouteState({ ...routeState, page: previousPage });
    }
  }, [
    replaceRouteState,
    routeState,
    taskList.data,
    taskList.reconciliationRequested,
  ]);

  const columns = useMemo(
    () => buildTaskColumns(departments, users, [], {
      serverManaged: true,
      distinguishHiddenAssignee: Boolean(supervisorList),
      onArchived: taskList.reconcileArchived,
      onChanged: taskList.reconcile,
    }),
    [departments, supervisorList, taskList.reconcile, taskList.reconcileArchived, users],
  );
  const currentYear = new Date().getFullYear();
  const years = Array.from(
    { length: currentYear + 5 - 2020 + 1 },
    (_, index) => currentYear + 5 - index,
  );
  const allowedMonths = filters.quarter === "all"
    ? ARABIC_MONTHS.map((label, index) => ({ label, value: String(index + 1) }))
    : ARABIC_MONTHS
      .slice((Number(filters.quarter) - 1) * 3, Number(filters.quarter) * 3)
      .map((label, index) => ({ label, value: String((Number(filters.quarter) - 1) * 3 + index + 1) }));
  const monthWeeks = filters.year !== "all" && filters.month !== "all"
    ? getMonthWeeks(Number(filters.year), Number(filters.month))
    : [];
  const controlledSorting: SortingState = routeState.sortField === "createdAt" && routeState.sortDirection === "asc"
    ? []
    : [{ id: routeState.sortField, desc: routeState.sortDirection === "desc" }];
  const pageItems = taskList.data?.items ?? [];
  if (supervisorList && !supervisorList.ready) {
    return <Card><CardContent className="py-6"><p role="status">{supervisorList.error ?? "جارٍ تحميل مراجع قائمة المهام…"}</p>
      {supervisorList.error && <Button variant="outline" size="sm" onClick={supervisorList.retry}>إعادة المحاولة</Button>}
    </CardContent></Card>;
  }

  function updateSorting(next: SortingState) {
    const first = next[0];
    const sortField: TaskListSortField = first && isTaskListSortField(first.id)
      ? first.id
      : "createdAt";
    replaceRouteState({
      ...routeState,
      page: 1,
      sortField,
      sortDirection: first?.desc ? "desc" : "asc",
    });
  }

  return (
    <div>
      <PageHeader eyebrow="سجل المهام" title="جميع المهام" description="استعرض مهام الفترات المختلفة وصفّها حسب القسم والحالة والأولوية والمسؤول." icon={ListChecks} actions={canCreate ? <Link className="focus-ring inline-flex h-10 items-center gap-2 rounded-xl bg-[#2F80ED] px-4 text-xs font-black text-white" href="/tasks/new"><Plus className="h-4 w-4" /> إضافة مهمة</Link> : <Badge variant="outline">عرض فقط</Badge>} />
      <Card className="no-print mb-5">
        <CardContent className="py-4">
          <div className="mb-3 flex flex-wrap items-center gap-2 text-xs font-black text-[#123F5D]">
            <Filter className="h-4 w-4 text-[#2F80ED]" /> تصفية المهام
            {filters.scope === "active" ? (
              <button className="focus-ring mr-auto rounded-full bg-blue-50 px-3 py-1 text-[10px] text-[#2F80ED]" onClick={() => setFilters((current) => ({ ...current, scope: "all" }))} type="button">
                البيانات الفعالة فقط ×
              </button>
            ) : null}
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-6">
            <DebouncedTaskSearch
              key={filters.search}
              value={filters.search}
              onCommit={(value) => setFilters((current) => ({ ...current, search: value }))}
            />
            <Select aria-label="القسم" value={filters.department} onChange={(event) => setFilters((current) => ({ ...current, department: event.target.value, assignee: "all" }))}>
              <option value="all">كل الأقسام</option>{departments.map((department) => <option key={department.id} value={department.id}>{department.name}</option>)}
            </Select>
            <Select aria-label="الحالة" value={filters.status} onChange={(event) => setFilters((current) => ({ ...current, status: event.target.value, scope: "all" }))}>
              <option value="all">كل الحالات</option>{(Object.keys(TASK_STATUS_LABELS) as TaskStatus[]).map((status) => <option key={status} value={status}>{TASK_STATUS_LABELS[status]}</option>)}
            </Select>
            <Select aria-label="حالة الاعتماد" value={filters.approval} onChange={(event) => setFilters((current) => ({ ...current, approval: event.target.value }))}>
              <option value="all">كل حالات الاعتماد</option>{(Object.keys(TASK_APPROVAL_STATUS_LABELS) as TaskApprovalStatus[]).map((status) => <option key={status} value={status}>{TASK_APPROVAL_STATUS_LABELS[status]}</option>)}
            </Select>
            <Select aria-label="الأولوية" value={filters.priority} onChange={(event) => setFilters((current) => ({ ...current, priority: event.target.value }))}>
              <option value="all">كل الأولويات</option>{(Object.keys(TASK_PRIORITY_LABELS) as TaskPriority[]).map((priority) => <option key={priority} value={priority}>{TASK_PRIORITY_LABELS[priority]}</option>)}
            </Select>
            <Select aria-label="المسؤول" value={filters.assignee} onChange={(event) => setFilters((current) => ({ ...current, assignee: event.target.value }))}>
              <option value="all">كل المسؤولين</option>{users.filter((user) => filters.department === "all" || user.departmentIds.includes(filters.department)).map((user) => <option key={user.id} value={user.id}>{user.fullName}</option>)}
            </Select>
            <Select aria-label="السنة" value={filters.year} onChange={(event) => setFilters((current) => ({ ...current, year: event.target.value, quarter: event.target.value === "all" ? "all" : current.quarter, month: event.target.value === "all" ? "all" : current.month, week: "all" }))}>
              <option value="all">كل السنوات</option>{years.map((year) => <option key={year} value={year}>{year}</option>)}
            </Select>
            <Select aria-label="الربع" value={filters.quarter} disabled={filters.year === "all"} onChange={(event) => setFilters((current) => {
              const quarter = event.target.value;
              const monthMatches = current.month === "all" || quarter === "all" || Math.ceil(Number(current.month) / 3) === Number(quarter);
              return { ...current, quarter, month: monthMatches ? current.month : "all", week: monthMatches ? current.week : "all" };
            })}>
              <option value="all">كل الأرباع</option>{[1, 2, 3, 4].map((quarter) => <option key={quarter} value={quarter}>الربع {quarter}</option>)}
            </Select>
            <Select aria-label="الشهر" value={filters.month} disabled={filters.year === "all"} onChange={(event) => setFilters((current) => ({ ...current, month: event.target.value, week: "all" }))}>
              <option value="all">كل الأشهر</option>{allowedMonths.map((month) => <option key={month.value} value={month.value}>{month.label}</option>)}
            </Select>
            <Select aria-label="الأسبوع" value={filters.week} onChange={(event) => setFilters((current) => ({ ...current, week: event.target.value }))} disabled={filters.year === "all" || filters.month === "all"}>
              <option value="all">كل الأسابيع</option>{monthWeeks.map((week) => <option key={week.weekNumber} value={week.weekNumber}>{formatAnnualWeekLabel(week)}</option>)}
            </Select>
            <Input aria-label="من تاريخ" type="date" value={filters.dateFrom} onChange={(event) => setFilters((current) => ({ ...current, dateFrom: event.target.value }))} />
            <Input aria-label="إلى تاريخ" type="date" value={filters.dateTo} onChange={(event) => setFilters((current) => ({ ...current, dateTo: event.target.value }))} />
            <Select aria-label="توقيت الإنجاز" value={filters.timing} onChange={(event) => setFilters((current) => ({ ...current, timing: event.target.value }))}>
              <option value="all">كل توقيتات الإنجاز</option><option value="on_time">مكتملة في الموعد</option><option value="late">مكتملة بعد الموعد</option>
            </Select>
            <Select aria-label="نوع التعاون" value={filters.collaboration} onChange={(event) => setFilters((current) => ({ ...current, collaboration: event.target.value }))}>
              <option value="all">كل أنواع المهام</option>
              <option value="internal">داخلية</option>
              <option value="shared">مشتركة بين الأقسام</option>
              <option value="requested">طلبها القسم</option>
              <option value="executed">نفذها القسم</option>
              <option value="incoming">واردة إلى أقسامي</option>
              <option value="outgoing">صادرة من أقسامي</option>
            </Select>
          </div>
        </CardContent>
      </Card>
      {taskList.data ? (
        <div className="mb-4 flex flex-wrap gap-2">
          <Badge variant="outline">المهام في الصفحة: {pageItems.length}</Badge>
          {(Object.keys(TASK_STATUS_LABELS) as TaskStatus[]).map((status) => (
            <Badge key={status} variant={status === "completed" ? "green" : status === "overdue" || status === "not_completed" ? "red" : status === "on_hold" ? "amber" : "blue"}>
              {TASK_STATUS_LABELS[status]} في الصفحة: {pageItems.filter((task) => task.status === status).length}
            </Badge>
          ))}
        </div>
      ) : null}
      {taskList.error ? (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-red-100 bg-red-50/60 px-4 py-3 text-xs text-red-700">
          <span>{taskList.error}</span>
          <Button variant="outline" size="sm" onClick={taskList.reload}>إعادة المحاولة</Button>
        </div>
      ) : null}
      {taskList.loading && !taskList.data ? (
        <div aria-label="جارٍ تحميل قائمة المهام" className="animate-pulse overflow-hidden rounded-2xl border border-slate-200 bg-white">
          <div className="h-12 border-b border-slate-100 bg-slate-50" />
          {Array.from({ length: 6 }, (_, index) => <div className="h-14 border-b border-slate-100" key={index} />)}
        </div>
      ) : taskList.data ? (
        <div className="relative">
          {taskList.refreshing ? <p className="mb-2 text-[10px] font-bold text-slate-400">جارٍ تحديث الصفحة الحالية...</p> : null}
          <DataTable
            columns={columns}
            data={pageItems}
            emptyMessage="لا توجد مهام مطابقة للفلاتر الحالية."
            pageSize={taskList.data.pageSize}
            controlledPagination={{
              page: routeState.page,
              hasPreviousPage: taskList.data.hasPreviousPage,
              hasNextPage: taskList.data.hasNextPage,
              onPageChange: (page) => replaceRouteState({ ...routeState, page }),
            }}
            controlledSorting={{ state: controlledSorting, onChange: updateSorting }}
          />
        </div>
      ) : null}
    </div>
  );
}

const taskSchema = z
  .object({
    title: z.string().trim().min(3, "اسم المهمة يجب ألا يقل عن 3 أحرف").max(180, "اسم المهمة طويل جدًا"),
    notes: z.string().trim().max(600, "الملاحظة طويلة جدًا").optional(),
    plannedDate: z.string().min(1, "حدد تاريخ المهمة"),
    dueDate: z.string().min(1, "حدد تاريخ الاستحقاق"),
    departmentId: z.string().min(1, "اختر القسم"),
    goalId: z.string().optional(),
    assigneeIds: z.array(z.string()),
    priority: z.enum(["low", "medium", "high"]),
    status: z.enum(["not_started", "in_progress", "completed", "not_completed", "overdue", "on_hold", "cancelled"]),
    timerEnabled: z.boolean(),
    estimatedMinutes: z
      .string()
      .refine(
        (value) => !value || (Number.isInteger(Number(value)) && Number(value) >= 1 && Number(value) <= 10080),
        "المدة يجب أن تكون بين دقيقة و7 أيام",
      )
      .optional(),
    executionMode: z.enum(["self", "employee", "supervisor"]),
    employeeAssigneeId: z.string().optional(),
    executingDepartmentId: z.string().optional(),
    responsibleSupervisorId: z.string().optional(),
  })
  .superRefine((values, context) => {
    if (values.executionMode === "employee" && !values.employeeAssigneeId) {
      context.addIssue({ code: "custom", path: ["employeeAssigneeId"], message: "اختر الموظف المنفذ" });
    }
    if (values.executionMode === "self" && values.assigneeIds.length === 0) {
      context.addIssue({ code: "custom", path: ["assigneeIds"], message: "تعذر تحديد المشرف المنفذ" });
    }
    if (values.executionMode === "supervisor" && !values.executingDepartmentId) {
      context.addIssue({ code: "custom", path: ["executingDepartmentId"], message: "اختر القسم المنفذ" });
    }
  })
  .refine((values) => values.dueDate >= values.plannedDate, { message: "تاريخ الاستحقاق يجب ألا يسبق تاريخ المهمة", path: ["dueDate"] });

type TaskFormValues = z.infer<typeof taskSchema>;

const detailTaskSchema = z
  .object({
    title: z.string().trim().min(3, "اسم المهمة التفصيلية يجب ألا يقل عن 3 أحرف"),
    notes: z.string().trim().max(600, "الملاحظة طويلة جدًا").optional(),
    assigneeId: z.string().min(1, "اختر المنفذ"),
    plannedDate: z.string().min(1, "حدد تاريخ المهمة"),
    dueDate: z.string().min(1, "حدد تاريخ الاستحقاق"),
    priority: z.enum(["low", "medium", "high"]),
    timerEnabled: z.boolean(),
    estimatedMinutes: z.string().optional(),
  })
  .refine((values) => values.dueDate >= values.plannedDate, {
    message: "تاريخ الاستحقاق يجب ألا يسبق تاريخ المهمة",
    path: ["dueDate"],
  });

function TaskDelegationPanel({
  task,
  detailTasks,
  createDetailTask,
  onCreated,
}: {
  task: Task;
  detailTasks: TaskListItem[];
  createDetailTask?: TaskDetailActions["createDetailTask"];
  onCreated?: () => void;
}) {
  const { currentUser, users, settings, createTask: createWorkspaceTask } = useData();
  const [open, setOpen] = useState(false);
  const team = users.filter(
    (user) =>
      user.isActive &&
      ["employee", "department_supervisor"].includes(user.role) &&
      user.departmentIds.includes(task.executingDepartmentId),
  );
  const canManage = Boolean(
    currentUser?.role === "department_supervisor" &&
      currentUser.id === task.responsibleSupervisorId &&
      currentUser.departmentId === task.executingDepartmentId &&
      task.parentTaskId === null,
  );
  const form = useForm<z.infer<typeof detailTaskSchema>>({
    resolver: zodResolver(detailTaskSchema),
    defaultValues: {
      title: task.title,
      notes: task.notes,
      assigneeId: currentUser?.id ?? "",
      plannedDate: task.plannedDate,
      dueDate: task.dueDate,
      priority: task.priority,
      timerEnabled: false,
      estimatedMinutes: "",
    },
  });
  const selectedAssignee = users.find((user) => user.id === form.watch("assigneeId"));
  const timerAllowed = Boolean(
    settings.taskTimerEnabled &&
      selectedAssignee?.taskTimerEnabled &&
      ["employee", "department_supervisor"].includes(selectedAssignee.role),
  );

  async function submit(values: z.infer<typeof detailTaskSchema>) {
    try {
      const input: CreateTaskInput = {
        title: values.title,
        notes: values.notes ?? "",
        plannedDate: values.plannedDate,
        dueDate: values.dueDate,
        departmentId: task.executingDepartmentId,
        parentTaskId: task.id,
        requestingDepartmentId: task.requestingDepartmentId,
        executingDepartmentId: task.executingDepartmentId,
        responsibleSupervisorId: task.responsibleSupervisorId,
        executionMode: values.assigneeId === currentUser?.id ? "self" : "employee",
        goalId: null,
        assigneeIds: [values.assigneeId],
        priority: values.priority,
        status: "not_started",
        timerEnabled: values.timerEnabled && timerAllowed,
        estimatedMinutes:
          values.timerEnabled && values.estimatedMinutes
            ? Number(values.estimatedMinutes)
            : null,
      };
      if (createDetailTask) await createDetailTask(task, input);
      else await createWorkspaceTask(input);
      onCreated?.();
      toast.success("تمت إضافة المهمة التفصيلية وتحديث تقدم المهمة الرئيسية");
      setOpen(false);
      form.reset({
        ...values,
        title: "",
        notes: "",
        timerEnabled: false,
        estimatedMinutes: "",
      });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر توزيع المهمة");
    }
  }

  if (!canManage && detailTasks.length === 0) return null;

  return (
    <Card className="border-blue-100">
      <CardHeader className="flex-row items-start justify-between gap-3">
        <div>
          <CardTitle>توزيع المهمة على فريق التنفيذ</CardTitle>
          <p className="mt-1 text-xs leading-6 text-slate-500">
            تقدم المهمة الرئيسية يُحسب من التفاصيل الفعالة، ولا تتضاعف المهام في مؤشرات الشركة أو الهدف.
          </p>
        </div>
        {canManage ? (
          <Button leadingIcon={<GitBranch className="h-4 w-4" />} onClick={() => setOpen(true)}>
            إضافة مهمة تفصيلية
          </Button>
        ) : null}
      </CardHeader>
      <CardContent>
        {detailTasks.length > 0 ? (
          <>
            <div className="mb-4 rounded-xl bg-slate-50 p-4">
              <div className="mb-2 flex items-center justify-between text-xs font-bold text-[#123F5D]">
                <span>{task.completedDetailTaskCount} من {task.detailTaskCount} مكتملة</span>
                <span>{task.progress}٪</span>
              </div>
              <Progress value={task.progress} />
            </div>
            <div className="space-y-2">
              {detailTasks.map((child) => {
                const assignee = users.find((user) => user.id === child.assigneeIds[0]);
                return (
                  <Link key={child.id} href={`/tasks/${child.id}`} className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-100 p-3 transition hover:border-blue-200">
                    <GitBranch className="h-4 w-4 text-[#2F80ED]" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-black text-[#123F5D]">{child.title}</p>
                      <p className="mt-1 text-[10px] text-slate-400">{assignee?.fullName ?? "منفذ"} • حتى {formatArabicDate(child.dueDate, "d MMM yyyy")}</p>
                    </div>
                    <StatusBadge status={TASK_STATUS_LABELS[child.status]} />
                  </Link>
                );
              })}
            </div>
          </>
        ) : (
          <p className="rounded-xl border border-dashed border-slate-200 px-4 py-7 text-center text-xs text-slate-400">
            لم تُقسم المهمة بعد. يستطيع المشرف المستلم تنفيذها مباشرة أو إضافة تفاصيل للفريق.
          </p>
        )}
      </CardContent>

      <Modal open={open} onOpenChange={setOpen} title="إضافة مهمة تفصيلية" description={`ضمن المهمة الرئيسية: ${task.title}`} size="lg">
        <form className="grid gap-4 sm:grid-cols-2" onSubmit={form.handleSubmit(submit)} noValidate>
          <FormField className="sm:col-span-2" label="اسم المهمة" required error={form.formState.errors.title?.message}>
            <Input {...form.register("title")} invalid={Boolean(form.formState.errors.title)} />
          </FormField>
          <FormField className="sm:col-span-2" label="تفاصيل التنفيذ" error={form.formState.errors.notes?.message}>
            <Textarea {...form.register("notes")} invalid={Boolean(form.formState.errors.notes)} />
          </FormField>
          <FormField label="المنفذ" required error={form.formState.errors.assigneeId?.message}>
            <Select {...form.register("assigneeId")} invalid={Boolean(form.formState.errors.assigneeId)}>
              <option value="">اختر المنفذ</option>
              {team.map((user) => <option key={user.id} value={user.id}>{user.fullName}{user.id === currentUser?.id ? " — أنا" : ""}</option>)}
            </Select>
          </FormField>
          <FormField label="الأولوية" required>
            <Select {...form.register("priority")}>{(Object.keys(TASK_PRIORITY_LABELS) as TaskPriority[]).map((priority) => <option key={priority} value={priority}>{TASK_PRIORITY_LABELS[priority]}</option>)}</Select>
          </FormField>
          <FormField label="تاريخ المهمة" required error={form.formState.errors.plannedDate?.message}>
            <Input {...form.register("plannedDate")} type="date" dir="ltr" invalid={Boolean(form.formState.errors.plannedDate)} />
          </FormField>
          <FormField label="تاريخ الاستحقاق" required error={form.formState.errors.dueDate?.message}>
            <Input {...form.register("dueDate")} type="date" dir="ltr" invalid={Boolean(form.formState.errors.dueDate)} />
          </FormField>
          {timerAllowed ? (
            <div className="sm:col-span-2 rounded-xl border border-blue-100 bg-blue-50/40 p-4">
              <Checkbox {...form.register("timerEnabled")} label="تفعيل المؤقت لهذه المهمة التفصيلية" />
              {form.watch("timerEnabled") ? <Input className="mt-3" {...form.register("estimatedMinutes")} min={1} max={10080} type="number" placeholder="المدة المتوقعة بالدقائق" /> : null}
            </div>
          ) : null}
          <div className="sm:col-span-2 flex justify-end gap-2">
            <Button variant="outline" onClick={() => setOpen(false)}>إلغاء</Button>
            <Button type="submit" loading={form.formState.isSubmitting} leadingIcon={<Save className="h-4 w-4" />}>إضافة للفريق</Button>
          </div>
        </form>
      </Modal>
    </Card>
  );
}

export function TaskFormPage({
  supervisorForm,
  taskId,
  targetedTask,
}: {
  taskId?: string;
  targetedTask?: Task;
  supervisorForm?: ReturnType<typeof useSupervisorFormResources>;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const {
    currentUser,
    departments: workspaceDepartments,
    settings: workspaceSettings,
    createTask,
    updateTask,
    submitCrossDepartmentTask,
    activateReturnedTask,
  } = useData();
  const settings = supervisorForm?.data?.settings ?? workspaceSettings;
  const existing = taskId ? targetedTask : undefined;
  const targetedNewTask = !taskId;
  const targetedEditTask = Boolean(taskId && existing);
  const canEditExistingTask = Boolean(
    existing && (
      canEditTask(currentUser, existing) ||
      canActivateReturnedTask(currentUser, existing)
    ),
  );
  const targetedTaskForm = targetedNewTask || (targetedEditTask && canEditExistingTask);
  const queryGoal = searchParams.get("goal") ?? "";
  const today = toISODate(new Date());
  const defaultDepartment = existing?.departmentId ?? currentUser?.departmentId ?? workspaceDepartments.find((item) => item.isActive)?.id ?? "";
  const {
    register,
    watch,
    setValue,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<TaskFormValues>({
    resolver: zodResolver(taskSchema),
    defaultValues: {
      title: existing?.title ?? "",
      notes: existing?.notes ?? "",
      plannedDate: existing?.plannedDate ?? today,
      dueDate: existing?.dueDate ?? today,
      departmentId: defaultDepartment,
      goalId: existing?.goalId ?? queryGoal,
      assigneeIds: existing?.assigneeIds ?? (currentUser?.departmentId ? [currentUser.id] : []),
      priority: existing?.priority ?? "medium",
      status: existing?.status ?? "not_started",
      timerEnabled: existing?.timerEnabled ?? false,
      estimatedMinutes: existing?.estimatedMinutes?.toString() ?? "",
      executionMode: existing?.routingStatus === "returned_internal" ? "self" : existing?.executionMode ?? "self",
      employeeAssigneeId: existing?.executionMode === "employee" ? existing.assigneeIds[0] ?? "" : "",
      executingDepartmentId: existing?.executingDepartmentId ?? "",
      responsibleSupervisorId: existing?.responsibleSupervisorId ?? "",
    },
  });
  const departmentId = watch("departmentId");
  const assigneeIds = watch("assigneeIds");
  const plannedDate = watch("plannedDate");
  const timerEnabled = watch("timerEnabled");
  const executionMode = watch("executionMode");
  const employeeAssigneeId = watch("employeeAssigneeId");
  const executingDepartmentId = watch("executingDepartmentId");
  const directRoutingAllowed = Boolean(
    !supervisorForm?.loading && !supervisorForm?.error && currentUser &&
      executingDepartmentId &&
      canSupervisorRouteDirectly(settings, currentUser, executingDepartmentId),
  );
  const targetedReferences = useTargetedNewTaskReferences({
    enabled: targetedTaskForm,
    departmentId,
    executingDepartmentId: directRoutingAllowed ? executingDepartmentId : undefined,
    includeWorkspaceReferences: targetedTaskForm,
    preferredGoalId: existing?.goalId ?? (queryGoal || undefined),
    preservePreferredGoal: targetedEditTask,
    preservedAssigneeIds: existing?.assigneeIds,
  });
  const targetedFormStartedAtRef = useRef(
    typeof performance === "undefined" ? 0 : performance.now(),
  );
  const targetedFormReadyLoggedRef = useRef(false);
  const isEdit = Boolean(existing);
  const returnedForInternalSetup = existing?.routingStatus === "returned_internal";
  const guidedAssignment = Boolean(
    currentUser?.role === "department_supervisor" && (!isEdit || returnedForInternalSetup),
  );

  const approvalDecision = useGoalApprovalDecision();
  const resources = supervisorForm?.data;
  const departments = resources ? resources.departments.filter(department => department.isActive ||
    department.id === currentUser?.departmentId || resources.assignedDepartmentIds.has(department.id) ||
    approvalDecision.status === "allowed") : targetedReferences.departments.data ?? workspaceDepartments;
  const needsApprovalForDepartment = Boolean(resources && existing && resources.departments.some(department =>
    department.id === existing.departmentId && !department.isActive && department.id !== currentUser?.departmentId &&
    !resources.assignedDepartmentIds.has(department.id)));
  const goals = targetedReferences.goals.data ?? [];
  const preservedAssigneeIds = useMemo(
    () => existing?.assigneeIds ?? [],
    [existing],
  );
  const assignableUsers = useMemo(
    () => targetedReferences.assignees.data ?? [],
    [targetedReferences.assignees.data],
  );
  const unresolvedCurrentAssigneeIds = preservedAssigneeIds.filter(
    (id) => !assignableUsers.some((user) => user.id === id),
  );
  const departmentGoals = goals.filter((goal) =>
    goal.id === existing?.goalId || (
      goal.departmentId === departmentId &&
      goal.approvalStatus === "approved" &&
      !goal.deletedAt &&
      !goal.archivedAt &&
      goal.status !== "cancelled"
    )
  );
  const users = Array.from(
    new Map([
      ...(targetedReferences.assignees.data ?? []),
      ...(targetedReferences.targetDepartmentUsers.data ?? []),
      ...(currentUser ? [currentUser] : []),
    ].map((user) => [user.id, user])).values(),
  );
  const assignmentUsers = Array.from(
    new Map([...assignableUsers, ...users].map((user) => [user.id, user])).values(),
  );
  const hasTimerEligibleAssignee = assignmentUsers.some(
    (user) =>
      assigneeIds.includes(user.id) &&
      (user.role === "employee" || user.role === "department_supervisor") &&
      user.taskTimerEnabled,
  );
  const departmentEmployees = users.filter(
    (user) =>
      user.isActive &&
      user.role === "employee" &&
      user.departmentIds.includes(departmentId),
  );
  const targetSupervisors = users.filter(
    (user) =>
      user.isActive &&
      user.role === "department_supervisor" &&
      user.departmentIds.includes(executingDepartmentId ?? ""),
  );
  const targetedDepartmentsPending = targetedTaskForm &&
    targetedReferences.departments.status !== "loaded";
  const targetedAssigneesPending = targetedTaskForm &&
    !["loaded", "error"].includes(targetedReferences.assignees.status);
  const targetedBootstrapError = targetedTaskForm
    ? targetedReferences.departments.error ?? (
        targetedNewTask ? targetedReferences.assignees.error : null
      )
    : null;
  const targetDepartmentReferencesBlocking = Boolean(
    targetedTaskForm &&
      guidedAssignment &&
      executionMode === "supervisor" &&
      directRoutingAllowed &&
      executingDepartmentId &&
      targetedReferences.targetDepartmentUsers.status !== "loaded",
  );
  const departmentUnavailable = Boolean(supervisorForm && !supervisorForm.loading && !supervisorForm.error &&
    !departments.some(department => department.id === departmentId && (department.isActive || department.id === existing?.departmentId)));
  const selectedGoal = watch("goalId");
  const supervisorReferencesPending = Boolean(supervisorForm && (
    supervisorForm.loading || supervisorForm.error || (needsApprovalForDepartment &&
      (approvalDecision.status === "pending" || approvalDecision.status === "error")) || targetedReferences.assignees.status !== "loaded" ||
    targetedReferences.goals.status !== "loaded" ||
    (selectedGoal && selectedGoal !== existing?.goalId && !departmentGoals.some(goal => goal.id === selectedGoal))
  ));
  const targetedSubmitBlocked = Boolean(
    departmentUnavailable || supervisorReferencesPending ||
    targetedBootstrapError ||
      targetDepartmentReferencesBlocking ||
      targetedDepartmentsPending ||
      targetedAssigneesPending,
  );
  useEffect(() => {
    if (
      !targetedTaskForm ||
      targetedFormReadyLoggedRef.current ||
      targetedSubmitBlocked
    ) return;
    targetedFormReadyLoggedRef.current = true;
    console.info(targetedNewTask ? "[new-task-form]" : "[task-edit-form]", JSON.stringify({
      activeRoute: targetedNewTask ? "/tasks/new" : "/tasks/:id/edit",
      operation: "form-ready",
      durationMs: Math.max(
        0,
        Math.round(performance.now() - targetedFormStartedAtRef.current),
      ),
      success: true,
    }));
  }, [targetedNewTask, targetedSubmitBlocked, targetedTaskForm]);
  useEffect(() => {
    if (!guidedAssignment || !currentUser) return;
    const nextAssignees = executionMode === "self"
      ? [currentUser.id]
      : executionMode === "employee" && employeeAssigneeId
        ? [employeeAssigneeId]
        : [];
    setValue("assigneeIds", nextAssignees, { shouldDirty: true, shouldValidate: true });
  }, [currentUser, employeeAssigneeId, executionMode, guidedAssignment, setValue]);

  useEffect(() => {
    if (guidedAssignment) return;
    const availableIds = new Set([
      ...assignableUsers.map((user) => user.id),
      ...preservedAssigneeIds,
    ]);
    const next = assigneeIds.filter((id) => availableIds.has(id));
    if (next.length !== assigneeIds.length) {
      setValue("assigneeIds", next, { shouldDirty: true, shouldValidate: true });
    }
  }, [assignableUsers, assigneeIds, guidedAssignment, preservedAssigneeIds, setValue]);

  useEffect(() => {
    if (supervisorForm && (supervisorForm.loading || supervisorForm.error || targetedReferences.assignees.status !== "loaded")) return;
    if ((!settings.taskTimerEnabled || !hasTimerEligibleAssignee) && timerEnabled) {
      setValue("timerEnabled", false, { shouldDirty: true, shouldValidate: true });
    }
  }, [hasTimerEligibleAssignee, setValue, settings.taskTimerEnabled, supervisorForm, targetedReferences.assignees.status, timerEnabled]);

  if (taskId && !existing) return <MissingTask />;
  if (existing && !canEditExistingTask) {
    return <Card><CardContent className="py-16 text-center text-sm text-slate-500">ليس لديك صلاحية تعديل هذه المهمة.</CardContent></Card>;
  }

  async function submit(values: TaskFormValues) {
    if (targetedSubmitBlocked) {
      toast.error("انتظر اكتمال تحميل مراجع نموذج المهمة ثم أعد المحاولة.");
      return;
    }
    try {
      const payload = {
        title: values.title,
        notes: values.notes ?? "",
        day: getWeekDayFromDate(values.plannedDate),
        plannedDate: values.plannedDate,
        dueDate: values.dueDate,
        departmentId: values.departmentId,
        goalId: values.goalId || null,
        assigneeIds: values.assigneeIds,
        priority: values.priority,
        status: values.status,
        timerEnabled: Boolean(
          values.timerEnabled && settings.taskTimerEnabled && hasTimerEligibleAssignee,
        ),
        estimatedMinutes:
          values.timerEnabled && values.estimatedMinutes
            ? Number(values.estimatedMinutes)
            : null,
        parentTaskId: existing?.parentTaskId ?? null,
        requestingDepartmentId: existing?.requestingDepartmentId ?? values.departmentId,
        executingDepartmentId:
          guidedAssignment && values.executionMode === "supervisor"
            ? values.executingDepartmentId || values.departmentId
            : existing?.executingDepartmentId ?? values.departmentId,
        responsibleSupervisorId:
          guidedAssignment
            ? values.executionMode === "self"
              ? currentUser?.id ?? null
              : values.executionMode === "supervisor"
                ? values.responsibleSupervisorId || null
                : currentUser?.id ?? null
            : existing?.responsibleSupervisorId ?? null,
        executionMode: guidedAssignment ? values.executionMode : existing?.executionMode ?? "employee",
      };
      if (existing && returnedForInternalSetup) {
        await activateReturnedTask(existing.id, {
          title: values.title,
          notes: values.notes ?? "",
          plannedDate: values.plannedDate,
          dueDate: values.dueDate,
          priority: values.priority,
          goalId: values.goalId || null,
          assigneeIds: values.assigneeIds,
          executionMode: values.executionMode === "self" ? "self" : "employee",
          timerEnabled: payload.timerEnabled,
          estimatedMinutes: payload.estimatedMinutes,
        }, existing);
        toast.success("تم تجهيز المهمة للتنفيذ داخل القسم");
        router.push(`/tasks/${existing.id}`);
      } else if (existing) {
        await updateTask(existing.id, payload, existing);
        toast.success("تم تحديث المهمة بنجاح");
        router.push(`/tasks/${existing.id}`);
      } else if (guidedAssignment && values.executionMode === "supervisor") {
        const created = await submitCrossDepartmentTask({
          title: values.title,
          notes: values.notes ?? "",
          plannedDate: values.plannedDate,
          dueDate: values.dueDate,
          departmentId: values.departmentId,
          requestedExecutingDepartmentId: values.executingDepartmentId || "",
          responsibleSupervisorId: values.responsibleSupervisorId || null,
          goalId: values.goalId || null,
          priority: values.priority,
        });
        toast.success(
          directRoutingAllowed
            ? "تم توجيه المهمة مباشرة إلى القسم المنفذ"
            : "أُرسلت المهمة إلى الإدارة للتوجيه",
        );
        router.push(`/tasks/${created.id}`);
      } else {
        const created = await createTask(payload);
        toast.success("تمت إضافة المهمة إلى الخطة الأسبوعية");
        router.push(`/tasks/${created.id}`);
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر حفظ المهمة");
    }
  }

  function toggleAssignee(userId: string, checked: boolean) {
    const next = checked ? Array.from(new Set([...assigneeIds, userId])) : assigneeIds.filter((id) => id !== userId);
    setValue("assigneeIds", next, { shouldValidate: true, shouldDirty: true });
  }

  if (!supervisorForm && targetedTaskForm && (targetedDepartmentsPending || targetedAssigneesPending)) {
    return (
      <Card>
        <CardContent className="py-16 text-center text-sm text-slate-500">
          جارٍ تجهيز مراجع نموذج المهمة...
        </CardContent>
      </Card>
    );
  }

  if (!supervisorForm && targetedBootstrapError) {
    return (
      <Card>
        <CardContent className="space-y-4 py-16 text-center text-sm text-slate-500">
          <p>{targetedBootstrapError}</p>
          <Button
            type="button"
            onClick={() => {
              targetedReferences.departments.reload();
              targetedReferences.assignees.reload();
            }}
          >
            إعادة تحميل مراجع النموذج
          </Button>
        </CardContent>
      </Card>
    );
  }

  const formReferenceError = supervisorForm && (supervisorForm.error || targetedReferences.assignees.status === "error" ||
    (needsApprovalForDepartment && approvalDecision.status === "error"));
  const preparingForm = supervisorForm && (supervisorForm.loading || targetedDepartmentsPending || targetedAssigneesPending);
  return (
    <div>
      <Breadcrumb className="mb-4" homeHref="/dashboard" items={[{ label: "المهام", href: "/tasks" }, { label: isEdit ? "تعديل المهمة" : "إضافة مهمة" }]} />
      <PageHeader
        title={isEdit ? "تعديل المهمة" : "إضافة مهمة جديدة"}
        description={returnedForInternalSetup
          ? "أعادت الإدارة المهمة إلى قسمك. راجع السبب ثم حدد منفذها داخل القسم."
          : "يمكن تنفيذ المهمة داخل القسم، وتُوجّه المشاركات الخارجية حسب سياسة النظام وصلاحية المشرف."}
        icon={isEdit ? Edit3 : Plus}
        actions={<Button variant="outline" leadingIcon={<ArrowRight className="h-4 w-4" />} onClick={() => router.back()}>رجوع</Button>}
      />

      <form onSubmit={handleSubmit(submit)} noValidate>
        <div className="grid gap-5 xl:grid-cols-[1fr_360px]">
          <Card>
            <CardHeader><CardTitle>بيانات المهمة</CardTitle></CardHeader>
            <CardContent className="grid gap-5 md:grid-cols-2">
              <FormField className="md:col-span-2" label="اسم المهمة" required error={errors.title?.message}>
                <Input {...register("title")} invalid={Boolean(errors.title)} placeholder="مثال: مراجعة أداء الحملات الإعلانية" />
              </FormField>
              {formReferenceError ? (
                <div className="md:col-span-2">
                  <Button type="button" onClick={() => {
                    if (supervisorForm.error) supervisorForm.retry();
                    if (needsApprovalForDepartment && approvalDecision.status === "error") approvalDecision.retry?.();
                    if (targetedReferences.assignees.status === "error") targetedReferences.assignees.reload();
                  }}>إعادة تحميل مراجع النموذج</Button>
                </div>
              ) : preparingForm ? (
                <p role="status" className="md:col-span-2 text-sm text-slate-500">جارٍ تجهيز مراجع نموذج المهمة...</p>
              ) : <>
              <FormField className="md:col-span-2" label="وصف أو ملاحظة" error={errors.notes?.message} hint="اختياري، استخدم جملة قصيرة توضّح المطلوب.">
                <Textarea {...register("notes")} invalid={Boolean(errors.notes)} placeholder="تفاصيل موجزة تساعد المسؤول على التنفيذ..." />
              </FormField>
              <FormField label="تاريخ المهمة" required error={errors.plannedDate?.message}>
                <Input {...register("plannedDate")} invalid={Boolean(errors.plannedDate)} type="date" dir="ltr" />
              </FormField>
              <FormField label="تاريخ الاستحقاق" required error={errors.dueDate?.message}>
                <Input {...register("dueDate")} invalid={Boolean(errors.dueDate)} type="date" dir="ltr" />
              </FormField>
              <FormField label="القسم" required error={errors.departmentId?.message}>
                <Select {...register("departmentId")} invalid={Boolean(errors.departmentId) || departmentUnavailable} disabled={currentUser?.role === "department_supervisor"}>
                  {departments.filter((department) => department.isActive || department.id === existing?.departmentId).map((department) => <option key={department.id} value={department.id}>{department.name}</option>)}
                </Select>
                {departmentUnavailable ? <p className="text-xs text-slate-500">القسم غير متاح لهذه المهمة.</p> : null}
                {currentUser?.role === "department_supervisor" ? <input type="hidden" {...register("departmentId")} /> : null}
              </FormField>
              <FormField label="الهدف المرتبط" hint="اختياري — يمكن إنشاء مهمة مستقلة.">
                <Select {...register("goalId")} disabled={targetedReferences.goals.status === "loading"}>
                  <option value="">
                    {targetedReferences.goals.status === "loading"
                      ? "جارٍ تحميل الأهداف..."
                      : "مهمة مستقلة"}
                  </option>
                  {existing?.goalId && !departmentGoals.some((goal) => goal.id === existing.goalId) ? (
                    <option value={existing.goalId}>الهدف الحالي — التفاصيل غير متاحة</option>
                  ) : null}
                  {departmentGoals.map((goal) => <option key={goal.id} value={goal.id}>{goal.title}</option>)}
                </Select>
                {targetedReferences.goals.status === "error" ? (
                  <div className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                    <span>تعذر تحميل الأهداف الاختيارية. يمكنك إنشاء مهمة مستقلة.</span>
                    <Button type="button" size="sm" variant="outline" onClick={targetedReferences.goals.reload}>إعادة المحاولة</Button>
                  </div>
                ) : null}
              </FormField>
              <FormField label="الأولوية" required error={errors.priority?.message}>
                <Select {...register("priority")} invalid={Boolean(errors.priority)}>{(Object.keys(TASK_PRIORITY_LABELS) as TaskPriority[]).map((priority) => <option key={priority} value={priority}>{TASK_PRIORITY_LABELS[priority]}</option>)}</Select>
              </FormField>
              <FormField label="الحالة" required error={errors.status?.message}>
                <Select {...register("status")} invalid={Boolean(errors.status)}>{(Object.keys(TASK_STATUS_LABELS) as TaskStatus[]).filter((status) => status !== "overdue" && status !== "not_completed").map((status) => <option key={status} value={status}>{TASK_STATUS_LABELS[status]}</option>)}</Select>
              </FormField>
              {returnedForInternalSetup && existing?.routingNote ? (
                <div className="md:col-span-2 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm leading-7 text-amber-900">
                  <strong>سبب إعادة الإدارة:</strong> {existing.routingNote}
                </div>
              ) : null}
              {guidedAssignment ? (
                <div className="md:col-span-2 rounded-2xl border border-blue-100 bg-blue-50/35 p-4">
                  <FormField label="طريقة التنفيذ" required hint="حدد من سيتحمل تنفيذ المهمة؛ عند اختيار مشرف آخر يستطيع توزيعها على فريقه.">
                    <Select {...register("executionMode")}>
                      <option value="self">سأنفذها بنفسي</option>
                      <option value="employee">إسناد لموظف في فريقي</option>
                      {!returnedForInternalSetup ? <option value="supervisor">طلب مشاركة قسم آخر</option> : null}
                    </Select>
                  </FormField>
                  {executionMode === "employee" ? (
                    <FormField className="mt-4" label="الموظف المنفذ" required error={errors.employeeAssigneeId?.message}>
                      <Select {...register("employeeAssigneeId")} invalid={Boolean(errors.employeeAssigneeId)}>
                        <option value="">اختر الموظف</option>
                        {departmentEmployees.map((user) => <option key={user.id} value={user.id}>{user.fullName} — {user.jobTitle ?? "موظف"}</option>)}
                      </Select>
                    </FormField>
                  ) : null}
                  {executionMode === "supervisor" ? (
                    <div className="mt-4 grid gap-4 sm:grid-cols-2">
                      <FormField label="القسم المنفذ" required error={errors.executingDepartmentId?.message}>
                        <Select {...register("executingDepartmentId")} invalid={Boolean(errors.executingDepartmentId)}>
                          <option value="">اختر القسم</option>
                          {departments.filter((department) => department.isActive && department.id !== departmentId).map((department) => <option key={department.id} value={department.id}>{department.name}</option>)}
                        </Select>
                      </FormField>
                      {directRoutingAllowed && targetSupervisors.length > 1 ? (
                        <FormField label="المشرف المستلم" required error={errors.responsibleSupervisorId?.message}>
                          <Select {...register("responsibleSupervisorId")}>
                            <option value="">اختر المشرف</option>
                            {targetSupervisors.map((supervisor) => (
                              <option key={supervisor.id} value={supervisor.id}>{supervisor.fullName}</option>
                            ))}
                          </Select>
                        </FormField>
                      ) : (
                        <div className={`rounded-xl border p-3 text-xs leading-6 ${directRoutingAllowed ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-amber-200 bg-amber-50 text-amber-800"}`}>
                          {targetedTaskForm && directRoutingAllowed && targetedReferences.targetDepartmentUsers.status === "loading"
                            ? "جارٍ تحميل مشرفي القسم المنفذ..."
                            : targetedTaskForm && directRoutingAllowed && targetedReferences.targetDepartmentUsers.status === "error"
                              ? "تعذر تحميل مشرفي القسم المنفذ. أعد المحاولة قبل الحفظ."
                          : directRoutingAllowed
                            ? targetSupervisors.length === 1
                              ? `ستصل المهمة مباشرة إلى ${targetSupervisors[0]?.fullName} وفق سياسة النظام.`
                              : "لا يوجد مشرف فعال في القسم المختار."
                            : "بعد الحفظ ستصل المهمة إلى الإدارة لتحديد جهة التنفيذ والمشرف المستلم."}
                          {targetedTaskForm && directRoutingAllowed && targetedReferences.targetDepartmentUsers.status === "error" ? (
                            <Button className="mt-2" type="button" size="sm" variant="outline" onClick={targetedReferences.targetDepartmentUsers.reload}>
                              إعادة تحميل المشرفين
                            </Button>
                          ) : null}
                        </div>
                      )}
                    </div>
                  ) : null}
                </div>
              ) : null}
              {settings.taskTimerEnabled && (hasTimerEligibleAssignee || Boolean(existing?.timerEnabled)) ? (
                <div className="md:col-span-2 rounded-2xl border border-blue-100 bg-blue-50/40 p-4">
                  <Checkbox
                    {...register("timerEnabled")}
                    label="تفعيل مؤقت العمل لهذه المهمة"
                    description="عند التفعيل يبدأ تسجيل الوقت تلقائيًا مع بدء المنفذ للمهمة، ويتوقف عند التعليق أو الإكمال."
                  />
                  {timerEnabled ? (
                    <FormField
                      className="mt-4"
                      label="المدة المتوقعة للتنفيذ بالدقائق"
                      error={errors.estimatedMinutes?.message}
                      hint="اختيارية. تساعد المنفذ على مقارنة الوقت الفعلي بالمدة المخططة."
                    >
                      <Input
                        {...register("estimatedMinutes")}
                        invalid={Boolean(errors.estimatedMinutes)}
                        min={1}
                        max={10080}
                        placeholder="مثال: 90"
                        type="number"
                      />
                    </FormField>
                  ) : null}
                </div>
              ) : settings.taskTimerEnabled ? (
                <div className="md:col-span-2 rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs leading-6 text-slate-500">
                  يظهر خيار المؤقت بعد إسناد المهمة إلى موظف أو مشرف مفعّل له المؤقت من إدارة المستخدمين.
                </div>
              ) : null}
              {!guidedAssignment ? <FormField
                className="md:col-span-2"
                label="المسؤولون عن المهمة"
                required
                error={errors.assigneeIds?.message}
                hint={currentUser?.role === "department_supervisor"
                  ? settings.supervisorAssigneeVisibility === "all_active_users"
                    ? "يعرض النظام جميع الموظفين والمشرفين النشطين حسب إعداد مدير النظام."
                    : "يعرض النظام الموظفين والمشرفين المنتمين إلى قسم المهمة فقط."
                  : "مدير النظام يستطيع الإسناد إلى أي موظف أو مشرف نشط."}
              >
                {targetedReferences.assignees.status === "error" ? (
                  <div className="mb-2 flex items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                    <span>تعذر تحميل قائمة الإسناد. بقي المسؤولون الحاليون محفوظين، ويمكنك إعادة المحاولة.</span>
                    <Button type="button" size="sm" variant="outline" onClick={targetedReferences.assignees.reload}>
                      إعادة المحاولة
                    </Button>
                  </div>
                ) : null}
                <div className="grid max-h-72 gap-2 overflow-y-auto rounded-xl border border-slate-200 p-3 sm:grid-cols-2">
                  {assignableUsers.map((user) => {
                    const belongsToTaskDepartment = user.departmentIds.includes(departmentId);
                    return (
                    <Checkbox
                      key={user.id}
                      checked={assigneeIds.includes(user.id)}
                      onChange={(event) => toggleAssignee(user.id, event.target.checked)}
                      label={user.fullName}
                      description={
                        !user.isActive
                          ? "حساب معطل مرتبط بالمهمة — أزله قبل الحفظ"
                          : `${user.jobTitle ?? (user.role === "employee" ? "موظف" : "مشرف قسم")}${belongsToTaskDepartment ? " · ضمن قسم المهمة" : " · متاح من قسم آخر"}`
                      }
                      className={!user.isActive ? "border border-red-100 bg-red-50/60 p-2" : "p-2"}
                    />
                    );
                  })}
                  {unresolvedCurrentAssigneeIds.map((userId, index) => (
                    <Checkbox
                      key={userId}
                      checked={assigneeIds.includes(userId)}
                      onChange={(event) => toggleAssignee(userId, event.target.checked)}
                      label={`مسؤول حالي ${index + 1}`}
                      description="تعذر تحميل بيانات الحساب؛ يبقى الإسناد محفوظًا ما لم تزله."
                      className="border border-amber-100 bg-amber-50/60 p-2"
                    />
                  ))}
                  {assignableUsers.length === 0 && unresolvedCurrentAssigneeIds.length === 0 ? <p className="col-span-2 py-4 text-center text-xs text-slate-400">لا يوجد موظفون أو مشرفون نشطون ضمن نطاق الإسناد الحالي.</p> : null}
                </div>
              </FormField> : null}
              </>}
            </CardContent>
          </Card>

          <div className="space-y-5">
            <Card>
              <CardHeader><CardTitle>الموعد الأسبوعي</CardTitle></CardHeader>
              <CardContent>
                <div className="rounded-xl bg-[#EAF3FF] p-5 text-center"><CalendarDays className="mx-auto h-6 w-6 text-[#2F80ED]" /><p className="mt-3 text-lg font-black text-[#123F5D]">{plannedDate ? WEEK_DAY_LABELS[getWeekDayFromDate(plannedDate)] : "—"}</p><p className="mt-1 text-xs text-[#2F80ED]">{plannedDate ? formatArabicDate(plannedDate, "d MMMM yyyy") : "حدد التاريخ"}</p></div>
                <p className="mt-4 text-xs leading-6 text-slate-500">تظهر المهمة تلقائيًا في عمود يومها ضمن صفحة المهام الأسبوعية.</p>
              </CardContent>
            </Card>
            <Card><CardContent className="p-5"><div className="flex items-start gap-3"><Clock3 className="mt-0.5 h-5 w-5 text-[#D99A1E]" /><div><p className="text-sm font-black text-[#123F5D]">حساب التأخير تلقائي</p><p className="mt-1 text-xs leading-5 text-slate-500">بعد تجاوز الاستحقاق تتحول المهمة إلى متأخرة، ويُحفظ عدد أيام التأخير حتى بعد إكمالها.</p></div></div></CardContent></Card>
          </div>
        </div>
        <div className="mt-5 flex justify-end gap-2"><Button variant="outline" onClick={() => router.back()}>إلغاء</Button><Button type="submit" disabled={targetedSubmitBlocked} loading={isSubmitting} loadingText="جارٍ الحفظ..." leadingIcon={<Save className="h-4 w-4" />}>{returnedForInternalSetup ? "تجهيز للتنفيذ" : executionMode === "supervisor" && !isEdit ? directRoutingAllowed ? "توجيه مباشر" : "إرسال للإدارة" : isEdit ? "حفظ التعديلات" : "إضافة المهمة"}</Button></div>
      </form>
    </div>
  );
}

export function TaskDetailsPage({ taskId }: { taskId: string }) {
  const router = useRouter();
  const {
    currentUser,
    departments,
    users,
    taskActivityEvents,
    loadTaskActivityEvents,
  } = useData();
  const detail = useTargetedTaskDetail(taskId);
  const detailActions = useTaskDetailActions();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [activityLoadResult, setActivityLoadResult] = useState<{
    key: string;
    status: Exclude<TaskActivityLoadState, "loading">;
  } | null>(null);
  const [activityReloadKey, setActivityReloadKey] = useState(0);
  const activityRequestKey = `${taskId}:${activityReloadKey}`;
  const activityLoadState: TaskActivityLoadState =
    activityLoadResult?.key === activityRequestKey
      ? activityLoadResult.status
      : "loading";
  const activityLoaderRef = useRef(loadTaskActivityEvents);
  const firstViewAttemptRef = useRef<string | null>(null);
  const task = detail.task;
  const parentTask = detail.parent.data;
  const childTasks = detail.children.data?.items ?? [];
  const overview = detail.execution.data;
  const execution = overview && "timeEntries" in overview ? overview : {
    summary: overview?.summary,
    timeEntries: [],
    timePauses: [],
  };
  const canRecordFirstView = Boolean(
    task &&
      isTaskExecutor(currentUser) &&
      task.approvalStatus === "approved" &&
      task.assigneeIds.includes(currentUser.id),
  );
  const taskEvents = taskActivityEvents
    .filter((event) => event.taskId === taskId)
    .sort((a, b) => a.occurredAt.localeCompare(b.occurredAt));
  const hasRecordedFirstView = Boolean(
    currentUser &&
      taskEvents.some(
        (event) =>
          event.eventType === "first_viewed" &&
          event.actorId === currentUser.id,
      ),
  );

  useEffect(() => {
    activityLoaderRef.current = loadTaskActivityEvents;
  }, [loadTaskActivityEvents]);

  useEffect(() => {
    if (!task) return;
    let active = true;
    const requestKey = activityRequestKey;
    void Promise.resolve(activityLoaderRef.current(taskId))
      .then(() => {
        if (active) setActivityLoadResult({ key: requestKey, status: "loaded" });
      })
      .catch(() => {
        if (active) setActivityLoadResult({ key: requestKey, status: "error" });
      });
    return () => {
      active = false;
    };
  }, [activityRequestKey, task, taskId]);

  useEffect(() => {
    if (
      !currentUser ||
      activityLoadState !== "loaded" ||
      !canRecordFirstView ||
      hasRecordedFirstView
    ) return;
    const attemptKey = `${taskId}:${currentUser.id}`;
    if (firstViewAttemptRef.current === attemptKey) return;
    firstViewAttemptRef.current = attemptKey;
    const targetedTask = task;
    if (!targetedTask) return;

    void Promise.resolve(detailActions.recordTaskFirstView(targetedTask)).catch(() => {
      firstViewAttemptRef.current = null;
    });
  }, [
    activityLoadState,
    canRecordFirstView,
    currentUser,
    hasRecordedFirstView,
    detailActions,
    task,
    taskId,
  ]);

  if (detail.core.status === "loading" || detail.core.status === "idle") {
    return <TaskDetailSkeleton />;
  }
  if (detail.core.status === "error" || !task) return <MissingTask />;
  const department = departments.find((item) => item.id === task.departmentId);
  const goal = detail.goal.data;
  const assignees = task.assigneeIds.map((id) => users.find((user) => user.id === id)).filter(Boolean);
  const creator = users.find((user) => user.id === task.createdBy);
  const editable = task.approvalStatus === "approved" && canEditTask(currentUser, task);
  const deletable = canDeletePendingTask(currentUser, task);
  const canSetupReturnedTask = canActivateReturnedTask(currentUser, task);
  const isAssignedExecutor = isTaskExecutor(currentUser) && task.assigneeIds.includes(currentUser.id);
  const awaitingRouting = ["pending_management", "returned_internal"].includes(task.routingStatus);
  const canExecuteDirectly = task.approvalStatus === "approved" && !awaitingRouting && isAssignedExecutor && task.detailTaskCount === 0;
  const canViewExecutionSummary = Boolean(
    editable ||
      currentUser?.role === "super_admin" ||
      currentUser?.role === "management" ||
      (currentUser?.role === "department_supervisor" &&
        currentUser.departmentId === task.requestingDepartmentId),
  );
  const executorHomeHref = currentUser?.role === "department_supervisor" ? "/department" : "/employee";
  const taskReports = detail.reports.data ?? [];
  const approvalEvents = detail.approval.data ?? [];
  const awaitingApproval = task.approvalStatus !== "approved";
  const routingEvents = detail.routing.data ?? [];
  const executionLoadState: TaskActivityLoadState =
    detail.execution.status === "error" || activityLoadState === "error"
      ? "error"
      : detail.execution.status !== "loaded" || activityLoadState === "loading"
        ? "loading"
        : "loaded";
  const canEditReturnedSubmission = Boolean(
    currentUser?.role === "employee" &&
      task.createdBy === currentUser.id &&
      task.approvalStatus === "changes_requested",
  );

  async function changeStatus(status: TaskStatus) {
    if (!task) return;
    try {
      await detailActions.setTaskStatus(task, status);
      detail.core.reload();
      detail.execution.reload();
      setActivityReloadKey((value) => value + 1);
      toast.success(`تم تحديث الحالة إلى ${TASK_STATUS_LABELS[status]}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر تحديث الحالة");
    }
  }

  return (
    <div>
      <Breadcrumb className="mb-4" homeHref={isAssignedExecutor ? executorHomeHref : "/dashboard"} items={[{ label: isAssignedExecutor ? "مهامي" : "المهام", href: isAssignedExecutor ? "/my-tasks" : "/tasks" }, { label: task.title }]} />
      <PageHeader
        eyebrow={`${department?.name ?? ""} • ${WEEK_DAY_LABELS[task.day]}`}
        title={task.title}
        description={task.notes || "لا توجد ملاحظات إضافية لهذه المهمة."}
        icon={ListChecks}
        actions={<><TaskReminderButton task={task} />{canSetupReturnedTask ? <Link className="focus-ring inline-flex h-10 items-center gap-2 rounded-xl bg-[#D99A1E] px-4 text-xs font-bold text-white" href={`/tasks/${task.id}/edit`}><Edit3 className="h-4 w-4" /> تجهيز داخل القسم</Link> : task.routingStatus === "pending_management" && (currentUser?.role === "super_admin" || currentUser?.role === "management") ? <Link className="focus-ring inline-flex h-10 items-center gap-2 rounded-xl bg-[#123F5D] px-4 text-xs font-bold text-white" href="/task-routing"><Route className="h-4 w-4" /> مراجعة التوجيه</Link> : editable ? <><Link className="focus-ring inline-flex h-10 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-xs font-bold text-[#2F80ED]" href={`/tasks/${task.id}/edit`}><Edit3 className="h-4 w-4" /> تعديل</Link><Button variant="outline" leadingIcon={<Archive className="h-4 w-4" />} onClick={async () => { try { await detailActions.archiveTask(task); toast.success("تمت الأرشفة"); router.push("/archive"); } catch (error) { toast.error(error instanceof Error ? error.message : "تعذرت الأرشفة"); } }}>أرشفة</Button></> : deletable ? <><Button variant="danger" leadingIcon={<Trash2 className="h-4 w-4" />} onClick={() => setConfirmDelete(true)}>حذف المهمة</Button>{task.approvalStatus === "pending" ? <Link className="focus-ring inline-flex h-10 items-center gap-2 rounded-xl bg-[#123F5D] px-4 text-xs font-bold text-white" href={`/task-approvals?taskId=${encodeURIComponent(task.id)}`}>مراجعة الطلب</Link> : null}</> : canEditReturnedSubmission ? <Link className="focus-ring inline-flex h-10 items-center gap-2 rounded-xl bg-[#2F80ED] px-4 text-xs font-bold text-white" href={`/tasks/${task.id}/edit`}><Edit3 className="h-4 w-4" /> تعديل وإعادة إرسال</Link> : awaitingApproval && (currentUser?.role === "department_supervisor" || currentUser?.role === "super_admin") ? <Link className="focus-ring inline-flex h-10 items-center gap-2 rounded-xl bg-[#123F5D] px-4 text-xs font-bold text-white" href="/task-approvals">مراجعة الطلب</Link> : awaitingApproval ? <TaskApprovalBadge status={task.approvalStatus} /> : <Badge variant={task.routingStatus === "routed_external" ? "purple" : isAssignedExecutor ? "blue" : "outline"}>{task.routingStatus === "routed_external" ? "مهمة مشتركة موجهة" : isAssignedExecutor ? "مهمة مسندة لك" : "عرض فقط"}</Badge>}</>}
      />

      {awaitingApproval ? (
        <Card className="mb-5 border-amber-200 bg-amber-50/30">
          <CardHeader className="flex-row items-center justify-between"><div><CardTitle>حالة اعتماد المهمة</CardTitle><p className="mt-1 text-xs text-slate-500">لا تدخل المهمة في التنفيذ أو التقارير قبل اعتماد المشرف.</p></div><TaskApprovalBadge status={task.approvalStatus} /></CardHeader>
          <CardContent>
            {task.approvalNote ? <p className="rounded-xl bg-white p-4 text-sm leading-7 text-amber-900"><strong>ملاحظة المشرف:</strong> {task.approvalNote}</p> : null}
            <div className="mt-4 space-y-3">
              <TaskDetailSectionNotice
                status={detail.approval.status}
                label="سجل الاعتماد"
                onRetry={detail.approval.reload}
              />
              {approvalEvents.map((event) => {
                const actor = users.find((user) => user.id === event.actorId);
                return <div key={event.id} className="border-r-2 border-amber-200 pr-3"><p className="text-xs font-black text-[#123F5D]">{TASK_APPROVAL_EVENT_LABELS[event.eventType]}</p><p className="mt-1 text-[10px] text-slate-400">{actor?.fullName ?? "النظام"} • {formatArabicDate(event.createdAt, "d MMM yyyy، HH:mm")}</p>{event.note ? <p className="mt-1 text-xs text-slate-600">{event.note}</p> : null}</div>;
              })}
            </div>
          </CardContent>
        </Card>
      ) : null}

      {task.routingStatus !== "not_required" ? (
        <Card className={`mb-5 ${task.routingStatus === "returned_internal" ? "border-amber-200 bg-amber-50/30" : task.routingStatus === "pending_management" ? "border-blue-200 bg-blue-50/30" : "border-violet-200 bg-violet-50/30"}`}>
          <CardHeader className="flex-row items-center justify-between">
            <div><CardTitle>مسار توجيه المهمة</CardTitle><p className="mt-1 text-xs text-slate-500">{task.routingStatus === "pending_management" ? "المهمة بانتظار قرار الإدارة قبل بدء التنفيذ." : task.routingStatus === "routed_external" ? "المهمة مشتركة بين القسم المنشئ والقسم المنفذ." : "أعيدت المهمة إلى القسم المنشئ مع توضيح السبب."}</p></div>
            <Badge variant={task.routingStatus === "returned_internal" ? "amber" : task.routingStatus === "routed_external" ? "purple" : "blue"} dot>{TASK_ROUTING_STATUS_LABELS[task.routingStatus]}</Badge>
          </CardHeader>
          <CardContent>
            {task.routingNote ? <p className="mb-4 rounded-xl bg-white p-4 text-sm leading-7 text-amber-900"><strong>سبب/ملاحظة الإدارة:</strong> {task.routingNote}</p> : null}
            <div className="space-y-3">
              <TaskDetailSectionNotice
                status={detail.routing.status}
                label="سجل التوجيه"
                onRetry={detail.routing.reload}
              />
              {routingEvents.map((event) => {
                const actor = users.find((user) => user.id === event.actorId);
                const requested = departments.find((item) => item.id === event.requestedDepartmentId);
                const decided = departments.find((item) => item.id === event.decidedDepartmentId);
                return <div key={event.id} className="border-r-2 border-violet-200 pr-3"><p className="text-xs font-black text-[#123F5D]">{TASK_ROUTING_EVENT_LABELS[event.eventType]}</p><p className="mt-1 text-[10px] text-slate-400">{actor?.fullName ?? "النظام"} • {formatArabicDate(event.createdAt, "d MMM yyyy، HH:mm")}</p><p className="mt-1 text-xs text-slate-600">المطلوب: {requested?.name ?? "—"}{decided ? ` • القرار: ${decided.name}` : ""}</p>{event.note ? <p className="mt-1 text-xs text-amber-700">{event.note}</p> : null}</div>;
              })}
            </div>
          </CardContent>
        </Card>
      ) : null}

      {parentTask ? (
        <Link href={`/tasks/${parentTask.id}`} className="mb-5 flex items-center gap-3 rounded-xl border border-blue-100 bg-blue-50/40 p-4 text-xs font-bold text-[#1B64B8]">
          <GitBranch className="h-4 w-4" />
          <span>هذه مهمة تفصيلية ضمن: {parentTask.title}</span>
          <ArrowLeft className="mr-auto h-4 w-4" />
        </Link>
      ) : task.parentTaskId ? (
        <TaskDetailSectionNotice
          className="mb-5"
          status={detail.parent.status}
          label="المهمة الرئيسية"
          onRetry={detail.parent.reload}
        />
      ) : null}

      <div className="grid gap-5 xl:grid-cols-[1fr_360px]">
        <div className="space-y-5">
          {!awaitingApproval && !awaitingRouting ? <Card>
            <CardHeader className="flex-row items-center justify-between"><div><CardTitle>حالة المهمة</CardTitle><p className="mt-1 text-xs text-slate-500">لا تحتاج المهمة إلى اعتماد بعد الإنجاز.</p></div><StatusBadge status={TASK_STATUS_LABELS[task.status]} /></CardHeader>
            <CardContent>
              {canExecuteDirectly && detail.execution.status !== "loaded" ? (
                <TaskDetailSectionNotice status={detail.execution.status} label="حالة المؤقت" onRetry={detail.execution.reload} />
              ) : canExecuteDirectly ? (
                <EmployeeTaskStatusActions
                  task={task}
                  targetedExecution={execution}
                  targetedActions={detailActions}
                  onChanged={() => {
                    detail.core.reload();
                    detail.execution.reload();
                    setActivityReloadKey((value) => value + 1);
                  }}
                />
              ) : isAssignedExecutor && task.detailTaskCount > 0 ? (
                <div className="rounded-xl border border-blue-100 bg-blue-50/40 p-4 text-xs leading-6 text-[#1B64B8]">
                  حالة هذه المهمة الرئيسية تُحدّث تلقائيًا من إنجاز مهام الفريق التفصيلية ({task.completedDetailTaskCount} من {task.detailTaskCount}).
                </div>
              ) : editable ? (
                <div className="grid gap-2 sm:grid-cols-3">
                  {(Object.keys(TASK_STATUS_LABELS) as TaskStatus[]).filter((status) => status !== "overdue" && status !== "not_completed").map((status) => (
                    <button key={status} className={`focus-ring rounded-xl border px-3 py-3 text-xs font-bold transition ${task.status === status ? "border-[#2F80ED] bg-[#EAF3FF] text-[#1B64B8]" : "border-slate-200 text-slate-500 hover:bg-slate-50"}`} disabled={detail.execution.status !== "loaded"} onClick={() => void changeStatus(status)} type="button">{TASK_STATUS_LABELS[status]}</button>
                  ))}
                </div>
              ) : <p className="text-sm text-slate-500">يمكنك عرض الحالة فقط وفق صلاحية حسابك.</p>}
              {["completed", "not_completed"].includes(task.status) && editable ? <Button className="mt-4" disabled={detail.execution.status !== "loaded"} variant="warning" leadingIcon={<RotateCcw className="h-4 w-4" />} onClick={async () => { try { await detailActions.toggleTaskCompletion(task); detail.core.reload(); detail.execution.reload(); setActivityReloadKey((value) => value + 1); toast.success("أعيدت المهمة إلى قيد التنفيذ وبقي سجل الإغلاق محفوظًا"); } catch (error) { toast.error(error instanceof Error ? error.message : "تعذر تحديث المهمة"); } }}>إعادة إلى قيد التنفيذ</Button> : null}
            </CardContent>
          </Card> : null}

          {canExecuteDirectly ? (
            detail.execution.status === "loaded" ? (
              <TaskTimerPanel task={task} targetedExecution={execution} />
            ) : (
              <TaskDetailSectionNotice
                status={detail.execution.status}
                label="بيانات المؤقت"
                onRetry={detail.execution.reload}
              />
            )
          ) : null}
          {!awaitingApproval && !awaitingRouting && canViewExecutionSummary ? (
            detail.execution.status === "error" && !canExecuteDirectly ? (
              <TaskDetailSectionNotice status="error" label="بيانات المؤقت" onRetry={detail.execution.reload} />
            ) : <TaskExecutionSummary
              task={task}
              events={taskEvents}
              loadState={executionLoadState}
              summary={overview?.summary}
              timeEntries={execution.timeEntries}
              timePauses={execution.timePauses}
            />
          ) : null}
          {!awaitingApproval && !awaitingRouting && task.parentTaskId === null ? (
            detail.children.status === "loaded" ? (
              <TaskDelegationPanel
                task={task}
                detailTasks={childTasks}
                createDetailTask={detailActions.createDetailTask}
                onCreated={() => {
                  detail.core.reload();
                  detail.children.reload();
                }}
              />
            ) : (
              <TaskDetailSectionNotice
                status={detail.children.status}
                label="المهام التفصيلية"
                onRetry={detail.children.reload}
              />
            )
          ) : null}
          {!awaitingApproval && !awaitingRouting ? (
            <TaskActivityTimeline
              task={task}
              events={taskEvents}
              loadState={activityLoadState}
              onRetry={() => setActivityReloadKey((value) => value + 1)}
            />
          ) : null}
          {!awaitingApproval && !awaitingRouting ? (
            <TaskConversation
              task={task}
              childTasks={childTasks}
              messages={detail.conversation.data?.messages ?? []}
              threadReads={detail.conversation.data?.threadReads ?? []}
              loadState={detail.conversation.status}
              onMessageCreated={() => detail.conversation.reload()}
              onRetry={detail.conversation.reload}
            />
          ) : null}

          {detail.reports.status === "error" ? (
            <TaskDetailSectionNotice
              status="error"
              label="أسباب عدم الإنجاز"
              onRetry={detail.reports.reload}
            />
          ) : null}

          {detail.reports.status === "loading" || detail.reports.status === "idle" ? (
            <TaskDetailSectionNotice
              status={detail.reports.status}
              label="أسباب عدم الإنجاز"
              onRetry={detail.reports.reload}
            />
          ) : taskReports.length ? (
            <Card className={task.status === "not_completed" ? "border-red-200 bg-red-50/30" : ""}>
              <CardHeader className="flex-row items-center justify-between">
                <div><CardTitle>أسباب عدم الإنجاز</CardTitle><p className="mt-1 text-xs text-slate-500">سجل محفوظ حتى عند إعادة فتح المهمة.</p></div>
                <Badge variant={task.status === "not_completed" ? "red" : "outline"}>{taskReports.length} سجل</Badge>
              </CardHeader>
              <CardContent className="space-y-3">
                {taskReports.map((report) => {
                  const reporter = users.find((user) => user.id === report.profileId);
                  return (
                    <div key={report.id} className="rounded-xl border border-red-100 bg-white p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-xs font-black text-[#123F5D]">{reporter?.fullName ?? "موظف"}</p>
                        <Badge variant={report.resolvedAt ? "outline" : "red"}>{report.resolvedAt ? "أعيد فتحها" : "إغلاق حالي"}</Badge>
                      </div>
                      <p className="mt-3 whitespace-pre-wrap text-sm leading-7 text-slate-600">{report.reason}</p>
                      <p className="mt-2 text-[10px] text-slate-400">سُجل في {formatArabicDate(report.createdAt, "d MMMM yyyy، HH:mm")}</p>
                    </div>
                  );
                })}
              </CardContent>
            </Card>
          ) : null}

          <Card>
            <CardHeader><CardTitle>المسؤولون</CardTitle></CardHeader>
            <CardContent className="grid gap-3 sm:grid-cols-2">
              {assignees.map((user) => user ? <div key={user.id} className="flex items-center gap-3 rounded-xl border border-slate-100 p-3"><span className="grid h-10 w-10 place-items-center rounded-lg bg-[#EAF3FF] text-xs font-black text-[#2F80ED]">{user.fullName.slice(0, 1)}</span><div><p className="text-xs font-black text-[#123F5D]">{user.fullName}</p><p className="mt-1 text-[10px] text-slate-400">{user.jobTitle ?? "مسؤول بالقسم"}</p></div></div> : null)}
            </CardContent>
          </Card>

          {goal ? <Card><CardHeader><CardTitle>الهدف المرتبط</CardTitle></CardHeader><CardContent><Link className="flex items-center gap-3 rounded-xl border border-slate-100 p-4 transition hover:border-blue-200" href={`/goals/${goal.id}`}><span className="grid h-10 w-10 place-items-center rounded-lg bg-[#EAF3FF] text-[#2F80ED]"><GoalIcon className="h-5 w-5" /></span><div className="min-w-0 flex-1"><p className="truncate text-sm font-black text-[#123F5D]">{goal.title}</p><p className="mt-1 text-xs text-slate-400">تقدم الهدف {goal.progress}٪ • {goal.completedTaskCount} من {goal.taskCount} مهام</p></div><ArrowLeft className="h-4 w-4 text-slate-400" /></Link></CardContent></Card> : task.goalId ? <TaskDetailSectionNotice status={detail.goal.status} label="الهدف المرتبط" onRetry={detail.goal.reload} /> : null}
        </div>

        <div className="space-y-5">
          <Card>
            <CardHeader><CardTitle>تفاصيل الموعد</CardTitle></CardHeader>
            <CardContent className="space-y-4 text-xs">
              {[
                [CalendarDays, "تاريخ المهمة", formatArabicDate(task.plannedDate, "EEEE، d MMMM yyyy")],
                [Clock3, "تاريخ الاستحقاق", formatArabicDate(task.dueDate, "EEEE، d MMMM yyyy")],
                [Flag, "الأولوية", TASK_PRIORITY_LABELS[task.priority]],
                [Clock3, "مؤقت العمل", task.timerEnabled ? "مفعّل لهذه المهمة" : "غير مفعّل"],
                [Clock3, "المدة المتوقعة", task.estimatedMinutes ? `${task.estimatedMinutes} دقيقة` : "غير محددة"],
                [UsersRound, "القسم", department?.name ?? "—"],
                [UserRound, "أُسندت بواسطة", creator?.fullName ?? "مشرف القسم"],
              ].map(([Icon, label, value]) => <div key={String(label)} className="flex items-start gap-3"><Icon className="mt-0.5 h-4 w-4 shrink-0 text-[#2F80ED]" /><div><p className="text-[10px] text-slate-400">{label as string}</p><p className="mt-1 font-black text-[#123F5D]">{value as string}</p></div></div>)}
            </CardContent>
          </Card>
          {task.delayDays > 0 ? <Card className="border-red-200 bg-red-50"><CardContent className="p-5"><p className="text-xs font-bold text-[#D64545]">{task.status === "completed" ? "أُنجزت بعد الموعد" : "المهمة متأخرة"}</p><p className="mt-2 text-3xl font-black text-[#D64545]">{task.delayDays} يوم</p><p className="mt-2 text-[10px] leading-5 text-red-500">يُحتفظ بهذه القيمة حتى لو اكتملت المهمة لاحقًا.</p></CardContent></Card> : <Card className="border-emerald-200 bg-emerald-50"><CardContent className="flex items-center gap-3 p-5"><CheckCircle2 className="h-6 w-6 text-[#2E8B57]" /><div><p className="text-xs font-black text-[#2E8B57]">ضمن الموعد</p><p className="mt-1 text-[10px] text-emerald-600">لا توجد أيام تأخير مسجلة.</p></div></CardContent></Card>}
          <Card><CardContent className="p-5 text-xs leading-6 text-slate-500"><p className="font-black text-[#123F5D]">سجل المهمة</p><p className="mt-2">أُنشئت {formatArabicDate(task.createdAt, "d MMM yyyy")}</p><p>آخر تعديل {formatArabicDate(task.updatedAt, "d MMM yyyy")}</p>{task.completedAt ? <p>اكتملت {formatArabicDate(task.completedAt, "d MMM yyyy")}</p> : null}</CardContent></Card>
        </div>
      </div>

      <PendingTaskDeletionDialog
        task={task}
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        onDeleted={() => router.replace("/tasks")}
      />
    </div>
  );
}

function TaskDetailSectionNotice({
  status,
  label,
  onRetry,
  className = "",
}: {
  status: TaskDetailSectionStatus;
  label: string;
  onRetry: () => void;
  className?: string;
}) {
  if (status === "loaded") return null;
  if (status === "error") {
    return (
      <div className={`rounded-xl border border-red-100 bg-red-50/50 px-4 py-4 text-center ${className}`}>
        <p className="text-xs font-bold text-[#D64545]">تعذر تحميل {label}.</p>
        <Button className="mt-3" size="sm" variant="outline" onClick={onRetry}>
          إعادة المحاولة
        </Button>
      </div>
    );
  }
  return (
    <div className={`space-y-2 rounded-xl border border-slate-100 bg-white p-4 ${className}`} aria-live="polite">
      <div className="h-4 animate-pulse rounded bg-slate-100" />
      <p className="text-center text-[10px] text-slate-400">جارٍ تحميل {label}...</p>
    </div>
  );
}

function TaskDetailSkeleton() {
  return (
    <div className="space-y-5" aria-live="polite">
      <div className="h-24 animate-pulse rounded-2xl bg-slate-100" />
      <div className="grid gap-5 xl:grid-cols-[1fr_360px]">
        <div className="h-96 animate-pulse rounded-2xl bg-white" />
        <div className="h-72 animate-pulse rounded-2xl bg-white" />
      </div>
      <p className="text-center text-xs text-slate-400">جارٍ تحميل تفاصيل المهمة...</p>
    </div>
  );
}

function MissingTask() {
  return <Card><CardContent className="py-16 text-center"><ListChecks className="mx-auto h-10 w-10 text-slate-300" /><p className="mt-4 text-sm font-bold text-slate-500">تعذر العثور على المهمة المطلوبة.</p><Link className="mt-4 inline-flex text-xs font-bold text-[#2F80ED]" href="/tasks">العودة إلى المهام</Link></CardContent></Card>;
}
