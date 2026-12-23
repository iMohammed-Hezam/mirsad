import type { ReactNode } from "react";
import type {
  AssigneePerformance,
  ActivateReturnedTaskInput,
  AppNotification,
  ConnectionStatus,
  CreateDepartmentInput,
  CreateGoalInput,
  CreateTaskInput,
  DeletePendingGoalInput,
  DeletePendingTaskInput,
  DeletionAuditLogPage,
  CreateUserInput,
  DashboardMetrics,
  DataMode,
  Department,
  DepartmentPerformance,
  Goal,
  GoalApprovalEvent,
  GoalApprovalStatus,
  GoalMetrics,
  GoalStatus,
  GoalType,
  LoginCredentials,
  LoginResult,
  ListDeletionAuditLogsInput,
  SystemSettings,
  SubmitEmployeeTaskInput,
  SubmitCrossDepartmentTaskInput,
  SupportAccessSession,
  Task,
  TaskApprovalEvent,
  TaskRoutingEvent,
  TaskTimeEntry,
  TaskPauseEntry,
  TaskNonCompletionReport,
  TaskActivityEvent,
  TaskMessage,
  TaskThreadRead,
  TaskPriority,
  TaskStatus,
  UpdateDepartmentInput,
  UpdateGoalInput,
  UpdateSystemSettingsInput,
  UpdateTaskInput,
  ReviewTaskApprovalInput,
  ReviewTaskRoutingInput,
  UpdateUserInput,
  User,
  UserRole,
} from "../../types";

export interface DataFilters {
  year?: number;
  quarter?: 1 | 2 | 3 | 4;
  month?: number;
  weekNumber?: number;
  departmentId?: string;
  ownerId?: string;
  assigneeId?: string;
  goalStatus?: GoalStatus;
  goalType?: GoalType;
  taskStatus?: TaskStatus;
  priority?: TaskPriority;
  includeArchived?: boolean;
}

/** يدعم المزود المحلي المتزامن ومزود Supabase غير المتزامن بالعقد نفسه. */
export type DataActionResult<T> = T | Promise<T>;

export type NotificationLoadStatus = "idle" | "pending" | "ready" | "error";

export interface AppStatusContext {
  isLoading: boolean;
  isHydrated: boolean;
  error: string | null;
  dataMode: DataMode;
  connectionStatus: ConnectionStatus;
  clearError: () => void;
}

export type VerificationStatus = "pending" | "allowed" | "denied" | "error" | "unauthenticated";

export interface SessionAccess {
  generation?: number;
  status: VerificationStatus;
  user: User | null;
  retry: () => void;
}

export interface SessionContext {
  sessionAccess: SessionAccess;
  currentUser: User | null;
  isAuthenticated: boolean;

  /** يدعم login({email,password}) وكذلك login(email,password) لسهولة ربط النماذج. */
  login: (
    credentialsOrEmail: LoginCredentials | string,
    password?: string,
  ) => Promise<LoginResult | false>;
  loginAsDemo: (role: UserRole) => Promise<LoginResult>;
  logout: () => DataActionResult<void>;
}

export interface UsersContext {
  /** القوائم الافتراضية: ضمن صلاحية المستخدم، وغير محذوفة أو مؤرشفة. */
  users: User[];
  /** ضمن صلاحية المستخدم وتشمل المؤرشف، وتفيد التقارير والأرشيف. */
  allUsers: User[];

  getUserById: (id: string) => User | undefined;
  getUsersForDepartment: (departmentId: string) => User[];
  getAssignableUsers: (
    departmentId: string,
    existingAssigneeIds?: readonly string[],
  ) => User[];
  getAssigneePerformance: (filters?: DataFilters) => AssigneePerformance[];

  createUser: (input: CreateUserInput) => DataActionResult<User>;
  addUser: (input: CreateUserInput) => DataActionResult<User>;
  updateUser: (id: string, input: UpdateUserInput) => DataActionResult<User>;
  setUserActive: (id: string, isActive: boolean) => DataActionResult<User>;
}

export interface DepartmentsContext {
  /** القوائم الافتراضية: ضمن صلاحية المستخدم، وغير محذوفة أو مؤرشفة. */
  departments: Department[];
  /** ضمن صلاحية المستخدم وتشمل المؤرشف، وتفيد التقارير والأرشيف. */
  allDepartments: Department[];

  getDepartmentById: (id: string) => Department | undefined;
  getDepartmentPerformance: (filters?: DataFilters) => DepartmentPerformance[];

  createDepartment: (input: CreateDepartmentInput) => DataActionResult<Department>;
  addDepartment: (input: CreateDepartmentInput) => DataActionResult<Department>;
  updateDepartment: (id: string, input: UpdateDepartmentInput) => DataActionResult<Department>;
  setDepartmentActive: (id: string, isActive: boolean) => DataActionResult<Department>;
  reorderDepartments: (orderedIds: string[]) => DataActionResult<Department[]>;
}

export interface GoalsContext {
  /** القوائم الافتراضية: ضمن صلاحية المستخدم، وغير محذوفة أو مؤرشفة. */
  goals: Goal[];
  goalApprovalEvents: GoalApprovalEvent[];
  archivedGoals: Goal[];
  /** ضمن صلاحية المستخدم وتشمل المؤرشف، وتفيد التقارير والأرشيف. */
  allGoals: Goal[];

  getGoalById: (id: string) => Goal | undefined;
  getGoalMetrics: (goalId: string) => GoalMetrics;

