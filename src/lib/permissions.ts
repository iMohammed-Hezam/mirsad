import type { Department, Goal, SystemSettings, Task, UpdateSystemSettingsInput, User, UserRole } from "../types";
import { isTaskAssignableUser } from "./task-assignees";
import type { AssigneeVisibility } from "../types";

export const PERMISSIONS = [
  "platform:view",
  "platform:support",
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
  "users:view",
  "users:manage",
  "staff:view_performance",
  "staff:update_profile",
  "departments:manage",
  "goal_limits:manage",
  "settings:manage",
  "integrations:manage",
] as const;

export type Permission = (typeof PERMISSIONS)[number];

const SUPER_ADMIN_PERMISSIONS = [...PERMISSIONS] as const;
const ADMIN_PERMISSIONS = [
  "users:view",
  "users:manage",
  "departments:manage",
  "goal_limits:manage",
] as const satisfies readonly Permission[];
const HR_PERMISSIONS = [
  "users:view",
  "staff:view_performance",
  "staff:update_profile",
] as const satisfies readonly Permission[];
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
  super_admin: SUPER_ADMIN_PERMISSIONS,
  admin: ADMIN_PERMISSIONS,
  hr: HR_PERMISSIONS,
  management: MANAGEMENT_PERMISSIONS,
  department_supervisor: SUPERVISOR_PERMISSIONS,
  employee: EMPLOYEE_PERMISSIONS,
};

export const PLATFORM_ONLY_ROUTES = ["/platform"] as const;

export const USER_ADMIN_ROUTES = [
  "/admin/users",
  "/admin/departments",
  "/admin/goal-limits",
] as const;

export const SUPER_ADMIN_ONLY_ROUTES = [
  "/admin",
  "/admin/departments",
  "/admin/settings",
  "/admin/setup",
  "/admin/connection",
  "/admin/integrations",
] as const;

export const HR_ONLY_ROUTES = ["/hr"] as const;
export const DELETION_AUDIT_ROUTES = ["/deletion-logs"] as const;

const WORKSPACE_PERMISSIONS = new Set<Permission>([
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
]);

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
  if (!user?.isActive || !ROLE_PERMISSIONS[user.role].includes(permission)) return false;
  if (
    user.role === "super_admin" &&
    WORKSPACE_PERMISSIONS.has(permission) &&
    !user.supportAccessActive
  ) {
    return false;
  }
  return true;
}

export function isUserAdministrator(user: User | null | undefined): boolean {
  return Boolean(user?.isActive && (user.role === "super_admin" || user.role === "admin"));
}

export function canViewDeletionAuditLogs(user: User | null | undefined): boolean {
  return Boolean(
    user?.isActive && (user.role === "super_admin" || user.role === "management"),
  );
}

export function isGoalLimitOnlyUpdate(
  input: UpdateSystemSettingsInput,
): input is UpdateSystemSettingsInput & { goalLimitPerPeriod: number } {
  const keys = Object.keys(input);
  return (
    keys.length === 1 &&
    keys[0] === "goalLimitPerPeriod" &&
    typeof input.goalLimitPerPeriod === "number"
  );
}

export function canManageUserRole(
  actor: User | null | undefined,
  role: UserRole,
): boolean {
  if (!actor?.isActive) return false;
  if (actor.role === "super_admin") return true;
  return actor.role === "admin" && ["management", "department_supervisor", "employee"].includes(role);
}

export function canManageUser(
  actor: User | null | undefined,
  target: User,
): boolean {
  if (!actor?.isActive || !target) return false;
  if (actor.role === "super_admin") return true;
  return actor.role === "admin" && canManageUserRole(actor, target.role);
}

export function canUpdateStaffProfile(
  actor: User | null | undefined,
  target: User,
): boolean {
  return Boolean(
    actor?.isActive &&
      actor.role === "hr" &&
      ["management", "department_supervisor", "employee"].includes(target.role),
  );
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
  if ((user.role === "super_admin" && user.supportAccessActive) || user.role === "management") return true;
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
  if ((user.role === "super_admin" && user.supportAccessActive) || user.role === "management") return true;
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
  if (user.role === "super_admin" && user.supportAccessActive) return true;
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
  if (user.role === "super_admin" && user.supportAccessActive) return true;
  return (
    user.role === "department_supervisor" &&
    getSupervisorDepartmentIds(user).includes(goal.departmentId) &&
    goal.approvalStatus !== "pending" &&
    goal.approvalStatus !== "rejected" &&
    goal.archivedAt === null &&
    goal.status !== "archived"
  );
}

/**
 * فحص UX أولي لحذف هدف غير معتمد. قاعدة البيانات تبقى
 * مصدر الحكم النهائي للعلاقات وجلسة الدعم.
 */
