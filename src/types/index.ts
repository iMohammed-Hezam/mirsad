/**
 * الأنواع المركزية لنظام مِرصد.
 *
 * تستخدم طبقة العرض هذه القيم كما هي، بينما يمكن لمزوّد Supabase المستقبلي
 * تحويل أسماء الحقول من snake_case وإليه عند حدود الشبكة فقط.
 */

export const USER_ROLES = [
  "super_admin",
  "admin",
  "hr",
  "management",
  "department_supervisor",
  "employee",
] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const ASSIGNEE_VISIBILITIES = [
  "department_only",
  "all_active_users",
] as const;
export type AssigneeVisibility = (typeof ASSIGNEE_VISIBILITIES)[number];

export const CROSS_DEPARTMENT_ROUTING_MODES = [
  "management_approval",
  "direct",
] as const;
export type CrossDepartmentRoutingMode = (typeof CROSS_DEPARTMENT_ROUTING_MODES)[number];

export const SUPERVISOR_ROUTING_OVERRIDES = [
  "inherit",
  "management_approval",
  "direct_all",
  "direct_selected",
] as const;
export type SupervisorRoutingOverride = (typeof SUPERVISOR_ROUTING_OVERRIDES)[number];

export const GOAL_TYPES = ["annual", "quarterly", "monthly", "weekly"] as const;
export type GoalType = (typeof GOAL_TYPES)[number];

export const GOAL_APPROVAL_STATUSES = [
  "draft",
  "pending",
  "approved",
  "changes_requested",
  "rejected",
] as const;
export type GoalApprovalStatus = (typeof GOAL_APPROVAL_STATUSES)[number];

export const GOAL_APPROVER_MODES = [
  "management",
  "specific_users",
  "management_and_specific",
] as const;
export type GoalApproverMode = (typeof GOAL_APPROVER_MODES)[number];

export const GOAL_APPROVAL_EVENT_TYPES = [
  "submitted",
  "approved",
  "changes_requested",
  "rejected",
  "withdrawn",
] as const;
export type GoalApprovalEventType = (typeof GOAL_APPROVAL_EVENT_TYPES)[number];

export const APP_NOTIFICATION_TYPES = [
  "meeting_output_submitted",
  "meeting_output_resubmitted",
  "meeting_output_returned",
  "meeting_output_approved",
  "weekly_plan_submitted",
  "weekly_plan_resubmitted",
  "weekly_plan_returned",
  "weekly_plan_approved",
  "goal_approval_submitted",
  "goal_approval_resubmitted",
  "goal_approved",
  "goal_changes_requested",
  "goal_rejected",
  "task_approval_submitted",
  "task_approval_resubmitted",
  "task_approved",
  "task_changes_requested",
  "task_rejected",
  "task_routing_submitted",
  "task_routed_external",
  "task_returned_internal",
  "task_internal_activated",
  "task_routed_direct",
  "task_assigned",
  "task_completed",
  "task_reminder",
  "task_message_created",
  "task_mentioned",
] as const;
export type AppNotificationType = (typeof APP_NOTIFICATION_TYPES)[number];

export const GOAL_STATUSES = [
  "in_progress",
  "achieved",
  "not_achieved",
  "archived",
  "cancelled",
] as const;
export type GoalStatus = (typeof GOAL_STATUSES)[number];

export const TASK_STATUSES = [
  "not_started",
  "in_progress",
  "completed",
  "not_completed",
  "overdue",
  "on_hold",
  "cancelled",
] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const TASK_PRIORITIES = ["low", "medium", "high"] as const;
export type TaskPriority = (typeof TASK_PRIORITIES)[number];

export const TASK_EXECUTION_MODES = ["self", "employee", "supervisor"] as const;
export type TaskExecutionMode = (typeof TASK_EXECUTION_MODES)[number];

export const TASK_APPROVAL_STATUSES = [
  "pending",
  "approved",
  "changes_requested",
  "rejected",
] as const;
export type TaskApprovalStatus = (typeof TASK_APPROVAL_STATUSES)[number];

