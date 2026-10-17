import type { PostgrestError, SupabaseClient } from "@supabase/supabase-js";

import type { Goal, User } from "@/types";
import { SupabaseAdapterError } from "@/data/supabase/adapter";
import type {
  Database,
  GoalRow,
  ProfileDepartmentRow,
  ProfileRow,
} from "@/data/supabase/database";
import {
  mapGoalRow,
  mapProfileRow,
} from "@/data/supabase/mappers";

import type { TaskReadIdentity } from "./contracts";
import { taskReadIdentityKey } from "./query-keys";

type MirsadSupabaseClient = SupabaseClient<Database>;

export const MAX_NEW_TASK_GOAL_REFERENCES = 200;
export const MAX_NEW_TASK_ASSIGNEE_REFERENCES = 250;

export type NewTaskAssigneeScope = "department" | "all-active";

export interface NewTaskAssigneeQuery {
  departmentId: string;
  scope: NewTaskAssigneeScope;
}

export interface NewTaskReferenceRepository {
  listEligibleGoals(departmentId: string, preferredGoalId?: string): Promise<Goal[]>;
  listAssignableUsers(query: NewTaskAssigneeQuery): Promise<User[]>;
}

export interface MockNewTaskReferenceRepositoryOptions {
  goals: readonly Goal[] | (() => readonly Goal[]);
  users: readonly User[] | (() => readonly User[]);
}

function source<T>(value: readonly T[] | (() => readonly T[])): readonly T[] {
  return typeof value === "function" ? value() : value;
}

function compareArabic(left: string, right: string): number {
  return left.localeCompare(right, "ar");
}

function validateFilterId(value: string): string {
  const normalized = value.trim();
  if (!/^[A-Za-z0-9_-]+$/.test(normalized)) {
    throw new SupabaseAdapterError(
      "new-task-reference-filter",
      "قيمة مرجع نموذج المهمة غير صالحة.",
      { code: "VALIDATION_ERROR" },
    );
  }
  return normalized;
}

function readError(operation: string, error: PostgrestError): SupabaseAdapterError {
  const message = error.code === "42501"
    ? "ليس لديك صلاحية لقراءة مراجع نموذج المهمة."
    : "تعذر تحميل مراجع نموذج المهمة.";
  return new SupabaseAdapterError(operation, message, {
    code: error.code,
    details: error.details,
    hint: error.hint,
    cause: error,
  });
}

function requireRows<T>(
  operation: string,
  result: { data: T[] | null; error: PostgrestError | null },
): T[] {
  if (result.error) throw readError(operation, result.error);
  return result.data ?? [];
}

function membershipsByProfile(
  rows: readonly ProfileDepartmentRow[],
): Map<string, string[]> {
  const result = new Map<string, string[]>();
  for (const row of rows) {
    const ids = result.get(row.profile_id) ?? [];
    ids.push(row.department_id);
    result.set(row.profile_id, ids);
  }
  return result;
}

export class SupabaseNewTaskReferenceRepository
implements NewTaskReferenceRepository {
  constructor(private readonly client: MirsadSupabaseClient) {}

  async listEligibleGoals(departmentId: string, preferredGoalId?: string): Promise<Goal[]> {
    const safeDepartmentId = validateFilterId(departmentId);
    const result = await this.client
      .from("goals")
      .select("*")
      .eq("department_id", safeDepartmentId)
      .eq("approval_status", "approved")
      .is("deleted_at", null)
      .is("archived_at", null)
      .neq("status", "cancelled")
      .order("created_at", { ascending: false })
      .limit(MAX_NEW_TASK_GOAL_REFERENCES);
    const rows = requireRows<GoalRow>("load-new-task-goals", result);
    if (!preferredGoalId || rows.some((row) => row.id === preferredGoalId)) {
      return rows.map((row) => mapGoalRow(row));
    }

    const safePreferredGoalId = validateFilterId(preferredGoalId);
    const preferredResult = await this.client
      .from("goals")
      .select("*")
      .eq("id", safePreferredGoalId)
      .eq("department_id", safeDepartmentId)
      .eq("approval_status", "approved")
      .is("deleted_at", null)
      .is("archived_at", null)
      .neq("status", "cancelled")
      .maybeSingle();
    if (preferredResult.error) {
      throw readError("load-new-task-preferred-goal", preferredResult.error);
    }
    return [
      ...(preferredResult.data ? [preferredResult.data as GoalRow] : []),
      ...rows,
    ].map((row) => mapGoalRow(row));
  }

  async listAssignableUsers(query: NewTaskAssigneeQuery): Promise<User[]> {
    const safeDepartmentId = validateFilterId(query.departmentId);
    let profileRows: ProfileRow[];
    let membershipRows: ProfileDepartmentRow[];

    if (query.scope === "all-active") {
      const profilesResult = await this.client
        .from("profiles")
        .select("*")
        .eq("is_active", true)
        .in("role", ["department_supervisor", "employee"])
        .order("full_name")
        .limit(MAX_NEW_TASK_ASSIGNEE_REFERENCES);
      profileRows = requireRows<ProfileRow>(
        "load-new-task-assignee-profiles",
        profilesResult,
      );
      const profileIds = profileRows.map((row) => row.id);
      if (profileIds.length === 0) return [];
      const membershipsResult = await this.client
        .from("profile_departments")
        .select("*")
        .in("profile_id", profileIds)
        .order("created_at");
      membershipRows = requireRows<ProfileDepartmentRow>(
        "load-new-task-assignee-memberships",
        membershipsResult,
      );
    } else {
      const membershipsResult = await this.client
        .from("profile_departments")
        .select("*")
        .eq("department_id", safeDepartmentId)
        .order("created_at");
      membershipRows = requireRows<ProfileDepartmentRow>(
        "load-new-task-assignee-memberships",
        membershipsResult,
      );
      const membershipProfileIds = [...new Set(
        membershipRows.map((row) => row.profile_id),
      )];
      let profilesQuery = this.client
        .from("profiles")
        .select("*")
        .eq("is_active", true)
        .in("role", ["department_supervisor", "employee"])
        .order("full_name")
        .limit(MAX_NEW_TASK_ASSIGNEE_REFERENCES);
      profilesQuery = membershipProfileIds.length > 0
        ? profilesQuery.or(
            `department_id.eq.${safeDepartmentId},id.in.(${membershipProfileIds.join(",")})`,
          )
        : profilesQuery.eq("department_id", safeDepartmentId);
      profileRows = requireRows<ProfileRow>(
        "load-new-task-assignee-profiles",
        await profilesQuery,
      );
    }

    const memberships = membershipsByProfile(membershipRows);
    return profileRows
      .map((row) => mapProfileRow(row, memberships.get(row.id)))
      .sort((left, right) => compareArabic(left.fullName, right.fullName));
  }
}

