import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";

import { DeletionAuditDetails } from "@/features/audit/deletion-audit-page";
import {
  createMockDeletionAuditLogs,
  listMockDeletionAuditLogs,
} from "@/data/mock/deletion-audit";
import {
  DELETION_AUDIT_REASON_LABELS,
  getDeletionAuditDateBounds,
} from "@/lib/deletion-audit";
import { canAccessRoute, canViewDeletionAuditLogs } from "@/lib/permissions";
import { DELETION_REASON_CODES, type Department, type User } from "@/types";

const root = new URL("../", import.meta.url);
const source = (path: string) => readFileSync(new URL(path, root), "utf8");
const pageSource = source("src/features/audit/deletion-audit-page.tsx");
const routerSource = source("src/features/platform-router.tsx");
const shellSource = source("src/components/layout/app-shell.tsx");
const adapterSource = source("src/data/supabase/adapter.ts");
const auditQuerySource = source("src/data/supabase/deletion-audit.ts");
const supabaseProviderSource = source("src/data/providers/supabase-data-provider.tsx");
const mockProviderSource = source("src/data/providers/data-provider.tsx");
const databaseTypesSource = source("src/data/supabase/database.ts");
const foundationMigration = source("supabase/migrations/202609060001_deletion_audit_foundation.sql");

const now = "2026-09-12T09:00:00.000Z";

