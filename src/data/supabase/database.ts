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

export type AppRole = "super_admin" | "admin" | "hr" | "management" | "department_supervisor" | "employee";
export type AssigneeVisibility = "department_only" | "all_active_users";
export type DepartmentSupervisionModeRow = "single" | "multiple";
export type GoalTypeRow = "annual" | "quarterly" | "monthly" | "weekly";
export type GoalApprovalStatusRow =
  | "draft"
  | "pending"
  | "approved"
  | "changes_requested"
  | "rejected";
export type GoalApproverModeRow =
  | "management"
  | "specific_users"
  | "management_and_specific";
export type GoalApprovalEventTypeRow =
  | "submitted"
  | "approved"
  | "changes_requested"
  | "rejected"
  | "withdrawn";
export type AppNotificationTypeRow =
  | "meeting_output_submitted"
  | "meeting_output_resubmitted"
  | "meeting_output_returned"
  | "meeting_output_approved"
  | "weekly_plan_submitted"
  | "weekly_plan_resubmitted"
  | "weekly_plan_returned"
  | "weekly_plan_approved"
  | "goal_approval_submitted"
  | "goal_approval_resubmitted"
  | "goal_approved"
  | "goal_changes_requested"
  | "goal_rejected"
  | "task_approval_submitted"
  | "task_approval_resubmitted"
  | "task_approved"
  | "task_changes_requested"
  | "task_rejected"
  | "task_routing_submitted"
  | "task_routed_external"
  | "task_returned_internal"
  | "task_internal_activated"
  | "task_routed_direct"
  | "task_assigned"
  | "task_completed"
  | "task_reminder"
  | "task_message_created"
  | "task_mentioned";
export type GoalStatusRow =
  | "in_progress"
  | "achieved"
  | "not_achieved"
  | "archived"
  | "cancelled";
export type TaskPriorityRow = "low" | "medium" | "high";
export type TaskExecutionModeRow = "self" | "employee" | "supervisor";
export type TaskApprovalStatusRow = "pending" | "approved" | "changes_requested" | "rejected";
export type TaskApprovalEventTypeRow = "submitted" | "approved" | "changes_requested" | "rejected";
export type TaskRoutingStatusRow =
  | "not_required"
  | "pending_management"
  | "routed_external"
  | "returned_internal";
export type TaskRoutingEventTypeRow =
  | "submitted"
  | "routed_external"
  | "returned_internal"
  | "activated_internal";
export type TaskActivityEventTypeRow =
  | "assigned"
  | "unassigned"
  | "first_viewed"
  | "started"
  | "paused"
  | "resumed"
  | "completed"
  | "not_completed"
  | "reopened"
  | "reminder_sent";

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
  cross_department_routing_override?: "inherit" | "management_approval" | "direct_all" | "direct_selected";
  direct_routing_department_ids?: string[];
  is_active: boolean;
  last_login_at: string | null;
  created_at: string;
  updated_at: string;
}

export type SupportAccessSessionRow = {
  id: string;
  super_admin_id: string;
  reason: string;
  started_at: string;
  expires_at: string;
  ended_at: string | null;
}

export type DeletionAuditOperationRow = {
  id: string;
  requested_cleanup_mode: "clear" | "reset";
  requested_by: string | null;
  requested_by_name_snapshot: string;
  requested_by_role_snapshot: string;
  support_session_id: string;
  environment_name_snapshot: string;
  started_at: string;
  completed_at: string | null;
  task_count: number;
  goal_count: number;
  cleanup_status: "running" | "completed";
  reason: string | null;
}

