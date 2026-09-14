import type { PostgrestError, SupabaseClient } from "@supabase/supabase-js";

import { getDeletionAuditDateBounds } from "@/lib/deletion-audit";
import type {
  DeletionAuditLog,
  DeletionAuditLogPage,
  DeletionAuditOperationSummary,
  ListDeletionAuditLogsInput,
} from "@/types";
import type {
  Database,
  DeletionAuditLogRow,
  DeletionAuditOperationRow,
} from "./database";

export const DELETION_AUDIT_LOG_FIELDS =
  "id,operation_id,entity_type,entity_id,entity_title_snapshot,department_id,department_name_snapshot,state_at_deletion,approval_state_at_deletion,deleted_by,deleted_by_name_snapshot,deleted_by_role,deleted_at,delete_reason_code,delete_reason,delete_mode,restored_at,restored_by";

export const DELETION_AUDIT_OPERATION_SAFE_FIELDS =
  "id,requested_cleanup_mode,requested_by_name_snapshot,requested_by_role_snapshot,started_at,completed_at,task_count,goal_count,cleanup_status,reason";

export interface SupabaseDeletionAuditDependencies {
  client: SupabaseClient<Database>;
  mapError: (operation: string, error: PostgrestError) => Error;
}

export interface SupabaseDeletionAuditOperations {
  listDeletionAuditLogs(input: ListDeletionAuditLogsInput): Promise<DeletionAuditLogPage>;
}

type DeletionAuditOperationSafeRow = Omit<
  DeletionAuditOperationRow,
  "requested_by" | "support_session_id" | "environment_name_snapshot"
>;

function mapOperationRow(row: DeletionAuditOperationSafeRow): DeletionAuditOperationSummary {
  return {
    id: row.id,
    requestedCleanupMode: row.requested_cleanup_mode,
    requestedByNameSnapshot: row.requested_by_name_snapshot,
    requestedByRoleSnapshot: row.requested_by_role_snapshot,
    startedAt: row.started_at,
    completedAt: row.completed_at,
    taskCount: row.task_count,
    goalCount: row.goal_count,
    cleanupStatus: row.cleanup_status,
    reason: row.reason,
  };
}

function mapLogRow(
  row: DeletionAuditLogRow,
  operations: ReadonlyMap<string, DeletionAuditOperationSummary>,
): DeletionAuditLog {
  return {
    id: row.id,
    operationId: row.operation_id,
    entityType: row.entity_type,
    entityId: row.entity_id,
    entityTitleSnapshot: row.entity_title_snapshot,
    departmentId: row.department_id,
    departmentNameSnapshot: row.department_name_snapshot,
    stateAtDeletion: row.state_at_deletion,
    approvalStateAtDeletion: row.approval_state_at_deletion,
    deletedBy: row.deleted_by,
    deletedByNameSnapshot: row.deleted_by_name_snapshot,
    deletedByRole: row.deleted_by_role,
    deletedAt: row.deleted_at,
    deleteReasonCode: row.delete_reason_code,
    deleteReason: row.delete_reason,
    deleteMode: row.delete_mode,
    restoredAt: row.restored_at,
    restoredBy: row.restored_by,
    operation: row.operation_id ? operations.get(row.operation_id) ?? null : null,
  };
}

export function createSupabaseDeletionAuditOperations({
  client,
  mapError,
}: SupabaseDeletionAuditDependencies): SupabaseDeletionAuditOperations {
  async function listDeletionAuditLogs(
    input: ListDeletionAuditLogsInput,
  ): Promise<DeletionAuditLogPage> {
    const page = Math.max(1, input.page);
    const pageSize = Math.min(100, Math.max(1, input.pageSize));
    const offset = (page - 1) * pageSize;
    const dateBounds = getDeletionAuditDateBounds(input.dateFrom, input.dateTo);

    let query = client
      .from("deletion_audit_logs")
      .select(DELETION_AUDIT_LOG_FIELDS, { count: "exact" });

    if (input.entityType) query = query.eq("entity_type", input.entityType);
    if (input.departmentId) query = query.eq("department_id", input.departmentId);
    if (input.actorId) query = query.eq("deleted_by", input.actorId);
    if (input.actorRole) query = query.eq("deleted_by_role", input.actorRole);
    if (dateBounds.from) query = query.gte("deleted_at", dateBounds.from);
    if (dateBounds.toExclusive) query = query.lt("deleted_at", dateBounds.toExclusive);
    if (input.reasonCode) query = query.eq("delete_reason_code", input.reasonCode);
    if (input.deleteMode) query = query.eq("delete_mode", input.deleteMode);

    const response = await query
      .order("deleted_at", { ascending: false })
      .order("id", { ascending: false })
      .range(offset, offset + pageSize - 1);
    if (response.error) throw mapError("list-deletion-audit-logs", response.error);

    const rows: DeletionAuditLogRow[] = response.data ?? [];
    const operationIds = Array.from(
      new Set(
        rows
          .map((row) => row.operation_id)
          .filter((id): id is string => Boolean(id)),
      ),
    );
    const operations = new Map<string, DeletionAuditOperationSummary>();

    if (operationIds.length > 0) {
      const operationsResponse = await client
        .from("deletion_audit_operations")
        .select(DELETION_AUDIT_OPERATION_SAFE_FIELDS)
        .in("id", operationIds);
      if (operationsResponse.error) {
        throw mapError("list-deletion-audit-operations", operationsResponse.error);
      }
      for (const row of operationsResponse.data ?? []) {
        operations.set(row.id, mapOperationRow(row));
      }
    }

    return {
      items: rows.map((row) => mapLogRow(row, operations)),
      total: response.count ?? rows.length,
      page,
      pageSize,
    };
  }

  return { listDeletionAuditLogs };
}