function user(role: User["role"], overrides: Partial<User> = {}): User {
  return {
    id: `${role}-id`,
    fullName: role === "super_admin" ? "مدير المنصة التجريبي" : "مستخدم تجريبي",
    email: `${role}@example.invalid`,
    username: role,
    role,
    departmentId: null,
    departmentIds: [],
    taskTimerEnabled: false,
    isActive: true,
    lastLoginAt: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

const departments: Department[] = [
  {
    id: "department-a",
    name: "التشغيل",
    slug: "operations",
    supervisionMode: "single",
    isActive: true,
    displayOrder: 1,
    createdAt: now,
    updatedAt: now,
  },
  {
    id: "department-b",
    name: "التسويق",
    slug: "marketing",
    supervisionMode: "single",
    isActive: true,
    displayOrder: 2,
    createdAt: now,
    updatedAt: now,
  },
];
const users = [
  user("super_admin"),
  user("management"),
  user("department_supervisor", {
    id: "supervisor-id",
    fullName: "مشرف التشغيل",
    departmentId: "department-a",
    departmentIds: ["department-a"],
  }),
];

test("deletion audit access is exact for active Management and Super Admin without support mode", () => {
  for (const role of ["super_admin", "management"] as const) {
    const actor = user(role, { supportAccessActive: false });
    assert.equal(canViewDeletionAuditLogs(actor), true);
    assert.equal(canAccessRoute(actor, "/deletion-logs"), true);
  }
  for (const role of ["admin", "hr", "department_supervisor", "employee"] as const) {
    const actor = user(role);
    assert.equal(canViewDeletionAuditLogs(actor), false, role);
    assert.equal(canAccessRoute(actor, "/deletion-logs"), false, role);
    assert.equal(canAccessRoute(actor, "/deletion-logs/unexpected"), false, role);
  }
  assert.equal(canViewDeletionAuditLogs(user("management", { isActive: false })), false);
  assert.equal(canAccessRoute(user("super_admin", { isActive: false }), "/deletion-logs"), false);
});

test("route and navigation expose the page only through Management and Super Admin branches", () => {
  assert.match(routerSource, /section === "deletion-logs"/);
  assert.match(shellSource, /label: "سجلات الحذف"[\s\S]*?href: "\/deletion-logs"/);
  assert.match(shellSource, /platformNav[\s\S]*?deletionAuditNav/);
  assert.match(shellSource, /currentUser\.role === "management"[\s\S]*?\[\.\.\.mainNav, deletionAuditNav\]/);
  const roleNavigationStart = shellSource.indexOf("const roleMainNav");
  const supervisorNavigationStart = shellSource.indexOf(
    'currentUser.role === "department_supervisor"',
    roleNavigationStart,
  );
  const supervisorNavigation = shellSource.slice(
    supervisorNavigationStart,
    shellSource.indexOf(': currentUser.role === "management"', supervisorNavigationStart),
  );
  assert.doesNotMatch(supervisorNavigation, /deletionAuditNav/);
});

test("mock provider returns deterministic server-shaped pages ordered newest first", () => {
  const first = listMockDeletionAuditLogs({ page: 1, pageSize: 2 }, departments, users);
  const second = listMockDeletionAuditLogs({ page: 2, pageSize: 2 }, departments, users);
  assert.equal(first.total, 4);
  assert.equal(first.items.length, 2);
  assert.equal(second.items.length, 2);
  assert.ok(first.items[0].deletedAt >= first.items[1].deletedAt);
  assert.ok(first.items[1].deletedAt >= second.items[0].deletedAt);
  assert.equal(new Set([...first.items, ...second.items].map(({ id }) => id)).size, 4);
});

test("mock provider applies every supported filter before pagination", () => {
  const records = createMockDeletionAuditLogs(departments, users);
  const hardRecord = records.find((item) => item.deleteMode === "hard");
  assert.ok(hardRecord);
  const filtered = listMockDeletionAuditLogs(
    {
      page: 1,
      pageSize: 25,
      entityType: hardRecord.entityType,
      departmentId: hardRecord.departmentId ?? undefined,
      actorId: hardRecord.deletedBy ?? undefined,
      actorRole: hardRecord.deletedByRole,
      dateFrom: hardRecord.deletedAt.slice(0, 10),
      dateTo: hardRecord.deletedAt.slice(0, 10),
      reasonCode: hardRecord.deleteReasonCode,
      deleteMode: hardRecord.deleteMode,
    },
    departments,
    users,
  );
  assert.ok(filtered.items.length > 0);
  assert.ok(filtered.items.every((item) => item.entityType === hardRecord.entityType));
  assert.ok(filtered.items.every((item) => item.departmentId === hardRecord.departmentId));
  assert.ok(filtered.items.every((item) => item.deleteMode === "hard"));
});

test("date bounds include the full end date using an exclusive next-day boundary", () => {
  assert.deepEqual(getDeletionAuditDateBounds("2026-09-01", "2026-09-12"), {
    from: "2026-09-01T00:00:00.000Z",
    toExclusive: "2026-09-13T00:00:00.000Z",
  });
});

test("Supabase read is projected, bounded, ordered, filtered, and batch-enriched", () => {
  assert.match(auditQuerySource, /select\(DELETION_AUDIT_LOG_FIELDS, \{ count: "exact" \}\)/);
  assert.match(auditQuerySource, /\.order\("deleted_at", \{ ascending: false \}\)[\s\S]*?\.order\("id", \{ ascending: false \}\)/);
  assert.match(auditQuerySource, /\.range\(offset, offset \+ pageSize - 1\)/);
  for (const column of [
    "entity_type",
    "department_id",
    "deleted_by",
    "deleted_by_role",
    "delete_reason_code",
    "delete_mode",
  ]) {
    assert.match(auditQuerySource, new RegExp(`\\.eq\\("${column}"`));
  }
  assert.match(auditQuerySource, /\.gte\("deleted_at"/);
  assert.match(auditQuerySource, /\.lt\("deleted_at"/);
  assert.match(auditQuerySource, /from\("deletion_audit_operations"\)[\s\S]*?\.in\("id", operationIds\)/);
  assert.doesNotMatch(auditQuerySource, /select\(["']\*["']\)/);
  const safeOperationProjection = auditQuerySource.slice(
    auditQuerySource.indexOf("DELETION_AUDIT_OPERATION_SAFE_FIELDS"),
    auditQuerySource.indexOf("export interface SupabaseDeletionAuditDependencies"),
  );
  assert.doesNotMatch(safeOperationProjection, /support_session_id|environment_name_snapshot/);
});

test("typed Foundation tables are present while the application contract remains read-only", () => {
  assert.match(databaseTypesSource, /type DeletionAuditOperationRow/);
  assert.match(databaseTypesSource, /type DeletionAuditLogRow/);
  assert.match(databaseTypesSource, /deletion_audit_operations: TableDefinition<DeletionAuditOperationRow, never, never>/);
  assert.match(databaseTypesSource, /deletion_audit_logs: TableDefinition<DeletionAuditLogRow, never, never>/);
  const adapterFlow = adapterSource.slice(
    adapterSource.indexOf("async listDeletionAuditLogs("),
    adapterSource.indexOf("async markAllNotificationsRead("),
  );
  assert.match(adapterFlow, /deletionAuditOperations\.listDeletionAuditLogs/);
  assert.doesNotMatch(adapterFlow, /insert|update|delete|rpc/);
});

test("both providers expose the same guarded read contract", () => {
  for (const providerSource of [supabaseProviderSource, mockProviderSource]) {
    const flow = providerSource.slice(
      providerSource.indexOf("function listDeletionAuditLogs("),
      providerSource.indexOf("function getDepartmentPerformance("),
    );
    assert.match(flow, /canViewDeletionAuditLogs\(actor\)/);
    assert.doesNotMatch(flow, /mutate\(|setSnapshot|setStore/);
  }
  assert.match(supabaseProviderSource, /requireAdapter\(\)\.listDeletionAuditLogs\(input\)/);
  assert.match(mockProviderSource, /listMockDeletionAuditLogs/);
});

test("audit-only maintenance reason is not added to ordinary deletion forms", () => {
  assert.equal(DELETION_REASON_CODES.includes("staging_demo_cleanup" as never), false);
  assert.equal(
    DELETION_AUDIT_REASON_LABELS.staging_demo_cleanup,
    "تنظيف بيانات النسخة التجريبية",
  );
  assert.match(pageSource, /DELETION_AUDIT_REASON_LABELS/);
});

test("details render immutable snapshots and safe batch context without deleted-entity links", () => {
  const hardRecord = createMockDeletionAuditLogs(departments, users).find(
    (item) => item.deleteMode === "hard",
  );
  assert.ok(hardRecord);
  const html = renderToStaticMarkup(
    createElement(DeletionAuditDetails, { item: hardRecord }),
  );
  assert.match(html, /بيانات العنصر وقت الحذف/);
  assert.match(html, /العنوان المحفوظ/);
  assert.match(html, /سياق عملية الصيانة الجماعية/);
  assert.match(html, /طالب العملية/);
  assert.match(html, /المهام المحذوفة/);
  assert.doesNotMatch(html, /support_session|environment_name/);
  assert.doesNotMatch(html, /<a\b/);
});

test("page distinguishes pending, empty, failed, retry, details, and server pagination states", () => {
  assert.match(pageSource, /status === "idle" \|\| status === "pending"/);
  assert.match(pageSource, /status === "error"/);
  assert.match(pageSource, /لا توجد سجلات حذف/);
  assert.match(pageSource, /لا توجد سجلات حذف حتى الآن/);
  assert.match(pageSource, /لا توجد نتائج مطابقة للفلاتر المحددة/);
  assert.match(pageSource, /إعادة المحاولة/);
  assert.match(pageSource, /عرض التفاصيل/);
  assert.match(pageSource, /const PAGE_SIZE = 25/);
  assert.match(pageSource, /setPage\(1\)/);
  assert.match(pageSource, /requestSequence/);
  assert.doesNotMatch(pageSource, /href=.*(?:tasks|goals)/);
});

test("existing Foundation RLS remains the authoritative read boundary", () => {
  const policy = foundationMigration.slice(
    foundationMigration.indexOf("create policy deletion_audit_logs_read_platform"),
    foundationMigration.indexOf("revoke all on table public.deletion_audit_logs"),
  );
  assert.match(policy, /public\.is_super_admin\(auth\.uid\(\)\)/);
  assert.match(policy, /public\.current_profile_role\(\) = 'management'/);
  assert.match(policy, /public\.is_active_user\(\)/);
  assert.doesNotMatch(policy, /has_active_support_access/);
});
