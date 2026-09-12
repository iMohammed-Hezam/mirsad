import type {
  DeletionAuditLog,
  DeletionAuditLogPage,
  DeletionAuditOperationSummary,
  Department,
  ListDeletionAuditLogsInput,
  User,
} from "@/types";

function fallbackDepartment(): Pick<Department, "id" | "name"> {
  return { id: "mock-department", name: "قسم تجريبي" };
}

function mockOperation(actor: User | undefined): DeletionAuditOperationSummary {
  return {
    id: "10000000-0000-4000-8000-000000000001",
    requestedCleanupMode: "clear",
    requestedByNameSnapshot: actor?.fullName ?? "مدير المنصة التجريبي",
    requestedByRoleSnapshot: actor?.role ?? "super_admin",
    startedAt: "2026-09-08T08:30:00.000Z",
    completedAt: "2026-09-08T08:30:04.000Z",
    taskCount: 1,
    goalCount: 1,
    cleanupStatus: "completed",
    reason: "تنظيف دوري لبيانات العرض التجريبية",
  };
}

export function createMockDeletionAuditLogs(
  departments: readonly Department[],
  users: readonly User[],
): DeletionAuditLog[] {
  const firstDepartment = departments[0] ?? fallbackDepartment();
  const secondDepartment = departments[1] ?? firstDepartment;
  const supervisor = users.find((user) => user.role === "department_supervisor");
  const superAdmin = users.find((user) => user.role === "super_admin");
  const operation = mockOperation(superAdmin);

  return [
    {
      id: "20000000-0000-4000-8000-000000000004",
      operationId: null,
      entityType: "task",
      entityId: "30000000-0000-4000-8000-000000000004",
      entityTitleSnapshot: "مهمة تجريبية مكررة",
      departmentId: firstDepartment.id,
      departmentNameSnapshot: firstDepartment.name,
      stateAtDeletion: "not_started",
      approvalStateAtDeletion: "pending",
      deletedBy: supervisor?.id ?? null,
      deletedByNameSnapshot: supervisor?.fullName ?? "مشرف القسم التجريبي",
      deletedByRole: supervisor?.role ?? "department_supervisor",
      deletedAt: "2026-09-11T12:30:00.000Z",
      deleteReasonCode: "duplicate",
      deleteReason: "تم إنشاء المهمة نفسها مرتين أثناء التجربة",
      deleteMode: "soft",
      restoredAt: null,
      restoredBy: null,
      operation: null,
    },
    {
      id: "20000000-0000-4000-8000-000000000003",
      operationId: null,
      entityType: "goal",
      entityId: "30000000-0000-4000-8000-000000000003",
      entityTitleSnapshot: "هدف تجريبي غير مطلوب",
      departmentId: secondDepartment.id,
      departmentNameSnapshot: secondDepartment.name,
      stateAtDeletion: "in_progress",
      approvalStateAtDeletion: "changes_requested",
      deletedBy: supervisor?.id ?? null,
      deletedByNameSnapshot: supervisor?.fullName ?? "مشرف القسم التجريبي",
      deletedByRole: supervisor?.role ?? "department_supervisor",
      deletedAt: "2026-09-10T10:15:00.000Z",
      deleteReasonCode: "no_longer_needed",
      deleteReason: null,
      deleteMode: "soft",
      restoredAt: null,
      restoredBy: null,
      operation: null,
    },
    {
      id: "20000000-0000-4000-8000-000000000002",
      operationId: operation.id,
      entityType: "goal",
      entityId: "30000000-0000-4000-8000-000000000002",
      entityTitleSnapshot: "هدف عرض سابق",
      departmentId: secondDepartment.id,
      departmentNameSnapshot: secondDepartment.name,
      stateAtDeletion: "achieved",
      approvalStateAtDeletion: "approved",
      deletedBy: superAdmin?.id ?? null,
      deletedByNameSnapshot: superAdmin?.fullName ?? "مدير المنصة التجريبي",
      deletedByRole: superAdmin?.role ?? "super_admin",
      deletedAt: "2026-09-08T08:30:02.000Z",
      deleteReasonCode: "staging_demo_cleanup",
      deleteReason: null,
      deleteMode: "hard",
      restoredAt: null,
      restoredBy: null,
      operation,
    },
    {
      id: "20000000-0000-4000-8000-000000000001",
      operationId: operation.id,
      entityType: "task",
      entityId: "30000000-0000-4000-8000-000000000001",
      entityTitleSnapshot: "مهمة عرض سابقة",
      departmentId: firstDepartment.id,
      departmentNameSnapshot: firstDepartment.name,
      stateAtDeletion: "completed",
      approvalStateAtDeletion: "approved",
      deletedBy: superAdmin?.id ?? null,
      deletedByNameSnapshot: superAdmin?.fullName ?? "مدير المنصة التجريبي",
      deletedByRole: superAdmin?.role ?? "super_admin",
      deletedAt: "2026-09-08T08:30:01.000Z",
      deleteReasonCode: "staging_demo_cleanup",
      deleteReason: null,
      deleteMode: "hard",
      restoredAt: null,
      restoredBy: null,
      operation,
    },
  ];
}

export function listMockDeletionAuditLogs(
  input: ListDeletionAuditLogsInput,
  departments: readonly Department[],
  users: readonly User[],
): DeletionAuditLogPage {
  const dateTo = input.dateTo ? `${input.dateTo}T23:59:59.999Z` : null;
  const filtered = createMockDeletionAuditLogs(departments, users)
    .filter((item) => !input.entityType || item.entityType === input.entityType)
    .filter((item) => !input.departmentId || item.departmentId === input.departmentId)
    .filter((item) => !input.actorId || item.deletedBy === input.actorId)
    .filter((item) => !input.actorRole || item.deletedByRole === input.actorRole)
    .filter((item) => !input.dateFrom || item.deletedAt >= `${input.dateFrom}T00:00:00.000Z`)
    .filter((item) => !dateTo || item.deletedAt <= dateTo)
    .filter((item) => !input.reasonCode || item.deleteReasonCode === input.reasonCode)
    .filter((item) => !input.deleteMode || item.deleteMode === input.deleteMode)
    .sort((left, right) =>
      right.deletedAt.localeCompare(left.deletedAt) || right.id.localeCompare(left.id),
    );
  const page = Math.max(1, input.page);
  const pageSize = Math.max(1, input.pageSize);
  const offset = (page - 1) * pageSize;

  return {
    items: filtered.slice(offset, offset + pageSize),
    total: filtered.length,
    page,
    pageSize,
  };
}
