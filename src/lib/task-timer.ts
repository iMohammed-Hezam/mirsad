import type { SystemSettings, Task, TaskTimeEntry, User } from "@/types";

export function canUseTaskTimer(
  settings: Pick<SystemSettings, "taskTimerEnabled">,
  user: User | null,
  task: Task,
): boolean {
  return Boolean(
    settings.taskTimerEnabled &&
      user?.isActive &&
      user.role === "employee" &&
      user.taskTimerEnabled &&
      task.assigneeIds.includes(user.id) &&
      !task.deletedAt &&
      !task.archivedAt &&
      task.status !== "completed" &&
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
