import type { ReactNode } from "react";
import type {
  AssigneePerformance,
  ActivateReturnedTaskInput,
  AppNotification,
  ConnectionStatus,
  CreateDepartmentInput,
  CreateGoalInput,
  CreateTaskInput,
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

export interface DataContextValue {
  isLoading: boolean;
  isHydrated: boolean;
  error: string | null;
  dataMode: DataMode;
  connectionStatus: ConnectionStatus;
  currentUser: User | null;
  isAuthenticated: boolean;

  /** القوائم الافتراضية: ضمن صلاحية المستخدم، وغير محذوفة أو مؤرشفة. */
  users: User[];
  departments: Department[];
  goals: Goal[];
  tasks: Task[];
  timeEntries: TaskTimeEntry[];
  timePauses: TaskPauseEntry[];
  nonCompletionReports: TaskNonCompletionReport[];
  taskActivityEvents: TaskActivityEvent[];
  taskMessages: TaskMessage[];
  taskThreadReads: TaskThreadRead[];
  taskApprovalEvents: TaskApprovalEvent[];
  taskRoutingEvents: TaskRoutingEvent[];
  goalApprovalEvents: GoalApprovalEvent[];
  notifications: AppNotification[];
  unreadNotificationCount: number;
  archivedGoals: Goal[];
  archivedTasks: Task[];
  /** ضمن صلاحية المستخدم وتشمل المؤرشف، وتفيد التقارير والأرشيف. */
  allUsers: User[];
  allDepartments: Department[];
  allGoals: Goal[];
  allTasks: Task[];
  settings: SystemSettings;
  activeSupportSession: SupportAccessSession | null;
  supportAccessSessions: SupportAccessSession[];

  /** يدعم login({email,password}) وكذلك login(email,password) لسهولة ربط النماذج. */
  login: (
    credentialsOrEmail: LoginCredentials | string,
    password?: string,
  ) => Promise<LoginResult | false>;
  loginAsDemo: (role: UserRole) => Promise<LoginResult>;
  logout: () => DataActionResult<void>;
  resetDemoData: () => DataActionResult<void>;
  clearError: () => void;
  startSupportAccess: (reason: string, durationMinutes?: number) => DataActionResult<SupportAccessSession>;
  endSupportAccess: () => DataActionResult<SupportAccessSession>;

  getGoalById: (id: string) => Goal | undefined;
  getTaskById: (id: string) => Task | undefined;
  getUserById: (id: string) => User | undefined;
  getDepartmentById: (id: string) => Department | undefined;
  getUsersForDepartment: (departmentId: string) => User[];
  getAssignableUsers: (
    departmentId: string,
    existingAssigneeIds?: readonly string[],
  ) => User[];
  getGoalMetrics: (goalId: string) => GoalMetrics;
  getDashboardMetrics: (filters?: DataFilters) => DashboardMetrics;
  getDepartmentPerformance: (filters?: DataFilters) => DepartmentPerformance[];
  getAssigneePerformance: (filters?: DataFilters) => AssigneePerformance[];

  createGoal: (input: CreateGoalInput) => DataActionResult<Goal>;
  addGoal: (input: CreateGoalInput) => DataActionResult<Goal>;
  updateGoal: (id: string, input: UpdateGoalInput) => DataActionResult<Goal>;
  deleteGoal: (id: string) => DataActionResult<void>;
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
  markNotificationRead: (id: string) => DataActionResult<AppNotification>;
  markAllNotificationsRead: () => DataActionResult<void>;
  createTaskMessage: (
    taskId: string,
    body: string,
    mentionedUserIds?: string[],
  ) => DataActionResult<TaskMessage>;
  markTaskThreadRead: (taskId: string) => DataActionResult<TaskThreadRead>;

  createTask: (input: CreateTaskInput) => DataActionResult<Task>;
  addTask: (input: CreateTaskInput) => DataActionResult<Task>;
  updateTask: (id: string, input: UpdateTaskInput) => DataActionResult<Task>;
  deleteTask: (id: string) => DataActionResult<void>;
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
  ) => DataActionResult<Task>;

  createUser: (input: CreateUserInput) => DataActionResult<User>;
  addUser: (input: CreateUserInput) => DataActionResult<User>;
  updateUser: (id: string, input: UpdateUserInput) => DataActionResult<User>;
  setUserActive: (id: string, isActive: boolean) => DataActionResult<User>;

  createDepartment: (input: CreateDepartmentInput) => DataActionResult<Department>;
  addDepartment: (input: CreateDepartmentInput) => DataActionResult<Department>;
  updateDepartment: (id: string, input: UpdateDepartmentInput) => DataActionResult<Department>;
  setDepartmentActive: (id: string, isActive: boolean) => DataActionResult<Department>;
  reorderDepartments: (orderedIds: string[]) => DataActionResult<Department[]>;

  updateSettings: (input: UpdateSystemSettingsInput) => DataActionResult<SystemSettings>;
}

export interface DataProviderProps {
  children: ReactNode;
  storageKey?: string;
  sessionStorageKey?: string;
}
