import {
  TASK_DELETION_REASON_CODES,
  type DeletePendingTaskInput,
  type TaskDeletionReasonCode,
} from "@/types";

export const TASK_DELETION_REASON_LABELS: Record<TaskDeletionReasonCode, string> = {
  created_by_mistake: "أُنشئت بالخطأ",
  duplicate: "مكررة",
  invalid_data: "بيانات غير صحيحة",
  no_longer_needed: "لم تعد مطلوبة",
  other: "أخرى",
};

export function isTaskDeletionReasonCode(value: string): value is TaskDeletionReasonCode {
  return TASK_DELETION_REASON_CODES.some((reason) => reason === value);
}

export function getPendingTaskDeletionReasonError(
  input: Pick<DeletePendingTaskInput, "reasonDetails"> & { reasonCode: string },
): string | null {
  if (!isTaskDeletionReasonCode(input.reasonCode)) {
    return "يرجى تحديد سبب حذف صحيح.";
  }

  const details = input.reasonDetails?.trim() ?? "";
  if (input.reasonCode === "other" && details.length === 0) {
    return "اكتب تفاصيل سبب الحذف.";
  }
  if (details.length > 0 && details.length < 5) {
    return "تفاصيل سبب الحذف يجب ألا تقل عن 5 أحرف.";
  }
  if (details.length > 500) {
    return "تفاصيل سبب الحذف يجب ألا تتجاوز 500 حرف.";
  }
  return null;
}

export function normalizePendingTaskDeletionInput(
  input: DeletePendingTaskInput,
): DeletePendingTaskInput {
  const reasonDetails = input.reasonDetails?.trim();
  return {
    taskId: input.taskId,
    reasonCode: input.reasonCode,
    ...(reasonDetails ? { reasonDetails } : {}),
  };
}
