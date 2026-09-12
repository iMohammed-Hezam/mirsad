import {
  type DeletePendingTaskInput,
  type TaskDeletionReasonCode,
} from "@/types";
import {
  DELETION_REASON_LABELS,
  getDeletionReasonError,
  isDeletionReasonCode,
  normalizeDeletionReason,
} from "@/lib/deletion-reason";

export const TASK_DELETION_REASON_LABELS: Record<TaskDeletionReasonCode, string> =
  DELETION_REASON_LABELS;

export function isTaskDeletionReasonCode(value: string): value is TaskDeletionReasonCode {
  return isDeletionReasonCode(value);
}

export function getPendingTaskDeletionReasonError(
  input: Pick<DeletePendingTaskInput, "reasonDetails"> & { reasonCode: string },
): string | null {
  return getDeletionReasonError(input);
}

export function normalizePendingTaskDeletionInput(
  input: DeletePendingTaskInput,
): DeletePendingTaskInput {
  return normalizeDeletionReason(input);
}
