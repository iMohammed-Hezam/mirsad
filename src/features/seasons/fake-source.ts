import { emptySeason, shiftDays, type Choice, type Role, type Season } from "./model";
import { canManageSeasons, canReadSeasons, SeasonConflictError, type SeasonsDataSource, type SeasonsScope } from "./data-source";

const uuid = (n: number) => "aa000000-0000-4000-8000-" + String(n).padStart(12, "0");
const stores = [{ slug: "alkarawan", id: uuid(1), name: "الكروان" }, { slug: "khaymat-al-alab", id: uuid(2), name: "خيمة الألعاب" }];
export const departments = [{ id: uuid(3), name: "التسويق" }, { id: uuid(4), name: "التشغيل" }];
export const employees = [{ id: uuid(5), name: "سارة أحمد" }, { id: uuid(6), name: "محمد علي" }];

type Directory = { departments: Choice[]; employees: Choice[] };
function mockSeasons(today: string, departmentIds: string[], employeeIds: string[]): Season[] {
  const base = emptySeason(today);
  const make = (id: number, title: string, description: string, offset: number, store: number, extra: Partial<Season> = {}): Season => ({
    ...base, id: uuid(id), version: 1, title, description, status: "published",
    starts_on: shiftDays(today, offset), store_ids: [stores[store].id],
    supervisor_department_ids: [departmentIds[0]], ...extra,
  });
  return [
    make(11, "مهرجان الألعاب", "أيام مخصّصة لألعاب العائلة والمجموعات الجديدة في متجر خيمة الألعاب.", 12, 1,
      { ends_on: shiftDays(today, 16), employee_ids: [employeeIds[0]] }),
    make(12, "أسبوع الهدايا", "تشكيلة موسمية من الهدايا والتغليف الخاص في متجر الكروان.", 3, 0,
      { employee_ids: [employeeIds[0]], ends_on: shiftDays(today, 9), notification_rules: [{ days_before: 2, notify_at: "09:00", enabled: true }] }),
    make(13, "أيام العائلة", "فعاليات وعروض عائلية مشتركة بين المتجرين.", 24, 0,
      { store_ids: stores.map(s => s.id), supervisor_department_ids: [departmentIds[1]] }),
    make(14, "يوم التأسيس", "مناسبة سنوية للاحتفاء بيوم التأسيس السعودي.", 0, 0,
      { recurrence: "gregorian_annual", starts_on: "2022-02-22" }),
    make(15, "موسم الاكتشاف", "إطلاق مجموعة الألعاب التعليمية.", 40, 1, { status: "draft" }),
    make(16, "معرض الهوايات", "تشكيلة مختارة لأصحاب الهوايات.", 32, 1,
      { employee_ids: [employeeIds[1]], supervisor_department_ids: [departmentIds[1]] }),
  ];
}

export function previewScope(role: Role, supportSession: SeasonsScope["supportSession"]): SeasonsScope {
  return {
    access: { view: role !== "super_admin" || Boolean(supportSession), manage: role === "management" || role === "admin" || (role === "super_admin" && Boolean(supportSession)) },
    sessionId: "visual-preview", active: true, role,
    accountId: role === "employee" ? employees[0].id : role,
    departmentIds: role === "department_supervisor" ? [departments[0].id] : [],
    supportSession: role === "super_admin" ? supportSession : null,
  };
}

function requireManager(scope: SeasonsScope, signal: AbortSignal) {
  signal.throwIfAborted();
  if (!canManageSeasons(scope)) throw new Error("يلزم تصريح إدارة المواسم.");
}

export function createFakeSeasonsSource(today: string, applicationDirectory?: () => Directory) {
  const directory = applicationDirectory ?? (() => ({ departments, employees }));
  const departmentIds = applicationDirectory ? ["dept-marketing", "dept-operations"] : departments.map(d => d.id);
  const employeeIds = applicationDirectory ? ["usr-marketing-coordinator", "usr-operations-coordinator"] : employees.map(e => e.id);
  let rows = mockSeasons(today, departmentIds, employeeIds);
  const source: SeasonsDataSource = {
    async readDashboard(scope, signal) {
      signal.throwIfAborted();
      if (!canReadSeasons(scope)) throw new Error("المواسم غير متاحة لهذه الجلسة.");
      const visible = rows.filter(row => row.status === "published" && (
        scope.role === "management" || (!applicationDirectory && canManageSeasons(scope)) ||
        (scope.role === "employee" && row.employee_ids.includes(scope.accountId)) ||
        (scope.role === "department_supervisor" && scope.departmentIds.some(id => row.supervisor_department_ids.includes(id)))
      ));
      const summaries = visible.map(({ id, version, title, description, status, recurrence, timezone,
        starts_on, ends_on, store_ids, hijri_dates }) => ({
        id, version, title, description, status, recurrence, timezone, starts_on, ends_on, store_ids, hijri_dates,
      }));
      const visibleStores = applicationDirectory
        ? stores.filter(store => visible.some(row => row.store_ids.includes(store.id))) : stores;
      return structuredClone({ rows: summaries, stores: visibleStores });
    },
    async readManagement(scope, signal) {
      requireManager(scope, signal);
      return structuredClone({ rows, stores, ...directory() });
    },
    async save(scope, draft, signal) {
      requireManager(scope, signal);
      if (!draft.id) throw new Error("معرّف الموسم مطلوب.");
      const existing = rows.find(row => row.id === draft.id);
      if ((existing?.version ?? 0) !== draft.version) throw new SeasonConflictError();
      const saved = structuredClone({ ...draft, version: draft.version + 1 });
      rows = existing ? rows.map(row => row.id === saved.id ? saved : row) : [...rows, saved];
      return saved.version;
    },
  };
  // Only the mock preview offers removal. The shared data contract has no delete operation.
  function removeFromPreview(scope: SeasonsScope, id: string, signal: AbortSignal) {
    requireManager(scope, signal);
    rows = rows.filter(row => row.id !== id);
  }
  return { source, removeFromPreview };
}
