import type { SupportAccessSession, User } from "@/types";
import { canReadSeasons, type SeasonsScope } from "./data-source";

export function applicationScope(user: User | null, loginId: string | null, support: Pick<SupportAccessSession, "id" | "superAdminId" | "endedAt" | "expiresAt"> | null): SeasonsScope | null {
  if (!user || !loginId) return null;
  const scope: SeasonsScope = {
    sessionId: loginId, accountId: user.id, role: user.role, active: user.isActive,
    departmentIds: [...new Set([...user.departmentIds, ...(user.departmentId ? [user.departmentId] : [])])].sort(),
    supportSession: user.role === "super_admin" && user.supportAccessActive && support?.superAdminId === user.id && support.endedAt === null
      ? { id: support.id, expiresAt: Date.parse(support.expiresAt) } : null,
  };
  return canReadSeasons(scope) ? scope : null;
}
