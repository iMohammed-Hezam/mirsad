import { USER_ROLES, type User, type UserRole } from "@/types";

export type SeasonsAccess = { view: boolean; manage: boolean };
export type Grant = { kind: "role" | "user"; value: string };
export type SeasonsPolicy = { enabled: boolean; grants: Grant[] };
export type PolicyChange = { enabled: boolean } | { grant: Grant; add: boolean };
export const disabledPolicy: SeasonsPolicy = { enabled: false, grants: [] };
export const delegationRoles = USER_ROLES.filter(role => role !== "super_admin");

function validGrant(value: unknown): value is Grant {
  if (!value || typeof value !== "object" || !("kind" in value) || !("value" in value) || typeof value.value !== "string") return false;
  return value.kind === "user" ? value.value.length > 0 : value.kind === "role" && delegationRoles.some(role => role === value.value);
}

export function parseMockPolicy(raw: string | null): SeasonsPolicy {
  try {
    const value = JSON.parse(raw ?? "null");
    if (typeof value?.enabled === "boolean" && Array.isArray(value.grants) && value.grants.every(validGrant)) return value;
  } catch { /* Invalid persisted settings start disabled. */ }
  return disabledPolicy;
}

// The mock authority mirrors the feature policy. The live UI consumes its own
// backend capability response and never derives a management grant from a role.
export function mockAccess(policy: SeasonsPolicy, user: Pick<User, "id" | "isActive" | "role"> | null): SeasonsAccess {
  if (!policy.enabled || !user?.isActive) return { view: false, manage: false };
  return {
    view: true,
    manage: user.role === "super_admin" || policy.grants.some(g => g.kind === "role" ? g.value === user.role : g.value === user.id),
  };
}

export function changeMockPolicy(policy: SeasonsPolicy, actor: User | null, change: PolicyChange, users: readonly User[]): SeasonsPolicy {
  if (!actor?.isActive || actor.role !== "super_admin") throw new Error("إدارة إعدادات المواسم متاحة لمدير المنصة فقط.");
  if ("enabled" in change) return { ...policy, enabled: change.enabled };
  const { grant, add } = change;
  if (!validGrant(grant) || (add && grant.kind === "user" && !users.some(u => u.isActive && u.role !== "super_admin" && u.id === grant.value))) {
    throw new Error("تعذّر تطبيق التفويض لهذا الحساب أو الدور.");
  }
  return applyPolicyChange(policy, change);
}

export function applyPolicyChange(policy: SeasonsPolicy, change: PolicyChange): SeasonsPolicy {
  if ("enabled" in change) return { ...policy, enabled: change.enabled };
  const { grant, add } = change;
  const grants = policy.grants.filter(g => g.kind !== grant.kind || g.value !== grant.value);
  return { ...policy, grants: add ? [...grants, grant] : grants };
}

export type DelegateUser = { id: string; fullName: string; role: UserRole };
