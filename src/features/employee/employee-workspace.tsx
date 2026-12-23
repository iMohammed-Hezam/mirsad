"use client";

import {
  ArrowLeft,
  BriefcaseBusiness,
  CalendarCheck2,
  CheckCircle2,
  CircleX,
  CirclePause,
  Clock3,
  ListChecks,
  Play,
  Plus,
  TimerReset,
  TriangleAlert,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { addDays } from "date-fns";
import { toast } from "sonner";
import { useData } from "@/data/providers/data-provider";
import type { TaskDetailActions } from "@/data/providers/task-detail-actions";
import { PageHeader } from "@/components/page-header";
import { ApplicationSeasonsCarousel } from "@/features/seasons/application-workspace";
import { StatCard } from "@/components/stat-card";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  ConfirmDialog,
  EmptyState,
  Modal,
  StatusBadge,
  Textarea,
} from "@/components/ui";
import { formatArabicDate, toISODate } from "@/lib/date-utils";
import {
  canTaskExecutorUpdateStatus,
  getTaskExecutorStatusOptions,
  isTaskExecutor,
} from "@/lib/employee-tasks";
import {
  canUseTaskTimer,
  formatTrackedDuration,
  getPauseEntrySeconds,
  getTaskElapsedSeconds,
  ownerTimerTotals,
  getTaskPausedSeconds,
  getTaskTrackedSeconds,
} from "@/lib/task-timer";
import {
  TASK_PRIORITY_LABELS,
  TASK_STATUS_LABELS,
  type Task,
  type TaskPauseEntry,
  type TaskStatus,
  type TaskTimeEntry,
} from "@/types";
import { EmployeeTaskRequestsPanel } from "@/features/tasks/task-approval";

type TaskFilter = "all" | "today" | "upcoming" | "overdue" | "completed" | "not_completed";

const FILTERS: { id: TaskFilter; label: string }[] = [
  { id: "all", label: "الكل" },
  { id: "today", label: "اليوم" },
  { id: "upcoming", label: "قادمة" },
  { id: "overdue", label: "متأخرة" },
  { id: "completed", label: "مكتملة" },
  { id: "not_completed", label: "لم تُنجز" },
];

