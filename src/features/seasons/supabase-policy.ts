import type { SupabaseClient } from "@supabase/supabase-js";
import type { UserRole } from "@/types";
import { delegationRoles, type DelegateUser, type Grant, type SeasonsAccess, type SeasonsPolicy } from "./policy";
import { SeasonAccessError } from "./data-source";

type DirectoryRow = { id: string; full_name: string; role: UserRole };

export function createSeasonsPolicyTransport(client: SupabaseClient, token: () => string, lifetime: AbortSignal) {
  const db = client.schema("public");
  function credentials(signal: AbortSignal) {
    const request = AbortSignal.any([lifetime, signal, AbortSignal.timeout(10000)]);
    request.throwIfAborted();
    return { request, header: "Bearer " + token() };
  }
  function check(signal: AbortSignal, error: { code: string } | null) {
    signal.throwIfAborted();
    if (error?.code === "42501") throw new SeasonAccessError();
    if (error) throw new Error("تعذّر التحقق من إعدادات المواسم.");
  }

  return {
    async access(signal: AbortSignal): Promise<SeasonsAccess> {
      const { request, header } = credentials(signal);
      const flag = await db.from("system_settings").select("seasons_enabled").eq("singleton", true)
        .setHeader("Authorization", header).abortSignal(request).maybeSingle();
      check(request, flag.error);
      if (flag.data?.seasons_enabled !== true) return { view: false, manage: false };
      const capability = await db.rpc("can_manage_seasons").setHeader("Authorization", header).abortSignal(request).retry(false);
      check(request, capability.error);
      return { view: true, manage: capability.data === true };
    },
    async read(signal: AbortSignal): Promise<SeasonsPolicy> {
      const { request, header } = credentials(signal);
      const { data, error } = await db.rpc("get_season_settings").setHeader("Authorization", header).abortSignal(request).single();
      check(request, error);
      const row = data as { seasons_enabled: boolean; manager_roles: UserRole[]; manager_user_ids: string[] } | null;
      if (typeof row?.seasons_enabled !== "boolean" || !Array.isArray(row.manager_roles) ||
        !Array.isArray(row.manager_user_ids) || !row.manager_user_ids.every(id => typeof id === "string") ||
        !row.manager_roles.every(role => delegationRoles.some(r => r === role))) throw new Error("بيانات التفويض غير صالحة.");
      const grants: Grant[] = [...row.manager_roles.map(value => ({ kind: "role" as const, value })),
        ...row.manager_user_ids.map(value => ({ kind: "user" as const, value }))];
      return { enabled: row.seasons_enabled, grants };
    },
    async save(settings: SeasonsPolicy, signal: AbortSignal) {
      const { request, header } = credentials(signal);
      const { error } = await db.rpc("save_season_settings", { p_enabled: settings.enabled,
        p_manager_roles: settings.grants.filter(g => g.kind === "role").map(g => g.value),
        p_manager_user_ids: settings.grants.filter(g => g.kind === "user").map(g => g.value),
      }).setHeader("Authorization", header).abortSignal(request).retry(false);
      check(request, error);
    },
    async searchUsers(term: string, signal: AbortSignal): Promise<DelegateUser[]> {
      if (!term.trim()) return [];
      const { request, header } = credentials(signal);
      const pattern = "%" + term.trim().replace(/[\\%_]/g, "\\$&") + "%";
      const results = await Promise.all(["full_name", "username"].map(column => db.from("profiles")
        .select("id,full_name,role").eq("is_active", true).neq("role", "super_admin").ilike(column, pattern)
        .order("full_name").order("id").limit(25).setHeader("Authorization", header).abortSignal(request)));
      const found = new Map<string, DelegateUser>();
      for (const result of results) {
        check(request, result.error);
        for (const row of (result.data ?? []) as DirectoryRow[]) found.set(row.id, { id: row.id, fullName: row.full_name, role: row.role });
      }
      return [...found.values()].slice(0, 25);
    },
    async labels(grants: Grant[], signal: AbortSignal) {
      const { request, header } = credentials(signal);
      const ids = grants.filter(g => g.kind === "user").map(g => g.value);
      const labels = new Map<string, string>();
      for (let n = 0; n < ids.length; n += 40) {
        const result = await db.from("profiles").select("id,full_name").in("id", ids.slice(n, n + 40))
          .setHeader("Authorization", header).abortSignal(request);
        check(request, result.error);
        for (const row of result.data ?? []) labels.set(row.id, row.full_name);
      }
      return labels;
    },
  };
}
