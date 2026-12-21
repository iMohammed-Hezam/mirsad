import type { PostgrestError } from "@supabase/supabase-js";
import { supabaseSessionKey } from "../../lib/auth-session";
import { boundedIdBatches, createReadQueue, fitsReadUrl } from "./bounded-reads";
import type { SupabaseDashboardCoreDependencies } from "./dashboard-core";
import type { DepartmentRow, ProfileRow, TaskAssigneeRow, TaskRow, TaskTimeEntryRow, TaskPauseEntryRow } from "./database";
import { creationOrder, orderedIdPages } from "./supervisor-dashboard-work";

type Page<Row> = PromiseLike<{ data: Row[] | null; count: number | null; error: PostgrestError | null }>;
type Relation<Row> = {
  url: URL;
  select(columns: "*", options: { count?: "exact" }): {
    setHeader(name: string, value: string): {
      abortSignal(signal: AbortSignal): { retry(enabled: boolean): Page<Row> };
    };
  };
};

// A retry can start as soon as the caller receives an error. Drain aborted
// sibling reads first, including workers that were waiting for a queue slot.
async function completeReads<T extends readonly unknown[]>(reads: T) {
  try {
    return await Promise.all(reads);
  } catch (error) {
    await Promise.allSettled(reads);
    throw error;
  }
}

