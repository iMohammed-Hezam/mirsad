import type { TimerSummary } from "@/data/tasks/timer-history";
import type {
  SystemSettings,
  Task,
  TaskPauseEntry,
  TaskTimeEntry,
  User,
} from "@/types";
import { isTaskExecutor } from "@/lib/employee-tasks";

export function canUseTaskTimer(
  settings: Pick<SystemSettings, "taskTimerEnabled">,
  user: User | null,
  task: Task,
): boolean {
  return Boolean(
    settings.taskTimerEnabled &&
      isTaskExecutor(user) &&
      user.taskTimerEnabled &&
      task.timerEnabled &&
      task.assigneeIds.includes(user.id) &&
      !task.deletedAt &&
      !task.archivedAt &&
      task.status !== "completed" &&
      task.status !== "not_completed" &&
      task.status !== "cancelled",
  );
}

export function getTimeEntrySeconds(
  entry: TaskTimeEntry,
  now: Date = new Date(),
): number {
  if (entry.stoppedAt) return Math.max(0, entry.durationSeconds);
  return Math.max(
    0,
    Math.floor((now.getTime() - new Date(entry.startedAt).getTime()) / 1000),
  );
}

export function getTaskTrackedSeconds(
  entries: readonly TaskTimeEntry[],
  taskId: string,
  profileId: string,
  now: Date = new Date(),
): number {
  return entries
    .filter((entry) => entry.taskId === taskId && entry.profileId === profileId)
    .reduce((total, entry) => total + getTimeEntrySeconds(entry, now), 0);
}

export function formatTrackedDuration(totalSeconds: number): string {
  const safeSeconds = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safeSeconds / 3600);
  const minutes = Math.floor((safeSeconds % 3600) / 60);
  const seconds = safeSeconds % 60;
  return [hours, minutes, seconds]
    .map((value) => value.toString().padStart(2, "0"))
    .join(":");
}

export function getPauseEntrySeconds(
  pause: TaskPauseEntry,
  now: Date = new Date(),
): number {
  if (pause.endedAt) return Math.max(0, pause.durationSeconds);
  return Math.max(
    0,
    Math.floor((now.getTime() - new Date(pause.startedAt).getTime()) / 1000),
  );
}

export function getTaskPausedSeconds(
  pauses: readonly TaskPauseEntry[],
  taskId: string,
  profileId: string,
  now: Date = new Date(),
): number {
  return pauses
    .filter((pause) => pause.taskId === taskId && pause.profileId === profileId)
    .reduce((total, pause) => total + getPauseEntrySeconds(pause, now), 0);
}

export function getTaskElapsedSeconds(
  entries: readonly TaskTimeEntry[],
  task: Task,
  profileId: string,
  now: Date = new Date(),
): number {
  const firstStartedAt = entries
    .filter((entry) => entry.taskId === task.id && entry.profileId === profileId)
    .map((entry) => entry.startedAt)
    .sort()[0];
  if (!firstStartedAt) return 0;
  const end = task.completedAt
    ? new Date(task.completedAt)
    : task.status === "not_completed"
      ? new Date(task.updatedAt)
      : now;
  return Math.max(
    0,
    Math.floor((end.getTime() - new Date(firstStartedAt).getTime()) / 1000),
  );
}

export function ownerTimerTotals(summary: TimerSummary | undefined, profileId: string, now: Date) {
  if (!summary) return null;
  const owner = summary.owners.find(row => row.profile_id === profileId);
  const anchor = Date.parse(summary.as_of);
  function delta(open: { started_at: string }[]) {
    return open.reduce((sum, row) => {
      const start = Date.parse(row.started_at);
      const elapsed = (at: number) => Math.max(0, Math.floor((at - start) / 1000));
      return sum + elapsed(now.getTime()) - elapsed(anchor);
    }, 0);
  }
  return { entries: owner?.entry_count ?? 0, pauses: owner?.pause_count ?? 0,
    running: Boolean(owner?.active_entries.length), paused: Boolean(owner?.active_pauses.length),
    workSeconds: (owner?.work_seconds ?? 0) + delta(owner?.active_entries ?? []),
    pauseSeconds: (owner?.pause_seconds ?? 0) + delta(owner?.active_pauses ?? []),
    first: owner?.first_entry_at ?? null, last: owner?.last_interval_at ?? null };
}