export function canDeletePendingGoal(
  user: User | null | undefined,
  goal: Goal,
): boolean {
  if (
    !user?.isActive ||
    goal.deletedAt !== null ||
    goal.archivedAt !== null ||
    goal.status !== "in_progress" ||
    !["draft", "pending", "changes_requested", "rejected"].includes(
      goal.approvalStatus,
    )
  ) {
    return false;
  }

  if (user.role === "super_admin") return Boolean(user.supportAccessActive);
  return (
    user.role === "department_supervisor" &&
    getSupervisorDepartmentIds(user).includes(goal.departmentId)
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
  if (user?.role === "department_supervisor") {
    if (task.assigneeIds.includes(user.id)) return true;
    const supervisorDepartmentIds = getSupervisorDepartmentIds(user);
    return (
      supervisorDepartmentIds.includes(task.requestingDepartmentId) ||
      supervisorDepartmentIds.includes(task.departmentId)
    );
  }
  return canAccessDepartment(user, task.departmentId);
}

type TaskEditPermissionInput = Pick<
  Task,
  | "approvalStatus"
  | "archivedAt"
  | "completedAt"
  | "deletedAt"
  | "departmentId"
  | "routingStatus"
  | "status"
>;

export function canEditTask(
  user: User | null | undefined,
  task: TaskEditPermissionInput,
): boolean {
  if (!user?.isActive || task.deletedAt !== null) return false;
  if (task.approvalStatus !== "approved") return false;
  if (user.role === "super_admin" && user.supportAccessActive) return true;
  if (task.routingStatus !== "not_required") return false;
  return (
    user.role === "department_supervisor" &&
    user.departmentId === task.departmentId &&
    task.archivedAt === null
  );
}

/**
 * فحص UX أولي لحذف مهمة غير معتمدة. قاعدة البيانات تبقى هي
 * مصدر الحكم لعلاقات المهمة وسجل التنفيذ وجلسة الدعم.
 */
export function canDeletePendingTask(
  user: User | null | undefined,
  task: TaskEditPermissionInput,
): boolean {
  if (
    !user?.isActive ||
    task.deletedAt !== null ||
    task.archivedAt !== null ||
    task.status !== "not_started" ||
    task.completedAt !== null ||
    !["pending", "changes_requested", "rejected"].includes(task.approvalStatus)
  ) {
    return false;
  }

  if (user.role === "super_admin") return Boolean(user.supportAccessActive);
  return (
    user.role === "department_supervisor" &&
    getSupervisorDepartmentIds(user).includes(task.departmentId)
  );
}

export function canReviewTaskRouting(
  user: User | null | undefined,
  task: Task,
): boolean {
  return Boolean(
    user?.isActive &&
      ((user.role === "super_admin" && user.supportAccessActive) || user.role === "management") &&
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
  if (user.role === "super_admin" && user.supportAccessActive) return true;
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
  if (pathname === "/seasons" || pathname.startsWith("/seasons/")) {
    return user.role === "management" || user.role === "admin" || (user.role === "super_admin" && user.supportAccessActive === true);
  }
  if (pathname === "/meeting-outputs" || pathname.startsWith("/meeting-outputs/")) {
    return user.role === "management" || (user.role === "department_supervisor" && !!user.departmentId);
  }
  if (pathname === "/plan-setup") return user.role === "management" || user.role === "department_supervisor";
  if (DELETION_AUDIT_ROUTES.some((route) => pathname === route || pathname.startsWith(`${route}/`))) {
    return canViewDeletionAuditLogs(user);
  }
  if (PLATFORM_ONLY_ROUTES.some((route) => pathname === route || pathname.startsWith(`${route}/`))) {
    return user.role === "super_admin";
  }
  if (USER_ADMIN_ROUTES.some((route) => pathname === route || pathname.startsWith(`${route}/`))) {
    return isUserAdministrator(user);
  }
  if (SUPER_ADMIN_ONLY_ROUTES.some((route) => pathname === route || pathname.startsWith(`${route}/`))) {
    return user.role === "super_admin";
  }
  if (HR_ONLY_ROUTES.some((route) => pathname === route || pathname.startsWith(`${route}/`))) {
    return user.role === "super_admin" || user.role === "hr";
  }
  if (user.role === "super_admin" && !user.supportAccessActive) return pathname === "/profile";
  if (user.role === "admin") return pathname === "/profile";
  if (user.role === "hr") return pathname === "/profile";
  if (user.role === "employee") {
    if (["/employee", "/my-tasks", "/calendar", "/profile"].includes(pathname)) {
      return true;
    }
    if (pathname === "/tasks/new") return true;
    if (/^\/tasks\/[^/]+\/edit$/.test(pathname)) return true;
    if (/^\/goals\/[^/]+$/.test(pathname)) return true;
    return /^\/tasks\/[^/]+$/.test(pathname);
  }
  return true;
}

export function getDefaultRouteForUser(user: User | null | undefined): string {
  if (!user?.isActive) return "/login";
  if (user.role === "super_admin") return "/platform";
  if (user.role === "admin") return "/admin/users";
  if (user.role === "hr") return "/hr";
  if (user.role === "employee") return "/employee";
  if (user.role === "department_supervisor") return "/department";
  return "/dashboard";
}
