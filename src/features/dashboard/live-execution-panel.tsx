"use client";

import { Activity, ArrowLeft, Clock3 } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { Badge, Card, CardContent, CardHeader, CardTitle } from "@/components/ui";
import { useData } from "@/data/providers/data-provider";
import { formatArabicDate } from "@/lib/date-utils";
import {
  getTaskExecutionSnapshot,
  isLiveExecutionState,
  type TaskExecutionState,
} from "@/lib/task-execution";
import { formatTrackedDuration } from "@/lib/task-timer";
import { initials } from "@/lib/utils";
import type { Task, TaskActivityEventType } from "@/types";

const EXECUTION_EVENT_TYPES = new Set<TaskActivityEventType>([
  "started",
  "paused",
  "resumed",
  "completed",
  "not_completed",
  "reopened",
]);

function executionStatePresentation(state: TaskExecutionState) {
  if (state === "working_now") return { label: "يعمل الآن", variant: "green" as const };
  if (state === "paused") return { label: "المؤقت متوقف", variant: "amber" as const };
  if (state === "ongoing_without_timer") return { label: "مهمة جارية", variant: "blue" as const };
  if (state === "paused_without_timer") return { label: "مهمة معلقة", variant: "amber" as const };
  return { label: "المؤقت غير مشغّل", variant: "neutral" as const };
}

