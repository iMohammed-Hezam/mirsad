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
