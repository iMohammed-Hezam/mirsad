import type { AppNotification } from "@/types";

type NotificationDestination = Pick<
  AppNotification,
  "type" | "taskId" | "taskMessageId" | "goalId" | "weeklyRevisionId"
>;

export function getNotificationHref(notification: NotificationDestination): string {
  if (notification.type.startsWith("weekly_plan_")) {
    return notification.weeklyRevisionId
      ? `/plan-setup?revision=${encodeURIComponent(notification.weeklyRevisionId)}`
      : "/plan-setup";
  }
  if (
    notification.type === "task_approval_submitted" ||
    notification.type === "task_approval_resubmitted"
  ) {
    return notification.taskId
      ? `/task-approvals?taskId=${encodeURIComponent(notification.taskId)}`
      : "/task-approvals";
  }
  if (notification.type === "task_routing_submitted") return "/task-routing";
  if (notification.taskId) {
    const messageAnchor = notification.taskMessageId
      ? `#task-message-${notification.taskMessageId}`
      : "";
    return `/tasks/${notification.taskId}${messageAnchor}`;
  }
  return `/goals/${notification.goalId}`;
}
