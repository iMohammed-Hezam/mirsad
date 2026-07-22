import type { Task, TaskStatus, User } from "@/types";

export const EMPLOYEE_TASK_STATUSES = [
  "in_progress",
  "on_hold",
  "completed",
] as const satisfies readonly TaskStatus[];

/**
 * الموظف لا يغيّر بيانات المهمة؛ يمكنه فقط تحريك مهمته المسندة بين
 * حالات التشغيل المحددة. حالة التأخير آلية، لذلك لا يمكن استبدالها يدويًا.
 */
export function getEmployeeTaskStatusOptions(task: Task): TaskStatus[] {
  if (
    task.deletedAt ||
    task.archivedAt ||
    task.status === "cancelled" ||
    task.status === "completed" ||
    task.status === "not_completed"
  ) {
    return [];
  }
  if (task.status === "overdue") return ["completed"];
  if (task.status === "not_started") return ["in_progress", "on_hold", "completed"];
  if (task.status === "in_progress") return ["on_hold", "completed"];
  if (task.status === "on_hold") return ["in_progress", "completed"];
  return [];
}

export function canEmployeeUpdateTaskStatus(
  user: User | null | undefined,
  task: Task,
  nextStatus: TaskStatus,
): boolean {
  return Boolean(
    user?.isActive &&
      user.role === "employee" &&
      task.assigneeIds.includes(user.id) &&
      getEmployeeTaskStatusOptions(task).includes(nextStatus),
  );
}

export function getTaskRelatedUserIds(tasks: readonly Task[]): Set<string> {
  const ids = new Set<string>();
  for (const task of tasks) {
    ids.add(task.createdBy);
    for (const assigneeId of task.assigneeIds) ids.add(assigneeId);
  }
  return ids;
}