export const TASK_APPROVAL_EVENT_TYPES = [
  "submitted",
  "approved",
  "changes_requested",
  "rejected",
] as const;
export type TaskApprovalEventType = (typeof TASK_APPROVAL_EVENT_TYPES)[number];

export const TASK_ROUTING_STATUSES = [
  "not_required",
  "pending_management",
  "routed_external",
  "returned_internal",
] as const;
export type TaskRoutingStatus = (typeof TASK_ROUTING_STATUSES)[number];

export const TASK_ROUTING_EVENT_TYPES = [
  "submitted",
  "routed_external",
  "returned_internal",
  "activated_internal",
] as const;
export type TaskRoutingEventType = (typeof TASK_ROUTING_EVENT_TYPES)[number];

export const TASK_ACTIVITY_EVENT_TYPES = [
  "assigned",
  "unassigned",
  "first_viewed",
  "started",
  "paused",
  "resumed",
  "completed",
  "not_completed",
  "reopened",
  "reminder_sent",
] as const;
export type TaskActivityEventType = (typeof TASK_ACTIVITY_EVENT_TYPES)[number];

export const WEEK_DAYS = [
  "saturday",
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
] as const;
export type WeekDay = (typeof WEEK_DAYS)[number];

export const DATA_MODES = ["mock", "supabase"] as const;
export type DataMode = (typeof DATA_MODES)[number];
export type ConnectionStatus = "local" | "connected" | "not_configured" | "error";

export const DEPARTMENT_SUPERVISION_MODES = ["single", "multiple"] as const;
export type DepartmentSupervisionMode = (typeof DEPARTMENT_SUPERVISION_MODES)[number];

