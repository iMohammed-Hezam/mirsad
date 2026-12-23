import { getWeekDayFromDate } from "../../lib/calculations";
import type {
  AppNotification,
  Department,
  Goal,
  GoalApprovalEvent,
  SystemSettings,
  Task,
  TaskActivityEvent,
  TaskApprovalEvent,
  TaskRoutingEvent,
  TaskPauseEntry,
  TaskNonCompletionReport,
  TaskTimeEntry,
  TaskStatus,
  TaskMessage,
  TaskThreadRead,
  User,
} from "../../types";
import type {
  AppNotificationRow,
  DepartmentRow,
  GoalApprovalEventRow,
  GoalRow,
  Json,
  ProfileRow,
  SystemSettingsRow,
  TaskRow,
  TaskPauseEntryRow,
  TaskNonCompletionReportRow,
  TaskActivityEventRow,
  TaskApprovalEventRow,
  TaskRoutingEventRow,
  TaskTimeEntryRow,
  TaskStatusRow,
  TaskMessageRow,
  TaskMessageMentionRow,
  TaskThreadReadRow,
} from "./database";

export class SupabaseMappingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SupabaseMappingError";
  }
}

function quarter(value: number | null): 1 | 2 | 3 | 4 | null {
  if (value === null) return null;
  if (value === 1 || value === 2 || value === 3 || value === 4) return value;
  throw new SupabaseMappingError(`قيمة ربع السنة غير صالحة: ${value}`);
}

function jsonObject(value: Json): Record<string, Json | undefined> {
  if (value && typeof value === "object" && !Array.isArray(value)) return value;
  return {};
}

function activityMetadata(value: Json): TaskActivityEvent["metadata"] {
  const result: TaskActivityEvent["metadata"] = {};
  for (const [key, item] of Object.entries(jsonObject(value))) {
    if (
      item === null ||
      typeof item === "string" ||
      typeof item === "number" ||
      typeof item === "boolean"
    ) {
      result[key] = item;
    }
  }
  return result;
}

function booleanSetting(
  object: Record<string, Json | undefined>,
  key: string,
  fallback: boolean,
): boolean {
  const value = object[key];
  return typeof value === "boolean" ? value : fallback;
}

