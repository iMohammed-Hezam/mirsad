import type { Task, TaskActivityEvent, User } from "@/types";

export type TaskReminderTarget = Pick<
  Task,
  | "approvalStatus"
  | "archivedAt"
  | "assigneeIds"
  | "deletedAt"
  | "departmentId"
  | "executingDepartmentId"
  | "id"
  | "requestingDepartmentId"
  | "responsibleSupervisorId"
  | "routingStatus"
  | "status"
  | "title"
>;

export const TASK_REMINDER_COOLDOWN_MS = 2 * 60 * 60 * 1000;

export const TASK_REMINDER_PRESETS = [
  "لم تبدأ المهمة بعد، هل يوجد عائق؟",
  "نرجو تحديث حالة المهمة.",
  "موعد الاستحقاق قريب، نرجو المتابعة.",
] as const;

const TERMINAL_TASK_STATUSES = new Set<Task["status"]>([
  "completed",
  "not_completed",
  "cancelled",
]);

export function getTaskReminderRecipients(
  task: TaskReminderTarget,
  users: readonly User[],
): User[] {
  const assigneeIds = new Set(task.assigneeIds);
  return users.filter(
    (user) => user.isActive && user.role === "employee" && assigneeIds.has(user.id),
  );
}

export function canSendTaskReminder(
  actor: User | null | undefined,
  task: TaskReminderTarget,
  users: readonly User[],
): boolean {
  if (!actor?.isActive || actor.role !== "department_supervisor") return false;
  if (task.deletedAt || task.archivedAt || task.approvalStatus !== "approved") return false;
  if (TERMINAL_TASK_STATUSES.has(task.status)) return false;
  if (["pending_management", "returned_internal"].includes(task.routingStatus)) return false;
  const actorDepartments = new Set(
    [actor.departmentId, ...actor.departmentIds].filter(
      (departmentId): departmentId is string => Boolean(departmentId),
    ),
  );
  const managesTask =
    task.responsibleSupervisorId === actor.id ||
    actorDepartments.has(task.departmentId) ||
    actorDepartments.has(task.requestingDepartmentId) ||
    actorDepartments.has(task.executingDepartmentId);
  return managesTask && getTaskReminderRecipients(task, users).length > 0;
}

export function getLatestTaskReminder(
  taskId: string,
  events: readonly TaskActivityEvent[],
): TaskActivityEvent | null {
  return events
    .filter((event) => event.taskId === taskId && event.eventType === "reminder_sent")
    .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt))[0] ?? null;
}

export function getTaskReminderCooldownRemainingMs(
  taskId: string,
  events: readonly TaskActivityEvent[],
  now = new Date(),
): number {
  const latest = getLatestTaskReminder(taskId, events);
  if (!latest) return 0;
  return Math.max(
    0,
    new Date(latest.occurredAt).getTime() + TASK_REMINDER_COOLDOWN_MS - now.getTime(),
  );
}

export function validateTaskReminderMessage(rawMessage: string): string {
  const message = rawMessage.trim();
  if (message.length < 3) throw new Error("اكتب رسالة تنبيه واضحة من 3 أحرف على الأقل");
  if (message.length > 500) throw new Error("رسالة التنبيه أطول من 500 حرف");
  return message;
}
