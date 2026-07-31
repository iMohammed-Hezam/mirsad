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
