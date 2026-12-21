import type { SupportAccessSession, User } from "@/types";
import type { SeasonsAccess } from "./policy";
import { canReadSeasons, type SeasonsScope } from "./data-source";

export function applicationScope(user: User | null, loginId: string | null, support: Pick<SupportAccessSession, "id" | "superAdminId" | "endedAt" | "expiresAt"> | null, access: SeasonsAccess): SeasonsScope | null {
  if (!user || !loginId) return null;
  const scope: SeasonsScope = {
    access, sessionId: loginId, accountId: user.id, role: user.role, active: user.isActive,
    departmentIds: [...new Set([...user.departmentIds, ...(user.departmentId ? [user.departmentId] : [])])].sort(),
    supportSession: user.role === "super_admin" && user.supportAccessActive && support?.superAdminId === user.id && support.endedAt === null && Date.parse(support.expiresAt) > Date.now()
      ? { id: support.id, expiresAt: Date.parse(support.expiresAt) } : null,
  };
  return canReadSeasons(scope) ? scope : null;
}