export function mapDepartmentRow(row: DepartmentRow): Department {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    description: row.description ?? undefined,
    color: row.color ?? undefined,
    supervisionMode: row.supervision_mode ?? "single",
    isActive: row.is_active,
    displayOrder: row.display_order,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function mapProfileRow(
  row: ProfileRow,
  departmentIds: readonly string[] = row.department_id ? [row.department_id] : [],
): User {
  const memberships = new Set(departmentIds);
  if (row.department_id) memberships.add(row.department_id);
  return {
    id: row.id,
    fullName: row.full_name,
    email: row.email,
    username: row.username,
    role: row.role,
    departmentId: row.department_id,
    departmentIds: [...memberships],
    jobTitle: row.job_title ?? undefined,
    avatarUrl: row.avatar_url ?? null,
    taskTimerEnabled: row.task_timer_enabled,
    crossDepartmentRoutingOverride: row.cross_department_routing_override ?? "inherit",
    directRoutingDepartmentIds: [...(row.direct_routing_department_ids ?? [])],
    isActive: row.is_active,
    lastLoginAt: row.last_login_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export interface GoalDerivedFields {
  taskCount?: number;
  completedTaskCount?: number;
  progress?: number;
}

export function mapGoalRow(
  row: GoalRow,
  derived: GoalDerivedFields = {},
): Goal {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    type: row.goal_type,
    year: row.year,
    quarter: quarter(row.quarter),
    month: row.month,
    weekNumber: row.week_number,
    departmentId: row.department_id,
    ownerId: row.owner_id,
    parentGoalId: row.parent_goal_id,
    startDate: row.start_date,
    endDate: row.end_date,
    status: row.status,
    approvalStatus: row.approval_status,
    submittedAt: row.submitted_at,
    submittedBy: row.submitted_by,
    approvedAt: row.approved_at,
    approvedBy: row.approved_by,
    approvalNote: row.approval_note,
    taskCount: derived.taskCount ?? 0,
    completedTaskCount: derived.completedTaskCount ?? 0,
    progress: derived.progress ?? 0,
    archivedAt: row.archived_at,
    deletedAt: row.deleted_at ?? null,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function mapGoalApprovalEventRow(row: GoalApprovalEventRow): GoalApprovalEvent {
  return {
    id: row.id,
    goalId: row.goal_id,
    eventType: row.event_type,
    actorId: row.actor_id,
    note: row.note,
    createdAt: row.created_at,
  };
}

export function mapAppNotificationRow(row: AppNotificationRow): AppNotification {
  return {
    id: row.id,
    type: row.notification_type,
    ...(row.meeting_id && row.submission_no ? { meetingId: row.meeting_id, submissionNo: row.submission_no } : {}),
    ...(row.weekly_revision_id ? { weeklyRevisionId: row.weekly_revision_id } : {}),
    recipientId: row.recipient_id,
    actorId: row.actor_id,
    goalId: row.goal_id,
    taskId: row.task_id,
    taskMessageId: row.task_message_id,
    title: row.title,
    message: row.message,
    readAt: row.read_at,
    createdAt: row.created_at,
  };
}

export function mapTaskMessageRows(
  rows: readonly TaskMessageRow[],
  mentionRows: readonly TaskMessageMentionRow[],
): TaskMessage[] {
  return rows.map((row) => ({
    id: row.id,
    taskId: row.task_id,
    authorId: row.author_id,
    body: row.body,
    mentionedUserIds: mentionRows
      .filter((mention) => mention.message_id === row.id)
      .map((mention) => mention.profile_id),
    createdAt: row.created_at,
  }));
}

export function mapTaskThreadReadRow(row: TaskThreadReadRow): TaskThreadRead {
  return {
    taskId: row.task_id,
    profileId: row.profile_id,
    lastReadAt: row.last_read_at,
  };
}

export function mapDatabaseTaskStatus(status: TaskStatusRow): TaskStatus {
  return status === "paused" ? "on_hold" : status;
}

export function mapTaskStatusToDatabase(
  status: TaskStatus,
  onHoldValue: "on_hold" | "paused" = "on_hold",
): TaskStatusRow {
  return status === "on_hold" ? onHoldValue : status;
}

type NullableTaskColumn = {
  [K in keyof TaskRow]: null extends TaskRow[K] ? K : never;
}[keyof TaskRow];

export function mapTaskRow(
  row: Omit<TaskRow, NullableTaskColumn> & Partial<Pick<TaskRow, NullableTaskColumn>>,
  assigneeIds: readonly string[] = [],
): Task {
  return {
    id: row.id,
    title: row.title,
    notes: row.notes,
    day: getWeekDayFromDate(row.planned_date),
    plannedDate: row.planned_date,
    dueDate: row.due_date,
    departmentId: row.department_id,
    parentTaskId: row.parent_task_id ?? null,
    requestingDepartmentId: row.requesting_department_id ?? row.department_id,
    executingDepartmentId: row.executing_department_id ?? row.department_id,
    responsibleSupervisorId: row.responsible_supervisor_id ?? null,
    requestedExecutingDepartmentId: row.requested_executing_department_id ?? null,
    routingStatus: row.routing_status ?? "not_required",
    routingSubmittedAt: row.routing_submitted_at ?? null,
    routingReviewedAt: row.routing_reviewed_at ?? null,
    routingReviewedBy: row.routing_reviewed_by ?? null,
    routingNote: row.routing_note ?? null,
    executionMode: row.execution_mode ?? "employee",
    progress: row.progress ?? (row.status === "completed" ? 100 : 0),
    detailTaskCount: row.detail_task_count ?? 0,
    completedDetailTaskCount: row.completed_detail_task_count ?? 0,
    goalId: row.goal_id ?? null,
    assigneeIds: [...new Set(assigneeIds)],
    priority: row.priority,
    status: mapDatabaseTaskStatus(row.status),
    approvalStatus: row.approval_status ?? "approved",
    submittedAt: row.submitted_at ?? row.created_at,
    reviewedAt: row.reviewed_at ?? row.created_at,
    reviewedBy: row.reviewed_by ?? row.created_by,
    approvalNote: row.approval_note ?? null,
    completedAt: row.completed_at ?? null,
    timerEnabled: row.timer_enabled,
    estimatedMinutes: row.estimated_minutes ?? null,
    delayDays: row.completion_delay_days,
    archivedAt: row.archived_at ?? null,
    deletedAt: row.deleted_at ?? null,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function mapTaskApprovalEventRow(row: TaskApprovalEventRow): TaskApprovalEvent {
  return {
    id: row.id,
    taskId: row.task_id,
    eventType: row.event_type,
    actorId: row.actor_id,
    note: row.note,
    createdAt: row.created_at,
  };
}

export function mapTaskRoutingEventRow(row: TaskRoutingEventRow): TaskRoutingEvent {
  return {
    id: row.id,
    taskId: row.task_id,
    eventType: row.event_type,
    actorId: row.actor_id,
    requestedDepartmentId: row.requested_department_id,
    decidedDepartmentId: row.resolved_department_id,
    note: row.note,
    createdAt: row.created_at,
  };
}

export function mapTaskPauseEntryRow(row: TaskPauseEntryRow): TaskPauseEntry {
  return {
    id: row.id,
    taskId: row.task_id,
    profileId: row.profile_id,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    durationSeconds: row.duration_seconds,
    createdAt: row.created_at,
  };
}

export function mapTaskNonCompletionReportRow(
  row: TaskNonCompletionReportRow,
): TaskNonCompletionReport {
  return {
    id: row.id,
    taskId: row.task_id,
    profileId: row.profile_id,
    reason: row.reason,
    createdAt: row.created_at,
    resolvedAt: row.resolved_at,
  };
}

type TaskActivityEventProjection = Pick<
  TaskActivityEventRow,
  | "id"
  | "task_id"
  | "event_type"
  | "actor_id"
  | "subject_profile_id"
  | "occurred_at"
  | "metadata"
>;

export function mapTaskActivityEventRow(row: TaskActivityEventProjection): TaskActivityEvent {
  return {
    id: row.id,
    taskId: row.task_id,
    eventType: row.event_type,
    actorId: row.actor_id,
    subjectProfileId: row.subject_profile_id,
    occurredAt: row.occurred_at,
    metadata: activityMetadata(row.metadata),
  };
}

export function mapTaskTimeEntryRow(row: TaskTimeEntryRow): TaskTimeEntry {
  return {
    id: row.id,
    taskId: row.task_id,
    profileId: row.profile_id,
    startedAt: row.started_at,
    stoppedAt: row.stopped_at,
    durationSeconds: row.duration_seconds,
    createdAt: row.created_at,
  };
}

export function mapSystemSettingsRow(
  row: SystemSettingsRow,
  goalApproverIds: readonly string[] = [],
): SystemSettings {
  if (row.locale !== "ar") {
    throw new SupabaseMappingError(
      `اللغة ${row.locale} غير مدعومة في هذا الإصدار من التطبيق.`,
    );
  }
  if (row.week_starts_on !== 6) {
    throw new SupabaseMappingError(
      `بداية الأسبوع ${row.week_starts_on} غير مدعومة في هذا الإصدار من التطبيق.`,
    );
  }

  const notifications = jsonObject(row.slack_notification_events);
  return {
    id: row.id,
    systemName: row.system_name,
    companyName: row.company_name,
    timezone: row.timezone,
    locale: "ar",
    weekStartsOn: 6,
    goalLimitPerPeriod: row.goal_limit_per_period,
    goalApprovalEnabled: row.goal_approval_enabled,
    goalApproverMode: row.goal_approver_mode,
    goalApproverIds: [...new Set(goalApproverIds)],
    supervisorAssigneeVisibility: row.supervisor_assignee_visibility,
    taskTimerEnabled: row.task_timer_enabled,
    crossDepartmentRoutingMode: row.cross_department_routing_mode ?? "management_approval",
    dateFormat: row.date_format,
    archive: {
      autoArchiveEnabled: row.auto_archive_enabled,
      archiveAfterDays: row.archive_after_days,
    },
    slackEnabled: row.slack_enabled,
    slackNotifications: {
      assignment: booleanSetting(notifications, "task_assigned", true),
      dueMorning: booleanSetting(notifications, "due_morning", true),
      completion: booleanSetting(notifications, "task_completed", true),
      overdue: booleanSetting(notifications, "task_overdue", true),
    },
    version: row.version || "1.0.0",
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
