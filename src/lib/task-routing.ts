import type { AppNotificationType, Task, User } from "@/types";

type RoutingNotificationType = Extract<
  AppNotificationType,
  | "task_routing_submitted"
  | "task_routed_external"
  | "task_returned_internal"
  | "task_internal_activated"
  | "task_routed_direct"
>;

export interface TaskRoutingNotificationDraft {
  type: RoutingNotificationType;
  recipientId: string;
  actorId: string;
  goalId: null;
  taskId: string;
  title: string;
  message: string;
}

export function getTaskRoutingManagementRecipientIds(
  users: readonly User[],
  actorId: string,
): string[] {
  return users
    .filter(
      (user) =>
        user.isActive &&
        user.id !== actorId &&
        user.role === "management",
    )
    .map((user) => user.id);
}

export function buildTaskRoutingNotificationDrafts(input: {
  type: RoutingNotificationType;
  task: Task;
  actor: User;
  users: readonly User[];
  note?: string | null;
}): TaskRoutingNotificationDraft[] {
  const { type, task, actor, users } = input;
  const note = input.note?.trim();

  if (type === "task_routed_direct") {
    const recipientIds = new Set<string>();
    if (task.responsibleSupervisorId && task.responsibleSupervisorId !== actor.id) {
      recipientIds.add(task.responsibleSupervisorId);
    }
    for (const recipientId of getTaskRoutingManagementRecipientIds(users, actor.id)) {
      recipientIds.add(recipientId);
    }
    return [...recipientIds].map((recipientId) => ({
      type,
      recipientId,
      actorId: actor.id,
      goalId: null,
      taskId: task.id,
      title: "تم توجيه مهمة مباشرة بين قسمين",
      message: `${actor.fullName} وجّه مهمة «${task.title}» مباشرة إلى القسم المنفذ.`,
    }));
  }

  if (type === "task_internal_activated") {
    return task.routingReviewedBy && task.routingReviewedBy !== actor.id
      ? [{
          type,
          recipientId: task.routingReviewedBy,
          actorId: actor.id,
          goalId: null,
          taskId: task.id,
          title: "بدأ تجهيز المهمة داخل قسمها",
          message: `جهّز ${actor.fullName} مهمة «${task.title}» للتنفيذ داخل القسم المنشئ.`,
        }]
      : [];
  }

  if (type === "task_routing_submitted") {
    return getTaskRoutingManagementRecipientIds(users, actor.id).map((recipientId) => ({
      type,
      recipientId,
      actorId: actor.id,
      goalId: null,
      taskId: task.id,
      title: "مهمة مشتركة بانتظار التوجيه",
      message: `أرسل ${actor.fullName} مهمة «${task.title}» لتحديد القسم المنفذ.`,
    }));
  }

  const activeIds = new Set(users.filter((user) => user.isActive).map((user) => user.id));
  const requesterIds = activeIds.has(task.createdBy) && task.createdBy !== actor.id
    ? [task.createdBy]
    : [];

  if (type === "task_returned_internal") {
    return requesterIds.map((recipientId) => ({
      type,
      recipientId,
      actorId: actor.id,
      goalId: null,
      taskId: task.id,
      title: "أُعيدت المهمة إلى قسمك",
      message: `أعاد ${actor.fullName} مهمة «${task.title}» إلى القسم المنشئ بسبب: ${note ?? "لم يذكر السبب"}`,
    }));
  }

  const targetSupervisorIds = task.responsibleSupervisorId &&
      activeIds.has(task.responsibleSupervisorId) &&
      task.responsibleSupervisorId !== actor.id
    ? [task.responsibleSupervisorId]
    : [];

  return [
    ...requesterIds.map((recipientId) => ({
      type,
      recipientId,
      actorId: actor.id,
      goalId: null,
      taskId: task.id,
      title: "تم توجيه المهمة للقسم المطلوب",
      message: `وجّه ${actor.fullName} مهمة «${task.title}» إلى القسم المطلوب للتنفيذ.`,
    })),
    ...targetSupervisorIds.map((recipientId) => ({
      type,
      recipientId,
      actorId: actor.id,
      goalId: null,
      taskId: task.id,
      title: "مهمة واردة من قسم آخر",
      message: `وجّهت الإدارة إليك مهمة «${task.title}» لإدارتها أو توزيعها على فريقك.`,
    })),
  ];
}
