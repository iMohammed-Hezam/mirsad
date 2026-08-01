/**
 * The application-facing subset of the generated Supabase database types.
 *
 * Keep this file in sync with `supabase/migrations`.  The explicit types make
 * accidental camelCase column names fail at compile time and let the adapter
 * remain the only snake_case boundary in the application.
 */

export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type AppRole = "admin" | "management" | "department_supervisor" | "employee";
export type AssigneeVisibility = "department_only" | "all_active_users";
export type DepartmentSupervisionModeRow = "single" | "multiple";
export type GoalTypeRow = "annual" | "quarterly" | "monthly" | "weekly";
export type GoalStatusRow =
  | "in_progress"
  | "achieved"
  | "not_achieved"
  | "archived"
  | "cancelled";
export type TaskPriorityRow = "low" | "medium" | "high";
export type TaskExecutionModeRow = "self" | "employee" | "supervisor";
export type TaskActivityEventTypeRow =
  | "assigned"
  | "unassigned"
  | "first_viewed"
  | "started"
  | "paused"
  | "resumed"
  | "completed"
  | "not_completed"
  | "reopened";

/** `paused` is retained for databases created before the on_hold migration. */
export type TaskStatusRow =
  | "not_started"
  | "in_progress"
  | "completed"
  | "not_completed"
  | "overdue"
  | "on_hold"
  | "paused"
  | "cancelled";

export type DepartmentRow = {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  color: string | null;
  supervision_mode: DepartmentSupervisionModeRow;
  is_active: boolean;
  display_order: number;
  created_at: string;
  updated_at: string;
}

export type ProfileRow = {
  id: string;
  full_name: string;
  email: string;
  username: string;
  role: AppRole;
  department_id: string | null;
  job_title: string | null;
  avatar_url: string | null;
  task_timer_enabled: boolean;
  is_active: boolean;
  last_login_at: string | null;
  created_at: string;
  updated_at: string;
}

