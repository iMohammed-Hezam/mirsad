import type { PostgrestError } from "@supabase/supabase-js";

import type { SupabaseDashboardCoreDependencies } from "./dashboard-core";
import type { TaskAssigneeRow, TaskRow } from "./database";

export const SUPERVISOR_PAGE_SIZE = 1000;
const ID_BATCH_SIZE = 128;
const CONCURRENT_BATCHES = 2;

type PageQuery<Row> = PromiseLike<{
  data: Row[] | null;
  error: PostgrestError | null;
  count: number | null;
}> & {
  gt(column: "id", value: string): PageQuery<Row>;
};

export async function supervisorBatches<Row>(
  ids: readonly string[],
  read: (ids: string[]) => Promise<Row[]>,
): Promise<Row[]> {
  const rows: Row[] = [];
  for (let start = 0; start < ids.length; start += ID_BATCH_SIZE * CONCURRENT_BATCHES) {
    const group = [];
    for (let i = start; i < Math.min(start + ID_BATCH_SIZE * CONCURRENT_BATCHES, ids.length); i += ID_BATCH_SIZE) {
      group.push(read(ids.slice(i, i + ID_BATCH_SIZE)));
    }
    for (const batch of await Promise.all(group)) rows.push(...batch);
  }
  return rows;
}

// PostgREST can return fewer rows than requested. Only the count or an empty
// page proves completion. UUID keysets also work when every timestamp ties.
export async function supervisorPages<Row extends { id: string }>(
  operation: string,
  select: (options: { count?: "exact" }) => PageQuery<Row>,
  requireData: (operation: string, result: { data: Row[] | null; error: PostgrestError | null }) => Row[],
): Promise<Row[]> {
  return orderedIdPages(operation, (cursor, options) => {
    const query = select(options);
    return cursor ? query.gt("id", cursor) : query;
  }, requireData);
}

export async function orderedIdPages<Row extends { id: string }>(
  operation: string,
  read: (cursor: string | undefined, options: { count?: "exact" }) => PromiseLike<{
    data: Row[] | null; error: PostgrestError | null; count: number | null;
  }>,
  requireData: (operation: string, result: { data: Row[] | null; error: PostgrestError | null }) => Row[],
): Promise<Row[]> {
  const rows: Row[] = [];
  let expected: number | null = null;
  let cursor: string | undefined;
  for (;;) {
    const result = await read(cursor, cursor ? {} : { count: "exact" });
    const page = requireData(operation, result);
    if (!cursor) expected = result.count ?? null;
    for (const row of page) {
      if (!row.id || (cursor && row.id <= cursor)) throw incompletePage();
      rows.push(row);
      cursor = row.id;
    }
    if (expected !== null && rows.length > expected) throw incompletePage();
    if (rows.length === expected) return rows;
    if (!page.length) {
      if (expected !== null) throw incompletePage();
      return rows;
    }
  }
}

function incompletePage() {
  return new Error("تعذّر التحقق من اكتمال بيانات لوحة القسم. أعد المحاولة.");
}

export function creationOrder(a: { created_at: string; id: string }, b: typeof a): number {
  if (a.created_at !== b.created_at) return a.created_at < b.created_at ? -1 : 1;
  return a.id.localeCompare(b.id);
}

export async function loadSupervisorWork(
  { client, context, requireData }: Pick<SupabaseDashboardCoreDependencies, "client" | "context" | "requireData">,
  departmentId: string,
  authorize: <T extends { setHeader(name: string, value: string): T }>(query: T) => T,
) {
  const personal = supervisorPages("load-dashboard-core-personal-assignments", options =>
    authorize(client.from("task_assignees").select("id,task_id", options)
      .eq("profile_id", context.currentUser.id).order("id").limit(SUPERVISOR_PAGE_SIZE)), requireData);
  const department = supervisorPages<TaskRow>("load-dashboard-core-tasks", options =>
    authorize(client.from("tasks").select("*", options)
      .or(`department_id.eq.${departmentId},requesting_department_id.eq.${departmentId}`)
      .order("id").limit(SUPERVISOR_PAGE_SIZE)), requireData);
  const [personalRows, departmentTasks] = await Promise.all([personal, department]);
  const departmentTaskIds = new Set(departmentTasks.map(row => row.id));
  const externalIds = personalRows.map(row => row.task_id).filter(id => !departmentTaskIds.has(id));
  const externalTasks = await supervisorBatches(externalIds, ids =>
    supervisorPages<TaskRow>("load-dashboard-core-tasks", options =>
      authorize(client.from("tasks").select("*", options).in("id", ids)
        .order("id").limit(SUPERVISOR_PAGE_SIZE)), requireData));
  const taskRows = [...departmentTasks, ...externalTasks].sort(creationOrder);
  const assigneeRows = await supervisorBatches(taskRows.map(row => row.id), ids =>
    supervisorPages<TaskAssigneeRow>("load-dashboard-core-task-assignees", options =>
      authorize(client.from("task_assignees").select("*", options).in("task_id", ids)
        .order("id").limit(SUPERVISOR_PAGE_SIZE)), requireData));
  return { taskRows, assigneeRows: assigneeRows.sort(creationOrder) };
}

// A refreshed access token still belongs to the same sign-in. This comparison
// identifies the owner of the result; PostgREST authenticates each request.
export function supervisorSessionKey(token: string): string {
  try {
    const payload = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const { session_id: id } = JSON.parse(atob(payload));
    if (typeof id === "string" && id) return id;
  } catch { /* Opaque sessions require an exact credential match. */ }
  return token;
}
