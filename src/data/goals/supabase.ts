import type { PostgrestError, SupabaseClient } from "@supabase/supabase-js";

import {
  SupabaseAdapterError,
  SupabaseNotFoundError,
} from "@/data/supabase/adapter";
import type {
  Database,
  DepartmentRow,
  GoalApprovalEventRow,
  GoalRow,
  ProfileRow,
  TaskRow,
} from "@/data/supabase/database";
import {
  mapDepartmentRow,
  mapDatabaseTaskStatus,
  mapGoalApprovalEventRow,
  mapGoalRow,
  mapProfileRow,
} from "@/data/supabase/mappers";
import { calculateGoalTaskProgressSummary } from "@/lib/calculations";

import type {
  GoalDeletionRelationships,
  GoalDetailReadRepository,
  GoalTaskMetricSummary,
} from "./contracts";

type MirsadSupabaseClient = SupabaseClient<Database>;

type GoalMetricRow = Pick<
  TaskRow,
  | "parent_task_id"
  | "status"
  | "progress"
  | "approval_status"
  | "routing_status"
  | "archived_at"
  | "deleted_at"
>;

const GOAL_METRIC_PAGE_SIZE = 500;

function readError(operation: string, error: PostgrestError): SupabaseAdapterError {
  const message = error.code === "42501"
    ? "ليس لديك صلاحية لقراءة بيانات الهدف المطلوبة."
    : "تعذر تحميل بيانات الهدف المطلوبة.";
  return new SupabaseAdapterError(operation, message, {
    code: error.code,
    details: error.details,
    hint: error.hint,
    cause: error,
  });
}

export class SupabaseGoalDetailRepository implements GoalDetailReadRepository {
  constructor(private readonly client: MirsadSupabaseClient) {}

  async getGoal(goalId: string) {
    const result = await this.client
      .from("goals")
      .select("*")
      .eq("id", goalId)
      .is("deleted_at", null)
      .maybeSingle();
    if (result.error) {
      throw new SupabaseAdapterError(
        "load-goal-detail-core",
        "الهدف غير موجود أو لا تملك صلاحية الوصول إليه.",
        {
          code: result.error.code,
          details: result.error.details,
          hint: result.error.hint,
          cause: result.error,
        },
      );
    }
    if (!result.data) throw new SupabaseNotFoundError("load-goal-detail-core", "الهدف");
    return mapGoalRow(result.data as GoalRow);
  }

  async getOptionalGoal(goalId: string | null) {
    if (!goalId) return null;
    const result = await this.client
      .from("goals")
      .select("*")
      .eq("id", goalId)
      .is("deleted_at", null)
      .maybeSingle();
    if (result.error) throw readError("load-goal-detail-parent", result.error);
    return result.data ? mapGoalRow(result.data as GoalRow) : null;
  }

  async getOwner(ownerId: string) {
    const result = await this.client
      .from("profiles")
      .select("*")
      .eq("id", ownerId)
      .maybeSingle();
    if (result.error) throw readError("load-goal-detail-owner", result.error);
    return result.data ? mapProfileRow(result.data as ProfileRow) : null;
  }

  async getDepartment(departmentId: string) {
    const result = await this.client
      .from("departments")
      .select("*")
      .eq("id", departmentId)
      .maybeSingle();
    if (result.error) throw readError("load-goal-detail-department", result.error);
    return result.data ? mapDepartmentRow(result.data as DepartmentRow) : null;
  }

  async listApprovalEvents(goalId: string) {
    const result = await this.client
      .from("goal_approval_events")
      .select("*")
      .eq("goal_id", goalId)
      .order("created_at", { ascending: false });
    if (result.error) throw readError("load-goal-detail-approval-events", result.error);
    return ((result.data ?? []) as GoalApprovalEventRow[]).map(mapGoalApprovalEventRow);
  }

  async getDeletionRelationships(goalId: string): Promise<GoalDeletionRelationships> {
    const [tasksResult, childrenResult] = await Promise.all([
      this.client
        .from("tasks")
        .select("id")
        .eq("goal_id", goalId)
        .is("deleted_at", null)
        .limit(1),
      this.client
        .from("goals")
        .select("id")
        .eq("parent_goal_id", goalId)
        .is("deleted_at", null)
        .limit(1),
    ]);
    if (tasksResult.error) {
      throw readError("load-goal-detail-task-relationship", tasksResult.error);
    }
    if (childrenResult.error) {
      throw readError("load-goal-detail-child-relationship", childrenResult.error);
    }
    return {
      hasTasks: Boolean(tasksResult.data?.length),
      hasChildGoals: Boolean(childrenResult.data?.length),
    };
  }

  async loadGoalTaskMetrics(goalId: string): Promise<GoalTaskMetricSummary> {
    const rows: GoalMetricRow[] = [];
    for (let page = 0; ; page += 1) {
      const from = page * GOAL_METRIC_PAGE_SIZE;
      const result = await this.client
        .from("tasks")
        .select("parent_task_id,status,progress,approval_status,routing_status,archived_at,deleted_at")
        .eq("goal_id", goalId)
        .is("parent_task_id", null)
        .is("deleted_at", null)
        .is("archived_at", null)
        .neq("status", "cancelled")
        .order("id", { ascending: true })
        .range(from, from + GOAL_METRIC_PAGE_SIZE - 1);
      if (result.error) throw readError("load-goal-detail-task-metrics", result.error);
      const pageRows = (result.data ?? []) as GoalMetricRow[];
      rows.push(...pageRows);
      if (pageRows.length < GOAL_METRIC_PAGE_SIZE) break;
    }
    return calculateGoalTaskProgressSummary(
      rows.map((task) => ({
        parentTaskId: task.parent_task_id,
        status: mapDatabaseTaskStatus(task.status),
        progress: task.progress ?? (task.status === "completed" ? 100 : 0),
        approvalStatus: task.approval_status ?? "approved",
        routingStatus: task.routing_status ?? "not_required",
        archivedAt: task.archived_at,
        deletedAt: task.deleted_at ?? null,
      })),
    );
  }
}

export function createSupabaseGoalDetailRepository(client: MirsadSupabaseClient) {
  return new SupabaseGoalDetailRepository(client);
}