export function TaskTimerPanel({
  task,
  targetedExecution,
}: {
  task: Task;
  targetedExecution?: {
    summary?: import("@/data/tasks/timer-history").TimerSummary;
    timeEntries: TaskTimeEntry[];
    timePauses: TaskPauseEntry[];
  };
}) {
  const {
    currentUser,
    settings,
    timeEntries: workspaceTimeEntries,
    timePauses: workspaceTimePauses,
  } = useData();
  const timeEntries = targetedExecution?.timeEntries ?? workspaceTimeEntries;
  const timePauses = targetedExecution?.timePauses ?? workspaceTimePauses;
  const [now, setNow] = useState(() => new Date());
  const userId = currentUser?.id ?? "";
  const entries = timeEntries.filter(
    (entry) => entry.taskId === task.id && entry.profileId === userId,
  );
  const pauses = timePauses.filter(
    (pause) => pause.taskId === task.id && pause.profileId === userId,
  );
  const totals = ownerTimerTotals(targetedExecution?.summary, userId, now);
  const running = totals?.running ?? entries.find((entry) => !entry.stoppedAt);
  const activePause = totals?.paused ?? pauses.find((pause) => !pause.endedAt);
  const hasHistory = (totals?.entries ?? entries.length) > 0 || (totals?.pauses ?? pauses.length) > 0;

  useEffect(() => {
    if (!running && !activePause) return;
    const interval = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(interval);
  }, [activePause, running]);

  if (!task.timerEnabled && !hasHistory) return null;

  const trackedSeconds = totals?.workSeconds ?? getTaskTrackedSeconds(entries, task.id, userId, now);
  const pausedSeconds = totals?.pauseSeconds ?? getTaskPausedSeconds(pauses, task.id, userId, now);
  const end = task.completedAt ?? (task.status === "not_completed" ? task.updatedAt : null);
  const elapsedSeconds = totals
    ? totals.first ? Math.max(0, Math.floor(((end ? Date.parse(end) : now.getTime()) - Date.parse(totals.first)) / 1000)) : 0
    : getTaskElapsedSeconds(entries, task, userId, now);
  const estimatedSeconds = task.estimatedMinutes ? task.estimatedMinutes * 60 : null;
  const progress = estimatedSeconds
    ? Math.min(100, Math.round((trackedSeconds / estimatedSeconds) * 100))
    : 0;
  const isAdministrativelyDisabled = !settings.taskTimerEnabled || !currentUser?.taskTimerEnabled;
  const timerLabel = task.status === "completed"
    ? "اكتملت"
    : task.status === "not_completed"
      ? "أُغلقت دون إنجاز"
    : running
      ? "يعمل الآن"
      : activePause
        ? "متوقف مؤقتًا"
        : isAdministrativelyDisabled
          ? "متوقف من الإدارة"
          : "جاهز للبدء";

  return (
    <Card className={running ? "border-blue-200 bg-blue-50/30" : ""}>
      <CardHeader className="flex-row items-center justify-between">
        <div>
          <CardTitle>مؤقت تنفيذ المهمة</CardTitle>
          <p className="mt-1 text-xs text-slate-400">يسجل وقت العمل الفعلي للمنفذ الحالي فقط.</p>
        </div>
        <Badge variant={running ? "green" : activePause ? "amber" : "neutral"} dot>
          {timerLabel}
        </Badge>
      </CardHeader>
      <CardContent>
        <div className="rounded-2xl bg-[#123F5D] p-5 text-center text-white">
          <p className="font-mono text-4xl font-black tracking-wider" dir="ltr">
            {formatTrackedDuration(trackedSeconds)}
          </p>
          <p className="mt-2 text-[11px] text-white/60">إجمالي الوقت المسجل</p>
        </div>
        <div className="mt-3 grid grid-cols-3 gap-2 text-center">
          <div className="rounded-xl border border-slate-100 p-3">
            <p className="font-mono text-xs font-black text-[#123F5D]" dir="ltr">{formatTrackedDuration(trackedSeconds)}</p>
            <p className="mt-1 text-[10px] text-slate-400">وقت العمل</p>
          </div>
          <div className="rounded-xl border border-slate-100 p-3">
            <p className="font-mono text-xs font-black text-[#D99A1E]" dir="ltr">{formatTrackedDuration(pausedSeconds)}</p>
            <p className="mt-1 text-[10px] text-slate-400">{totals?.pauses ?? pauses.length} وقفات</p>
          </div>
          <div className="rounded-xl border border-slate-100 p-3">
            <p className="font-mono text-xs font-black text-slate-600" dir="ltr">{formatTrackedDuration(elapsedSeconds)}</p>
            <p className="mt-1 text-[10px] text-slate-400">من أول بدء</p>
          </div>
        </div>
        {estimatedSeconds ? (
          <div className="mt-4">
            <div className="mb-2 flex justify-between text-[11px] text-slate-500">
              <span>المدة المتوقعة: {task.estimatedMinutes} دقيقة</span>
              <span>{progress}٪</span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-slate-100">
              <div className="h-full rounded-full bg-[#2F80ED] transition-all" style={{ width: `${progress}%` }} />
            </div>
          </div>
        ) : (
          <p className="mt-3 text-center text-[11px] text-slate-400">لم تُحدد مدة متوقعة لهذه المهمة.</p>
        )}
        <p className="mt-4 text-center text-[11px] leading-5 text-slate-400">
          يتحكم زر حالة المهمة بالمؤقت تلقائيًا: البدء والاستئناف يشغلانه، والتعليق أو الإكمال يوقفانه.
        </p>
      </CardContent>
    </Card>
  );
}

function priorityVariant(priority: Task["priority"]) {
  return priority === "high" ? "amber" : priority === "medium" ? "blue" : "neutral";
}

