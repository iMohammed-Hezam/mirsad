import { canAccessRoute, canViewGoalWithApproval } from "./permissions";
import type {
  AppNotificationType,
  Goal,
  SystemSettings,
  User,
} from "@/types";

type GoalNotificationType = Extract<
  AppNotificationType,
  | "goal_approval_submitted"
  | "goal_approval_resubmitted"
  | "goal_approved"
  | "goal_changes_requested"
  | "goal_rejected"
>;

export interface GoalNotificationDraft {
  type: GoalNotificationType;
  recipientId: string;
  actorId: string;
  goalId: string;
  taskId: null;
  title: string;
  message: string;
}

export function getGoalApproverRecipientIds(
  users: readonly User[],
  settings: SystemSettings,
  actorId: string,
): string[] {
  return users
    .filter((user) => {
      if (!user.isActive || user.id === actorId) return false;
      const managementAllowed =
        ["management", "management_and_specific"].includes(settings.goalApproverMode) &&
        user.role === "management";
      const specificallyAllowed =
        ["specific_users", "management_and_specific"].includes(settings.goalApproverMode) &&
        settings.goalApproverIds.includes(user.id);
      return managementAllowed || specificallyAllowed;
    })
    .map((user) => user.id);
}

export function getGoalOutcomeRecipientIds(
  goal: Goal,
  users: readonly User[],
  actorId: string,
): string[] {
  const activeUserIds = new Set(users.filter((user) => user.isActive).map((user) => user.id));
  return [...new Set([goal.createdBy, goal.ownerId])].filter(
    (recipientId) => recipientId !== actorId && activeUserIds.has(recipientId),
  );
}

export function buildGoalNotificationDrafts(input: {
  type: GoalNotificationType;
  goal: Goal;
  actor: User;
  users: readonly User[];
  settings: SystemSettings;
  note?: string | null;
}): GoalNotificationDraft[] {
  const { type, goal, actor, users, settings } = input;
  const note = input.note?.trim();
  const forApprovers = ["goal_approval_submitted", "goal_approval_resubmitted"].includes(type);
  const recipientIds = forApprovers
    ? getGoalApproverRecipientIds(users, settings, actor.id)
    : getGoalOutcomeRecipientIds(goal, type === "goal_approved"
      ? users.filter((user) => canAccessRoute(user, `/goals/${goal.id}`) && canViewGoalWithApproval(user, goal, settings))
      : users, actor.id);

  const copy: Record<GoalNotificationType, { title: string; message: string }> = {
    goal_approval_submitted: {
      title: "هدف جديد بانتظار اعتمادك",
      message: `أرسل ${actor.fullName} هدف «${goal.title}» للمراجعة.`,
    },
    goal_approval_resubmitted: {
      title: "أُعيد إرسال هدف للاعتماد",
      message: `عدّل ${actor.fullName} هدف «${goal.title}» وأعاده للمراجعة.`,
    },
    goal_approved: {
      title: "تم اعتماد الهدف",
      message: `اعتمد ${actor.fullName} هدف «${goal.title}»، ويمكن الآن بدء العمل وربط المهام.`,
    },
    goal_changes_requested: {
      title: "هدف يحتاج إلى تعديل",
      message: `أعاد ${actor.fullName} هدف «${goal.title}» للتعديل${note ? `: ${note}` : "."}`,
    },
    goal_rejected: {
      title: "تم رفض الهدف",
      message: `رفض ${actor.fullName} هدف «${goal.title}»${note ? `: ${note}` : "."}`,
    },
  };

  return recipientIds.map((recipientId) => ({
    type,
    recipientId,
    actorId: actor.id,
    goalId: goal.id,
    taskId: null,
    ...copy[type],
  }));
}
