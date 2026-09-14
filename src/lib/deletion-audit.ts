import {
  GOAL_APPROVAL_STATUS_LABELS,
  GOAL_STATUS_LABELS,
  ROLE_LABELS,
  TASK_APPROVAL_STATUS_LABELS,
  TASK_STATUS_LABELS,
  USER_ROLES,
  type DeletionAuditDeleteMode,
  type DeletionAuditEntityType,
  type DeletionAuditReasonCode,
  type UserRole,
} from "@/types";

export const DELETION_AUDIT_REASON_LABELS: Record<DeletionAuditReasonCode, string> = {
  created_by_mistake: "أُنشئ بالخطأ",
  duplicate: "مكرر",
  invalid_data: "بيانات غير صحيحة",
  no_longer_needed: "لم يعد مطلوبًا",
  staging_demo_cleanup: "تنظيف بيانات النسخة التجريبية",
  other: "أخرى",
};

export const DELETION_AUDIT_ENTITY_LABELS: Record<DeletionAuditEntityType, string> = {
  task: "مهمة",
  goal: "هدف",
};

export const DELETION_AUDIT_MODE_LABELS: Record<DeletionAuditDeleteMode, string> = {
  soft: "حذف عادي",
  hard: "حذف صيانة",
};

export function getDeletionAuditRoleLabel(role: string): string {
  return USER_ROLES.includes(role as UserRole)
    ? ROLE_LABELS[role as UserRole]
    : role || "دور غير معروف";
}

export function getDeletionAuditStateLabel(
  entityType: DeletionAuditEntityType,
  state: string,
): string {
  if (entityType === "task" && state in TASK_STATUS_LABELS) {
    return TASK_STATUS_LABELS[state as keyof typeof TASK_STATUS_LABELS];
  }
  if (entityType === "goal" && state in GOAL_STATUS_LABELS) {
    return GOAL_STATUS_LABELS[state as keyof typeof GOAL_STATUS_LABELS];
  }
  return state;
}

export function getDeletionAuditApprovalLabel(
  entityType: DeletionAuditEntityType,
  approvalState: string,
): string {
  if (entityType === "task" && approvalState in TASK_APPROVAL_STATUS_LABELS) {
    return TASK_APPROVAL_STATUS_LABELS[
      approvalState as keyof typeof TASK_APPROVAL_STATUS_LABELS
    ];
  }
  if (entityType === "goal" && approvalState in GOAL_APPROVAL_STATUS_LABELS) {
    return GOAL_APPROVAL_STATUS_LABELS[
      approvalState as keyof typeof GOAL_APPROVAL_STATUS_LABELS
    ];
  }
  return approvalState;
}

export function getDeletionAuditDateBounds(dateFrom?: string, dateTo?: string): {
  from?: string;
  toExclusive?: string;
} {
  const bounds: { from?: string; toExclusive?: string } = {};
  if (dateFrom) bounds.from = `${dateFrom}T00:00:00.000Z`;
  if (dateTo) {
    const nextDay = new Date(`${dateTo}T00:00:00.000Z`);
    nextDay.setUTCDate(nextDay.getUTCDate() + 1);
    bounds.toExclusive = nextDay.toISOString();
  }
  return bounds;
}
