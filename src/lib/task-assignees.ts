import type { AssigneeVisibility, User } from "../types";

/** الأدوار التشغيلية التي يمكن أن تستقبل مهامًا في الإصدار الحالي. */
export function isTaskAssignableUser(user: Pick<User, "role">): boolean {
  return user.role === "department_supervisor" || user.role === "employee";
}

export function canAssignUserToTask(
  actor: User | null | undefined,
  candidate: User,
  taskDepartmentId: string,
  visibility: AssigneeVisibility,
): boolean {
  if (!actor?.isActive || !candidate.isActive || !isTaskAssignableUser(candidate)) {
    return false;
  }
  if (actor.role === "super_admin" && actor.supportAccessActive) return true;
  if (actor.role !== "department_supervisor") return false;
  // يظل مشرفو الأقسام ظاهرين لبعضهم للإسناد بين الأقسام، بينما يطبق
  // إعداد الرؤية العام على الموظفين فقط.
  if (candidate.role === "department_supervisor") return true;
  if (visibility === "all_active_users") return true;
  return candidate.departmentIds.includes(taskDepartmentId);
}

export function getAssignableTaskUsers(
  actor: User | null | undefined,
  users: readonly User[],
  taskDepartmentId: string,
  visibility: AssigneeVisibility,
  existingAssigneeIds: readonly string[] = [],
): User[] {
  const historicalIds = new Set(existingAssigneeIds);
  return users
    .filter(
      (candidate) =>
        canAssignUserToTask(actor, candidate, taskDepartmentId, visibility) ||
        historicalIds.has(candidate.id),
    )
    .sort((a, b) => a.fullName.localeCompare(b.fullName, "ar"));
}
