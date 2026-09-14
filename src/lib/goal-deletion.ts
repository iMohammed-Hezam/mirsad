import type {
  DeletePendingGoalInput,
  DeletionReasonCode,
  Goal,
  Task,
} from "@/types";
import {
  DELETION_REASON_LABELS,
  getDeletionReasonError,
  isDeletionReasonCode,
  normalizeDeletionReason,
} from "@/lib/deletion-reason";

export const GOAL_DELETION_REASON_LABELS: Record<DeletionReasonCode, string> =
  DELETION_REASON_LABELS;

export function isGoalDeletionReasonCode(value: string): value is DeletionReasonCode {
  return isDeletionReasonCode(value);
}

export function getPendingGoalDeletionReasonError(
  input: Pick<DeletePendingGoalInput, "reasonDetails"> & { reasonCode: string },
): string | null {
  return getDeletionReasonError(input);
}

export function normalizePendingGoalDeletionInput(
  input: DeletePendingGoalInput,
): DeletePendingGoalInput {
  return normalizeDeletionReason(input);
}

export function getPendingGoalDeletionRelationshipError(
  goalId: string,
  goals: readonly Goal[],
  tasks: readonly Task[],
): string | null {
  if (tasks.some((task) => task.goalId === goalId && task.deletedAt === null)) {
    return "لا يمكن حذف هدف مرتبط بمهام.";
  }
  if (goals.some((goal) => goal.parentGoalId === goalId && goal.deletedAt === null)) {
    return "لا يمكن حذف هدف يحتوي على أهداف فرعية.";
  }
  return null;
}
