import type { Department, User } from "@/types";

export type DepartmentSupervisorResolution =
  | { state: "no_supervisor"; supervisorId: null }
  | { state: "automatic"; supervisorId: string }
  | { state: "selection_required"; supervisorId: null }
  | { state: "configuration_error"; supervisorId: null };

/**
 * يحدد سلوك حقل المشرف من إعداد القسم والعدد الفعلي للحسابات النشطة.
 * يبقى القرار مركزيًا حتى تتطابق الواجهة والاختبارات وقواعد الخادم.
 */
export function resolveDepartmentSupervisor(
  department: Pick<Department, "supervisionMode"> | undefined,
  supervisors: readonly Pick<User, "id">[],
): DepartmentSupervisorResolution {
  if (supervisors.length === 0) {
    return { state: "no_supervisor", supervisorId: null };
  }
  if (supervisors.length === 1) {
    return { state: "automatic", supervisorId: supervisors[0].id };
  }
  if (department?.supervisionMode === "multiple") {
    return { state: "selection_required", supervisorId: null };
  }
  return { state: "configuration_error", supervisorId: null };
}