export type GoalRow = {
  id: string;
  title: string;
  description: string;
  goal_type: GoalTypeRow;
  year: number;
  quarter: number | null;
  month: number | null;
  week_number: number | null;
  department_id: string;
  owner_id: string;
  parent_goal_id: string | null;
  start_date: string;
  end_date: string;
  status: GoalStatusRow;
  archived_at: string | null;
  deleted_at: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export type TaskRow = {
  id: string;
  title: string;
  notes: string;
  department_id: string;
  parent_task_id: string | null;
  requesting_department_id: string;
  executing_department_id: string;
  responsible_supervisor_id: string | null;
  execution_mode: TaskExecutionModeRow;
  progress: number;
  detail_task_count: number;
  completed_detail_task_count: number;
  goal_id: string | null;
  planned_date: string;
  due_date: string;
  priority: TaskPriorityRow;
  status: TaskStatusRow;
  completed_at: string | null;
  timer_enabled: boolean;
  estimated_minutes: number | null;
  completion_delay_days: number;
  archived_at: string | null;
  deleted_at: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export type TaskTimeEntryRow = {
  id: string;
  task_id: string;
  profile_id: string;
  started_at: string;
  stopped_at: string | null;
  duration_seconds: number;
  created_at: string;
}

export type TaskPauseEntryRow = {
  id: string;
  task_id: string;
  profile_id: string;
  started_at: string;
  ended_at: string | null;
  duration_seconds: number;
  created_at: string;
}

export type TaskNonCompletionReportRow = {
  id: string;
  task_id: string;
  profile_id: string;
  reason: string;
  created_at: string;
  resolved_at: string | null;
}

export type TaskActivityEventRow = {
  id: string;
  task_id: string;
  event_type: TaskActivityEventTypeRow;
  actor_id: string | null;
  subject_profile_id: string | null;
  occurred_at: string;
  metadata: Json;
  created_at: string;
}

export type TaskAssigneeRow = {
  id: string;
  task_id: string;
  profile_id: string;
  created_at: string;
}

export type ProfileDepartmentRow = {
  id: string;
  profile_id: string;
  department_id: string;
  created_at: string;
}

export type SystemSettingsRow = {
  id: string;
  singleton: boolean;
  system_name: string;
  company_name: string;
  timezone: string;
  locale: string;
  week_starts_on: number;
  goal_limit_per_period: number;
  supervisor_assignee_visibility: AssigneeVisibility;
  task_timer_enabled: boolean;
  date_format: string;
  auto_archive_enabled: boolean;
  archive_after_days: number;
  slack_enabled: boolean;
  slack_notification_events: Json;
  version: string;
  created_at: string;
  updated_at: string;
}

export type DepartmentInsert = Omit<
  DepartmentRow,
  "id" | "description" | "color" | "is_active" | "display_order" | "created_at" | "updated_at"
> &
  Partial<
    Pick<
      DepartmentRow,
      "id" | "description" | "color" | "is_active" | "display_order" | "created_at" | "updated_at"
    >
  >;
export type DepartmentUpdate = Partial<DepartmentInsert>;

export type ProfileInsert = Omit<
  ProfileRow,
  "job_title" | "avatar_url" | "task_timer_enabled" | "is_active" | "last_login_at" | "created_at" | "updated_at"
> &
  Partial<
    Pick<
      ProfileRow,
      "job_title" | "avatar_url" | "task_timer_enabled" | "is_active" | "last_login_at" | "created_at" | "updated_at"
    >
  >;
export type ProfileUpdate = Partial<Omit<ProfileInsert, "id">>;

export type GoalInsert = Omit<
  GoalRow,
  | "id"
  | "description"
  | "quarter"
  | "month"
  | "week_number"
  | "parent_goal_id"
  | "status"
  | "archived_at"
  | "deleted_at"
  | "created_by"
  | "created_at"
  | "updated_at"
> &
  Partial<
    Pick<
      GoalRow,
      | "id"
      | "description"
      | "quarter"
      | "month"
      | "week_number"
      | "parent_goal_id"
      | "status"
      | "archived_at"
      | "deleted_at"
      | "created_by"
      | "created_at"
      | "updated_at"
    >
  >;
export type GoalUpdate = Partial<GoalInsert>;

export type TaskInsert = Omit<
  TaskRow,
  | "id"
  | "notes"
  | "goal_id"
  | "parent_task_id"
  | "requesting_department_id"
  | "executing_department_id"
  | "responsible_supervisor_id"
  | "execution_mode"
  | "progress"
  | "detail_task_count"
  | "completed_detail_task_count"
  | "priority"
  | "status"
  | "completed_at"
  | "timer_enabled"
  | "estimated_minutes"
  | "completion_delay_days"
  | "archived_at"
  | "deleted_at"
  | "created_by"
  | "created_at"
  | "updated_at"
> &
  Partial<
    Pick<
      TaskRow,
      | "id"
      | "notes"
      | "goal_id"
      | "parent_task_id"
      | "requesting_department_id"
      | "executing_department_id"
      | "responsible_supervisor_id"
      | "execution_mode"
      | "progress"
      | "detail_task_count"
      | "completed_detail_task_count"
      | "priority"
      | "status"
      | "completed_at"
      | "timer_enabled"
      | "estimated_minutes"
      | "completion_delay_days"
      | "archived_at"
      | "deleted_at"
      | "created_by"
      | "created_at"
      | "updated_at"
    >
  >;
export type TaskUpdate = Partial<TaskInsert>;

export type TaskAssigneeInsert = Omit<TaskAssigneeRow, "id" | "created_at"> &
  Partial<Pick<TaskAssigneeRow, "id" | "created_at">>;
export type TaskAssigneeUpdate = Partial<TaskAssigneeInsert>;

export type TaskTimeEntryInsert = Omit<
  TaskTimeEntryRow,
  "id" | "started_at" | "stopped_at" | "duration_seconds" | "created_at"
> &
  Partial<
    Pick<
      TaskTimeEntryRow,
      "id" | "started_at" | "stopped_at" | "duration_seconds" | "created_at"
    >
  >;
export type TaskTimeEntryUpdate = Partial<TaskTimeEntryInsert>;

export type TaskPauseEntryInsert = Omit<
  TaskPauseEntryRow,
  "id" | "started_at" | "ended_at" | "duration_seconds" | "created_at"
> &
  Partial<
    Pick<
      TaskPauseEntryRow,
      "id" | "started_at" | "ended_at" | "duration_seconds" | "created_at"
    >
  >;
export type TaskPauseEntryUpdate = Partial<TaskPauseEntryInsert>;

export type TaskNonCompletionReportInsert = Omit<
  TaskNonCompletionReportRow,
  "id" | "created_at" | "resolved_at"
> &
  Partial<Pick<TaskNonCompletionReportRow, "id" | "created_at" | "resolved_at">>;
export type TaskNonCompletionReportUpdate = Partial<TaskNonCompletionReportInsert>;

export type TaskActivityEventInsert = Omit<
  TaskActivityEventRow,
  "id" | "actor_id" | "subject_profile_id" | "occurred_at" | "metadata" | "created_at"
> &
  Partial<
    Pick<
      TaskActivityEventRow,
      "id" | "actor_id" | "subject_profile_id" | "occurred_at" | "metadata" | "created_at"
    >
  >;
export type TaskActivityEventUpdate = Partial<TaskActivityEventInsert>;

export type ProfileDepartmentInsert = Omit<ProfileDepartmentRow, "id" | "created_at"> &
  Partial<Pick<ProfileDepartmentRow, "id" | "created_at">>;
export type ProfileDepartmentUpdate = Partial<ProfileDepartmentInsert>;

export type SystemSettingsInsert = Omit<
  SystemSettingsRow,
  | "id"
  | "singleton"
  | "system_name"
  | "company_name"
  | "timezone"
  | "locale"
  | "week_starts_on"
  | "goal_limit_per_period"
  | "supervisor_assignee_visibility"
  | "date_format"
  | "auto_archive_enabled"
  | "archive_after_days"
  | "slack_enabled"
  | "slack_notification_events"
  | "version"
  | "created_at"
  | "updated_at"
> &
  Partial<SystemSettingsRow>;
export type SystemSettingsUpdate = Partial<SystemSettingsInsert>;

type Relationship = {
  foreignKeyName: string;
  columns: string[];
  isOneToOne: boolean;
  referencedRelation: string;
  referencedColumns: string[];
};

type TableDefinition<Row, Insert, Update> = {
  Row: Row;
  Insert: Insert;
  Update: Update;
  Relationships: Relationship[];
};

export interface Database {
  public: {
    Tables: {
      departments: TableDefinition<DepartmentRow, DepartmentInsert, DepartmentUpdate>;
      profiles: TableDefinition<ProfileRow, ProfileInsert, ProfileUpdate>;
      goals: TableDefinition<GoalRow, GoalInsert, GoalUpdate>;
      tasks: TableDefinition<TaskRow, TaskInsert, TaskUpdate>;
      task_assignees: TableDefinition<
        TaskAssigneeRow,
        TaskAssigneeInsert,
        TaskAssigneeUpdate
      >;
      task_time_entries: TableDefinition<
        TaskTimeEntryRow,
        TaskTimeEntryInsert,
        TaskTimeEntryUpdate
      >;
      task_time_pauses: TableDefinition<
        TaskPauseEntryRow,
        TaskPauseEntryInsert,
        TaskPauseEntryUpdate
      >;
      task_non_completion_reports: TableDefinition<
        TaskNonCompletionReportRow,
        TaskNonCompletionReportInsert,
        TaskNonCompletionReportUpdate
      >;
      task_activity_events: TableDefinition<
        TaskActivityEventRow,
        TaskActivityEventInsert,
        TaskActivityEventUpdate
      >;
      profile_departments: TableDefinition<
        ProfileDepartmentRow,
        ProfileDepartmentInsert,
        ProfileDepartmentUpdate
      >;
      system_settings: TableDefinition<
        SystemSettingsRow,
        SystemSettingsInsert,
        SystemSettingsUpdate
      >;
    };
    Views: Record<never, never>;
    Functions: {
      app_current_date: { Args: Record<PropertyKey, never>; Returns: string };
      current_supervisor_assignee_visibility: {
        Args: Record<PropertyKey, never>;
        Returns: AssigneeVisibility;
      };
      get_public_branding: {
        Args: Record<PropertyKey, never>;
        Returns: { system_name: string; company_name: string }[];
      };
      get_goal_progress: {
        Args: { p_goal_id: string };
        Returns: {
          total_tasks: number;
          completed_tasks: number;
          progress_percentage: number;
        }[];
      };
      refresh_goal_statuses: {
        Args: Record<PropertyKey, never>;
        Returns: number;
      };
      refresh_overdue_tasks: {
        Args: Record<PropertyKey, never>;
        Returns: number;
      };
      soft_delete_goal: {
        Args: { p_goal_id: string };
        Returns: boolean;
      };
      soft_delete_task: {
        Args: { p_task_id: string };
        Returns: boolean;
      };
      employee_set_assigned_task_status: {
        Args: { p_task_id: string; p_status: TaskStatusRow };
        Returns: TaskRow[];
      };
      employee_start_task_timer: {
        Args: { p_task_id: string };
        Returns: TaskTimeEntryRow[];
      };
      employee_pause_task_timer: {
        Args: { p_task_id: string };
        Returns: TaskTimeEntryRow[];
      };
      employee_mark_task_not_completed: {
        Args: { p_task_id: string; p_reason: string };
        Returns: TaskRow[];
      };
      record_task_first_view: {
        Args: { p_task_id: string };
        Returns: TaskActivityEventRow[];
      };
    };
    Enums: {
      app_role: AppRole;
      assignee_visibility: AssigneeVisibility;
      goal_type: GoalTypeRow;
      goal_status: GoalStatusRow;
      task_priority: TaskPriorityRow;
      task_status: TaskStatusRow;
      task_activity_event_type: TaskActivityEventTypeRow;
    };
    CompositeTypes: Record<never, never>;
  };
}
