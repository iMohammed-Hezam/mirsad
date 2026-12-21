import type { SupabaseClient } from "@supabase/supabase-js";
import {
  canManageSeasons, canReadSeasons, scopeKey, SeasonAccessError, SeasonConflictError,
  type SeasonsDataSource, type SeasonsScope,
} from "./data-source";
import type { Choice, Season, SeasonStore, SeasonSummary } from "./model";

type Header = Omit<SeasonSummary, "store_ids" | "hijri_dates">;
type Related = { season_id: string };
type HijriDate = Season["hijri_dates"][number];
type Rule = Season["notification_rules"][number];
type Row = { [column: string]: unknown };
type Filter = { column: string; value: string | boolean | string[] };

const headerFields = "id,title,description,status,recurrence,starts_on,ends_on,timezone,version";
const pageSize = 250;
const parentBatchSize = 50;

// The host supplies one authenticated user token and scope from the SAME validated login.
// Its lifetime signal must be aborted on logout or any change of authorization scope.
export interface SeasonsUserSession {
  scope: SeasonsScope;
  accessToken: string;
  lifetime: AbortSignal;
}

function contractError() {
  return new Error("تعذّر إكمال طلب المواسم.");
}

function cursorValue(value: unknown): string | number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.length) return value;
  throw new Error("مفتاح صفحة المواسم غير صالح.");
}

// PostgREST logic trees use quoted scalar literals inside or()/and().
function literal(value: string | number) {
  return typeof value === "number" ? String(value) : '"' + value.replace(/["\\]/g, "\\$&") + '"';
}

function afterCompositeKey(keys: readonly string[], cursor: (string | number)[]) {
  return keys.map((key, i) => {
    const terms = keys.slice(0, i).map((prior, j) => prior + ".eq." + literal(cursor[j]));
    terms.push(key + ".gt." + literal(cursor[i]));
    return terms.length === 1 ? terms[0] : "and(" + terms.join(",") + ")";
  }).join(",");
}

function versionOf(value: unknown) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0) {
    throw new Error("إصدار الموسم غير صالح.");
  }
  return value;
}

