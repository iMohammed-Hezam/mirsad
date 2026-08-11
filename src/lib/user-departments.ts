import type { UserRole } from "../types";

/** الأدوار التي يجب أن ترتبط بقسم أساسي ويمكن أن تنتمي إلى عدة أقسام. */
export function isDepartmentScopedRole(role: UserRole): boolean {
  return role === "department_supervisor" || role === "employee";
}

/**
 * يعيد عضويات المستخدم بترتيب ثابت: القسم الأساسي أولًا ثم الأقسام الإضافية،
 * مع إزالة التكرار والقيم الفارغة. الأدوار العامة لا تحمل عضويات أقسام.
 */
export function normalizeUserDepartmentIds(
  role: UserRole,
  primaryDepartmentId: string | null | undefined,
  departmentIds: readonly string[] | null | undefined,
): string[] {
  if (!isDepartmentScopedRole(role)) return [];

  return [
    ...new Set(
      [primaryDepartmentId, ...(departmentIds ?? [])].filter(
        (value): value is string => Boolean(value),
      ),
    ),
  ];
}

const NON_DEPARTMENT_ORGANIZATION_LABELS: Partial<Record<UserRole, string>> = {
  super_admin: "إدارة المنصة",
  admin: "إدارة النظام",
  hr: "الموارد البشرية",
  management: "الإدارة العامة",
};

/**
 * يعرض الجهة الحقيقية للحساب دون افتراض أن كل مستخدم بلا قسم يتبع
 * الإدارة العامة. الأدوار التشغيلية بلا قسم تظهر كحالة تحتاج تصحيحًا.
 */
export function getUserOrganizationLabel(
  role: UserRole,
  departmentNames: readonly string[] = [],
): string {
  const names = [...new Set(departmentNames.map((name) => name.trim()).filter(Boolean))];
  if (names.length > 0) return names.join("، ");
  return NON_DEPARTMENT_ORGANIZATION_LABELS[role] ?? "غير محدد";
}
