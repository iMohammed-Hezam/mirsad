import {
  DELETION_REASON_CODES,
  type DeletionReasonCode,
} from "@/types";

export const DELETION_REASON_LABELS: Record<DeletionReasonCode, string> = {
  created_by_mistake: "أُنشئت بالخطأ",
  duplicate: "مكررة",
  invalid_data: "بيانات غير صحيحة",
  no_longer_needed: "لم تعد مطلوبة",
  other: "أخرى",
};

export function isDeletionReasonCode(value: string): value is DeletionReasonCode {
  return DELETION_REASON_CODES.some((reason) => reason === value);
}

export function getDeletionReasonError(input: {
  reasonCode: string;
  reasonDetails?: string;
}): string | null {
  if (!isDeletionReasonCode(input.reasonCode)) {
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

export function normalizeDeletionReason<T extends {
  reasonCode: DeletionReasonCode;
  reasonDetails?: string;
}>(input: T): T {
  const reasonDetails = input.reasonDetails?.trim();
  const normalized = { ...input };
  if (reasonDetails) normalized.reasonDetails = reasonDetails;
  else delete normalized.reasonDetails;
  return normalized;
}
