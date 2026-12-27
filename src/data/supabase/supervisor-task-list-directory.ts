import type { Session } from "@supabase/supabase-js";
import type { SystemSettings, User } from "../../types";
import type { MirsadSupabaseClient } from "./adapter";
import { mapDepartmentRow, mapProfileRow, mapSystemSettingsRow } from "./mappers";
import { supervisorPages, SUPERVISOR_PAGE_SIZE } from "./supervisor-dashboard-work";

function requireRows<T>(operation: string, result: { data: T | null; error: { message: string } | null }): T {
  if (result.error || result.data === null) throw new Error(`تعذّر تحميل مراجع قائمة المهام (${operation}).`);
  return result.data;
}

// These settings can change without a new sign-in or a profile/membership event.
export async function taskListDirectoryAccessMatches(
  client: MirsadSupabaseClient, session: Session, settings: SystemSettings, signal: AbortSignal,
) {
  const header = `Bearer ${session.access_token}`;
  const selectedMode = settings.goalApprovalEnabled && settings.goalApproverMode !== "management";
  const [policy, approver] = await Promise.all([
    client.from("system_settings").select("supervisor_assignee_visibility,goal_approval_enabled,goal_approver_mode")
      .eq("singleton", true).setHeader("Authorization", header).abortSignal(signal).single(),
    selectedMode ? client.from("goal_approvers").select("profile_id").eq("profile_id", session.user.id)
      .setHeader("Authorization", header).abortSignal(signal).maybeSingle() : null,
  ]);
  return !policy.error && policy.data?.supervisor_assignee_visibility === settings.supervisorAssigneeVisibility &&
    policy.data.goal_approval_enabled === settings.goalApprovalEnabled &&
    policy.data.goal_approver_mode === settings.goalApproverMode &&
    (!approver || (!approver.error && Boolean(approver.data) === settings.goalApproverIds.includes(session.user.id)));
}

// The filter directory covers the list, including later pages and additional
// departments. Read relationship keys separately to avoid a truncated embed.
// Actual rows, goal titles and actions still come from the targeted page reader.
export async function readSupervisorTaskListDirectory(
  client: MirsadSupabaseClient, user: User, session: Session, signal: AbortSignal,
) {
  if (user.role !== "department_supervisor" || !user.isActive || user.supportAccessActive ||
      ("verifiedSupport" in user && user.verifiedSupport) || session.user.id !== user.id || !user.departmentId ||
      !user.departmentIds.includes(user.departmentId)) {
    throw new Error("تعذّر التحقق من نطاق قائمة المهام.");
  }
  const header = `Bearer ${session.access_token}`;
  const [profiles, departments, memberships, tasks, assignments, settings, approvers] = await Promise.all([
    supervisorPages("profiles", o => client.from("profiles").select("*", o).order("id").limit(SUPERVISOR_PAGE_SIZE).setHeader("Authorization", header).abortSignal(signal), requireRows),
    supervisorPages("departments", o => client.from("departments").select("*", o).order("id").limit(SUPERVISOR_PAGE_SIZE).setHeader("Authorization", header).abortSignal(signal), requireRows),
    supervisorPages("memberships", o => client.from("profile_departments").select("id,profile_id,department_id", o).order("id").limit(SUPERVISOR_PAGE_SIZE).setHeader("Authorization", header).abortSignal(signal), requireRows),
    supervisorPages("task-relationships", o => client.from("tasks").select("id,department_id,requesting_department_id,created_by", o).is("deleted_at", null)
      .order("id").limit(SUPERVISOR_PAGE_SIZE).setHeader("Authorization", header).abortSignal(signal), requireRows),
    supervisorPages("assignments", o => client.from("task_assignees").select("id,task_id,profile_id", o).order("id").limit(SUPERVISOR_PAGE_SIZE).setHeader("Authorization", header).abortSignal(signal), requireRows),
    client.from("system_settings").select("*").eq("singleton", true).limit(1).setHeader("Authorization", header).abortSignal(signal).single(),
    supervisorPages("approvers", o => client.from("goal_approvers").select("id,profile_id", o).order("id").limit(SUPERVISOR_PAGE_SIZE).setHeader("Authorization", header).abortSignal(signal), requireRows),
  ]);
  const personal = new Set(assignments.filter(a => a.profile_id === user.id).map(a => a.task_id));
  const managed = new Set(user.departmentIds);
  const scoped = tasks.filter(t => personal.has(t.id) || managed.has(t.department_id) || managed.has(t.requesting_department_id));
  const scopedIds = new Set(scoped.map(t => t.id));
  const related = new Set(scoped.map(t => t.created_by));
  for (const a of assignments) if (scopedIds.has(a.task_id)) related.add(a.profile_id);
  const byProfile = new Map<string, string[]>();
  for (const m of memberships) {
    const ids = byProfile.get(m.profile_id) ?? [];
    ids.push(m.department_id);
    byProfile.set(m.profile_id, ids);
  }
  return {
    users: profiles.map(p => p.id === user.id ? user : mapProfileRow(p, byProfile.get(p.id)))
      .sort((a, b) => a.fullName.localeCompare(b.fullName, "ar")),
    departments: departments.map(mapDepartmentRow),
    settings: mapSystemSettingsRow(requireRows("settings", settings), approvers.map(a => a.profile_id)),
    related,
    scopedIds,
    primaryTasks: new Set(scoped.filter(t => t.department_id === user.departmentId || t.requesting_department_id === user.departmentId).map(t => t.id)),
    assignedDepartments: new Set(scoped.filter(t => personal.has(t.id)).map(t => t.department_id)),
  };
}
