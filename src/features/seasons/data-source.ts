import type { Choice, Role, Season, SeasonStore, SeasonSummary } from "./model";

import type { SeasonsAccess } from "./policy";

// sessionId represents a login instance, including a fresh login by the same account.
export interface SeasonsScope {
  sessionId: string;
  accountId: string;
  role: Role | "hr";
  active: boolean;
  access: SeasonsAccess;
  departmentIds: readonly string[];
  supportSession: { id: string; expiresAt: number } | null;
}

export function scopeKey(scope: SeasonsScope) {
  return JSON.stringify([scope.sessionId, scope.accountId, scope.active, scope.role,
    [...new Set(scope.departmentIds)].sort(), scope.supportSession?.id, scope.supportSession?.expiresAt, scope.access.view, scope.access.manage]);
}

export function canReadSeasons(scope: SeasonsScope) {
  if (!scope.active || !scope.sessionId || !scope.accountId) return false;
  if (scope.supportSession && scope.supportSession.expiresAt <= Date.now()) return false;
  return scope.access.view || scope.access.manage;
}

export function canManageSeasons(scope: SeasonsScope) {
  return canReadSeasons(scope) && scope.access.manage;
}

export type DashboardSeasons = { rows: SeasonSummary[]; stores: SeasonStore[] };
export type ManagementSeasons = {
  rows: Season[]; stores: SeasonStore[]; departments: Choice[]; employees: Choice[];
};
export type SeasonsRead<T> = (scope: SeasonsScope, signal: AbortSignal) => Promise<T>;

export interface SeasonsDataSource {
  readDashboard: SeasonsRead<DashboardSeasons>;
  readManagement: SeasonsRead<ManagementSeasons>;
  save: (scope: SeasonsScope, draft: Season, signal: AbortSignal) => Promise<number>;
}

// Known contract failures are safe to display. Other transport errors remain local to the resource.
export class SeasonAccessError extends Error {
  readonly code = "42501";
  constructor() { super("ليست لديك صلاحية الوصول إلى بيانات المواسم المطلوبة."); }
}

export class SeasonConflictError extends Error {
  readonly code = "PT409";
  constructor() { super("تغيّر إصدار الموسم أو لم يعد متاحًا. مسودتك محفوظة في هذه النافذة. أغلقها لإعادة قراءة السجل."); }
}