  createGoal: (input: CreateGoalInput) => DataActionResult<Goal>;
  addGoal: (input: CreateGoalInput) => DataActionResult<Goal>;
  updateGoal: (id: string, input: UpdateGoalInput) => DataActionResult<Goal>;
  deletePendingGoal: (input: DeletePendingGoalInput) => DataActionResult<void>;
  archiveGoal: (id: string) => DataActionResult<Goal>;
  restoreGoal: (id: string) => DataActionResult<Goal>;
  cancelGoal: (id: string) => DataActionResult<Goal>;
  submitGoalForApproval: (id: string) => DataActionResult<Goal>;
  withdrawGoalApproval: (id: string) => DataActionResult<Goal>;
  reviewGoalApproval: (
    id: string,
    decision: Extract<GoalApprovalStatus, "approved" | "changes_requested" | "rejected">,
    note?: string,
  ) => DataActionResult<Goal>;
}

export interface TasksContext {
  /** القوائم الافتراضية: ضمن صلاحية المستخدم، وغير محذوفة أو مؤرشفة. */
  tasks: Task[];
  timeEntries: TaskTimeEntry[];
  timePauses: TaskPauseEntry[];
  nonCompletionReports: TaskNonCompletionReport[];
  taskActivityEvents: TaskActivityEvent[];
  taskMessages: TaskMessage[];
  taskThreadReads: TaskThreadRead[];
  taskApprovalEvents: TaskApprovalEvent[];
  taskRoutingEvents: TaskRoutingEvent[];
  archivedTasks: Task[];
  /** ضمن صلاحية المستخدم وتشمل المؤرشف، وتفيد التقارير والأرشيف. */
  allTasks: Task[];

  getTaskById: (id: string) => Task | undefined;
  loadTaskActivityEvents: (taskId: string) => DataActionResult<TaskActivityEvent[]>;
  loadTaskExecutionActivityEvents: (
    taskIds: readonly string[],
  ) => DataActionResult<TaskActivityEvent[]>;
  loadRecentTaskReminderEvents: (
    taskIds: readonly string[],
  ) => DataActionResult<TaskActivityEvent[]>;
  createTaskMessage: (
    taskId: string,
    body: string,
    mentionedUserIds?: string[],
  ) => DataActionResult<TaskMessage>;
  markTaskThreadRead: (taskId: string) => DataActionResult<TaskThreadRead>;

  createTask: (input: CreateTaskInput) => DataActionResult<Task>;
  addTask: (input: CreateTaskInput) => DataActionResult<Task>;
  updateTask: (
    id: string,
    input: UpdateTaskInput,
    targetedTask?: Task,
  ) => DataActionResult<Task>;
  deletePendingTask: (input: DeletePendingTaskInput) => DataActionResult<void>;
  archiveTask: (id: string) => DataActionResult<Task>;
  restoreTask: (id: string) => DataActionResult<Task>;
  cancelTask: (id: string) => DataActionResult<Task>;
  setTaskStatus: (id: string, status: TaskStatus) => DataActionResult<Task>;
  toggleTaskCompletion: (id: string) => DataActionResult<Task>;
  startTaskTimer: (taskId: string) => DataActionResult<TaskTimeEntry>;
  pauseTaskTimer: (taskId: string) => DataActionResult<TaskTimeEntry>;
  markTaskNotCompleted: (taskId: string, reason: string) => DataActionResult<Task>;
  recordTaskFirstView: (taskId: string) => DataActionResult<TaskActivityEvent>;
  sendTaskReminder: (
    taskId: string,
    message: string,
  ) => DataActionResult<TaskActivityEvent[]>;
  submitEmployeeTask: (input: SubmitEmployeeTaskInput) => DataActionResult<Task>;
  resubmitEmployeeTask: (
    id: string,
    input: SubmitEmployeeTaskInput,
    targetedTask?: Task,
  ) => DataActionResult<Task>;
  reviewTaskApproval: (
    id: string,
    input: ReviewTaskApprovalInput,
  ) => DataActionResult<Task>;
  submitCrossDepartmentTask: (
    input: SubmitCrossDepartmentTaskInput,
  ) => DataActionResult<Task>;
  reviewTaskRouting: (
    id: string,
    input: ReviewTaskRoutingInput,
  ) => DataActionResult<Task>;
  activateReturnedTask: (
    id: string,
    input: ActivateReturnedTaskInput,
    targetedTask?: Task,
  ) => DataActionResult<Task>;
}

export interface NotificationsContext {
  notifications: AppNotification[];
  unreadNotificationCount: number;
  notificationLoadStatus: NotificationLoadStatus;
  notificationLoadError: string | null;
  retryNotifications: () => void;
  markNotificationRead: (id: string) => DataActionResult<AppNotification>;
  markAllNotificationsRead: () => DataActionResult<void>;
}

export interface DeletionAuditContext {
  listDeletionAuditLogs: (
    input: ListDeletionAuditLogsInput,
  ) => DataActionResult<DeletionAuditLogPage>;
}

export interface SettingsContext {
  settings: SystemSettings;
  updateSettings: (input: UpdateSystemSettingsInput) => DataActionResult<SystemSettings>;
}

export interface PlatformContext {
  activeSupportSession: SupportAccessSession | null;
  supportAccessSessions: SupportAccessSession[];
  resetDemoData: () => DataActionResult<void>;
  startSupportAccess: (reason: string, durationMinutes?: number) => DataActionResult<SupportAccessSession>;
  endSupportAccess: () => DataActionResult<SupportAccessSession>;
  getDashboardMetrics: (filters?: DataFilters) => DashboardMetrics;
}

export type DataContextValue =
  & AppStatusContext
  & SessionContext
  & UsersContext
  & DepartmentsContext
  & GoalsContext
  & TasksContext
  & NotificationsContext
  & DeletionAuditContext
  & SettingsContext
  & PlatformContext;

export interface DataProviderProps {
  children: ReactNode;
  storageKey?: string;
  sessionStorageKey?: string;
}
