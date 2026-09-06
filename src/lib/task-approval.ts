import type {
  AppNotificationType,
  Department,
  Task,
  User,
} from "@/types";
import { canReviewTaskApproval } from "@/lib/permissions";

export interface TaskNotificationDraft {
  type: AppNotificationType;
  recipientId: string;
  actorId: string;
  goalId: null;
  taskId: string;
  title: string;
  message: string;
}

export function getActiveTaskDepartments(
  departmentIds: readonly string[],
  departments: readonly Department[],
): Department[] {
  const membershipIds = new Set(departmentIds);
  return departments.filter(
    (department) => department.isActive && membershipIds.has(department.id),
  );
}

export function getEmployeeTaskDepartmentDefault(
  availableDepartments: readonly Department[],
  existingDepartmentId?: string,
): string {
  if (existingDepartmentId) return existingDepartmentId;
  return availableDepartments.length === 1 ? availableDepartments[0].id : "";
}

export function isTaskDepartmentSelectionAllowed(
  departmentId: string,
  availableDepartments: readonly Department[],
): boolean {
  return availableDepartments.some((department) => department.id === departmentId);
}

export function filterTaskApprovalsByDepartment(
  tasks: readonly Task[],
  departmentId: string,
): Task[] {
  if (departmentId === "all") return [...tasks];
  return tasks.filter((task) => task.departmentId === departmentId);
}

/**
 * يحل رابط طلب الاعتماد بعد تطبيق صلاحية المراجعة وحالة Pending، ولا يعيد
 * أي بيانات للمهمة عندما تكون خارج نطاق المستخدم أو لم تعد بانتظار الاعتماد.
 */
export function findReviewableTaskApprovalById(
  user: User | null | undefined,
  tasks: readonly Task[],
  taskId: string | null | undefined,
): Task | null {
  if (!taskId) return null;
  const reviewableTasks = tasks.filter((task) => canReviewTaskApproval(user, task));
  return reviewableTasks.find((task) => task.id === taskId) ?? null;
}

/**
 * تحافظ صفحة جميع المهام على نطاق التنفيذ المعتمد كما هو، وتضيف فقط طلبات
 * الاعتماد المعلقة من المهام التي سبق أن مرّت عبر فلترة صلاحيات المستخدم.
 */
export function selectAllTasksPageEntries(
  accessibleTasks: readonly Task[],
  activeApprovedTasks: readonly Task[],
): Task[] {
  const activeApprovedTaskIds = new Set(activeApprovedTasks.map((task) => task.id));
  return accessibleTasks.filter(
    (task) =>
      activeApprovedTaskIds.has(task.id) || task.approvalStatus === "pending",
  );
}

export function getTaskApprovalSupervisorIds(
  task: Pick<Task, "departmentId">,
  users: readonly User[],
  actorId: string,
): string[] {
  return users
    .filter(
      (user) =>
        user.isActive &&
        user.id !== actorId &&
        user.role === "department_supervisor" &&
        user.departmentIds.includes(task.departmentId),
    )
    .map((user) => user.id);
}

export function buildTaskNotificationDrafts(input: {
  type: Extract<
    AppNotificationType,
    | "task_approval_submitted"
    | "task_approval_resubmitted"
    | "task_approved"
    | "task_changes_requested"
    | "task_rejected"
  >;
  task: Task;
  actor: User;
  users: readonly User[];
  note?: string | null;
}): TaskNotificationDraft[] {
  const { type, task, actor, users } = input;
  const note = input.note?.trim();
  const forSupervisors = ["task_approval_submitted", "task_approval_resubmitted"].includes(type);
  const recipientIds = forSupervisors
    ? getTaskApprovalSupervisorIds(task, users, actor.id)
    : users.some((user) => user.id === task.createdBy && user.isActive && user.id !== actor.id)
      ? [task.createdBy]
      : [];

  const copy: Record<typeof type, { title: string; message: string }> = {
    task_approval_submitted: {
      title: "مهمة جديدة بانتظار اعتمادك",
      message: `أرسل ${actor.fullName} مهمة «${task.title}» للمراجعة.`,
    },
    task_approval_resubmitted: {
      title: "أُعيد إرسال مهمة للاعتماد",
      message: `عدّل ${actor.fullName} مهمة «${task.title}» وأعادها للمراجعة.`,
    },
    task_approved: {
      title: "تم اعتماد المهمة",
      message: `اعتمد ${actor.fullName} مهمة «${task.title}»، وأصبحت جاهزة للتنفيذ.`,
    },
    task_changes_requested: {
      title: "مهمة تحتاج إلى تعديل",
      message: `أعاد ${actor.fullName} مهمة «${task.title}» للتعديل${note ? `: ${note}` : "."}`,
    },
    task_rejected: {
      title: "تم رفض المهمة",
      message: `رفض ${actor.fullName} مهمة «${task.title}»${note ? `: ${note}` : "."}`,
    },
  };

  return recipientIds.map((recipientId) => ({
    type,
    recipientId,
    actorId: actor.id,
    goalId: null,
    taskId: task.id,
    ...copy[type],
  }));
}