export type DeletionAuditLogRow = {
  id: string;
  operation_id: string | null;
  entity_type: "task" | "goal";
  entity_id: string;
  entity_title_snapshot: string;
  department_id: string | null;
  department_name_snapshot: string;
  state_at_deletion: string;
  approval_state_at_deletion: string;
  deleted_by: string | null;
  deleted_by_name_snapshot: string;
  deleted_by_role: string;
  deleted_at: string;
  delete_reason_code:
    | "created_by_mistake"
    | "duplicate"
    | "invalid_data"
    | "no_longer_needed"
    | "staging_demo_cleanup"
    | "other";
  delete_reason: string | null;
  delete_mode: "soft" | "hard";
  restored_at: string | null;
  restored_by: string | null;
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
  approval_status: GoalApprovalStatusRow;
  submitted_at: string | null;
  submitted_by: string | null;
  approved_at: string | null;
  approved_by: string | null;
  approval_note: string | null;
  archived_at: string | null;
  deleted_at: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export type GoalApprovalEventRow = {
  id: string;
  goal_id: string;
  event_type: GoalApprovalEventTypeRow;
  actor_id: string;
  note: string | null;
  created_at: string;
}

export type GoalApproverRow = {
  id: string;
  profile_id: string;
  created_by: string;
  created_at: string;
}

export type AppNotificationRow = {
  id: string;
  notification_type: AppNotificationTypeRow;
  weekly_revision_id?: string | null;
  meeting_id?: string | null;
  submission_no?: number | null;
  recipient_id: string;
  actor_id: string | null;
  goal_id: string | null;
  task_id: string | null;
  task_message_id: string | null;
  title: string;
  message: string;
  read_at: string | null;
  created_at: string;
}

export type TaskMessageRow = {
  id: string;
  task_id: string;
  author_id: string;
  body: string;
  created_at: string;
}

export type TaskMessageMentionRow = {
  message_id: string;
  profile_id: string;
  created_at: string;
}

export type TaskThreadReadRow = {
  task_id: string;
  profile_id: string;
  last_read_at: string;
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
  requested_executing_department_id: string | null;
  routing_status: TaskRoutingStatusRow;
  is_shared: boolean;
  routing_submitted_at: string | null;
  routing_reviewed_at: string | null;
  routing_reviewed_by: string | null;
  routing_note: string | null;
  execution_mode: TaskExecutionModeRow;
  progress: number;
  detail_task_count: number;
  completed_detail_task_count: number;
  goal_id: string | null;
  planned_date: string;
  due_date: string;
  priority: TaskPriorityRow;
  status: TaskStatusRow;
  approval_status: TaskApprovalStatusRow;
  submitted_at: string | null;
  reviewed_at: string | null;
  reviewed_by: string | null;
  approval_note: string | null;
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

export type TaskApprovalEventRow = {
  id: string;
  task_id: string;
  event_type: TaskApprovalEventTypeRow;
  actor_id: string;
  note: string | null;
  created_at: string;
}

export type TaskRoutingEventRow = {
  id: string;
  task_id: string;
  event_type: TaskRoutingEventTypeRow;
  actor_id: string;
  requested_department_id: string;
  resolved_department_id: string | null;
  note: string | null;
  created_at: string;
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
  goal_approval_enabled: boolean;
  goal_approver_mode: GoalApproverModeRow;
  supervisor_assignee_visibility: AssigneeVisibility;
  task_timer_enabled: boolean;
  cross_department_routing_mode?: "management_approval" | "direct";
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
  "job_title" | "avatar_url" | "task_timer_enabled" | "cross_department_routing_override" | "direct_routing_department_ids" | "is_active" | "last_login_at" | "created_at" | "updated_at"
> &
  Partial<
    Pick<
      ProfileRow,
      "job_title" | "avatar_url" | "task_timer_enabled" | "cross_department_routing_override" | "direct_routing_department_ids" | "is_active" | "last_login_at" | "created_at" | "updated_at"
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
  | "approval_status"
  | "submitted_at"
  | "submitted_by"
  | "approved_at"
  | "approved_by"
  | "approval_note"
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
      | "approval_status"
      | "submitted_at"
      | "submitted_by"
      | "approved_at"
      | "approved_by"
      | "approval_note"
      | "archived_at"
      | "deleted_at"
      | "created_by"
      | "created_at"
      | "updated_at"
    >
  >;
export type GoalUpdate = Partial<GoalInsert>;

export type GoalApprovalEventInsert = Omit<GoalApprovalEventRow, "id" | "created_at"> &
  Partial<Pick<GoalApprovalEventRow, "id" | "created_at">>;
export type GoalApprovalEventUpdate = Partial<GoalApprovalEventInsert>;

export type GoalApproverInsert = Omit<GoalApproverRow, "id" | "created_by" | "created_at"> &
  Partial<Pick<GoalApproverRow, "id" | "created_by" | "created_at">>;
export type GoalApproverUpdate = Partial<GoalApproverInsert>;

export type AppNotificationInsert = Omit<AppNotificationRow, "id" | "actor_id" | "task_message_id" | "read_at" | "created_at"> &
  Partial<Pick<AppNotificationRow, "id" | "actor_id" | "task_message_id" | "read_at" | "created_at">>;
export type AppNotificationUpdate = Partial<AppNotificationInsert>;

export type TaskMessageInsert = Omit<TaskMessageRow, "id" | "author_id" | "created_at"> &
  Partial<Pick<TaskMessageRow, "id" | "author_id" | "created_at">>;
export type TaskMessageUpdate = Partial<Omit<TaskMessageInsert, "task_id">>;
export type TaskMessageMentionInsert = Omit<TaskMessageMentionRow, "created_at"> &
  Partial<Pick<TaskMessageMentionRow, "created_at">>;
export type TaskMessageMentionUpdate = Partial<TaskMessageMentionInsert>;
export type TaskThreadReadInsert = Omit<TaskThreadReadRow, "last_read_at"> &
  Partial<Pick<TaskThreadReadRow, "last_read_at">>;
export type TaskThreadReadUpdate = Partial<Omit<TaskThreadReadInsert, "task_id" | "profile_id">>;

export type TaskInsert = Omit<
  TaskRow,
  | "id"
  | "notes"
  | "goal_id"
  | "parent_task_id"
  | "requesting_department_id"
  | "executing_department_id"
  | "responsible_supervisor_id"
  | "requested_executing_department_id"
  | "routing_status"
  | "is_shared"
  | "routing_submitted_at"
  | "routing_reviewed_at"
  | "routing_reviewed_by"
  | "routing_note"
  | "execution_mode"
  | "progress"
  | "detail_task_count"
  | "completed_detail_task_count"
  | "priority"
  | "status"
  | "approval_status"
  | "submitted_at"
  | "reviewed_at"
  | "reviewed_by"
  | "approval_note"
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
      | "requested_executing_department_id"
      | "routing_status"
      | "routing_submitted_at"
      | "routing_reviewed_at"
      | "routing_reviewed_by"
      | "routing_note"
      | "execution_mode"
      | "progress"
      | "detail_task_count"
      | "completed_detail_task_count"
      | "priority"
      | "status"
      | "approval_status"
      | "submitted_at"
      | "reviewed_at"
      | "reviewed_by"
      | "approval_note"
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
export type TaskRoutingEventInsert = Omit<TaskRoutingEventRow, "id" | "created_at"> &
  Partial<Pick<TaskRoutingEventRow, "id" | "created_at">>;
export type TaskRoutingEventUpdate = Partial<TaskRoutingEventInsert>;

export type TaskApprovalEventInsert = Omit<TaskApprovalEventRow, "id" | "created_at"> &
  Partial<Pick<TaskApprovalEventRow, "id" | "created_at">>;
export type TaskApprovalEventUpdate = Partial<TaskApprovalEventInsert>;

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

export type SupportAccessSessionInsert = Omit<
  SupportAccessSessionRow,
  "id" | "super_admin_id" | "started_at" | "ended_at"
> &
  Partial<Pick<SupportAccessSessionRow, "id" | "super_admin_id" | "started_at" | "ended_at">>;
export type SupportAccessSessionUpdate = Partial<SupportAccessSessionInsert>;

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
  | "goal_approval_enabled"
  | "goal_approver_mode"
  | "task_timer_enabled"
  | "cross_department_routing_mode"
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
      goal_approval_events: TableDefinition<
        GoalApprovalEventRow,
        GoalApprovalEventInsert,
        GoalApprovalEventUpdate
      >;
      goal_approvers: TableDefinition<GoalApproverRow, GoalApproverInsert, GoalApproverUpdate>;
      notifications: TableDefinition<
        AppNotificationRow,
        AppNotificationInsert,
        AppNotificationUpdate
      >;
      task_messages: TableDefinition<TaskMessageRow, TaskMessageInsert, TaskMessageUpdate>;
      task_message_mentions: TableDefinition<TaskMessageMentionRow, TaskMessageMentionInsert, TaskMessageMentionUpdate>;
      task_thread_reads: TableDefinition<TaskThreadReadRow, TaskThreadReadInsert, TaskThreadReadUpdate>;
      tasks: TableDefinition<TaskRow, TaskInsert, TaskUpdate>;
      task_approval_events: TableDefinition<
        TaskApprovalEventRow,
        TaskApprovalEventInsert,
        TaskApprovalEventUpdate
      >;
      task_routing_events: TableDefinition<
        TaskRoutingEventRow,
        TaskRoutingEventInsert,
        TaskRoutingEventUpdate
      >;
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
      support_access_sessions: TableDefinition<
        SupportAccessSessionRow,
        SupportAccessSessionInsert,
        SupportAccessSessionUpdate
      >;
      deletion_audit_operations: TableDefinition<DeletionAuditOperationRow, never, never>;
      deletion_audit_logs: TableDefinition<DeletionAuditLogRow, never, never>;
      system_settings: TableDefinition<
        SystemSettingsRow,
        SystemSettingsInsert,
        SystemSettingsUpdate
      >;
    };
    Views: Record<never, never>;
    Functions: {
      read_task_timer_summary: { Args: { p_task_id: string }; Returns: Json };
      read_task_timer_history: { Args: { p_task_id: string; p_kind: string; p_after_id?: string }; Returns: Json };
      is_goal_approver: { Args: { p_profile_id?: string }; Returns: boolean };
      app_current_date: { Args: Record<PropertyKey, never>; Returns: string };
      current_supervisor_assignee_visibility: {
        Args: Record<PropertyKey, never>;
        Returns: AssigneeVisibility;
      };
      get_public_branding: {
        Args: Record<PropertyKey, never>;
        Returns: { system_name: string; company_name: string }[];
      };
      get_hr_performance_summary: {
        Args: Record<PropertyKey, never>;
        Returns: {
          user_id: string;
          user_name: string;
          assigned_tasks: number;
          completed_tasks: number;
          overdue_tasks: number;
          in_progress_tasks: number;
          completion_rate: number;
          on_time_rate: number;
          average_completion_days: number;
          score: number;
          rating: "excellent" | "very_good" | "good" | "needs_attention";
        }[];
      };
      update_goal_limit_per_period: {
        Args: { p_goal_limit: number };
        Returns: SystemSettingsRow[];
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
      delete_pending_task: {
        Args: {
          p_task_id: string;
          p_delete_reason_code: string;
          p_delete_reason: string | null;
        };
        Returns: boolean;
      };
      delete_pending_goal: {
        Args: {
          p_goal_id: string;
          p_delete_reason_code: string;
          p_delete_reason: string | null;
        };
        Returns: boolean;
      };
      create_task_with_assignees: {
        Args: {
          p_title: string;
          p_notes: string;
          p_department_id: string;
          p_parent_task_id: string | null;
          p_goal_id: string | null;
          p_planned_date: string;
          p_due_date: string;
          p_priority: TaskPriorityRow;
          p_status: TaskStatusRow;
          p_execution_mode: TaskExecutionModeRow;
          p_assignee_ids: string[];
          p_timer_enabled: boolean;
          p_estimated_minutes: number | null;
        };
        Returns: {
          task: TaskRow;
          assignee_ids: string[];
        };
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
      send_task_reminder: {
        Args: { p_task_id: string; p_message: string };
        Returns: TaskActivityEventRow[];
      };
      start_support_access: {
        Args: { p_reason: string; p_duration_minutes?: number };
        Returns: SupportAccessSessionRow[];
      };
      end_support_access: {
        Args: Record<PropertyKey, never>;
        Returns: SupportAccessSessionRow[];
      };
      submit_goal_for_approval: {
        Args: { p_goal_id: string };
        Returns: GoalRow[];
      };
      withdraw_goal_approval: {
        Args: { p_goal_id: string };
        Returns: GoalRow[];
      };
      review_goal_approval: {
        Args: {
          p_goal_id: string;
          p_decision: GoalApprovalStatusRow;
          p_note?: string;
        };
        Returns: GoalRow[];
      };
      submit_employee_task: {
        Args: {
          p_title: string;
          p_notes: string;
          p_department_id: string;
          p_planned_date: string;
          p_due_date: string;
          p_priority: TaskPriorityRow;
        };
        Returns: TaskRow[];
      };
      resubmit_employee_task: {
        Args: {
          p_task_id: string;
          p_title: string;
          p_notes: string;
          p_planned_date: string;
          p_due_date: string;
          p_priority: TaskPriorityRow;
        };
        Returns: TaskRow[];
      };
      review_employee_task: {
        Args: {
          p_task_id: string;
          p_decision: TaskApprovalStatusRow;
          p_note?: string;
          p_title?: string;
          p_notes?: string;
          p_planned_date?: string;
          p_due_date?: string;
          p_priority?: TaskPriorityRow;
          p_goal_id?: string | null;
          p_assignee_ids?: string[];
          p_timer_enabled?: boolean;
          p_estimated_minutes?: number | null;
        };
        Returns: TaskRow[];
      };
      submit_cross_department_task: {
        Args: {
          p_title: string;
          p_notes: string;
          p_department_id: string;
          p_requested_department_id: string;
          p_goal_id?: string | null;
          p_planned_date: string;
          p_due_date: string;
          p_priority: TaskPriorityRow;
          p_responsible_supervisor_id?: string | null;
        };
        Returns: TaskRow[];
      };
      create_task_message: {
        Args: { p_task_id: string; p_body: string; p_mentioned_profile_ids?: string[] };
        Returns: TaskMessageRow[];
      };
      mark_task_thread_read: {
        Args: { p_task_id: string };
        Returns: TaskThreadReadRow[];
      };
      review_cross_department_task: {
        Args: {
          p_task_id: string;
          p_decision: "routed_external" | "returned_internal";
          p_responsible_supervisor_id?: string | null;
          p_note?: string;
        };
        Returns: TaskRow[];
      };
      activate_returned_task: {
        Args: {
          p_task_id: string;
          p_title: string;
          p_notes: string;
          p_goal_id?: string | null;
          p_planned_date: string;
          p_due_date: string;
          p_priority: TaskPriorityRow;
          p_execution_mode: "self" | "employee";
          p_assignee_ids: string[];
          p_timer_enabled?: boolean;
          p_estimated_minutes?: number | null;
        };
        Returns: TaskRow[];
      };
    };
    Enums: {
      app_role: AppRole;
      assignee_visibility: AssigneeVisibility;
      goal_type: GoalTypeRow;
      goal_status: GoalStatusRow;
      goal_approval_status: GoalApprovalStatusRow;
      goal_approver_mode: GoalApproverModeRow;
      goal_approval_event_type: GoalApprovalEventTypeRow;
      task_priority: TaskPriorityRow;
      task_status: TaskStatusRow;
      task_activity_event_type: TaskActivityEventTypeRow;
      task_approval_status: TaskApprovalStatusRow;
      task_approval_event_type: TaskApprovalEventTypeRow;
      task_routing_status: TaskRoutingStatusRow;
      task_routing_event_type: TaskRoutingEventTypeRow;
    };
    CompositeTypes: Record<never, never>;
  };
}