export async function loadEmployeeWork({
  client, context, requireData, createRoleMismatchError,
}: SupabaseDashboardCoreDependencies) {
  const user = context.currentUser;
  async function session() {
    const { data, error } = await client.auth.getSession();
    if (error || !user.isActive || context.isCurrent?.() === false ||
        !data.session?.access_token || data.session.user.id !== user.id) throw createRoleMismatchError();
    return data.session;
  }
  const owner = await session();
  const bearer = `Bearer ${owner.access_token}`;
  const controller = new AbortController();
  const schedule = createReadQueue(controller);

  async function verifyOwner() {
    if (supabaseSessionKey((await session()).access_token) !== supabaseSessionKey(owner.access_token)) {
      throw createRoleMismatchError();
    }
  }

  async function rows<Row extends { id: string }>(
    table: () => Relation<Row>, operation: string, filters: Record<string, string>,
    list?: { column: string; ids: string[] },
  ) {
    if (list && !list.ids.length) return [];
    const endpoint = table().url;
    function pageUrl(ids: string[] | null, cursor?: string) {
      const url = new URL(endpoint);
      url.searchParams.set("select", "*");
      for (const [column, predicate] of Object.entries(filters)) url.searchParams.set(column, predicate);
      if (ids && list) url.searchParams.set(list.column, `in.(${ids.join(",")})`);
      url.searchParams.set("order", "id.asc");
      url.searchParams.set("limit", "1000");
      if (cursor) url.searchParams.append("id", `gt.${cursor}`);
      return url;
    }
    const batches = list ? boundedIdBatches(list.ids, ids =>
      pageUrl(ids, "00000000-0000-0000-0000-000000000000")) : [null];
    const groups = await completeReads(batches.map(ids => schedule(() =>
      orderedIdPages<Row>(operation, async (cursor, options) => {
        controller.signal.throwIfAborted();
        await verifyOwner();
        const relation = table();
        relation.url = pageUrl(ids, cursor);
        if (!fitsReadUrl(relation.url)) throw new Error("تجاوز رابط القراءة الحد المسموح.");
        return relation.select("*", options).setHeader("Authorization", bearer).abortSignal(controller.signal).retry(false);
      }, requireData))));
    return groups.flat();
  }

  // Names use the database's collation. Sorting independent ID batches with
  // Intl.Collator would change the order. Ask Postgres to merge bounded
  // prefixes only when more than one batch is actually needed.
  async function profiles(ids: string[]) {
    const endpoint = client.from("profiles").url;
    const operation = "load-dashboard-core-profiles";
    function urlFor(batch: string[], offset: number) {
      const url = new URL(endpoint);
      url.searchParams.set("select", "*");
      url.searchParams.set("id", `in.(${batch.join(",")})`);
      url.searchParams.set("order", "full_name.asc,id.asc");
      url.searchParams.set("offset", String(offset));
      url.searchParams.set("limit", "96");
      return url;
    }
    function batches(ids: string[]) {
      return boundedIdBatches(ids, batch => urlFor(batch, 96));
    }
    const read = (batch: string[]) => schedule(async () => {
      const result: ProfileRow[] = [];
      const seen = new Set<string>();
      let expected: number | null = null;
      while (true) {
        await verifyOwner();
        const relation = client.from("profiles");
        relation.url = urlFor(batch, result.length);
        const response = await relation.select("*", result.length ? {} : { count: "exact" })
          .setHeader("Authorization", bearer).abortSignal(controller.signal).retry(false);
        const page = requireData(operation, response);
        if (!result.length) expected = response.count;
        for (const row of page) {
          if (seen.has(row.id)) throw new Error("تغيّرت قائمة المستخدمين أثناء التحميل.");
          seen.add(row.id);
          result.push(row);
        }
        if (expected !== null && (result.length > expected || (!page.length && result.length !== expected))) {
          throw new Error("تغيّرت قائمة المستخدمين أثناء التحميل.");
        }
        if (result.length === expected || !page.length) return result;
      }
    });
    const groups = await completeReads(batches(ids).map(read));
    let merged: ProfileRow[] = [];
    for (const group of groups) {
      const left = merged;
      merged = [];
      let a = 0, b = 0;
      while (a < left.length && b < group.length) {
        // Alternating candidates guarantees at least one from each list.
        const candidates: string[] = [];
        for (let n = 0; n < 96 && (a + n < left.length || b + n < group.length); n++) {
          if (a + n < left.length) candidates.push(left[a + n].id);
          if (b + n < group.length) candidates.push(group[b + n].id);
        }
        const [batch] = batches(candidates);
        if (batch.length < 2) throw new Error("تجاوز رابط القراءة الحد المسموح.");
        const ordered = await read(batch);
        if (ordered.length !== batch.length) throw new Error("تغيّرت قائمة المستخدمين أثناء التحميل.");
        const window = new Set(batch);
        for (const row of ordered) {
          const next = row.id === left[a]?.id ? left[a++] : row.id === group[b]?.id ? group[b++] : null;
          if (!next || next.full_name !== row.full_name) throw new Error("تغيّرت قائمة المستخدمين أثناء التحميل.");
          merged.push(next);
          if (!window.has(left[a]?.id) || !window.has(group[b]?.id)) break;
        }
      }
      merged.push(...left.slice(a), ...group.slice(b));
    }
    return merged;
  }

  const [assignments, created] = await completeReads([
    rows<TaskAssigneeRow>(() => client.from("task_assignees"), "load-dashboard-core-task-assignees", {}),
    rows<TaskRow>(() => client.from("tasks"), "load-dashboard-core-tasks", { created_by: `eq.${user.id}` }),
  ] as const);
  const createdIds = new Set(created.map(row => row.id));
  const assignedIds = assignments.filter(row => row.profile_id === user.id && !createdIds.has(row.task_id))
    .map(row => row.task_id);
  const assigned = await rows<TaskRow>(() => client.from("tasks"), "load-dashboard-core-tasks", {},
    { column: "id", ids: assignedIds });
  const taskRows = [...created, ...assigned].sort(creationOrder);
  const taskIds = new Set(taskRows.map(row => row.id));
  const assigneeRows = assignments.filter(row => taskIds.has(row.task_id)).sort(creationOrder);
  const taskList = { column: "task_id", ids: [...taskIds] };
  const personal = { profile_id: `eq.${user.id}` };
  const [profileRows, departmentRows, timeEntryRows, timePauseRows, settingsResult, dateResult] = await completeReads([
    profiles([user.id, ...assigneeRows.map(row => row.profile_id), ...taskRows.map(row => row.created_by)]),
    rows<DepartmentRow>(() => client.from("departments"), "load-dashboard-core-departments", {}, { column: "id",
      ids: [...user.departmentIds, ...taskRows.flatMap(row =>
        [row.department_id, row.requesting_department_id, row.executing_department_id])] }),
    rows<TaskTimeEntryRow>(() => client.from("task_time_entries"), "load-dashboard-core-task-time-entries", personal, taskList),
    rows<TaskPauseEntryRow>(() => client.from("task_time_pauses"), "load-dashboard-core-task-time-pauses", personal, taskList),
    schedule(() => client.from("system_settings").select("*").eq("singleton", true).limit(1)
      .setHeader("Authorization", bearer).maybeSingle()),
    schedule(() => client.rpc("app_current_date").setHeader("Authorization", bearer)),
  ] as const);
  await verifyOwner();
  departmentRows.sort((a, b) => a.display_order - b.display_order || a.id.localeCompare(b.id));
  return { taskRows, assigneeRows, profileRows, departmentRows,
    timeEntryRows: timeEntryRows.sort(creationOrder), timePauseRows: timePauseRows.sort(creationOrder),
    settingsRow: requireData("load-dashboard-core-settings", settingsResult),
    applicationDate: requireData("load-dashboard-core-application-date", dateResult) };
}
