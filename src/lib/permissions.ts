import type { Department, Goal, SystemSettings, Task, User, UserRole } from "../types";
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
  "tasks:create",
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

/** الأقسام التي يشرف عليها المستخدم، مع ضمان إدراج القسم الأساسي للتوافق. */
export function getSupervisorDepartmentIds(
  user: User | null | undefined,
): string[] {
  if (!user?.isActive || user.role !== "department_supervisor") return [];
  return Array.from(
    new Set(
      [user.departmentId, ...user.departmentIds].filter(
        (departmentId): departmentId is string => Boolean(departmentId),
      ),
    ),
  );
}

/** نطاق الأهداف يدعم كل الأقسام المسندة للمشرف، وليس القسم الأساسي فقط. */
export function canAccessGoalDepartment(
  user: User | null | undefined,
  departmentId: string,
): boolean {
  if (!user?.isActive) return false;
  if (user.role === "admin" || user.role === "management") return true;
  return getSupervisorDepartmentIds(user).includes(departmentId);
}

export function canViewGoal(user: User | null | undefined, goal: Goal): boolean {
  return hasPermission(user, "goals:view") && canAccessGoalDepartment(user, goal.departmentId);
}

export function canApproveGoals(
  user: User | null | undefined,
  settings: Pick<SystemSettings, "goalApprovalEnabled" | "goalApproverMode" | "goalApproverIds">,
): boolean {
  if (!user?.isActive || !settings.goalApprovalEnabled) return false;
  if (user.role === "admin") return true;
  const selected = settings.goalApproverIds.includes(user.id);
  if (settings.goalApproverMode === "specific_users") return selected;
  if (settings.goalApproverMode === "management_and_specific") {
    return user.role === "management" || selected;
  }
  return user.role === "management";
}

export function canViewGoalWithApproval(
  user: User | null | undefined,
  goal: Goal,
  settings: Pick<SystemSettings, "goalApprovalEnabled" | "goalApproverMode" | "goalApproverIds">,
): boolean {
  return canApproveGoals(user, settings) || canViewGoal(user, goal);
}

export function canEditGoal(user: User | null | undefined, goal: Goal): boolean {
  if (!user?.isActive || goal.deletedAt !== null) return false;
  if (user.role === "admin") return true;
  return (
    user.role === "department_supervisor" &&
    getSupervisorDepartmentIds(user).includes(goal.departmentId) &&
    goal.approvalStatus !== "pending" &&
    goal.approvalStatus !== "rejected" &&
    goal.archivedAt === null &&
    goal.status !== "archived"
  );
}

export function canCreateGoalInDepartment(
  user: User | null | undefined,
  departmentId: string,
): boolean {
  return (
    hasPermission(user, "goals:create") && canAccessGoalDepartment(user, departmentId)
  );
}

export function canViewTask(user: User | null | undefined, task: Task): boolean {
  if (!hasPermission(user, "tasks:view") || task.deletedAt !== null) return false;
  if (user?.role === "employee") {
    return task.assigneeIds.includes(user.id) || task.createdBy === user.id;
  }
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
  if (task.approvalStatus !== "approved") return false;
  if (user.role === "admin") return true;
  if (task.routingStatus !== "not_required") return false;
  return (
    user.role === "department_supervisor" &&
    user.departmentId === task.departmentId &&
    task.archivedAt === null
  );
}

export function canReviewTaskRouting(
  user: User | null | undefined,
  task: Task,
): boolean {
  return Boolean(
    user?.isActive &&
      (user.role === "admin" || user.role === "management") &&
      task.routingStatus === "pending_management" &&
      task.deletedAt === null,
  );
}

export function canActivateReturnedTask(
  user: User | null | undefined,
  task: Task,
): boolean {
  return Boolean(
    user?.isActive &&
      user.role === "department_supervisor" &&
      user.departmentId === task.requestingDepartmentId &&
      task.createdBy === user.id &&
      task.routingStatus === "returned_internal" &&
      task.deletedAt === null,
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

export function canSubmitEmployeeTaskInDepartment(
  user: User | null | undefined,
  departmentId: string,
): boolean {
  return Boolean(
    user?.isActive &&
      user.role === "employee" &&
      user.departmentIds.includes(departmentId),
  );
}

export function canReviewTaskApproval(
  user: User | null | undefined,
  task: Task,
): boolean {
  if (!user?.isActive || task.deletedAt !== null || task.approvalStatus !== "pending") {
    return false;
  }
  if (user.role === "admin") return true;
  return (
    user.role === "department_supervisor" &&
    user.departmentIds.includes(task.departmentId)
  );
}

export function canEditOwnTaskSubmission(
  user: User | null | undefined,
  task: Task,
): boolean {
  return Boolean(
    user?.isActive &&
      user.role === "employee" &&
      task.createdBy === user.id &&
      task.approvalStatus === "changes_requested" &&
      task.deletedAt === null,
  );
}

export function canEditArchivedData(user: User | null | undefined): boolean {
  return hasPermission(user, "archive:update");
}

export function filterAccessibleGoals(user: User | null, goals: readonly Goal[]): Goal[] {
  if (!user) return [];
  return goals.filter((goal) => canViewGoal(user, goal));
}

export function filterAccessibleGoalsWithApproval(
  user: User | null,
  goals: readonly Goal[],
  settings: Pick<SystemSettings, "goalApprovalEnabled" | "goalApproverMode" | "goalApproverIds">,
): Goal[] {
  if (!user) return [];
  return goals.filter((goal) => canViewGoalWithApproval(user, goal, settings));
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
    const supervisorDepartmentIds = getSupervisorDepartmentIds(user);
    if (supervisorAssigneeVisibility === "all_active_users") {
      return users.filter(
        (candidate) => candidate.isActive && isTaskAssignableUser(candidate),
      );
    }
    return users.filter(
      (candidate) =>
        candidate.isActive &&
        (candidate.role === "department_supervisor" ||
          candidate.departmentIds.some((departmentId) =>
            supervisorDepartmentIds.includes(departmentId),
          )),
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
    if (pathname === "/tasks/new") return true;
    if (/^\/tasks\/[^/]+\/edit$/.test(pathname)) return true;
    if (/^\/goals\/[^/]+$/.test(pathname)) return true;
    return /^\/tasks\/[^/]+$/.test(pathname);
  }
  if (ADMIN_ONLY_ROUTES.some((route) => pathname === route || pathname.startsWith(`${route}/`))) {
    return user.role === "admin";
  }
  return true;
}
