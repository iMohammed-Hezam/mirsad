import type { PostgrestError, SupabaseClient } from "@supabase/supabase-js";

import type {
  AssigneePerformance,
  Department,
  SupportAccessSession,
  SystemSettings,
  User,
  UserRole,
} from "../../types";
import type {
  Database,
  ProfileDepartmentRow,
  SupportAccessSessionRow,
} from "./database";
import {
  mapDepartmentRow,
  mapProfileRow,
  mapSystemSettingsRow,
} from "./mappers";

export type DashboardCoreRole = Extract<UserRole, "admin" | "hr" | "super_admin">;

export interface DashboardCoreContext {
  currentUser: User;
}

export interface DashboardCoreSnapshot {
  currentUser: User;
  role: DashboardCoreRole;
  users: User[];
  departments: Department[];
  settings: SystemSettings | null;
  hrPerformance: AssigneePerformance[];
  supportAccessSessions: SupportAccessSession[];
}

type QueryResult<T> = {
  data: T | null;
  error: PostgrestError | null;
};

export interface SupabaseDashboardCoreDependencies {
  client: SupabaseClient<Database>;
  role: DashboardCoreRole;
  context: DashboardCoreContext;
  requireData: <T>(operation: string, response: QueryResult<T>) => T;
  membershipData: (
    operation: string,
    result: QueryResult<ProfileDepartmentRow[]>,
  ) => ProfileDepartmentRow[];
  mapSupportAccessSession: (row: SupportAccessSessionRow) => SupportAccessSession;
  createRoleMismatchError: () => Error;
}

export function isDashboardCoreRole(role: UserRole): role is DashboardCoreRole {
  return role === "admin" || role === "hr" || role === "super_admin";
}

function mapUsers(
  profileRows: Parameters<typeof mapProfileRow>[0][],
  membershipRows: ProfileDepartmentRow[],
  currentUser: User,
): User[] {
  const departmentsByProfile = new Map<string, string[]>();
  for (const row of membershipRows) {
    const ids = departmentsByProfile.get(row.profile_id) ?? [];
    ids.push(row.department_id);
    departmentsByProfile.set(row.profile_id, ids);
  }

  const users = profileRows.map((row) =>
    row.id === currentUser.id
      ? currentUser
      : mapProfileRow(row, departmentsByProfile.get(row.id)),
  );
  if (!users.some((user) => user.id === currentUser.id)) users.push(currentUser);
  return users;
}

function mapHrPerformance(
  rows: Database["public"]["Functions"]["get_hr_performance_summary"]["Returns"],
): AssigneePerformance[] {
  return rows.map((row) => ({
    userId: row.user_id,
    userName: row.user_name,
    assignedTasks: Number(row.assigned_tasks),
    completedTasks: Number(row.completed_tasks),
    overdueTasks: Number(row.overdue_tasks),
    inProgressTasks: Number(row.in_progress_tasks),
    completionRate: Number(row.completion_rate),
    onTimeRate: Number(row.on_time_rate),
    averageCompletionDays: Number(row.average_completion_days),
    score: Number(row.score),
    rating: row.rating,
  }));
}

export async function loadSupabaseDashboardCore({
  client,
  role,
  context,
  requireData,
  membershipData,
  mapSupportAccessSession,
  createRoleMismatchError,
}: SupabaseDashboardCoreDependencies): Promise<DashboardCoreSnapshot> {
  if (context.currentUser.role !== role) throw createRoleMismatchError();

  if (role === "admin") {
    const [
      profilesResult,
      membershipsResult,
      departmentsResult,
      settingsResult,
      goalApproversResult,
    ] = await Promise.all([
      client.from("profiles").select("*").order("full_name"),
      client.from("profile_departments").select("*").order("created_at"),
      client.from("departments").select("*").order("display_order"),
      client
        .from("system_settings")
        .select("*")
        .eq("singleton", true)
        .limit(1)
        .maybeSingle(),
      client.from("goal_approvers").select("*").order("created_at"),
    ]);
    const profileRows = requireData("load-dashboard-core-profiles", profilesResult);
    const membershipRows = membershipData(
      "load-dashboard-core-profile-departments",
      membershipsResult,
    );
    const departmentRows = requireData(
      "load-dashboard-core-departments",
      departmentsResult,
    );
    const settingsRow = requireData("load-dashboard-core-settings", settingsResult);
    const goalApproverRows = requireData(
      "load-dashboard-core-goal-approvers",
      goalApproversResult,
    );

    return {
      currentUser: context.currentUser,
      role,
      users: mapUsers(profileRows, membershipRows, context.currentUser),
      departments: departmentRows.map(mapDepartmentRow),
      settings: mapSystemSettingsRow(
        settingsRow,
        goalApproverRows.map((row) => row.profile_id),
      ),
      hrPerformance: [],
      supportAccessSessions: [],
    };
  }

  if (role === "hr") {
    const [profilesResult, membershipsResult, departmentsResult, performanceResult] =
      await Promise.all([
        client.from("profiles").select("*").order("full_name"),
        client.from("profile_departments").select("*").order("created_at"),
        client.from("departments").select("*").order("display_order"),
        client.rpc("get_hr_performance_summary"),
      ]);
    const profileRows = requireData("load-dashboard-core-profiles", profilesResult);
    const membershipRows = membershipData(
      "load-dashboard-core-profile-departments",
      membershipsResult,
    );
    const departmentRows = requireData(
      "load-dashboard-core-departments",
      departmentsResult,
    );
    const performanceRows = requireData(
      "load-dashboard-core-hr-performance-summary",
      performanceResult,
    );

    return {
      currentUser: context.currentUser,
      role,
      users: mapUsers(profileRows, membershipRows, context.currentUser),
      departments: departmentRows.map(mapDepartmentRow),
      settings: null,
      hrPerformance: mapHrPerformance(performanceRows),
      supportAccessSessions: [],
    };
  }

  const [profilesResult, departmentsResult, supportSessionsResult] = await Promise.all([
    client.from("profiles").select("*").order("full_name"),
    client.from("departments").select("*").order("display_order"),
    client.from("support_access_sessions").select("*").order("started_at"),
  ]);
  const profileRows = requireData("load-dashboard-core-profiles", profilesResult);
  const departmentRows = requireData(
    "load-dashboard-core-departments",
    departmentsResult,
  );
  const supportSessionRows = requireData(
    "load-dashboard-core-support-access-sessions",
    supportSessionsResult,
  );

  return {
    currentUser: context.currentUser,
    role,
    users: mapUsers(profileRows, [], context.currentUser),
    departments: departmentRows.map(mapDepartmentRow),
    settings: null,
    hrPerformance: [],
    supportAccessSessions: supportSessionRows.map(mapSupportAccessSession),
  };
}
