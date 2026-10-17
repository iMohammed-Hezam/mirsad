import type {
  AppNotification,
  SystemSettings,
  Task,
  User,
} from "@/types";

export type TaskCollaborationFilter =
  | "all"
  | "internal"
  | "shared"
  | "requested"
  | "executed"
  | "incoming"
  | "outgoing";

export function isSharedTask(task: Pick<Task, "requestingDepartmentId" | "executingDepartmentId" | "routingStatus">): boolean {
  return (
    task.requestingDepartmentId !== task.executingDepartmentId ||
    task.routingStatus !== "not_required"
  );
}

/** يطابق فلاتر مساهمة الأقسام مع نفس التعريف المستخدم في بطاقات لوحة القسم. */
export function matchesTaskCollaborationFilter(
  task: Pick<Task, "parentTaskId" | "requestingDepartmentId" | "executingDepartmentId" | "routingStatus">,
  filter: string,
  departmentIds: readonly string[],
): boolean {
  const shared = isSharedTask(task);
  if (filter === "all") return true;
  if (filter === "internal") return !shared;
  if (filter === "shared") return shared;

  // بطاقتا «طلبها القسم» و«نفذها القسم» تحسبان المهام الرئيسية فقط.
  if (filter === "requested") {
    return task.parentTaskId === null && departmentIds.includes(task.requestingDepartmentId);
  }
  if (filter === "executed") {
    return task.parentTaskId === null && departmentIds.includes(task.executingDepartmentId);
  }
  if (filter === "incoming") {
    return (
      shared &&
      departmentIds.includes(task.executingDepartmentId) &&
      !departmentIds.includes(task.requestingDepartmentId)
    );
  }
  if (filter === "outgoing") {
    return (
      shared &&
      departmentIds.includes(task.requestingDepartmentId) &&
      !departmentIds.includes(task.executingDepartmentId)
    );
  }
  return true;
}

export function canSupervisorRouteDirectly(
  settings: Pick<SystemSettings, "crossDepartmentRoutingMode">,
  supervisor: Pick<User, "role" | "crossDepartmentRoutingOverride" | "directRoutingDepartmentIds">,
  targetDepartmentId: string,
): boolean {
  if (supervisor.role !== "department_supervisor") return false;
  if (supervisor.crossDepartmentRoutingOverride === "management_approval") return false;
  if (supervisor.crossDepartmentRoutingOverride === "direct_all") return true;
  if (supervisor.crossDepartmentRoutingOverride === "direct_selected") {
    return (supervisor.directRoutingDepartmentIds ?? []).includes(targetDepartmentId);
  }
  return (settings.crossDepartmentRoutingMode ?? "management_approval") === "direct";
}

type TaskParticipantScope = Pick<
  Task,
  | "createdBy"
  | "assigneeIds"
  | "responsibleSupervisorId"
  | "requestingDepartmentId"
  | "executingDepartmentId"
>;

export function getTaskParticipantIds(
  task: TaskParticipantScope,
  users: readonly User[],
): string[] {
  const ids = new Set<string>([
    task.createdBy,
    ...task.assigneeIds,
    ...(task.responsibleSupervisorId ? [task.responsibleSupervisorId] : []),
  ]);
  for (const user of users) {
    if (!user.isActive) continue;
    if (user.role === "management") ids.add(user.id);
    if (
      user.role === "department_supervisor" &&
      user.departmentIds.some((departmentId) =>
        [task.requestingDepartmentId, task.executingDepartmentId].includes(departmentId),
      )
    ) {
      ids.add(user.id);
    }
  }
  return [...ids];
}

export function canAccessTaskConversation(
  user: User | null | undefined,
  task: Task,
): boolean {
  if (!user?.isActive) return false;
  if (user.role === "management") return true;
  if (user.role === "super_admin") return Boolean(user.supportAccessActive);
  if (user.role === "department_supervisor") {
    return (
      user.id === task.responsibleSupervisorId ||
      user.departmentIds.includes(task.requestingDepartmentId) ||
      user.departmentIds.includes(task.executingDepartmentId) ||
      task.assigneeIds.includes(user.id)
    );
  }
  return user.role === "employee" && task.assigneeIds.includes(user.id);
}

export function buildTaskCompletionNotifications(input: {
  task: Task;
  actor: User;
  users: readonly User[];
  createdAt: string;
  createId: () => string;
}): AppNotification[] {
  const { task, actor, users, createdAt, createId } = input;
  const recipientIds = new Set<string>();

  if (task.createdBy !== actor.id) recipientIds.add(task.createdBy);
  if (task.responsibleSupervisorId && task.responsibleSupervisorId !== actor.id) {
    recipientIds.add(task.responsibleSupervisorId);
  }
  for (const user of users) {
    if (!user.isActive || user.id === actor.id || user.role !== "department_supervisor") continue;
    if (
      user.departmentIds.includes(task.requestingDepartmentId) ||
      user.departmentIds.includes(task.executingDepartmentId)
    ) {
      recipientIds.add(user.id);
    }
  }

  const activeIds = new Set(users.filter((user) => user.isActive).map((user) => user.id));
  return [...recipientIds]
    .filter((recipientId) => activeIds.has(recipientId))
    .map((recipientId) => ({
      id: createId(),
      type: "task_completed" as const,
      recipientId,
      actorId: actor.id,
      goalId: null,
      taskId: task.id,
      taskMessageId: null,
      title: isSharedTask(task) ? "اكتملت مهمة مشتركة" : "تم إنجاز المهمة",
      message: `أكمل ${actor.fullName} مهمة «${task.title}».`,
      readAt: null,
      createdAt,
    }));
}