export function EmployeeTaskStatusActions({
  task,
  compact = false,
  targetedExecution,
  targetedActions,
  onChanged,
}: {
  task: Task;
  compact?: boolean;
  targetedExecution?: {
    summary?: import("@/data/tasks/timer-history").TimerSummary;
    timeEntries: TaskTimeEntry[];
    timePauses: TaskPauseEntry[];
  };
  targetedActions?: Pick<
    TaskDetailActions,
    | "markTaskNotCompleted"
    | "pauseTaskTimer"
    | "setTaskStatus"
    | "startTaskTimer"
  >;
  onChanged?: () => void;
}) {
  const {
    currentUser,
    settings,
    timeEntries: workspaceTimeEntries,
    timePauses: workspaceTimePauses,
    setTaskStatus: setWorkspaceTaskStatus,
    startTaskTimer: startWorkspaceTaskTimer,
    pauseTaskTimer: pauseWorkspaceTaskTimer,
    markTaskNotCompleted: markWorkspaceTaskNotCompleted,
  } = useData();
  const timeEntries = targetedExecution?.timeEntries ?? workspaceTimeEntries;
  const timePauses = targetedExecution?.timePauses ?? workspaceTimePauses;
  const setTaskStatus = (status: TaskStatus) => targetedActions
    ? targetedActions.setTaskStatus(task, status)
    : Promise.resolve(setWorkspaceTaskStatus(task.id, status));
  const startTaskTimer = () => targetedActions
    ? targetedActions.startTaskTimer(task)
    : Promise.resolve(startWorkspaceTaskTimer(task.id));
  const pauseTaskTimer = () => targetedActions
    ? targetedActions.pauseTaskTimer(task)
    : Promise.resolve(pauseWorkspaceTaskTimer(task.id));
  const markTaskNotCompleted = (reason: string) => targetedActions
    ? targetedActions.markTaskNotCompleted(task, reason)
    : Promise.resolve(markWorkspaceTaskNotCompleted(task.id, reason));
  const [pendingStatus, setPendingStatus] = useState<TaskStatus | null>(null);
  const [confirmUntrackedCompletion, setConfirmUntrackedCompletion] = useState(false);
  const [showNotCompleted, setShowNotCompleted] = useState(false);
  const [notCompletedReason, setNotCompletedReason] = useState("");
  const userId = currentUser?.id ?? "";
  const entries = timeEntries.filter(
    (entry) => entry.taskId === task.id && entry.profileId === userId,
  );
  const pauses = timePauses.filter(
    (pause) => pause.taskId === task.id && pause.profileId === userId,
  );
  const owner = targetedExecution?.summary?.owners.find(row => row.profile_id === userId);
  const entryCount = owner?.entry_count ?? entries.length;
  const running = owner ? Boolean(owner.active_entries.length) : entries.some((entry) => !entry.stoppedAt);
  const activePause = owner ? Boolean(owner.active_pauses.length) : pauses.some((pause) => !pause.endedAt);
  const timerWorkflow = canUseTaskTimer(settings, currentUser, task);
  const isAssignedExecutor = Boolean(
    isTaskExecutor(currentUser) && task.assigneeIds.includes(currentUser.id),
  );
  const terminal = ["completed", "not_completed", "cancelled"].includes(task.status);
  const options: TaskStatus[] = timerWorkflow && isAssignedExecutor
    ? running
      ? ["on_hold", "completed"]
      : ["in_progress", "completed"]
    : getTaskExecutorStatusOptions(task).filter((status) =>
        canTaskExecutorUpdateStatus(currentUser, task, status),
      );

  if (!options.length && terminal) {
    if (task.status === "completed") {
      return <Badge variant="green" dot>أنجزتها</Badge>;
    }
    if (task.status === "not_completed") {
      return <Badge variant="red" dot>أُغلقت دون إنجاز</Badge>;
    }
    return null;
  }

  const labels: Record<"in_progress" | "on_hold" | "completed", string> = {
    in_progress: entryCount || activePause ? "استئناف المهمة" : "بدء المهمة",
    on_hold: "تعليق المهمة",
    completed: "إكمال المهمة",
  };
  const icons = { in_progress: Play, on_hold: CirclePause, completed: CheckCircle2 };

  async function completeTask() {
    setPendingStatus("completed");
    try {
      await setTaskStatus("completed");
      onChanged?.();
      toast.success(
        entryCount
          ? "اكتملت المهمة وتم حفظ وقت العمل والوقفات"
          : "اكتملت المهمة بدون وقت مسجل",
      );
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر إكمال المهمة");
    } finally {
      setPendingStatus(null);
    }
  }

  async function run(status: "in_progress" | "on_hold" | "completed") {
    if (status === "completed" && timerWorkflow && entryCount === 0) {
      setConfirmUntrackedCompletion(true);
      return;
    }
    if (status === "completed") {
      await completeTask();
      return;
    }

    setPendingStatus(status);
    try {
      if (timerWorkflow) {
        if (status === "in_progress") await startTaskTimer();
        else await pauseTaskTimer();
        toast.success(
          status === "in_progress"
            ? entryCount || activePause
              ? "تم استئناف المهمة وتشغيل المؤقت"
              : "بدأت المهمة وبدأ تسجيل الوقت"
            : "تم تعليق المهمة وبدأ حساب مدة التوقف",
        );
      } else {
        await setTaskStatus(status);
        toast.success(`تم تحديث المهمة إلى «${TASK_STATUS_LABELS[status]}»`);
      }
      onChanged?.();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر تحديث المهمة");
    } finally {
      setPendingStatus(null);
    }
  }

  async function submitNotCompleted() {
    const reason = notCompletedReason.trim();
    if (reason.length < 5) {
      toast.error("اكتب سببًا واضحًا لا يقل عن 5 أحرف");
      return;
    }
    setPendingStatus("not_completed");
    try {
      await markTaskNotCompleted(reason);
      onChanged?.();
      toast.success("تم تسجيل المهمة كغير منجزة وحفظ السبب والوقت");
      setShowNotCompleted(false);
      setNotCompletedReason("");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر تسجيل سبب عدم الإنجاز");
    } finally {
      setPendingStatus(null);
    }
  }

  return (
    <>
      <div className="flex flex-wrap gap-2">
        {options.map((status) => {
          if (status !== "in_progress" && status !== "on_hold" && status !== "completed") return null;
          const Icon = icons[status];
          return (
            <Button
              key={status}
              size={compact ? "sm" : "md"}
              variant={status === "completed" ? "success" : status === "on_hold" ? "warning" : "primary"}
              leadingIcon={<Icon className="h-4 w-4" />}
              loading={pendingStatus === status}
              disabled={pendingStatus !== null}
              onClick={() => void run(status)}
            >
              {labels[status]}
            </Button>
          );
        })}
        {isAssignedExecutor && !terminal ? (
          <Button
            size={compact ? "sm" : "md"}
            variant="danger"
            leadingIcon={<CircleX className="h-4 w-4" />}
            disabled={pendingStatus !== null}
            onClick={() => setShowNotCompleted(true)}
          >
            لم تُنجز
          </Button>
        ) : null}
      </div>
      <ConfirmDialog
        open={confirmUntrackedCompletion}
        onOpenChange={setConfirmUntrackedCompletion}
        title="إكمال المهمة بدون وقت مسجل؟"
        description="لم تبدأ مؤقت هذه المهمة. يمكنك إكمالها الآن، لكن سيُحفظ وقت العمل ومدة التوقف بصفر."
        confirmLabel="إكمال بدون توقيت"
        confirmVariant="success"
        icon={<Clock3 className="h-5 w-5" />}
        onConfirm={completeTask}
      />
      <Modal
        open={showNotCompleted}
        onOpenChange={(open) => {
          if (pendingStatus !== "not_completed") setShowNotCompleted(open);
        }}
        title="لماذا لم تُنجز المهمة؟"
        description="سيظهر السبب لمشرف القسم والإدارة، وسيتوقف المؤقت مع حفظ جميع أوقات العمل والوقفات."
        size="sm"
        closeOnBackdrop={pendingStatus !== "not_completed"}
        showCloseButton={pendingStatus !== "not_completed"}
        footer={
          <>
            <Button
              variant="outline"
              disabled={pendingStatus === "not_completed"}
              onClick={() => setShowNotCompleted(false)}
            >
              رجوع
            </Button>
            <Button
              variant="danger"
              leadingIcon={<CircleX className="h-4 w-4" />}
              loading={pendingStatus === "not_completed"}
              loadingText="جارٍ الحفظ..."
              onClick={() => void submitNotCompleted()}
            >
              تسجيل «لم تُنجز»
            </Button>
          </>
        }
      >
        <label className="block text-sm font-bold text-[#123F5D]" htmlFor={`not-completed-${task.id}`}>
          سبب عدم الإنجاز <span className="text-[#D64545]">*</span>
        </label>
        <Textarea
          id={`not-completed-${task.id}`}
          data-modal-autofocus
          className="mt-2 min-h-32"
          maxLength={1000}
          value={notCompletedReason}
          onChange={(event) => setNotCompletedReason(event.target.value)}
          placeholder="مثال: تعذر الوصول إلى بيانات العميل المطلوبة رغم المتابعة..."
        />
        <div className="mt-2 flex justify-between text-[10px] text-slate-400">
          <span>الحد الأدنى 5 أحرف</span>
          <span>{notCompletedReason.length}/1000</span>
        </div>
      </Modal>
    </>
  );
}

