import type { Department, Goal, Task, User, UserRole } from "../types";
import { isTaskAssignableUser } from "./task-assignees";
import type { AssigneeVisibility } from "../types";

export const PERMISSIONS = [
  "dashboard:view_all",
  "dashboard:view_department",
  "goals:view",
  "goals:create",
  "goals:update",
  "goals:delete",
  "tasks:view",
  "tasks:create",
  "tasks:update",
  "tasks:delete",
  "calendar:view",
  "reports:view",
  "reports:export",
  "archive:view",
  "archive:update",
  "users:manage",
  "departments:manage",
  "settings:manage",
  "integrations:manage",
] as const;

export type Permission = (typeof PERMISSIONS)[number];

const ADMIN_PERMISSIONS = [...PERMISSIONS] as const;
const MANAGEMENT_PERMISSIONS = [
  "dashboard:view_all",
  "dashboard:view_department",
  "goals:view",
  "tasks:view",
  "calendar:view",
  "reports:view",
  "reports:export",
  "archive:view",
] as const satisfies readonly Permission[];
const SUPERVISOR_PERMISSIONS = [
  "dashboard:view_department",
  "goals:view",
  "goals:create",
  "goals:update",
  "goals:delete",
  "tasks:view",
  "tasks:create",
  "tasks:update",
  "tasks:delete",
  "calendar:view",
  "reports:view",
  "reports:export",
  "archive:view",
] as const satisfies readonly Permission[];
const EMPLOYEE_PERMISSIONS = [
  "tasks:view",
  "calendar:view",
] as const satisfies readonly Permission[];

export const ROLE_PERMISSIONS: Record<UserRole, readonly Permission[]> = {
  admin: ADMIN_PERMISSIONS,
  management: MANAGEMENT_PERMISSIONS,
  department_supervisor: SUPERVISOR_PERMISSIONS,
  employee: EMPLOYEE_PERMISSIONS,
};

export const ADMIN_ONLY_ROUTES = [
  "/admin",
  "/admin/users",
  "/admin/departments",
  "/admin/settings",
  "/admin/setup",
  "/admin/connection",
  "/admin/integrations",
] as const;

export class AuthorizationError extends Error {
  constructor(message = "ليس لديك صلاحية لتنفيذ هذا الإجراء") {
    super(message);
    this.name = "AuthorizationError";
  }
}

export function hasPermission(
  user: User | null | undefined,
  permission: Permission,
): boolean {
  return Boolean(user?.isActive && ROLE_PERMISSIONS[user.role].includes(permission));
}

export function assertPermission(
  user: User | null | undefined,
  permission: Permission,
): asserts user is User {
  if (!hasPermission(user, permission)) {
    throw new AuthorizationError();
  }
}

export function canAccessDepartment(
  user: User | null | undefined,
  departmentId: string,
): boolean {
  if (!user?.isActive) return false;
  if (user.role === "admin" || user.role === "management") return true;
  return user.departmentId === departmentId;
}

export function canViewGoal(user: User | null | undefined, goal: Goal): boolean {
  return hasPermission(user, "goals:view") && canAccessDepartment(user, goal.departmentId);
}

export function canEditGoal(user: User | null | undefined, goal: Goal): boolean {
  if (!user?.isActive || goal.deletedAt !== null) return false;
  if (user.role === "admin") return true;
  return (
    user.role === "department_supervisor" &&
    user.departmentId === goal.departmentId &&
    goal.archivedAt === null &&
    goal.status !== "archived"
  );
}

export function canCreateGoalInDepartment(
  user: User | null | undefined,
  departmentId: string,
): boolean {
  return (
    hasPermission(user, "goals:create") && canAccessDepartment(user, departmentId)
  );
}

export function canViewTask(user: User | null | undefined, task: Task): boolean {
  if (!hasPermission(user, "tasks:view") || task.deletedAt !== null) return false;
  if (user?.role === "employee") return task.assigneeIds.includes(user.id);
  if (
    user?.role === "department_supervisor" &&
    task.assigneeIds.includes(user.id)
  ) {
    return true;
  }
  if (
    user?.role === "department_supervisor" &&
    task.requestingDepartmentId === user.departmentId
  ) {
    return true;
  }
  return canAccessDepartment(user, task.departmentId);
}

export function canEditTask(user: User | null | undefined, task: Task): boolean {
  if (!user?.isActive || task.deletedAt !== null) return false;
  if (user.role === "admin") return true;
  return (
    user.role === "department_supervisor" &&
    user.departmentId === task.departmentId &&
    task.archivedAt === null
  );
}

export function canCreateTaskInDepartment(
  user: User | null | undefined,
  departmentId: string,
): boolean {
  return (
    hasPermission(user, "tasks:create") && canAccessDepartment(user, departmentId)
  );
}

export function canEditArchivedData(user: User | null | undefined): boolean {
  return hasPermission(user, "archive:update");
}

export function filterAccessibleGoals(user: User | null, goals: readonly Goal[]): Goal[] {
  if (!user) return [];
  return goals.filter((goal) => canViewGoal(user, goal));
}

export function filterAccessibleTasks(user: User | null, tasks: readonly Task[]): Task[] {
  if (!user) return [];
  return tasks.filter((task) => canViewTask(user, task));
}

export function filterAccessibleDepartments(
  user: User | null,
  departments: readonly Department[],
): Department[] {
  if (!user?.isActive) return [];
  if (user.role === "department_supervisor") {
    // أسماء الأقسام لازمة لاختيار المشرف المستلم عند الإسناد البيني؛
    // صلاحيات قراءة الأهداف والمهام تبقى محكومة بدوالها المستقلة.
    return departments.filter((department) => department.isActive);
  }
  if (user.role === "employee") {
    return departments.filter((department) => user.departmentIds.includes(department.id));
  }
  return [...departments];
}

export function filterAccessibleUsers(
  user: User | null,
  users: readonly User[],
  supervisorAssigneeVisibility: AssigneeVisibility = "department_only",
): User[] {
  if (!user?.isActive) return [];
  if (user.role === "department_supervisor") {
    if (supervisorAssigneeVisibility === "all_active_users") {
      return users.filter(
        (candidate) => candidate.isActive && isTaskAssignableUser(candidate),
      );
    }
    return users.filter(
      (candidate) =>
        candidate.isActive &&
        (candidate.role === "department_supervisor" ||
          (user.departmentId
            ? candidate.departmentIds.includes(user.departmentId)
            : false)),
    );
  }
  if (user.role === "employee") return users.filter((candidate) => candidate.id === user.id);
  return [...users];
}

/** مساعد للـ middleware أو التخطيط؛ لا يغني عن فحص الخادم في وضع Supabase. */
export function canAccessRoute(user: User | null | undefined, pathname: string): boolean {
  if (!user?.isActive) return false;
  if (user.role === "employee") {
    if (["/employee", "/my-tasks", "/calendar", "/profile"].includes(pathname)) {
      return true;
    }
    return /^\/tasks\/[^/]+$/.test(pathname);
  }
  if (ADMIN_ONLY_ROUTES.some((route) => pathname === route || pathname.startsWith(`${route}/`))) {
    return user.role === "admin";
  }
  return true;
}