export interface Department {
  id: string;
  name: string;
  slug: string;
  description?: string;
  color?: string;
  /** يحدد هل القسم مصمم لمشرف واحد أم يسمح بعدة مشرفين. */
  supervisionMode: DepartmentSupervisionMode;
  isActive: boolean;
  displayOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface User {
  id: string;
  fullName: string;
  email: string;
  username: string;
  role: UserRole;
  /** القسم الأساسي، ويبقى للتوافق مع التقارير والصلاحيات الحالية. */
  departmentId: string | null;
  /** يشمل القسم الأساسي وأي عضويات إضافية. */
  departmentIds: string[];
  jobTitle?: string;
  avatarUrl?: string | null;
  /** يحدد السماح لهذا الموظف باستخدام مؤقت تنفيذ المهام. */
  taskTimerEnabled: boolean;
  /** استثناء المشرف من سياسة توجيه المهام المشتركة العامة. */
  crossDepartmentRoutingOverride?: SupervisorRoutingOverride;
  /** الأقسام المسموح بالتوجيه المباشر إليها عند اختيار direct_selected. */
  directRoutingDepartmentIds?: string[];
  isActive: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** حالة جلسة مؤقتة لا تُخزّن في ملف المستخدم، وتُستخدم لفصل دعم المنصة عن مساحة العمل. */
  supportAccessActive?: boolean;
}

export interface SupportAccessSession {
  id: string;
  superAdminId: string;
  reason: string;
  startedAt: string;
  expiresAt: string;
  endedAt: string | null;
}

export interface Goal {
  id: string;
  title: string;
  description: string;
  type: GoalType;
  year: number;
  quarter: 1 | 2 | 3 | 4 | null;
  month: number | null;
  weekNumber: number | null;
  departmentId: string;
  ownerId: string;
  parentGoalId: string | null;
  startDate: string;
  endDate: string;
  status: GoalStatus;
  /** مستقلة عن حالة التنفيذ حتى لا تختلط المراجعة بنسبة الإنجاز. */
  approvalStatus: GoalApprovalStatus;
  submittedAt: string | null;
  submittedBy: string | null;
  approvedAt: string | null;
  approvedBy: string | null;
  /** آخر ملاحظة مراجعة ظاهرة للمشرف. */
  approvalNote: string | null;
  /** حقول مشتقة، يعيد مزوّد البيانات حسابها بعد كل تغيير في المهام. */
  taskCount: number;
  completedTaskCount: number;
  progress: number;
  archivedAt: string | null;
  deletedAt: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface GoalApprovalEvent {
  id: string;
  goalId: string;
  eventType: GoalApprovalEventType;
  actorId: string;
  note: string | null;
  createdAt: string;
}

export interface AppNotification {
  id: string;
  type: AppNotificationType;
  weeklyRevisionId?: string;
  meetingId?: string;
  submissionNo?: number;
  recipientId: string;
  actorId: string | null;
  goalId: string | null;
  taskId: string | null;
  taskMessageId?: string | null;
  title: string;
  message: string;
  readAt: string | null;
  createdAt: string;
}

export interface TaskMessage {
  id: string;
  taskId: string;
  authorId: string;
  body: string;
  mentionedUserIds: string[];
  createdAt: string;
}

export interface TaskThreadRead {
  taskId: string;
  profileId: string;
  lastReadAt: string;
}

export interface Task {
  id: string;
  title: string;
  notes: string;
  day: WeekDay;
  plannedDate: string;
  dueDate: string;
  departmentId: string;
  /** المهمة الأصلية التي تنتمي إليها؛ null يعني أن هذا السجل مهمة رئيسية. */
  parentTaskId: string | null;
  /** القسم الذي طلب العمل ويملك احتسابه داخل الهدف. */
  requestingDepartmentId: string;
  /** القسم المسؤول فعليًا عن التنفيذ. */
  executingDepartmentId: string;
  /** المشرف الذي يدير التنفيذ عند الإسناد بين الأقسام. */
  responsibleSupervisorId: string | null;
  /** القسم الذي طلب المشرف توجيه المهمة إليه قبل قرار الإدارة. */
  requestedExecutingDepartmentId: string | null;
  /** دورة توجيه الإدارة للمهام المشتركة بين الأقسام. */
  routingStatus: TaskRoutingStatus;
  routingSubmittedAt: string | null;
  routingReviewedAt: string | null;
  routingReviewedBy: string | null;
  routingNote: string | null;
  /** طريقة التنفيذ التي اختارها منشئ المهمة الرئيسية. */
  executionMode: TaskExecutionMode;
  /** تقدم المهمة الرئيسية المشتق من المهام التفصيلية. */
  progress: number;
  detailTaskCount: number;
  completedDetailTaskCount: number;
  goalId: string | null;
  assigneeIds: string[];
  priority: TaskPriority;
  status: TaskStatus;
  /** مستقلة عن حالة التنفيذ؛ مهام المشرفين الحالية معتمدة مباشرة. */
  approvalStatus: TaskApprovalStatus;
  submittedAt: string | null;
  reviewedAt: string | null;
  reviewedBy: string | null;
  approvalNote: string | null;
  completedAt: string | null;
  /** يفعله المشرف للمهمة التي تحتاج قياس وقت. */
  timerEnabled: boolean;
  /** المدة المتوقعة بالدقائق، وتبقى اختيارية. */
  estimatedMinutes: number | null;
  /** قيمة مشتقة تحفظ مدة التأخير الفعلية حتى بعد الإنجاز. */
  delayDays: number;
  archivedAt: string | null;
  deletedAt: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface TaskApprovalEvent {
  id: string;
  taskId: string;
  eventType: TaskApprovalEventType;
  actorId: string;
  note: string | null;
  createdAt: string;
}

export interface TaskRoutingEvent {
  id: string;
  taskId: string;
  eventType: TaskRoutingEventType;
  actorId: string;
  requestedDepartmentId: string;
  decidedDepartmentId: string | null;
  note: string | null;
  createdAt: string;
}

export interface TaskTimeEntry {
  id: string;
  taskId: string;
  profileId: string;
  startedAt: string;
  stoppedAt: string | null;
  durationSeconds: number;
  createdAt: string;
}

export interface TaskPauseEntry {
  id: string;
  taskId: string;
  profileId: string;
  startedAt: string;
  endedAt: string | null;
  durationSeconds: number;
  createdAt: string;
}

export interface TaskNonCompletionReport {
  id: string;
  taskId: string;
  profileId: string;
  reason: string;
  createdAt: string;
  resolvedAt: string | null;
}

export interface TaskActivityEvent {
  id: string;
  taskId: string;
  eventType: TaskActivityEventType;
  /** منفذ الإجراء؛ قد يكون فارغًا فقط للسجلات التاريخية قبل إضافة الخط الزمني. */
  actorId: string | null;
  /** الموظف المعني بالإسناد أو إلغاء الإسناد، إن وجد. */
  subjectProfileId: string | null;
  occurredAt: string;
  metadata: Record<string, string | number | boolean | null>;
}

export interface SlackNotificationSettings {
  assignment: boolean;
  dueMorning: boolean;
  completion: boolean;
  overdue: boolean;
}

export interface ArchiveSettings {
  autoArchiveEnabled: boolean;
  archiveAfterDays: number;
}

export interface SystemSettings {
  id: string;
  systemName: string;
  companyName: string;
  timezone: string;
  locale: "ar";
  weekStartsOn: 6;
  goalLimitPerPeriod: number;
  goalApprovalEnabled: boolean;
  goalApproverMode: GoalApproverMode;
  /** المستخدمون المخولون صراحة، إضافةً إلى مدير النظام. */
  goalApproverIds: string[];
  supervisorAssigneeVisibility: AssigneeVisibility;
  /** المفتاح الرئيسي للمؤقت على مستوى النظام. */
  taskTimerEnabled: boolean;
  /** المسار الافتراضي للمهام المرسلة من قسم إلى آخر. */
  crossDepartmentRoutingMode?: CrossDepartmentRoutingMode;
  dateFormat: string;
  archive: ArchiveSettings;
  slackEnabled: boolean;
  slackNotifications: SlackNotificationSettings;
  version: string;
  createdAt: string;
  updatedAt: string;
}

export interface DemoAccount {
  label: string;
  description: string;
  email: string;
  password: string;
  role: UserRole;
  userId: string;
}

export interface DataStore {
  schemaVersion: number;
  users: User[];
  departments: Department[];
  goals: Goal[];
  goalApprovalEvents: GoalApprovalEvent[];
  notifications: AppNotification[];
  tasks: Task[];
  taskApprovalEvents: TaskApprovalEvent[];
  taskRoutingEvents: TaskRoutingEvent[];
  timeEntries: TaskTimeEntry[];
  timePauses: TaskPauseEntry[];
  nonCompletionReports: TaskNonCompletionReport[];
  taskActivityEvents: TaskActivityEvent[];
  taskMessages: TaskMessage[];
  taskThreadReads: TaskThreadRead[];
  supportAccessSessions: SupportAccessSession[];
  settings: SystemSettings;
}

export interface LoginCredentials {
  email: string;
  password: string;
}

export interface LoginResult {
  user: User;
}

export type CreateGoalInput = Pick<
  Goal,
  | "title"
  | "description"
  | "type"
  | "year"
  | "departmentId"
  | "ownerId"
  | "startDate"
  | "endDate"
> &
  Partial<
    Pick<Goal, "quarter" | "month" | "weekNumber" | "parentGoalId" | "status">
  >;

export type UpdateGoalInput = Partial<
  Omit<
    Goal,
    | "id"
    | "taskCount"
    | "completedTaskCount"
    | "progress"
    | "archivedAt"
    | "deletedAt"
    | "createdBy"
    | "createdAt"
    | "updatedAt"
  >
>;

export type CreateTaskInput = Pick<
  Task,
  | "title"
  | "plannedDate"
  | "dueDate"
  | "departmentId"
  | "assigneeIds"
  | "priority"
> &
  Partial<
    Pick<
      Task,
      | "notes"
      | "day"
      | "goalId"
      | "status"
      | "completedAt"
      | "timerEnabled"
      | "estimatedMinutes"
      | "parentTaskId"
      | "requestingDepartmentId"
      | "executingDepartmentId"
      | "responsibleSupervisorId"
      | "executionMode"
    >
  >;

export type SubmitEmployeeTaskInput = Pick<
  Task,
  "title" | "plannedDate" | "dueDate" | "departmentId" | "priority"
> &
  Partial<Pick<Task, "notes">>;

export type SubmitCrossDepartmentTaskInput = Pick<
  Task,
  | "title"
  | "plannedDate"
  | "dueDate"
  | "departmentId"
  | "priority"
> &
  Partial<Pick<Task, "notes" | "goalId">> & {
    requestedExecutingDepartmentId: string;
    responsibleSupervisorId?: string | null;
  };

export type ReviewTaskRoutingInput = {
  decision: Extract<TaskRoutingStatus, "routed_external" | "returned_internal">;
  note?: string;
  responsibleSupervisorId?: string | null;
};

export type ActivateReturnedTaskInput = Pick<
  Task,
  | "title"
  | "plannedDate"
  | "dueDate"
  | "priority"
  | "assigneeIds"
  | "timerEnabled"
  | "estimatedMinutes"
> &
  Partial<Pick<Task, "notes" | "goalId">> & {
    executionMode: Extract<TaskExecutionMode, "self" | "employee">;
  };

export type ReviewTaskApprovalInput = {
  decision: Extract<TaskApprovalStatus, "approved" | "changes_requested" | "rejected">;
  note?: string;
  updates?: Partial<
    Pick<
      Task,
      | "title"
      | "notes"
      | "plannedDate"
      | "dueDate"
      | "priority"
      | "goalId"
      | "assigneeIds"
      | "timerEnabled"
      | "estimatedMinutes"
    >
  >;
};

export const DELETION_REASON_CODES = [
  "created_by_mistake",
  "duplicate",
  "invalid_data",
  "no_longer_needed",
  "other",
] as const;
export type DeletionReasonCode = (typeof DELETION_REASON_CODES)[number];

/** Compatibility alias retained for the pending-task deletion feature. */
export const TASK_DELETION_REASON_CODES = DELETION_REASON_CODES;
export type TaskDeletionReasonCode = DeletionReasonCode;

export interface DeletePendingTaskInput {
  taskId: string;
  reasonCode: TaskDeletionReasonCode;
  reasonDetails?: string;
}

export interface DeletePendingGoalInput {
  goalId: string;
  reasonCode: DeletionReasonCode;
  reasonDetails?: string;
}

export const DELETION_AUDIT_ENTITY_TYPES = ["task", "goal"] as const;
export type DeletionAuditEntityType = (typeof DELETION_AUDIT_ENTITY_TYPES)[number];

export const DELETION_AUDIT_DELETE_MODES = ["soft", "hard"] as const;
export type DeletionAuditDeleteMode = (typeof DELETION_AUDIT_DELETE_MODES)[number];

export type DeletionAuditReasonCode = DeletionReasonCode | "staging_demo_cleanup";

export interface DeletionAuditOperationSummary {
  id: string;
  requestedCleanupMode: "clear" | "reset";
  requestedByNameSnapshot: string;
  requestedByRoleSnapshot: string;
  startedAt: string;
  completedAt: string | null;
  taskCount: number;
  goalCount: number;
  cleanupStatus: "running" | "completed";
  reason: string | null;
}

export interface DeletionAuditLog {
  id: string;
  operationId: string | null;
  entityType: DeletionAuditEntityType;
  entityId: string;
  entityTitleSnapshot: string;
  departmentId: string | null;
  departmentNameSnapshot: string;
  stateAtDeletion: string;
  approvalStateAtDeletion: string;
  deletedBy: string | null;
  deletedByNameSnapshot: string;
  deletedByRole: string;
  deletedAt: string;
  deleteReasonCode: DeletionAuditReasonCode;
  deleteReason: string | null;
  deleteMode: DeletionAuditDeleteMode;
  restoredAt: string | null;
  restoredBy: string | null;
  operation: DeletionAuditOperationSummary | null;
}

export interface DeletionAuditLogFilters {
  entityType?: DeletionAuditEntityType;
  departmentId?: string;
  actorId?: string;
  actorRole?: string;
  dateFrom?: string;
  dateTo?: string;
  reasonCode?: DeletionAuditReasonCode;
  deleteMode?: DeletionAuditDeleteMode;
}

export interface ListDeletionAuditLogsInput extends DeletionAuditLogFilters {
  page: number;
  pageSize: number;
}

export interface DeletionAuditLogPage {
  items: DeletionAuditLog[];
  total: number;
  page: number;
  pageSize: number;
}

export type UpdateTaskInput = Partial<
  Omit<
    Task,
    | "id"
    | "progress"
    | "detailTaskCount"
    | "completedDetailTaskCount"
    | "delayDays"
    | "archivedAt"
    | "deletedAt"
    | "createdBy"
    | "createdAt"
    | "updatedAt"
  >
>;

export type CreateUserInput = Pick<
  User,
  "fullName" | "email" | "username" | "role" | "departmentId"
> &
  Partial<
    Pick<
      User,
      | "departmentIds"
      | "jobTitle"
      | "avatarUrl"
      | "isActive"
      | "taskTimerEnabled"
      | "crossDepartmentRoutingOverride"
      | "directRoutingDepartmentIds"
    >
  >;

export type UpdateUserInput = Partial<
  Omit<User, "id" | "createdAt" | "updatedAt" | "lastLoginAt">
>;

export type CreateDepartmentInput = Pick<Department, "name"> &
  Partial<
    Pick<Department, "slug" | "description" | "color" | "supervisionMode" | "displayOrder" | "isActive">
  >;

export type UpdateDepartmentInput = Partial<
  Omit<Department, "id" | "createdAt" | "updatedAt">
>;

export type UpdateSystemSettingsInput = Partial<
  Omit<SystemSettings, "id" | "createdAt" | "updatedAt" | "archive" | "slackNotifications">
> & {
  archive?: Partial<ArchiveSettings>;
  slackNotifications?: Partial<SlackNotificationSettings>;
};

export interface GoalMetrics {
  totalTasks: number;
  completedTasks: number;
  progress: number;
  status: GoalStatus;
  progressLabel: string;
}

export interface GoalDashboardMetrics {
  total: number;
  achieved: number;
  notAchieved: number;
  inProgress: number;
  achievementRate: number;
}

export interface TaskDashboardMetrics {
  total: number;
  completed: number;
  notCompleted: number;
  overdue: number;
  inProgress: number;
  notStarted: number;
  onHold: number;
  highPriority: number;
  completionRate: number;
  averageCompletionDays: number;
  onTimeRate: number;
}

export interface DashboardMetrics {
  goals: GoalDashboardMetrics;
  tasks: TaskDashboardMetrics;
}

export type PerformanceRating = "excellent" | "very_good" | "good" | "needs_attention";

export interface DepartmentPerformance {
  rank: number;
  departmentId: string;
  departmentName: string;
  totalGoals: number;
  achievedGoals: number;
  goalAchievementRate: number;
  totalTasks: number;
  completedTasks: number;
  overdueTasks: number;
  taskCompletionRate: number;
  onTimeRate: number;
  score: number;
  rating: PerformanceRating;
}

export interface AssigneePerformance {
  userId: string;
  userName: string;
  assignedTasks: number;
  completedTasks: number;
  overdueTasks: number;
  inProgressTasks: number;
  completionRate: number;
  onTimeRate: number;
  averageCompletionDays: number;
  /** 70% من الإنجاز + 30% من الإنجاز في الموعد. */
  score: number;
  rating: PerformanceRating;
}

export const ROLE_LABELS: Record<UserRole, string> = {
  super_admin: "مدير المنصة",
  admin: "مسؤول المستخدمين",
  hr: "الموارد البشرية",
  management: "الإدارة العامة",
  department_supervisor: "مشرف القسم",
  employee: "موظف",
};

export const GOAL_TYPE_LABELS: Record<GoalType, string> = {
  annual: "سنوي",
  quarterly: "ربع سنوي",
  monthly: "شهري",
  weekly: "أسبوعي",
};

export const GOAL_STATUS_LABELS: Record<GoalStatus, string> = {
  in_progress: "قيد التنفيذ",
  achieved: "محقق",
  not_achieved: "غير محقق",
  archived: "مؤرشف",
  cancelled: "ملغي",
};

export const GOAL_APPROVAL_STATUS_LABELS: Record<GoalApprovalStatus, string> = {
  draft: "مسودة",
  pending: "بانتظار الاعتماد",
  approved: "معتمد",
  changes_requested: "معاد للتعديل",
  rejected: "مرفوض",
};

export const GOAL_APPROVAL_EVENT_LABELS: Record<GoalApprovalEventType, string> = {
  submitted: "أُرسل للاعتماد",
  approved: "تم اعتماد الهدف",
  changes_requested: "أُعيد الهدف للتعديل",
  rejected: "رُفض الهدف",
  withdrawn: "سُحب طلب الاعتماد",
};

export const TASK_STATUS_LABELS: Record<TaskStatus, string> = {
  not_started: "لم تبدأ",
  in_progress: "قيد التنفيذ",
  completed: "مكتملة",
  not_completed: "لم تُنجز",
  overdue: "متأخرة",
  on_hold: "معلقة",
  cancelled: "ملغاة",
};

export const TASK_PRIORITY_LABELS: Record<TaskPriority, string> = {
  low: "منخفضة",
  medium: "متوسطة",
  high: "عالية",
};

export const TASK_APPROVAL_STATUS_LABELS: Record<TaskApprovalStatus, string> = {
  pending: "بانتظار اعتماد المشرف",
  approved: "معتمدة",
  changes_requested: "معادة للتعديل",
  rejected: "مرفوضة",
};

export const TASK_APPROVAL_EVENT_LABELS: Record<TaskApprovalEventType, string> = {
  submitted: "أُرسلت لاعتماد المشرف",
  approved: "تم اعتماد المهمة",
  changes_requested: "أُعيدت المهمة للتعديل",
  rejected: "رُفضت المهمة",
};

export const TASK_ROUTING_STATUS_LABELS: Record<TaskRoutingStatus, string> = {
  not_required: "داخل القسم",
  pending_management: "بانتظار توجيه الإدارة",
  routed_external: "موجهة للقسم المطلوب",
  returned_internal: "معادة للقسم المنشئ",
};

export const TASK_ROUTING_EVENT_LABELS: Record<TaskRoutingEventType, string> = {
  submitted: "أُرسلت لتوجيه الإدارة",
  routed_external: "وُجهت إلى القسم المطلوب",
  returned_internal: "أُعيدت إلى القسم المنشئ",
  activated_internal: "جُهزت للتنفيذ داخل القسم",
};

export const TASK_ACTIVITY_EVENT_LABELS: Record<TaskActivityEventType, string> = {
  assigned: "تم إسناد المهمة",
  unassigned: "تم إلغاء الإسناد",
  first_viewed: "فُتحت المهمة لأول مرة",
  started: "بدأ تنفيذ المهمة",
  paused: "عُلّق تنفيذ المهمة",
  resumed: "استؤنف تنفيذ المهمة",
  completed: "اكتملت المهمة",
  not_completed: "أُغلقت دون إنجاز",
  reopened: "أُعيد فتح المهمة",
  reminder_sent: "أُرسل تذكير بالمتابعة",
};

export const WEEK_DAY_LABELS: Record<WeekDay, string> = {
  saturday: "السبت",
  sunday: "الأحد",
  monday: "الاثنين",
  tuesday: "الثلاثاء",
  wednesday: "الأربعاء",
  thursday: "الخميس",
  friday: "الجمعة",
};