function EmployeeTaskTimerBadge({ task }: { task: Task }) {
  const { currentUser, timeEntries, timePauses } = useData();
  const [now, setNow] = useState(() => new Date());
  const userId = currentUser?.id ?? "";
  const entries = timeEntries.filter(
    (entry) => entry.taskId === task.id && entry.profileId === userId,
  );
  const pauses = timePauses.filter(
    (pause) => pause.taskId === task.id && pause.profileId === userId,
  );
  const running = entries.find((entry) => !entry.stoppedAt);
  const activePause = pauses.find((pause) => !pause.endedAt);

  useEffect(() => {
    if (!running && !activePause) return;
    const interval = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(interval);
  }, [activePause, running]);

  if (!task.timerEnabled) return null;
  if (running) {
    return (
      <Badge variant="green" dot>
        يعمل الآن · {formatTrackedDuration(getTaskTrackedSeconds(entries, task.id, userId, now))}
      </Badge>
    );
  }
  if (activePause) {
    return (
      <Badge variant="amber" dot>
        متوقف مؤقتًا · {formatTrackedDuration(getPauseEntrySeconds(activePause, now))}
      </Badge>
    );
  }
  return <Badge variant="outline">مؤقت مفعّل</Badge>;
}

function EmployeeTaskCard({ task }: { task: Task }) {
  const { currentUser, departments, users, timeEntries } = useData();
  const department = departments.find((item) => item.id === task.departmentId);
  const creator = users.find((item) => item.id === task.createdBy);
  const timerIsRunning = timeEntries.some(
    (entry) => entry.taskId === task.id && entry.profileId === currentUser?.id && !entry.stoppedAt,
  );

  return (
    <Card interactive className={`overflow-hidden ${timerIsRunning ? "border-blue-300 bg-blue-50/30 ring-2 ring-blue-100" : ""}`}>
      <CardContent className="p-0">
        <div className={`border-r-4 p-4 sm:p-5 ${task.status === "completed" ? "border-r-[#2E8B57]" : task.status === "not_completed" ? "border-r-slate-500" : task.status === "overdue" ? "border-r-[#D64545]" : task.status === "on_hold" ? "border-r-[#D99A1E]" : "border-r-[#2F80ED]"}`}>
          <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
            <div className="min-w-0">
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <StatusBadge status={TASK_STATUS_LABELS[task.status]} />
                <Badge variant={priorityVariant(task.priority)}>أولوية {TASK_PRIORITY_LABELS[task.priority]}</Badge>
                {department ? <Badge variant="outline">{department.name}</Badge> : null}
                <EmployeeTaskTimerBadge task={task} />
              </div>
              <Link className="text-base font-black text-[#123F5D] hover:text-[#2F80ED]" href={`/tasks/${task.id}`}>
                {task.title}
              </Link>
              {task.notes ? <p className="mt-1 line-clamp-2 text-xs leading-6 text-slate-500">{task.notes}</p> : null}
              <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-[11px] text-slate-400">
                <span className="inline-flex items-center gap-1.5"><CalendarCheck2 className="h-3.5 w-3.5" /> الاستحقاق {formatArabicDate(task.dueDate, "d MMMM yyyy")}</span>
                <span className="inline-flex items-center gap-1.5"><BriefcaseBusiness className="h-3.5 w-3.5" /> أسندها {creator?.fullName ?? "مشرف القسم"}</span>
              </div>
            </div>
            <Link className="focus-ring inline-flex shrink-0 items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold text-[#2F80ED] hover:bg-blue-50" href={`/tasks/${task.id}`}>
              التفاصيل <ArrowLeft className="h-4 w-4" />
            </Link>
          </div>
          <div className="mt-4 border-t border-slate-100 pt-4">
            <EmployeeTaskStatusActions task={task} compact />
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

export function EmployeeDashboard() {
  const { currentUser, tasks, allTasks, departments } = useData();
  const today = toISODate(new Date());
  const active = tasks.filter((task) => !["completed", "not_completed", "cancelled"].includes(task.status));
  const dueToday = active.filter((task) => task.dueDate === today);
  const overdue = active.filter((task) => task.status === "overdue");
  const completed = tasks.filter((task) => task.status === "completed");
  const nextTask = [...active].sort((a, b) => a.dueDate.localeCompare(b.dueDate))[0];
  const latest = [...tasks].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 4);
  const departmentNames = departments
    .filter((department) => currentUser?.departmentIds.includes(department.id))
    .map((department) => department.name)
    .join("، ");
  const pendingRequests = allTasks.filter(
    (task) => task.createdBy === currentUser?.id && task.approvalStatus !== "approved",
  );

  return (
    <div>
      <PageHeader
        eyebrow="مساحة الموظف"
        title={`مرحبًا ${currentUser?.fullName.split(" ")[0] ?? "بك"}`}
        description={`هنا تظهر مهامك المسندة فقط${departmentNames ? ` ضمن ${departmentNames}` : ""}، ويمكنك تحديث حالة التنفيذ مباشرة.`}
        icon={BriefcaseBusiness}
        actions={<><Link className="focus-ring inline-flex h-10 items-center gap-2 rounded-xl border border-blue-200 bg-white px-4 text-xs font-bold text-[#2F80ED]" href="/tasks/new"><Plus className="h-4 w-4" /> إضافة مهمة</Link><Link className="focus-ring inline-flex h-10 items-center gap-2 rounded-xl bg-[#2F80ED] px-4 text-xs font-bold text-white" href="/my-tasks"><ListChecks className="h-4 w-4" /> عرض كل مهامي</Link></>}
      />

      <ApplicationSeasonsCarousel/>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="مهام نشطة" value={active.length} hint="مسندة لك الآن" icon={ListChecks} tone="blue" />
        <StatCard label="استحقاق اليوم" value={dueToday.length} hint="تحتاج انتباهك اليوم" icon={Clock3} tone="amber" />
        <StatCard label="مهام متأخرة" value={overdue.length} hint="تجاوزت موعدها" icon={TriangleAlert} tone="red" />
        <StatCard label="مهام مكتملة" value={completed.length} hint="إجمالي ما أنجزته" icon={CheckCircle2} tone="green" />
      </div>

      <div className="mt-5"><EmployeeTaskRequestsPanel tasks={pendingRequests} /></div>

      <div className="mt-5 grid gap-5 xl:grid-cols-[1.1fr_.9fr]">
        <Card>
          <CardHeader className="flex-row items-center justify-between">
            <div><CardTitle>مهمتك التالية</CardTitle><p className="mt-1 text-xs text-slate-400">الأقرب حسب تاريخ الاستحقاق.</p></div>
            <TimerReset className="h-5 w-5 text-[#2F80ED]" />
          </CardHeader>
          <CardContent>
            {nextTask ? <EmployeeTaskCard task={nextTask} /> : <EmptyState compact title="لا توجد مهمة نشطة" description="أنجزت جميع المهام المسندة لك حاليًا." icon={<CheckCircle2 className="h-6 w-6" />} />}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex-row items-center justify-between"><CardTitle>مراجعة سريعة</CardTitle><Badge variant="blue">{latest.length} مهام</Badge></CardHeader>
          <CardContent className="space-y-3">
            {latest.length ? latest.map((task) => (
              <Link key={task.id} href={`/tasks/${task.id}`} className="flex items-center gap-3 rounded-xl border border-slate-100 p-3 transition hover:border-blue-200 hover:bg-blue-50/30">
                <span className={`h-9 w-1 rounded-full ${task.status === "completed" ? "bg-[#2E8B57]" : task.status === "overdue" ? "bg-[#D64545]" : "bg-[#2F80ED]"}`} />
                <div className="min-w-0 flex-1"><p className="truncate text-xs font-black text-[#123F5D]">{task.title}</p><p className="mt-1 text-[10px] text-slate-400">{formatArabicDate(task.dueDate, "d MMMM")} • {TASK_STATUS_LABELS[task.status]}</p></div>
                <ArrowLeft className="h-4 w-4 text-slate-300" />
              </Link>
            )) : <EmptyState compact />}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

export function MyTasksPage() {
  const { currentUser, tasks, allTasks } = useData();
  const [filter, setFilter] = useState<TaskFilter>("all");
  const today = toISODate(new Date());
  const weekEnd = toISODate(addDays(new Date(), 7));
  const assignedTasks = useMemo(
    () => currentUser
      ? tasks.filter((task) => task.assigneeIds.includes(currentUser.id))
      : [],
    [currentUser, tasks],
  );

  const visible = useMemo(() => assignedTasks.filter((task) => {
    if (filter === "today") return task.plannedDate === today || task.dueDate === today;
    if (filter === "upcoming") return task.dueDate > today && task.dueDate <= weekEnd && !["completed", "not_completed", "cancelled"].includes(task.status);
    if (filter === "overdue") return task.status === "overdue";
    if (filter === "completed") return task.status === "completed";
    if (filter === "not_completed") return task.status === "not_completed";
    return true;
  }).sort((a, b) => a.dueDate.localeCompare(b.dueDate)), [assignedTasks, filter, today, weekEnd]);

  const counts: Record<TaskFilter, number> = {
    all: assignedTasks.length,
    today: assignedTasks.filter((task) => task.plannedDate === today || task.dueDate === today).length,
    upcoming: assignedTasks.filter((task) => task.dueDate > today && task.dueDate <= weekEnd && !["completed", "not_completed", "cancelled"].includes(task.status)).length,
    overdue: assignedTasks.filter((task) => task.status === "overdue").length,
    completed: assignedTasks.filter((task) => task.status === "completed").length,
    not_completed: assignedTasks.filter((task) => task.status === "not_completed").length,
  };
  const isSupervisor = currentUser?.role === "department_supervisor";
  const pendingRequests = currentUser?.role === "employee"
    ? allTasks.filter((task) => task.createdBy === currentUser.id && task.approvalStatus !== "approved")
    : [];

  return (
    <div>
      <PageHeader
        eyebrow={isSupervisor ? "مساحتك التنفيذية كمشرف" : "مساحة الموظف"}
        title="مهامي"
        description={isSupervisor
          ? "المهام المسندة إليك شخصيًا فقط، بما فيها المهام الواردة من أقسام أخرى. صلاحية الإدارة تبقى محصورة في قسمك."
          : "كل ما أُسند إليك، مع إمكانية بدء التنفيذ أو التعليق أو الإكمال فقط."}
        icon={ListChecks}
        actions={!isSupervisor ? <Link className="focus-ring inline-flex h-10 items-center gap-2 rounded-xl bg-[#2F80ED] px-4 text-xs font-bold text-white" href="/tasks/new"><Plus className="h-4 w-4" /> إضافة مهمة</Link> : undefined}
      />
      <EmployeeTaskRequestsPanel tasks={pendingRequests} />
      <div className="mb-5 flex flex-wrap gap-2">
        {FILTERS.map((item) => (
          <button key={item.id} type="button" onClick={() => setFilter(item.id)} className={`focus-ring rounded-xl px-4 py-2.5 text-xs font-bold transition ${filter === item.id ? "bg-[#123F5D] text-white shadow-sm" : "border border-slate-200 bg-white text-slate-500 hover:border-blue-200"}`}>
            {item.label} <span className={`mr-1 rounded-full px-1.5 py-0.5 text-[9px] ${filter === item.id ? "bg-white/15" : "bg-slate-100"}`}>{counts[item.id]}</span>
          </button>
        ))}
      </div>
      <div className="space-y-4">
        {visible.length ? visible.map((task) => <EmployeeTaskCard key={task.id} task={task} />) : (
          <EmptyState title="لا توجد مهام في هذا العرض" description="غيّر الفلتر أو انتظر إسناد مهمة جديدة من مشرف القسم." icon={<ListChecks className="h-6 w-6" />} />
        )}
      </div>
    </div>
  );
}