export class MockNewTaskReferenceRepository
implements NewTaskReferenceRepository {
  constructor(private readonly options: MockNewTaskReferenceRepositoryOptions) {}

  async listEligibleGoals(departmentId: string, preferredGoalId?: string): Promise<Goal[]> {
    const eligible = source(this.options.goals)
      .filter(
        (goal) =>
          goal.departmentId === departmentId &&
          goal.approvalStatus === "approved" &&
          goal.deletedAt === null &&
          goal.archivedAt === null &&
          goal.status !== "cancelled",
      )
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt));
    const bounded = eligible.slice(0, MAX_NEW_TASK_GOAL_REFERENCES);
    const preferred = preferredGoalId
      ? eligible.find((goal) => goal.id === preferredGoalId)
      : undefined;
    return preferred && !bounded.some((goal) => goal.id === preferred.id)
      ? [preferred, ...bounded]
      : bounded;
  }

  async listAssignableUsers(query: NewTaskAssigneeQuery): Promise<User[]> {
    return source(this.options.users)
      .filter(
        (user) =>
          user.isActive &&
          ["department_supervisor", "employee"].includes(user.role) &&
          (query.scope === "all-active" || user.departmentIds.includes(query.departmentId)),
      )
      .sort((left, right) => compareArabic(left.fullName, right.fullName))
      .slice(0, MAX_NEW_TASK_ASSIGNEE_REFERENCES);
  }
}

export class SessionIsolatedNewTaskReferenceRepository
implements NewTaskReferenceRepository {
  private identityKey: string | null = null;
  private generation = 0;
  private readonly inFlight = new Map<string, Promise<unknown>>();

  constructor(private readonly sourceRepository: NewTaskReferenceRepository) {}

  setIdentity(identity: TaskReadIdentity | null): void {
    const nextKey = identity ? taskReadIdentityKey(identity) : null;
    if (nextKey === this.identityKey) return;
    this.identityKey = nextKey;
    this.generation += 1;
    this.inFlight.clear();
  }

  private requireIdentity(): string {
    if (!this.identityKey) {
      throw new Error("يلزم تحديد جلسة صالحة قبل تحميل مراجع نموذج المهمة.");
    }
    return this.identityKey;
  }

  private run<T>(key: string, operation: () => Promise<T>): Promise<T> {
    const identityKey = this.requireIdentity();
    const scopedKey = `${identityKey}:${key}`;
    const existing = this.inFlight.get(scopedKey);
    if (existing) return existing as Promise<T>;
    const generation = this.generation;
    const request = Promise.resolve().then(operation);
    this.inFlight.set(scopedKey, request);
    const cleanup = () => {
      if (
        generation === this.generation &&
        this.inFlight.get(scopedKey) === request
      ) {
        this.inFlight.delete(scopedKey);
      }
    };
    void request.then(cleanup, cleanup);
    return request;
  }

  listEligibleGoals(departmentId: string, preferredGoalId?: string): Promise<Goal[]> {
    return this.run(`goals:${departmentId}:${preferredGoalId ?? "none"}`, () =>
      this.sourceRepository.listEligibleGoals(departmentId, preferredGoalId),
    );
  }

  listAssignableUsers(query: NewTaskAssigneeQuery): Promise<User[]> {
    return this.run(`assignees:${query.scope}:${query.departmentId}`, () =>
      this.sourceRepository.listAssignableUsers(query),
    );
  }
}

export function createSupabaseNewTaskReferenceRepository(
  client: MirsadSupabaseClient,
): SupabaseNewTaskReferenceRepository {
  return new SupabaseNewTaskReferenceRepository(client);
}

export function createMockNewTaskReferenceRepository(
  options: MockNewTaskReferenceRepositoryOptions,
): MockNewTaskReferenceRepository {
  return new MockNewTaskReferenceRepository(options);
}
