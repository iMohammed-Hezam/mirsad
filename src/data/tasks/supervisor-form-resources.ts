import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database, DepartmentRow, TaskRow } from "../supabase/database";
import { mapDepartmentRow } from "../supabase/mappers";
import { orderedIdPages, supervisorPages, SUPERVISOR_PAGE_SIZE } from "../supabase/supervisor-dashboard-work";
import { boundedIdBatches, createReadQueue } from "../supabase/bounded-reads";
import type { Department, SystemSettings, User } from "@/types";

export type SupervisorFormSettings = Pick<SystemSettings,
  "taskTimerEnabled" | "supervisorAssigneeVisibility" | "crossDepartmentRoutingMode">;

export interface SupervisorFormResources {
  settings: SupervisorFormSettings;
  departments: Department[];
  assignedDepartmentIds: ReadonlySet<string>;
}

type TaskDepartments = Pick<TaskRow, "department_id" | "requesting_department_id" | "executing_department_id">;

function rows<T>(operation: string, response: { error: unknown; data: T[] | null }): T[] {
  if (response.error || !response.data) throw new Error(operation);
  return response.data;
}

// Core derives the supervisor's department choices from memberships, department
// work and personal assignments. Project those relationships without reading
// task content, other people's assignments or dashboard metrics.
export async function readSupervisorFormResources(
  client: SupabaseClient<Database>, user: User, signal: AbortSignal,
): Promise<SupervisorFormResources> {
  const primary = user.departmentId;
  if (!user.isActive || user.role !== "department_supervisor" || !primary || !user.departmentIds.includes(primary)) {
    throw new Error("تعذر التحقق من نطاق القسم.");
  }
  const projection = "id,department_id,requesting_department_id,executing_department_id";
  const [work, personal, settings] = await Promise.all([
    supervisorPages<TaskDepartments & { id: string }>("form-department-links", options =>
      client.from("tasks").select(projection, options)
        .or(`department_id.eq.${primary},requesting_department_id.eq.${primary}`)
        .order("id").limit(SUPERVISOR_PAGE_SIZE).abortSignal(signal), rows),
    orderedIdPages("form-assigned-department-links", (cursor, options) => {
      const query = client.from("task_assignees").select(
        "id,tasks!task_assignees_task_id_fkey(department_id,requesting_department_id,executing_department_id,deleted_at)", options,
      ).eq("profile_id", user.id).order("id").limit(SUPERVISOR_PAGE_SIZE).abortSignal(signal);
      return (cursor ? query.gt("id", cursor) : query)
        .overrideTypes<{ id: string; tasks: (TaskDepartments & Pick<TaskRow, "deleted_at">) | null }[], { merge: false }>();
    }, rows),
    client.from("system_settings").select("task_timer_enabled,supervisor_assignee_visibility,cross_department_routing_mode")
      .eq("singleton", true).abortSignal(signal).single(),
  ]);
  if (settings.error || !settings.data) throw new Error("تعذر تحميل إعدادات نموذج المهمة.");
  const ids = new Set(user.departmentIds);
  function include(task: TaskDepartments) {
    ids.add(task.department_id);
    ids.add(task.requesting_department_id);
    ids.add(task.executing_department_id);
  }
  work.forEach(include);
  const assignedDepartmentIds = new Set<string>();
  for (const { tasks: task } of personal) {
    if (!task) continue;
    include(task);
    if (!task.deleted_at) assignedDepartmentIds.add(task.department_id);
  }
  const schedule = createReadQueue();
  const selectDepartments = (batch: string[], options: { count?: "exact" }) =>
    client.from("departments").select("*", options).in("id", batch).order("id").limit(SUPERVISOR_PAGE_SIZE).abortSignal(signal);
  const batches = boundedIdBatches([...ids], batch => {
    const url = new URL(client.from("departments").url);
    url.search = new URLSearchParams({
      select: "*", id: `in.(${batch.join(",")})`, order: "id.asc", limit: String(SUPERVISOR_PAGE_SIZE),
    }).toString();
    url.searchParams.append("id", `gt.${primary}`);
    return url;
  });
  const groups = await Promise.all(batches.map(batch => schedule(() =>
    supervisorPages<DepartmentRow>("form-departments", options => selectDepartments(batch, options), rows))));
  return {
    assignedDepartmentIds,
    departments: groups.flat().map(mapDepartmentRow)
      .sort((a, b) => a.displayOrder - b.displayOrder || a.id.localeCompare(b.id)),
    settings: {
      taskTimerEnabled: settings.data.task_timer_enabled,
      supervisorAssigneeVisibility: settings.data.supervisor_assignee_visibility,
      crossDepartmentRoutingMode: settings.data.cross_department_routing_mode ?? "management_approval",
    },
  };
}