export function createSupabaseSeasonsSource(
  client: Pick<SupabaseClient, "schema">,
  currentSession: () => SeasonsUserSession | null,
  onPermissionDenied?: () => void,
): SeasonsDataSource {
  const db = client.schema("public");

  function accessDenied() {
    onPermissionDenied?.();
    return new SeasonAccessError();
  }

  function operation(scope: SeasonsScope, callerSignal: AbortSignal, management: boolean) {
    callerSignal.throwIfAborted();
    const owner = currentSession();
    if (!owner?.accessToken) throw new SeasonAccessError();
    const key = scopeKey(scope);
    const signal = AbortSignal.any([callerSignal, owner.lifetime]);
    const authorization = "Bearer " + owner.accessToken;

    function check() {
      signal.throwIfAborted();
      const live = currentSession();
      if (!live || live.lifetime !== owner?.lifetime || scopeKey(live.scope) !== key ||
          !(management ? canManageSeasons(live.scope) : canReadSeasons(live.scope))) {
        throw new SeasonAccessError();
      }
    }
    check();

    async function rpc(name: "can_manage_seasons" | "save_season", args?: Record<string, unknown>) {
      check();
      const { data, error } = await db.rpc(name, args).setHeader("Authorization", authorization)
        .abortSignal(signal).retry(false);
      check();
      if (name === "save_season" && error?.code === "PT409") throw new SeasonConflictError();
      if (error?.code === "42501") throw accessDenied();
      if (error) throw contractError();
      return data;
    }

    async function pages<T extends Row>(table: string, columns: string, keys: readonly string[], filters: Filter[] = []) {
      const rows: T[] = [];
      let cursor: (number | string)[] | undefined;
      for (;;) {
        check();
        let query = db.from(table).select(columns).setHeader("Authorization", authorization);
        for (const { column, value } of filters) {
          query = Array.isArray(value) ? query.in(column, value) : query.eq(column, value);
        }
        for (const key of keys) query = query.order(key, { ascending: true });
        if (cursor) {
          query = keys.length === 1 ? query.gt(keys[0], cursor[0]) : query.or(afterCompositeKey(keys, cursor));
        }
        const { data, error } = await query.limit(pageSize).abortSignal(signal).retry(false).overrideTypes<T[], { merge: false }>();
        check();
        if (error?.code === "42501") throw accessDenied();
        if (error) throw contractError();
        if (!Array.isArray(data)) throw new Error("استجابة قراءة المواسم غير صالحة.");
        // The server may cap a page below the requested limit. Only an empty page is terminal.
        if (!data.length) return rows;
        const last: T = data[data.length - 1];
        const next = keys.map(key => cursorValue(last[key]));
        if (cursor && next.every((v,i) => v === cursor?.[i])) throw new Error("لم تتقدم صفحة المواسم.");
        rows.push(...data);
        cursor = next;
      }
    }

    async function children<T extends Related>(ids: string[], table: string, columns: string, childKeys: string[]) {
      const grouped = new Map<string, T[]>();
      for (let i = 0; i < ids.length; i += parentBatchSize) {
        const rows = await pages<T>(table, "season_id," + columns, ["season_id", ...childKeys],
          [{ column: "season_id", value: ids.slice(i, i + parentBatchSize) }]);
        for (const row of rows) {
          const group = grouped.get(row.season_id);
          if (group) group.push(row);
          else grouped.set(row.season_id, [row]);
        }
      }
      return grouped;
    }

    async function summaries() {
      const [headers, stores] = await Promise.all([
        pages<Header>(management ? "seasons" : "season_audience_feed", headerFields, ["id"], management ? [] : [{ column: "status", value: "published" }]),
        pages<SeasonStore>("stores", "id,slug,name", ["id"]),
      ]);
      const ids = headers.map(row => row.id);
      const [links, dates] = await Promise.all([
        children<Related & { store_id: string }>(ids, "season_stores", "store_id", ["store_id"]),
        children<Related & HijriDate>(ids, "season_hijri_dates", "hijri_year,starts_on,ends_on", ["hijri_year"]),
      ]);
      const rows: SeasonSummary[] = headers.map(row => ({
        ...row, version: versionOf(row.version), store_ids: (links.get(row.id) ?? []).map(link => link.store_id),
        hijri_dates: (dates.get(row.id) ?? []).map(({ hijri_year, starts_on, ends_on }) => ({ hijri_year, starts_on, ends_on })),
      }));
      check();
      const visibleStoreIds = new Set(rows.flatMap(row => row.store_ids));
      return { rows, stores: management ? stores : stores.filter(store => visibleStoreIds.has(store.id)) };
    }
    return { pages, children, rpc, summaries };
  }

  return {
    async readDashboard(scope, signal) {
      return operation(scope, signal, false).summaries();
    },
    async readManagement(scope, signal) {
      const op = operation(scope, signal, true);
      if (await op.rpc("can_manage_seasons") !== true) throw accessDenied();
      const [{ rows, stores }, departments, employees] = await Promise.all([
        op.summaries(),
        op.pages<Choice>("departments", "id,name", ["id"], [{ column: "is_active", value: true }]),
        op.pages<Choice>("profiles", "id,name:full_name", ["id"], [{ column: "is_active", value: true }, { column: "role", value: "employee" }]),
      ]);
      const ids = rows.map(row => row.id);
      const [supervisors, targets, rules] = await Promise.all([
        op.children<Related & { department_id: string }>(ids, "season_supervisor_departments", "department_id", ["department_id"]),
        op.children<Related & { employee_id: string }>(ids, "season_employee_targets", "employee_id", ["employee_id"]),
        op.children<Related & Rule>(ids, "season_notification_rules", "days_before,notify_at,enabled", ["days_before", "notify_at"]),
      ]);
      // Revoked administrative RLS policies can yield empty child sets rather than an error.
      if (await op.rpc("can_manage_seasons") !== true) throw accessDenied();
      return { stores, departments, employees, rows: rows.map(row => ({
        ...row, supervisor_department_ids: (supervisors.get(row.id) ?? []).map(d => d.department_id),
        employee_ids: (targets.get(row.id) ?? []).map(e => e.employee_id),
        notification_rules: (rules.get(row.id) ?? []).map(({ days_before, notify_at, enabled }) => ({ days_before, notify_at, enabled })),
      })) };
    },
    async save(scope, draft, signal) {
      const op = operation(scope, signal, true);
      if (!draft.id || !Number.isSafeInteger(draft.version) || draft.version < 0) throw new Error("معرّف الموسم أو إصداره غير صالح.");
      return versionOf(await op.rpc("save_season", {
        p_id: draft.id, p_expected_version: draft.version, p_title: draft.title, p_description: draft.description,
        p_status: draft.status, p_recurrence: draft.recurrence, p_starts_on: draft.starts_on, p_ends_on: draft.ends_on,
        p_store_ids: draft.store_ids, p_supervisor_department_ids: draft.supervisor_department_ids,
        p_employee_ids: draft.employee_ids, p_hijri_dates: draft.hijri_dates, p_notification_rules: draft.notification_rules,
      }));
    },
  };
}
