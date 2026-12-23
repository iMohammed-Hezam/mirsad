import type { TimerSummary } from "@/data/tasks/timer-history";
import {
  ownerTimerTotals,
  getTaskPausedSeconds,
  getTaskTrackedSeconds,
} from "@/lib/task-timer";
import type {
  Task,
  TaskActivityEvent,
  TaskPauseEntry,
  TaskTimeEntry,
} from "@/types";

export type TaskExecutionState =
  | "working_now"
  | "paused"
  | "ongoing_without_timer"
  | "paused_without_timer"
  | "timer_stopped"
  | "not_started"
  | "finished";

export interface TaskExecutionSnapshot {
  mode: "timer" | "without_timer";
  state: TaskExecutionState;
  startedAt: string | null;
  lastActivityAt: string | null;
  startSource: "personal" | "task" | "fallback" | null;
  trackedSeconds: number;
  pausedSeconds: number;
  elapsedSeconds: number;
  pauseCount: number;
  expectedSeconds: number | null;
  progressPercent: number | null;
  isOverExpected: boolean;
}

const EXECUTION_EVENT_TYPES = new Set([
  "started",
  "paused",
  "resumed",
  "completed",
  "not_completed",
  "reopened",
]);

function secondsBetween(start: string, end: Date): number {
  return Math.max(
    0,
    Math.floor((end.getTime() - new Date(start).getTime()) / 1000),
  );
}

function latest(values: Array<string | null | undefined>): string | null {
  return values.filter((value): value is string => Boolean(value)).sort().at(-1) ?? null;
}

export function getTaskExecutionSnapshot(
  task: Task,
  profileId: string,
  timeEntries: readonly TaskTimeEntry[],
  timePauses: readonly TaskPauseEntry[],
  activityEvents: readonly TaskActivityEvent[],
  now: Date = new Date(),
  summary?: TimerSummary,
): TaskExecutionSnapshot {
  const totals = ownerTimerTotals(summary, profileId, now);
  const entries = timeEntries.filter(
    (entry) => entry.taskId === task.id && entry.profileId === profileId,
  );
  const pauses = timePauses.filter(
    (pause) => pause.taskId === task.id && pause.profileId === profileId,
  );
  const taskEvents = activityEvents
    .filter((event) => event.taskId === task.id && EXECUTION_EVENT_TYPES.has(event.eventType))
    .sort((a, b) => a.occurredAt.localeCompare(b.occurredAt));
  const personalEvents = taskEvents.filter(
    (event) => event.actorId === profileId || event.subjectProfileId === profileId,
  );
  const personalStart = personalEvents.find(
    (event) => event.eventType === "started" || event.eventType === "resumed",
  )?.occurredAt;
  const taskStart = taskEvents.find(
    (event) => event.eventType === "started" || event.eventType === "resumed",
  )?.occurredAt;
  const firstEntryAt = totals?.first ?? entries.map((entry) => entry.startedAt).sort()[0];
  const isTerminal = ["completed", "not_completed", "cancelled"].includes(task.status);
  const canUseStatusAsFallback = ["in_progress", "on_hold"].includes(task.status);
  const fallbackStart = !task.timerEnabled && canUseStatusAsFallback ? task.updatedAt : null;
  const startedAt = task.timerEnabled
    ? (firstEntryAt ?? null)
    : (personalStart ?? taskStart ?? fallbackStart);
  const startSource = firstEntryAt || personalStart
    ? "personal"
    : taskStart
      ? "task"
      : fallbackStart
        ? "fallback"
        : null;
  const running = totals?.running ?? entries.some((entry) => !entry.stoppedAt);
  const openPause = totals?.paused ?? pauses.some((pause) => !pause.endedAt);

  let state: TaskExecutionState;
  if (isTerminal) state = "finished";
  else if (task.timerEnabled && running) state = "working_now";
  else if (task.timerEnabled && (openPause || task.status === "on_hold")) state = "paused";
  else if (task.timerEnabled && (totals?.entries ?? entries.length)) state = "timer_stopped";
  else if (!task.timerEnabled && task.status === "on_hold") state = "paused_without_timer";
  else if (
    !task.timerEnabled &&
    (task.status === "in_progress" || (task.status === "overdue" && Boolean(startedAt)))
  ) {
    state = "ongoing_without_timer";
  } else state = "not_started";

  const trackedSeconds = totals?.workSeconds ?? getTaskTrackedSeconds(entries, task.id, profileId, now);
  const pausedSeconds = totals?.pauseSeconds ?? getTaskPausedSeconds(pauses, task.id, profileId, now);
  const terminalEnd = task.completedAt
    ? new Date(task.completedAt)
    : isTerminal
      ? new Date(task.updatedAt)
      : now;
  const elapsedSeconds = startedAt ? secondsBetween(startedAt, terminalEnd) : 0;
  const expectedSeconds = task.estimatedMinutes ? task.estimatedMinutes * 60 : null;
  const measuredSeconds = task.timerEnabled ? trackedSeconds : elapsedSeconds;
  const progressPercent = expectedSeconds
    ? Math.round((measuredSeconds / expectedSeconds) * 100)
    : null;
  const lastActivityAt = latest([
    totals?.last,
    ...personalEvents.map((event) => event.occurredAt),
    ...entries.map((entry) => entry.stoppedAt ?? entry.startedAt),
    ...pauses.map((pause) => pause.endedAt ?? pause.startedAt),
    startedAt,
  ]);

  return {
    mode: task.timerEnabled ? "timer" : "without_timer",
    state,
    startedAt,
    lastActivityAt,
    startSource,
    trackedSeconds,
    pausedSeconds,
    elapsedSeconds,
    pauseCount: totals?.pauses ?? pauses.length,
    expectedSeconds,
    progressPercent,
    isOverExpected: Boolean(expectedSeconds && measuredSeconds > expectedSeconds),
  };
}

export function isLiveExecutionState(state: TaskExecutionState): boolean {
  return [
    "working_now",
    "paused",
    "ongoing_without_timer",
    "paused_without_timer",
    "timer_stopped",
  ].includes(state);
}