export function LiveExecutionPanel({
  tasks,
  showDepartment = false,
  refreshRevision = 0,
  description = "حالة الموظفين والمهام الجارية، مع تمييز الوقت الفعلي عن المدة التقديرية.",
}: {
  tasks: Task[];
  showDepartment?: boolean;
  refreshRevision?: number;
  description?: string;
}) {
  const {
    users,
    departments,
    timeEntries,
    timePauses,
    taskActivityEvents,
    loadTaskExecutionActivityEvents,
  } = useData();
  const [now, setNow] = useState(() => new Date());
  const [activityLoadResult, setActivityLoadResult] = useState<{
    key: string;
    status: "loaded" | "error";
  } | null>(null);
  const [activityReloadKey, setActivityReloadKey] = useState(0);
  const activityLoaderRef = useRef(loadTaskExecutionActivityEvents);
  const activeTasks = useMemo(
    () => tasks.filter((task) => ["in_progress", "overdue", "on_hold"].includes(task.status)),
    [tasks],
  );
  const activeTaskIdsKey = activeTasks.map((task) => task.id).sort().join(":");
  const activeTaskIds = useMemo(
    () => activeTaskIdsKey ? activeTaskIdsKey.split(":") : [],
    [activeTaskIdsKey],
  );
  const activityRequestKey = `${activeTaskIdsKey}:${refreshRevision}:${activityReloadKey}`;
  const activityState = activeTaskIds.length === 0
    ? "loaded"
    : activityLoadResult?.key === activityRequestKey
      ? activityLoadResult.status
      : "loading";
  const activeTaskIdSet = useMemo(() => new Set(activeTaskIds), [activeTaskIds]);
  const executionActivityEvents = taskActivityEvents.filter(
    (event) =>
      activeTaskIdSet.has(event.taskId) && EXECUTION_EVENT_TYPES.has(event.eventType),
  );

  useEffect(() => {
    activityLoaderRef.current = loadTaskExecutionActivityEvents;
  }, [loadTaskExecutionActivityEvents]);

  useEffect(() => {
    let active = true;
    if (activeTaskIds.length === 0) return;
    const requestKey = activityRequestKey;
    void Promise.resolve(activityLoaderRef.current(activeTaskIds))
      .then(() => {
        if (active) setActivityLoadResult({ key: requestKey, status: "loaded" });
      })
      .catch(() => {
        if (active) setActivityLoadResult({ key: requestKey, status: "error" });
      });
    return () => {
      active = false;
    };
  }, [activeTaskIds, activityRequestKey]);

  const rows = activeTasks
    .flatMap((task) => {
      const taskRows = task.assigneeIds.map((profileId) => ({
        task,
        profileId,
        snapshot: getTaskExecutionSnapshot(
          task,
          profileId,
          timeEntries,
          timePauses,
          executionActivityEvents,
          now,
        ),
      }));
      if (task.timerEnabled) {
        return taskRows.filter(({ snapshot }) => isLiveExecutionState(snapshot.state));
      }
      const hasPersonalStart = taskRows.some(({ snapshot }) => snapshot.startSource === "personal");
      return taskRows.filter(
        ({ snapshot }) =>
          isLiveExecutionState(snapshot.state) &&
          (!hasPersonalStart || snapshot.startSource === "personal"),
      );
    })
    .sort((a, b) => {
      const stateOrder: Record<TaskExecutionState, number> = {
        working_now: 0,
        ongoing_without_timer: 1,
        paused: 2,
        paused_without_timer: 3,
        timer_stopped: 4,
        not_started: 5,
        finished: 6,
      };
      return stateOrder[a.snapshot.state] - stateOrder[b.snapshot.state]
        || (b.snapshot.startedAt ?? "").localeCompare(a.snapshot.startedAt ?? "");
    });
  const shouldTick = rows.some(({ snapshot }) =>
    ["working_now", "paused", "ongoing_without_timer", "paused_without_timer"].includes(
      snapshot.state,
    ),
  );

  useEffect(() => {
    if (!shouldTick) return;
    const interval = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(interval);
  }, [shouldTick]);

  if (activityState === "loading") {
    return (
      <section className="mt-6">
        <Card className="overflow-hidden border-blue-100">
          <CardHeader><CardTitle>التنفيذ الآن</CardTitle></CardHeader>
          <CardContent className="space-y-3" aria-live="polite">
            <div className="h-20 animate-pulse rounded-xl bg-slate-100" />
            <p className="text-center text-xs text-slate-400">جارٍ تحميل حالة التنفيذ...</p>
          </CardContent>
        </Card>
      </section>
    );
  }

  if (activityState === "error") {
    return (
      <section className="mt-6">
        <Card className="border-red-100">
          <CardHeader><CardTitle>التنفيذ الآن</CardTitle></CardHeader>
          <CardContent className="text-center">
            <p className="text-xs font-bold text-[#D64545]">تعذر تحميل حالة التنفيذ الحية فقط.</p>
            <button
              className="focus-ring mt-3 rounded-xl border border-slate-200 px-4 py-2 text-xs font-bold text-[#123F5D]"
              onClick={() => setActivityReloadKey((value) => value + 1)}
              type="button"
            >
              إعادة المحاولة
            </button>
          </CardContent>
        </Card>
      </section>
    );
  }

  const workingNow = rows.filter(({ snapshot }) => snapshot.state === "working_now").length;
  const withoutTimer = new Set(
    rows.filter(({ snapshot }) => snapshot.mode === "without_timer").map(({ task }) => task.id),
  ).size;
  const paused = rows.filter(({ snapshot }) =>
    ["paused", "paused_without_timer", "timer_stopped"].includes(snapshot.state),
  ).length;
  const overExpected = rows.filter(({ snapshot }) => snapshot.isOverExpected).length;

  return (
    <section className="mt-6">
      <Card className="overflow-hidden border-blue-100">
        <CardHeader className="flex-row items-center justify-between bg-gradient-to-l from-blue-50/80 to-white">
          <div>
            <CardTitle>التنفيذ الآن</CardTitle>
            <p className="mt-1 text-xs text-slate-500">{description}</p>
          </div>
          <Badge variant={workingNow ? "green" : rows.length ? "blue" : "outline"} dot>
            {workingNow ? `${workingNow} يعملون الآن` : rows.length ? `${rows.length} حالات نشطة` : "لا يوجد تنفيذ نشط"}
          </Badge>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
            {[
              ["مؤقت يعمل الآن", workingNow, "text-[#2E8B57]"],
              ["مهام بدون مؤقت", withoutTimer, "text-[#2F80ED]"],
              ["متوقفة أو معلقة", paused, "text-[#D99A1E]"],
              ["تجاوزت المتوقع", overExpected, "text-[#D64545]"],
            ].map(([label, value, tone]) => (
              <div key={String(label)} className="rounded-xl border border-slate-100 bg-slate-50/60 p-3 text-center">
                <p className={`text-xl font-black ${tone}`}>{value}</p>
                <p className="mt-1 text-[10px] text-slate-400">{label}</p>
              </div>
            ))}
          </div>

          {rows.length ? (
            <div className="grid gap-3 xl:grid-cols-2">
              {rows.slice(0, 8).map(({ task, profileId, snapshot }) => {
                const user = users.find((candidate) => candidate.id === profileId);
                const department = departments.find((candidate) => candidate.id === task.departmentId);
                const state = executionStatePresentation(snapshot.state);
                const primaryDuration = snapshot.mode === "timer"
                  ? snapshot.trackedSeconds
                  : snapshot.elapsedSeconds;
                return (
                  <Link
                    key={`${task.id}:${profileId}`}
                    href={`/tasks/${task.id}`}
                    className="focus-ring rounded-2xl border border-slate-100 p-4 transition hover:border-blue-200 hover:bg-blue-50/20"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="flex min-w-0 items-center gap-3">
                        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-[#EAF3FF] text-[10px] font-black text-[#2F80ED]">
                          {initials(user?.fullName ?? "مستخدم")}
                        </span>
                        <div className="min-w-0">
                          <p className="truncate text-xs font-black text-[#123F5D]">{user?.fullName ?? "مستخدم"}</p>
                          <p className="mt-1 truncate text-[10px] text-slate-400">
                            {task.title}{showDepartment ? ` • ${department?.name ?? "القسم"}` : ""}
                          </p>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge variant={snapshot.mode === "timer" ? "purple" : "outline"}>
                          {snapshot.mode === "timer" ? "مؤقت فعلي" : "بدون مؤقت"}
                        </Badge>
                        <Badge variant={state.variant} dot>{state.label}</Badge>
                      </div>
                    </div>
                    <div className="mt-4 grid grid-cols-3 gap-2 text-center">
                      <div className="rounded-lg bg-slate-50 p-2">
                        <p className="font-mono text-[11px] font-black text-[#123F5D]" dir="ltr">{formatTrackedDuration(primaryDuration)}</p>
                        <p className="mt-1 text-[9px] text-slate-400">{snapshot.mode === "timer" ? "عمل صافي" : "جارية منذ"}</p>
                      </div>
                      <div className="rounded-lg bg-slate-50 p-2">
                        <p className="text-[11px] font-black text-[#123F5D]">{snapshot.startedAt ? formatArabicDate(snapshot.startedAt, "HH:mm") : "—"}</p>
                        <p className="mt-1 text-[9px] text-slate-400">بدأ في</p>
                      </div>
                      <div className="rounded-lg bg-slate-50 p-2">
                        <p className={`text-[11px] font-black ${snapshot.isOverExpected ? "text-[#D64545]" : "text-[#123F5D]"}`}>
                          {snapshot.progressPercent === null ? "—" : `${snapshot.progressPercent}٪`}
                        </p>
                        <p className="mt-1 text-[9px] text-slate-400">من المتوقع</p>
                      </div>
                    </div>
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-400">
                      <p className="flex items-center gap-1.5">
                        <Clock3 className="size-3" />
                        آخر نشاط {snapshot.lastActivityAt ? formatArabicDate(snapshot.lastActivityAt, "d MMM، HH:mm") : "غير مسجل"}
                      </p>
                      {snapshot.mode === "timer" ? (
                        <p>{snapshot.pauseCount} وقفات • {formatTrackedDuration(snapshot.pausedSeconds)} توقف</p>
                      ) : (
                        <p>المدة المعروضة تقديرية</p>
                      )}
                    </div>
                  </Link>
                );
              })}
            </div>
          ) : (
            <div className="rounded-2xl border border-dashed border-slate-200 py-10 text-center">
              <Activity className="mx-auto size-7 text-slate-300" />
              <p className="mt-3 text-xs font-bold text-slate-500">لا توجد مهام قيد التنفيذ الآن.</p>
              <p className="mt-1 text-[10px] text-slate-400">ستظهر هنا تلقائيًا عند بدء موظف لمهمة أو انتقالها إلى قيد التنفيذ.</p>
            </div>
          )}
          {rows.length > 8 ? (
            <Link href="/tasks?status=in_progress" className="focus-ring inline-flex items-center gap-1 text-xs font-bold text-[#2F80ED]">
              عرض كل حالات التنفيذ <ArrowLeft className="size-3.5" />
            </Link>
          ) : null}
        </CardContent>
      </Card>
    </section>
  );
}
