import assert from "node:assert/strict";
import test from "node:test";
import { PostgrestClient } from "@supabase/postgrest-js";
import type { PostgrestError, Session } from "@supabase/supabase-js";

import {
  createSupabaseDataAdapter,
  SupabaseValidationError,
  type MirsadSupabaseClient,
} from "../src/data/supabase/adapter";
import { rememberValidatedSupabaseIdentity } from "../src/data/supabase/auth";
import type {
  DepartmentRow,
  GoalRow,
  ProfileDepartmentRow,
  ProfileRow,
  SystemSettingsRow,
  TaskAssigneeRow,
  TaskActivityEventRow,
  TaskRow,
} from "../src/data/supabase/database";
import {
  mapDatabaseTaskStatus,
  mapProfileRow,
  mapTaskStatusToDatabase,
} from "../src/data/supabase/mappers";
import { isDashboardCoreRole } from "../src/data/supabase/dashboard-core";

const now = "2026-07-14T08:00:00.000Z";
const department: DepartmentRow = {
  id: "department-1",
  name: "التقني",
  slug: "technology",
  description: "الأنظمة",
  color: "#2F80ED",
  supervision_mode: "single",
  is_active: true,
  display_order: 1,
  created_at: now,
  updated_at: now,
};
const profile: ProfileRow = {
  id: "user-1",
  full_name: "مدير النظام",
  email: "admin@example.com",
  username: "admin",
  role: "admin",
  department_id: null,
  job_title: null,
  avatar_url: null,
  task_timer_enabled: false,
  is_active: true,
  last_login_at: now,
  created_at: now,
  updated_at: now,
};
const goal: GoalRow = {
  id: "goal-1",
  title: "معالجة البلاغات",
  description: "",
  goal_type: "monthly",
  year: 2026,
  quarter: 3,
  month: 7,
  week_number: null,
  department_id: department.id,
  owner_id: profile.id,
  parent_goal_id: null,
  start_date: "2026-07-01",
  end_date: "2026-07-31",
  status: "in_progress",
  approval_status: "approved",
  submitted_at: now,
  submitted_by: profile.id,
  approved_at: now,
  approved_by: profile.id,
  approval_note: null,
  archived_at: null,
  deleted_at: null,
  created_by: profile.id,
  created_at: now,
  updated_at: now,
};
const task: TaskRow = {
  id: "task-1",
  title: "مراجعة البلاغات",
  notes: "",
  department_id: department.id,
  parent_task_id: null,
  requesting_department_id: department.id,
  executing_department_id: department.id,
  responsible_supervisor_id: profile.id,
  requested_executing_department_id: null,
  routing_status: "not_required",
  is_shared: false,
  routing_submitted_at: null,
  routing_reviewed_at: null,
  routing_reviewed_by: null,
  routing_note: null,
  execution_mode: "employee",
  progress: 0,
  detail_task_count: 0,
  completed_detail_task_count: 0,
  goal_id: goal.id,
  planned_date: "2026-07-14",
  due_date: "2026-07-15",
  priority: "high",
  status: "paused",
  approval_status: "approved",
  submitted_at: now,
  reviewed_at: now,
  reviewed_by: profile.id,
  approval_note: null,
  completed_at: null,
  timer_enabled: false,
  estimated_minutes: null,
  completion_delay_days: 0,
  archived_at: null,
  deleted_at: null,
  created_by: profile.id,
  created_at: now,
  updated_at: now,
};
const assignee: TaskAssigneeRow = {
  id: "assignment-1",
  task_id: task.id,
  profile_id: profile.id,
  created_at: now,
};
const activityEvent: TaskActivityEventRow = {
  id: "activity-1",
  task_id: task.id,
  event_type: "assigned",
  actor_id: profile.id,
  subject_profile_id: profile.id,
  occurred_at: now,
  metadata: { historical: true },
  created_at: now,
};
const profileDepartment: ProfileDepartmentRow = {
  id: "profile-department-1",
  profile_id: profile.id,
  department_id: department.id,
  created_at: now,
};
const settings: SystemSettingsRow = {
  id: "settings-1",
  singleton: true,
  system_name: "مِرصد",
  company_name: "الشركة",
  timezone: "Asia/Riyadh",
  locale: "ar",
  week_starts_on: 6,
  goal_limit_per_period: 15,
  supervisor_assignee_visibility: "department_only",
  goal_approval_enabled: true,
  goal_approver_mode: "management",
  task_timer_enabled: false,
  date_format: "yyyy/MM/dd",
  auto_archive_enabled: false,
  archive_after_days: 30,
  slack_enabled: false,
  slack_notification_events: {},
  version: "1.0.0",
  created_at: now,
  updated_at: now,
};

function postgrestError(code: string, message: string): PostgrestError {
  return {
    code,
    message,
    details: "",
    hint: "",
    name: "PostgrestError",
    toJSON: () => ({ code, message, details: "", hint: "", name: "PostgrestError" }),
  };
}

function readClient(options: {
  tableErrors?: Partial<
    Record<
      string,
      { code: string; message: string; details: string | null; hint: string | null }
    >
  >;
  session?: Session | null;
  additionalProfiles?: ProfileRow[];
  additionalDepartments?: DepartmentRow[];
  additionalMemberships?: ProfileDepartmentRow[];
  pageCap?: number;
  failAssignmentContinuation?: boolean;
  sessionAtEnd?: Session;
  additionalTasks?: TaskRow[];
  additionalAssignees?: TaskAssigneeRow[];
  rpcResponses?: Partial<
    Record<string, { data: unknown; error: PostgrestError | null }>
  >;
} = {}) {
  const tables = {
    departments: [department, ...(options.additionalDepartments ?? [])],
    profiles: [profile, ...(options.additionalProfiles ?? [])],
    profile_departments: [profileDepartment, ...(options.additionalMemberships ?? [])],
    goals: [goal],
    tasks: [task, ...(options.additionalTasks ?? [])],
    task_assignees: [assignee, ...(options.additionalAssignees ?? [])],
    task_time_entries: [],
    task_time_pauses: [],
    task_non_completion_reports: [],
    task_activity_events: [activityEvent],
    task_approval_events: [],
    task_routing_events: [],
    task_messages: [],
    task_message_mentions: [],
    task_thread_reads: [],
    goal_approval_events: [],
    goal_approvers: [],
    notifications: [],
    support_access_sessions: [],
    system_settings: [settings],
  };
  const rpcCalls: string[] = [];
  const rpcArgumentCalls: Array<{ name: string; args: unknown }> = [];
  const tableCalls: string[] = [];
  const queryCalls: Array<{
    table: string;
    columns: string;
    filters: Array<{ kind: "eq" | "in" | "gte" | "gt" | "or"; column: string; value: unknown }>;
    order: { column: string; ascending: boolean } | null;
  }> = [];
  const authCalls: string[] = [];
  const client = {
    auth: {
      getSession: async () => {
        authCalls.push("getSession");
        return { data: { session: (authCalls.length > 1 ? options.sessionAtEnd : null) ?? options.session ?? null }, error: null };
      },
      getUser: async () => {
        authCalls.push("getUser");
        return { data: { user: { id: profile.id } }, error: null };
      },
    },
    from(table: keyof typeof tables) {
      tableCalls.push(table);
      const call = {
        table,
        columns: "*",
        filters: [] as Array<{
          kind: "eq" | "in" | "gte" | "gt" | "or";
          column: string;
          value: unknown;
        }>,
        order: null as { column: string; ascending: boolean } | null,
      };
      queryCalls.push(call);
      const matches = (row: unknown) => call.filters.every((filter) => {
        const rowValue = (row as Record<string, unknown>)[filter.column];
        if (filter.column === "mine.profile_id") return true; // Embedded filter, not a parent column.
        if (filter.kind === "or") {
          return String(filter.value)
            .split(/,(?![^()]*\))/)
            .some((clause) => {
              if (clause === "mine.not.is.null") {
                const owner = call.filters.find(f => f.column === "mine.profile_id")?.value;
                return tables.task_assignees.some(link => link.task_id === (row as { id: string }).id && link.profile_id === owner);
              }
              const inMatch = clause.match(/^([^.]+)\.in\.\(([^)]*)\)$/);
              if (inMatch) {
                return inMatch[2].split(",").includes(String((row as Record<string, unknown>)[inMatch[1]]));
              }
              const eqMatch = clause.match(/^([^.]+)\.eq\.(.+)$/);
              return Boolean(eqMatch && String((row as Record<string, unknown>)[eqMatch[1]]) === eqMatch[2]);
            });
        }
        if (filter.kind === "gt") return String(rowValue) > String(filter.value);
        if (filter.kind === "eq") return rowValue === filter.value;
        if (filter.kind === "in") return (filter.value as unknown[]).includes(rowValue);
        return String(rowValue) >= String(filter.value);
      });
      let limit = Infinity;
      let countRequested = false;
      const query = {
        url: new URL("http://localhost/rest/v1/" + table),
        setHeader: () => query,
        gt: (column: string, value: unknown) => {
          call.filters.push({ kind: "gt", column, value });
          return query;
        },
        select: (columns = "*", options?: { count?: string }) => {
          countRequested = options?.count === "exact";
          call.columns = columns;
          for (const [column, filter] of query.url.searchParams) {
            if (column === "or" && query.url.searchParams.has("mine.profile_id")) query.or(filter.slice(1, -1));
            if (filter.startsWith("in.(")) query.in(column, filter.slice(4,-1).split(","));
            if (filter.startsWith("eq.")) query.eq(column, filter.slice(3));
            if (filter.startsWith("gt.")) query.gt(column, filter.slice(3));
          }
          if (query.url.searchParams.get("order") === "id.asc") query.order("id");
          return query;
        },
        eq: (column: string, value: unknown) => {
          call.filters.push({ kind: "eq", column, value });
          return query;
        },
        in: (column: string, value: unknown[]) => {
          call.filters.push({ kind: "in", column, value });
          return query;
        },
        or: (value: string) => {
          call.filters.push({ kind: "or", column: "", value });
          return query;
        },
        gte: (column: string, value: unknown) => {
          call.filters.push({ kind: "gte", column, value });
          return query;
        },
        order: (column: string, options?: { ascending?: boolean }) => {
          call.order = { column, ascending: options?.ascending ?? true };
          return query;
        },
        abortSignal: () => query,
        retry: () => query,
        limit: (max: number) => { limit = max; return query; },
        maybeSingle: async () => {
          const error = options.tableErrors?.[table] ?? null;
          if (error) return { data: null, error };
          const rows = tables[table].filter(matches);
          return { data: rows[0] ?? null, error: null };
        },
        then(resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) {
          const error = options.tableErrors?.[table] ?? null;
          if (error) return Promise.resolve({ data: null, error }).then(resolve, reject);
          const rows = tables[table].filter(matches);
          if (options.failAssignmentContinuation && table === "task_assignees" &&
              call.filters.some(f => f.kind === "gt") && call.filters.some(f => f.column === "task_id")) {
            return Promise.resolve({ data: null, error: postgrestError("57014", "timeout") }).then(resolve, reject);
          }
          if (call.order?.column === "id") rows.sort((a, b) => a.id.localeCompare(b.id));
          return Promise.resolve({ data: rows.slice(0, Math.min(limit, options.pageCap ?? Infinity)),
            count: countRequested ? rows.length : null, error: null }).then(resolve, reject);
        },
      };
      return query;
    },
    rpc(name: string, args?: unknown) {
      rpcCalls.push(name);
      rpcArgumentCalls.push({ name, args });
      const configuredResponse = options.rpcResponses?.[name];
      if (configuredResponse) return Promise.resolve(configuredResponse);
      const data =
        name === "app_current_date"
          ? "2026-07-14"
          : name === "get_public_branding"
            ? [{ system_name: "مِرصد", company_name: "الشركة" }]
            : name === "get_hr_performance_summary"
              ? []
              : name === "record_task_first_view"
              ? [{ ...activityEvent, event_type: "first_viewed" }]
            : name === "soft_delete_task" ||
                name === "delete_pending_goal" ||
                name === "delete_pending_task"
              ? true
            : 0;
      const response = Object.assign(Promise.resolve({ data, error: null }), {
        setHeader: () => response,
        abortSignal: () => response,
      });
      return response;
    },
  };
  return {
    client: client as unknown as MirsadSupabaseClient,
    authCalls,
    rpcCalls,
    rpcArgumentCalls,
    tableCalls,
    queryCalls,
  };
}

test("loadSnapshot maps each Promise result to the correct collection", async () => {
  const { client, rpcCalls, tableCalls } = readClient();
  const snapshot = await createSupabaseDataAdapter(client).loadSnapshot();

  assert.deepEqual(snapshot.departments.map((item) => item.id), [department.id]);
  assert.deepEqual(snapshot.users.map((item) => item.id), [profile.id]);
  assert.deepEqual(snapshot.users[0].departmentIds, [department.id]);
  assert.deepEqual(snapshot.goals.map((item) => item.id), [goal.id]);
  assert.deepEqual(snapshot.notifications, []);
  assert.deepEqual(snapshot.tasks[0].assigneeIds, [profile.id]);
  assert.equal(snapshot.tasks[0].status, "on_hold");
  assert.deepEqual(snapshot.taskActivityEvents, []);
  assert.deepEqual(snapshot.taskMessages, []);
  assert.deepEqual(snapshot.taskThreadReads, []);
  assert.deepEqual(snapshot.taskRoutingEvents, []);
  assert.equal(snapshot.currentUser.id, profile.id);
  assert.equal(rpcCalls.includes("get_hr_performance_summary"), false);
  assert.deepEqual(tableCalls, [
    "profiles",
    "profile_departments",
    "departments",
    "profiles",
    "profile_departments",
    "goals",
    "goal_approval_events",
    "goal_approvers",
    "tasks",
    "task_assignees",
    "task_time_entries",
    "task_time_pauses",
    "task_non_completion_reports",
    "task_approval_events",
    "task_routing_events",
    "task_messages",
    "task_message_mentions",
    "task_thread_reads",
    "support_access_sessions",
    "system_settings",
  ]);
  assert.deepEqual(rpcCalls, ["app_current_date"]);
});

test("Admin dashboard core loads only its five landing collections", async () => {
  const { client, rpcCalls, tableCalls } = readClient();
  const currentUser = mapProfileRow({ ...profile, role: "admin" }, [department.id]);

  const core = await createSupabaseDataAdapter(client).loadDashboardCore("admin", {
    currentUser,
  });

  assert.equal(core.role, "admin");
  assert.deepEqual(core.users.map((item) => item.id), [profile.id]);
  assert.deepEqual(core.departments.map((item) => item.id), [department.id]);
  assert.equal(core.settings?.systemName, settings.system_name);
  assert.deepEqual(core.hrPerformance, []);
  assert.deepEqual(core.supportAccessSessions, []);
  assert.deepEqual(tableCalls, [
    "profiles",
    "profile_departments",
    "departments",
    "system_settings",
    "goal_approvers",
  ]);
  assert.deepEqual(rpcCalls, []);
});

test("HR dashboard core loads performance without operational collections", async () => {
  const { client, rpcCalls, tableCalls } = readClient();
  const currentUser = mapProfileRow({ ...profile, role: "hr" }, [department.id]);

  const core = await createSupabaseDataAdapter(client).loadDashboardCore("hr", {
    currentUser,
  });

  assert.equal(core.role, "hr");
  assert.equal(core.settings, null);
  assert.deepEqual(core.supportAccessSessions, []);
  assert.deepEqual(tableCalls, ["profiles", "profile_departments", "departments"]);
  assert.deepEqual(rpcCalls, ["get_hr_performance_summary"]);
});

test("Super Admin dashboard core excludes HR and operational requests", async () => {
  const { client, rpcCalls, tableCalls } = readClient();
  const currentUser = mapProfileRow(
    { ...profile, role: "super_admin" },
    [department.id],
  );

  const core = await createSupabaseDataAdapter(client).loadDashboardCore(
    "super_admin",
    { currentUser },
  );

  assert.equal(core.role, "super_admin");
  assert.equal(core.settings, null);
  assert.deepEqual(core.hrPerformance, []);
  assert.deepEqual(tableCalls, [
    "profiles",
    "departments",
    "support_access_sessions",
  ]);
  assert.deepEqual(rpcCalls, []);
});

test("Dashboard core supports P3A and operational roles with verified role context", async () => {
  assert.equal(isDashboardCoreRole("admin"), true);
  assert.equal(isDashboardCoreRole("hr"), true);
  assert.equal(isDashboardCoreRole("super_admin"), true);
  assert.equal(isDashboardCoreRole("management"), true);
  assert.equal(isDashboardCoreRole("department_supervisor"), true);
  assert.equal(isDashboardCoreRole("employee"), true);

  const { client } = readClient();
  const currentUser = mapProfileRow({ ...profile, role: "hr" }, [department.id]);
  await assert.rejects(
    createSupabaseDataAdapter(client).loadDashboardCore("admin", { currentUser }),
    /هوية المستخدم لا تطابق دور لوحة البداية/,
  );
});

test("Management dashboard core loads only the nine operational landing sources", async () => {
  const { client, rpcCalls, tableCalls } = readClient({
    session: { user: { id: profile.id }, access_token: "fixture-token" } as Session,
  });
  const currentUser = mapProfileRow({ ...profile, role: "management" }, []);

  const core = await createSupabaseDataAdapter(client).loadDashboardCore(
    "management",
    { currentUser },
  );

  assert.equal(core.role, "management");
  assert.deepEqual(core.users.map((item) => item.id), [profile.id]);
  assert.deepEqual(core.departments.map((item) => item.id), [department.id]);
  assert.deepEqual(core.goals.map((item) => item.id), [goal.id]);
  assert.deepEqual(core.tasks.map((item) => item.id), [task.id]);
  assert.equal(core.applicationDate, "2026-07-14");
  assert.equal(core.settings?.systemName, settings.system_name);
  assert.deepEqual(core.nonCompletionReports, []);
  assert.deepEqual(core.taskActivityEvents, []);
  assert.deepEqual(tableCalls, [
    "profiles",
    "profile_departments",
    "departments",
    "goals",
    "tasks",
    "task_assignees",
    "system_settings",
    "goal_approvers",
  ]);
  assert.deepEqual(rpcCalls, ["app_current_date"]);
});

test("Department Supervisor core scopes landing work by verified membership and task visibility", async () => {
  const otherDepartment: DepartmentRow = {
    ...department,
    id: "department-2",
    name: "التسويق",
    slug: "marketing",
    display_order: 2,
  };
  const otherProfile: ProfileRow = {
    ...profile,
    id: "user-2",
    full_name: "موظف التسويق",
    email: "employee@example.com",
    username: "employee",
    role: "employee",
    department_id: otherDepartment.id,
  };
  const sharedTask: TaskRow = {
    ...task,
    id: "task-shared",
    title: "مهمة مشتركة",
    department_id: otherDepartment.id,
    requesting_department_id: department.id,
    executing_department_id: otherDepartment.id,
    is_shared: true,
    responsible_supervisor_id: profile.id,
    created_by: otherProfile.id,
  };
  const unrelatedTask: TaskRow = {
    ...task,
    id: "task-unrelated",
    title: "مهمة غير مرتبطة",
    department_id: otherDepartment.id,
    requesting_department_id: otherDepartment.id,
    executing_department_id: otherDepartment.id,
    created_by: otherProfile.id,
  };
  const { client, rpcCalls, tableCalls, queryCalls } = readClient({
    session: { access_token: "fixture", user: { id: profile.id } } as Session,
    additionalDepartments: [otherDepartment],
    additionalProfiles: [otherProfile],
    additionalTasks: [sharedTask, unrelatedTask],
    additionalAssignees: [
      { ...assignee, id: "assignment-shared", task_id: sharedTask.id, profile_id: otherProfile.id },
      { ...assignee, id: "assignment-unrelated", task_id: unrelatedTask.id, profile_id: otherProfile.id },
    ],
  });
  const currentUser = mapProfileRow(
    { ...profile, role: "department_supervisor", department_id: department.id },
    [department.id],
  );

  const core = await createSupabaseDataAdapter(client).loadDashboardCore(
    "department_supervisor",
    { currentUser },
  );

  assert.equal(core.role, "department_supervisor");
  assert.deepEqual(core.goals.map((item) => item.id), [goal.id]);
  assert.deepEqual(core.tasks.map((item) => item.id), [task.id, sharedTask.id]);
  assert.equal(core.tasks.some((item) => item.id === unrelatedTask.id), false);
  assert.equal(core.tasks.find((item) => item.id === sharedTask.id)?.requestingDepartmentId, department.id);
  assert.deepEqual(core.tasks[0].assigneeIds, [profile.id]);
  assert.equal(core.applicationDate, "2026-07-14");
  assert.equal(core.settings?.goalApprovalEnabled, true);
  assert.deepEqual(core.taskActivityEvents, []);
  assert.equal(tableCalls.includes("task_messages"), false);
  assert.equal(tableCalls.includes("task_routing_events"), false);
  assert.equal(tableCalls.includes("task_activity_events"), false);
  const assigneeCalls = queryCalls.filter(call => call.table === "task_assignees");
  assert.equal(assigneeCalls.length, 2);
  assert.ok(assigneeCalls[0].filters.some(f => f.column === "profile_id" && f.value === profile.id));
  assert.ok(assigneeCalls[1].filters.some(f => f.column === "task_id" && f.kind === "in"));
  assert.deepEqual(rpcCalls, ["app_current_date"]);

  const taskQuery = queryCalls.find((call) => call.table === "tasks");
  assert.ok(taskQuery?.filters.some(
    (filter) => filter.kind === "or" && String(filter.value).includes(`department_id.eq.${department.id}`),
  ));
  const membershipQuery = queryCalls.find((call) => call.table === "profile_departments");
  assert.ok(membershipQuery?.filters.some(
    (filter) => filter.kind === "in" && filter.column === "department_id",
  ));
});

test("Employee dashboard core loads only related tasks, identities, departments and timer state", async () => {
  const unrelatedDepartment: DepartmentRow = {
    ...department,
    id: "department-unrelated",
    name: "قسم غير مرتبط",
    slug: "unrelated",
    display_order: 9,
  };
  const unrelatedProfile: ProfileRow = {
    ...profile,
    id: "user-unrelated",
    full_name: "مستخدم غير مرتبط",
    email: "unrelated@example.com",
    username: "unrelated",
    role: "employee",
    department_id: unrelatedDepartment.id,
  };
  const unrelatedTask: TaskRow = {
    ...task,
    id: "task-unrelated",
    department_id: unrelatedDepartment.id,
    requesting_department_id: unrelatedDepartment.id,
    executing_department_id: unrelatedDepartment.id,
    created_by: unrelatedProfile.id,
  };
  const { client, rpcCalls, tableCalls, queryCalls } = readClient({
    session: { access_token: "fixture", user: { id: profile.id } } as Session,
    additionalDepartments: [unrelatedDepartment],
    additionalProfiles: [unrelatedProfile],
    additionalTasks: [unrelatedTask],
    additionalAssignees: [{
      ...assignee,
      id: "assignment-unrelated",
      task_id: unrelatedTask.id,
      profile_id: unrelatedProfile.id,
    }],
  });
  const currentUser = mapProfileRow(
    { ...profile, role: "employee", department_id: department.id },
    [department.id],
  );

  const core = await createSupabaseDataAdapter(client).loadDashboardCore(
    "employee",
    { currentUser },
  );

  assert.equal(core.role, "employee");
  assert.deepEqual(core.tasks.map((item) => item.id), [task.id]);
  assert.equal(core.tasks.some((item) => item.id === unrelatedTask.id), false);
  assert.deepEqual(core.tasks[0].assigneeIds, [profile.id]);
  assert.deepEqual(core.users.map((item) => item.id), [profile.id]);
  assert.equal(core.users.some((item) => item.id === unrelatedProfile.id), false);
  assert.deepEqual(core.departments.map((item) => item.id), [department.id]);
  assert.equal(core.departments.some((item) => item.id === unrelatedDepartment.id), false);
  assert.equal(core.settings?.taskTimerEnabled, settings.task_timer_enabled);
  assert.equal(core.applicationDate, "2026-07-14");
  assert.deepEqual(core.taskActivityEvents, []);
  assert.equal(tableCalls.includes("goals"), false);
  assert.equal(tableCalls.includes("notifications"), false);
  assert.equal(tableCalls.includes("task_messages"), false);
  assert.equal(tableCalls.includes("task_activity_events"), false);
  assert.equal(new Set(tableCalls).size, 7);
  assert.deepEqual(rpcCalls, ["app_current_date"]);

  const taskQuery = queryCalls.find(call => call.table === "tasks" && call.filters.length);
  assert.equal(taskQuery?.columns, "*,mine:task_assignees()");
  assert.ok(taskQuery.filters.some(filter => filter.kind === "eq" &&
    filter.column === "mine.profile_id" && filter.value === profile.id));
  assert.ok(taskQuery.filters.some(filter => filter.kind === "or" &&
    filter.value === `created_by.eq.${profile.id},mine.not.is.null`));
  const profileQuery = queryCalls.find((call) => call.table === "profiles" && call.filters.length);
  assert.ok(profileQuery?.filters.some(
    (filter) => filter.kind === "in" && filter.column === "id",
  ));
});

test("loadSnapshot excludes task activity so its failure cannot abort workspace data", async () => {
  const { client, tableCalls } = readClient({
    tableErrors: {
      task_activity_events: {
        code: "57014",
        message: "canceling statement due to statement timeout",
        details: null,
        hint: null,
      },
    },
  });

  const snapshot = await createSupabaseDataAdapter(client).loadSnapshot();

  assert.equal(snapshot.tasks.length, 1);
  assert.deepEqual(snapshot.taskActivityEvents, []);
  assert.equal(tableCalls.includes("task_activity_events"), false);
});

test("task activity loaders use bounded projections and consumer-specific filters", async () => {
  const { client, queryCalls } = readClient();
  const adapter = createSupabaseDataAdapter(client);

  const detailEvents = await adapter.getTaskActivityEvents(task.id);
  const executionEvents = await adapter.getTaskExecutionActivityEvents([task.id]);
  const reminderEvents = await adapter.getRecentTaskReminderEvents(
    [task.id],
    "2026-07-14T06:00:00.000Z",
  );

  assert.equal(detailEvents[0].id, activityEvent.id);
  assert.deepEqual(executionEvents, []);
  assert.deepEqual(reminderEvents, []);

  const activityCalls = queryCalls.filter((call) => call.table === "task_activity_events");
  assert.equal(activityCalls.length, 3);
  for (const call of activityCalls) {
    assert.equal(call.columns.includes("created_at"), false);
    assert.equal(call.columns === "*", false);
    assert.deepEqual(call.order, { column: "occurred_at", ascending: true });
  }
  assert.deepEqual(activityCalls[0].filters, [
    { kind: "eq", column: "task_id", value: task.id },
  ]);
  assert.deepEqual(activityCalls[1].filters.map((filter) => [filter.kind, filter.column]), [
    ["in", "task_id"],
    ["in", "event_type"],
  ]);
  assert.deepEqual(activityCalls[2].filters, [
    { kind: "in", column: "task_id", value: [task.id] },
    { kind: "eq", column: "event_type", value: "reminder_sent" },
    { kind: "gte", column: "occurred_at", value: "2026-07-14T06:00:00.000Z" },
  ]);
});

test("loadSnapshot reuses one validated login identity before fallback profile requests", async () => {
  const activeSession = {
    access_token: "session-current",
    refresh_token: "refresh-current",
    expires_in: 3600,
    expires_at: 1_800_000_000,
    token_type: "bearer",
    user: { id: profile.id },
  } as Session;
  const { client, authCalls, tableCalls } = readClient({ session: activeSession });
  const authenticatedUser = mapProfileRow(profile, [department.id]);
  rememberValidatedSupabaseIdentity(client, activeSession, authenticatedUser);

  const snapshot = await createSupabaseDataAdapter(client).loadSnapshot();

  assert.equal(snapshot.currentUser.id, authenticatedUser.id);
  assert.deepEqual(authCalls, ["getSession"]);
  assert.equal(tableCalls.filter((table) => table === "profiles").length, 1);
  assert.equal(tableCalls.filter((table) => table === "profile_departments").length, 1);
});

test("loadSnapshot preserves the failing query operation", async () => {
  const { client } = readClient({
    tableErrors: {
      departments: {
        code: "42501",
        message: "permission denied",
        details: null,
        hint: null,
      },
    },
  });

  await assert.rejects(createSupabaseDataAdapter(client).loadSnapshot(), (error) => {
    assert.equal(error instanceof Error, true);
    assert.equal((error as { name?: string }).name, "SupabaseAdapterError");
    assert.equal((error as { operation?: string }).operation, "load-departments");
    assert.equal((error as { code?: string }).code, "42501");
    return true;
  });
});

test("HR alone requests its protected performance summary while loading", async () => {
  const { client, rpcCalls } = readClient();
  profile.role = "hr";
  try {
    await createSupabaseDataAdapter(client).loadSnapshot();
    assert.equal(rpcCalls.includes("get_hr_performance_summary"), true);
  } finally {
    profile.role = "admin";
  }
});

test("task status mapper supports databases before and after the enum rename", () => {
  assert.equal(mapDatabaseTaskStatus("paused"), "on_hold");
  assert.equal(mapDatabaseTaskStatus("on_hold"), "on_hold");
  assert.equal(mapTaskStatusToDatabase("on_hold", "paused"), "paused");
  assert.equal(mapTaskStatusToDatabase("on_hold", "on_hold"), "on_hold");
});

test("public branding exposes only the names needed before login", async () => {
  const { client } = readClient();
  const branding = await createSupabaseDataAdapter(client).getPublicBranding();
  assert.deepEqual(branding, { systemName: "مِرصد", companyName: "الشركة" });
});

test("goal and task deletion use audited RPCs with exact server-owned arguments", async () => {
  const { client, rpcCalls, rpcArgumentCalls } = readClient();
  const adapter = createSupabaseDataAdapter(client);
  await adapter.deletePendingGoal({
    goalId: goal.id,
    reasonCode: "duplicate",
  });
  await adapter.deletePendingTask({
    taskId: task.id,
    reasonCode: "other",
    reasonDetails: "  مهمة أُنشئت بالخطأ  ",
  });
  assert.deepEqual(rpcCalls, ["delete_pending_goal", "delete_pending_task"]);
  assert.deepEqual(rpcArgumentCalls[0], {
    name: "delete_pending_goal",
    args: {
      p_goal_id: goal.id,
      p_delete_reason_code: "duplicate",
      p_delete_reason: null,
    },
  });
  assert.deepEqual(rpcArgumentCalls[1], {
    name: "delete_pending_task",
    args: {
      p_task_id: task.id,
      p_delete_reason_code: "other",
      p_delete_reason: "مهمة أُنشئت بالخطأ",
    },
  });
  assert.equal("role" in (rpcArgumentCalls[1].args as object), false);
  assert.equal("department" in (rpcArgumentCalls[1].args as object), false);
  assert.equal("actor" in (rpcArgumentCalls[1].args as object), false);
  assert.equal("supportAccessActive" in (rpcArgumentCalls[1].args as object), false);
  for (const call of rpcArgumentCalls) {
    assert.equal("role" in (call.args as object), false);
    assert.equal("department" in (call.args as object), false);
    assert.equal("actor" in (call.args as object), false);
    assert.equal("supportAccessActive" in (call.args as object), false);
  }
});

test("pending goal deletion rejects invalid reasons before the database request", async () => {
  const { client, rpcCalls } = readClient();
  await assert.rejects(
    createSupabaseDataAdapter(client).deletePendingGoal({
      goalId: goal.id,
      reasonCode: "other",
      reasonDetails: "1234",
    }),
    SupabaseValidationError,
  );
  assert.deepEqual(rpcCalls, []);
});

test("pending goal deletion maps database classifications to safe Arabic copy", async () => {
  const cases = [
    ["42501", "يتطلب حذف الهدف جلسة دعم فعالة.", "يتطلب هذا الإجراء جلسة دعم فعالة."],
    ["42501", "permission denied", "ليس لديك صلاحية حذف هذا الهدف."],
    ["22023", "invalid reason", "يرجى تحديد سبب حذف صحيح."],
    ["23514", "لا يمكن حذف هدف له مهام مرتبطة محفوظة.", "لا يمكن حذف هدف مرتبط بمهام."],
    ["23514", "لا يمكن حذف هدف له أهداف فرعية محفوظة.", "لا يمكن حذف هدف يحتوي على أهداف فرعية."],
    ["23514", "يمكن حذف الأهداف غير المعتمدة فقط.", "لا يمكن حذف هذا الهدف في حالته الحالية."],
    ["P0002", "not found", "تعذر حذف الهدف. حاول مرة أخرى."],
  ] as const;

  for (const [code, databaseMessage, expectedMessage] of cases) {
    const { client } = readClient({
      rpcResponses: {
        delete_pending_goal: {
          data: null,
          error: postgrestError(code, databaseMessage),
        },
      },
    });
    await assert.rejects(
      createSupabaseDataAdapter(client).deletePendingGoal({
        goalId: goal.id,
        reasonCode: "duplicate",
      }),
      (error) => {
        assert.equal((error as Error).message, expectedMessage);
        assert.equal((error as { code?: string }).code, code);
        return true;
      },
    );
  }
});

test("pending task deletion rejects invalid reasons before the database request", async () => {
  const { client, rpcCalls } = readClient();
  await assert.rejects(
    createSupabaseDataAdapter(client).deletePendingTask({
      taskId: task.id,
      reasonCode: "other",
      reasonDetails: "1234",
    }),
    SupabaseValidationError,
  );
  assert.deepEqual(rpcCalls, []);
});

test("pending task deletion maps stable database classifications to safe Arabic copy", async () => {
  const cases = [
    ["42501", "يتطلب حذف المهمة جلسة دعم فعالة.", "يتطلب هذا الإجراء جلسة دعم فعالة."],
    ["42501", "permission denied", "ليس لديك صلاحية حذف هذه المهمة."],
    ["22023", "invalid reason", "يرجى تحديد سبب حذف صحيح."],
    ["23514", "لا يمكن حذف مهمة لها سجل تنفيذ.", "لا يمكن حذف مهمة بدأ تنفيذها."],
    ["23514", "لا يمكن حذف مهمة لها مهام تفصيلية محفوظة.", "لا يمكن حذف مهمة لديها مهام مرتبطة."],
    ["23514", "يمكن حذف المهام غير المعتمدة فقط.", "لا يمكن حذف هذه المهمة في حالتها الحالية."],
  ] as const;

  for (const [code, databaseMessage, expectedMessage] of cases) {
    const { client } = readClient({
      rpcResponses: {
        delete_pending_task: {
          data: null,
          error: postgrestError(code, databaseMessage),
        },
      },
    });
    await assert.rejects(
      createSupabaseDataAdapter(client).deletePendingTask({
        taskId: task.id,
        reasonCode: "duplicate",
      }),
      (error) => {
        assert.equal((error as Error).message, expectedMessage);
        assert.equal((error as { code?: string }).code, code);
        return true;
      },
    );
  }
});

test("normal task creation uses one atomic RPC and maps the server result", async () => {
  const serverCompletedAt = "2026-07-14T09:30:00.000Z";
  const createdRow: TaskRow = {
    ...task,
    id: "task-created",
    status: "completed",
    completed_at: serverCompletedAt,
  };
  const { client, rpcCalls, rpcArgumentCalls, tableCalls } = readClient({
    rpcResponses: {
      create_task_with_assignees: {
        data: {
          task: createdRow,
          assignee_ids: [profile.id, "user-2"],
        },
        error: null,
      },
    },
  });

  const created = await createSupabaseDataAdapter(client).createTask({
    title: "  مهمة ذرية  ",
    notes: "  تفاصيل المهمة  ",
    departmentId: department.id,
    parentTaskId: null,
    goalId: goal.id,
    plannedDate: "2026-07-14",
    dueDate: "2026-07-15",
    priority: "high",
    status: "completed",
    completedAt: "2000-01-01T00:00:00.000Z",
    executionMode: "employee",
    assigneeIds: [profile.id, "user-2", profile.id],
    timerEnabled: true,
    estimatedMinutes: 90,
    requestingDepartmentId: "client-requesting-department",
    executingDepartmentId: "client-executing-department",
    responsibleSupervisorId: "client-supervisor",
  });

  assert.deepEqual(rpcCalls, ["create_task_with_assignees"]);
  assert.deepEqual(tableCalls, []);
  assert.deepEqual(rpcArgumentCalls[0], {
    name: "create_task_with_assignees",
    args: {
      p_title: "مهمة ذرية",
      p_notes: "تفاصيل المهمة",
      p_department_id: department.id,
      p_parent_task_id: null,
      p_goal_id: goal.id,
      p_planned_date: "2026-07-14",
      p_due_date: "2026-07-15",
      p_priority: "high",
      p_status: "completed",
      p_execution_mode: "employee",
      p_assignee_ids: [profile.id, "user-2", profile.id],
      p_timer_enabled: true,
      p_estimated_minutes: 90,
    },
  });
  assert.equal(created.id, createdRow.id);
  assert.equal(created.completedAt, serverCompletedAt);
  assert.deepEqual(created.assigneeIds, [profile.id, "user-2"]);
});

test("atomic task creation sends supported lifecycle statuses unchanged", async () => {
  const statuses = [
    "not_started",
    "in_progress",
    "completed",
    "on_hold",
    "cancelled",
  ] as const;

  for (const status of statuses) {
    const { client, rpcArgumentCalls } = readClient({
      rpcResponses: {
        create_task_with_assignees: {
          data: {
            task: {
              ...task,
              id: `task-${status}`,
              status,
              completed_at: status === "completed" ? now : null,
            },
            assignee_ids: [profile.id],
          },
          error: null,
        },
      },
    });

    await createSupabaseDataAdapter(client).createTask({
      title: "مهمة صالحة",
      plannedDate: "2026-07-14",
      dueDate: "2026-07-15",
      departmentId: department.id,
      assigneeIds: [profile.id],
      priority: "medium",
      status,
    });

    assert.equal(
      (rpcArgumentCalls[0]?.args as { p_status?: string }).p_status,
      status,
    );
    assert.equal(
      Object.hasOwn(rpcArgumentCalls[0]?.args as object, "p_completed_at"),
      false,
    );
  }
});

test("invalid atomic RPC result fails safely without a legacy fallback", async () => {
  const { client, rpcCalls, tableCalls } = readClient({
    rpcResponses: {
      create_task_with_assignees: {
        data: { task: { id: "partial-task" }, assignee_ids: [] },
        error: null,
      },
    },
  });

  await assert.rejects(
    createSupabaseDataAdapter(client).createTask({
      title: "مهمة صالحة",
      plannedDate: "2026-07-14",
      dueDate: "2026-07-15",
      departmentId: department.id,
      assigneeIds: [profile.id],
      priority: "medium",
    }),
    (error) => {
      assert.equal(error instanceof Error, true);
      assert.equal((error as { operation?: string }).operation, "create-task");
      assert.match((error as Error).message, /بيانات المهمة المتوقعة/);
      return true;
    },
  );

  assert.deepEqual(rpcCalls, ["create_task_with_assignees"]);
  assert.deepEqual(tableCalls, []);
});

test("atomic RPC failure is mapped without a compensation request", async () => {
  const { client, rpcCalls, tableCalls } = readClient({
    rpcResponses: {
      create_task_with_assignees: {
        data: null,
        error: {
          code: "42501",
          message: "permission denied",
          details: "",
          hint: "",
          name: "PostgrestError",
          toJSON: () => ({
            code: "42501",
            message: "permission denied",
            details: "",
            hint: "",
            name: "PostgrestError",
          }),
        },
      },
    },
  });

  await assert.rejects(
    createSupabaseDataAdapter(client).createTask({
      title: "مهمة غير مصرح بها",
      plannedDate: "2026-07-14",
      dueDate: "2026-07-15",
      departmentId: department.id,
      assigneeIds: [profile.id],
      priority: "medium",
    }),
    (error) => {
      assert.equal((error as { operation?: string }).operation, "create-task");
      assert.equal((error as { code?: string }).code, "42501");
      assert.equal((error as Error).message, "ليس لديك صلاحية لتنفيذ هذه العملية.");
      return true;
    },
  );

  assert.deepEqual(rpcCalls, ["create_task_with_assignees"]);
  assert.equal(rpcCalls.includes("soft_delete_task"), false);
  assert.deepEqual(tableCalls, []);
});

test("first task view is recorded through the permission-checked RPC", async () => {
  const { client, rpcCalls } = readClient();
  const event = await createSupabaseDataAdapter(client).recordTaskFirstView(task.id);
  assert.equal(event.eventType, "first_viewed");
  assert.deepEqual(rpcCalls, ["record_task_first_view"]);
});

test("invalid calendar dates fail before any database request", async () => {
  const adapter = createSupabaseDataAdapter({} as MirsadSupabaseClient);
  await assert.rejects(
    adapter.createTask({
      title: "مهمة صالحة",
      plannedDate: "2026-02-31",
      dueDate: "2026-03-01",
      departmentId: department.id,
      assigneeIds: [profile.id],
      priority: "medium",
    }),
    SupabaseValidationError,
  );
});

test("non-admin snapshot refresh does not invoke admin-only mutation RPCs", async () => {
  const { client, rpcCalls } = readClient();
  profile.role = "management";
  try {
    const result = await createSupabaseDataAdapter(client).refreshDerivedStatuses();
    assert.deepEqual(result, { goals: 0, tasks: 0 });
    assert.deepEqual(rpcCalls, []);
  } finally {
    profile.role = "admin";
  }
});

function managementPagingFixture() {
  // Both collections have timestamp ties. A single task's assignments span
  // several server-limited pages, independently of the task page boundaries.
  const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const tasks = Array.from({ length: 1103 }, (_, i) => ({
    ...task, id: id(i), created_at: i % 2 ? now : "2026-07-14T08:00:00.000001Z",
  }));
  const assignments = Array.from({ length: 1483 }, (_, i) => ({
    ...assignee, id: id(i), task_id: tasks[i < 381 ? 0 : i - 380].id, profile_id: id(i),
  }));
  const compare = (a: TaskRow | TaskAssigneeRow, b: TaskRow | TaskAssigneeRow) =>
    a.created_at === b.created_at ? a.id.localeCompare(b.id) :
      a.created_at === now ? -1 : 1;
  const tables = {
    tasks: tasks.sort(compare), task_assignees: assignments.sort(compare), goals: [goal],
    profiles: [profile], profile_departments: [profileDepartment], departments: [department],
    system_settings: [settings], goal_approvers: [],
  };
  const cap = 137;
  const controls = {
    withCount: true, countDelta: 0, sessionId: "one", revision: 0, currentScope: true,
    onPage: null as ((table: string, offset: number) => void) | null,
  };
  const token = () => `fixture.${btoa(JSON.stringify({ session_id: controls.sessionId, iat: controls.revision }))}.fixture`;
  const headersUsed = new Set<string | null>();
  const pages: Array<{ table: string; offset: number }> = [];
  let inFlight = 0;
  let peak = 0;
  const client = new PostgrestClient("https://fixture.invalid/rest/v1", {
    fetch: async (input, init) => {
      const url = new URL(String(input));
      const table = url.pathname.split("/").at(-1) as keyof typeof tables;
      const headers = new Headers(init?.headers);
      headersUsed.add(headers.get("Authorization"));
      if (table !== "tasks" && table !== "task_assignees") {
        if (url.pathname.endsWith("/app_current_date")) return Response.json("2026-07-14");
        return Response.json(tables[table]);
      }
      inFlight++;
      peak = Math.max(peak, inFlight);
      try {
        await new Promise(resolve => setTimeout(resolve, 1));
        assert.equal(url.searchParams.get("order"), "created_at.asc,id.asc");
        const filter = url.searchParams.get("or");
        let offset = 0;
        if (filter) {
          const key = tables[table].findIndex(row => filter ===
            `(created_at.gt.${row.created_at},and(created_at.eq.${row.created_at},id.gt.${row.id}))`);
          assert.notEqual(key, -1);
          offset = key + 1;
        }
        pages.push({ table, offset });
        controls.onPage?.(table, offset);
        const limit = Math.min(Number(url.searchParams.get("limit")), cap);
        const page = tables[table].slice(offset, offset + limit);
        const counted = headers.get("Prefer")?.includes("count=exact");
        assert.equal(Boolean(counted), !offset);
        const responseHeaders = controls.withCount && counted
          ? { "Content-Range": `${offset}-${offset + page.length - 1}/${tables[table].length + controls.countDelta}` } : undefined;
        return Response.json(page, { headers: responseHeaders });
      } finally {
        inFlight--;
      }
    },
  });
  const authenticated = Object.assign(client, { auth: { getSession: async () => ({
    data: { session: { user: { id: profile.id }, access_token: token() } }, error: null,
  }) } });
  const adapter = createSupabaseDataAdapter(authenticated as unknown as MirsadSupabaseClient);
  const user = mapProfileRow({ ...profile, role: "management" });
  return {
    controls, tasks, assignments, pages, headersUsed, token, peak: () => peak,
    read: () => adapter.loadDashboardCore("management", { currentUser: user, isCurrent: () => controls.currentScope }),
  };
}

test("Management Core returns every task and assignment across timestamp ties and a smaller server cap", async () => {
  for (const withCount of [true, false]) {
    const f = managementPagingFixture();
    f.controls.withCount = withCount;
    const initial = f.token();
    f.controls.onPage = () => { f.controls.revision++; };
    const core = await f.read();
    assert.deepEqual(core.tasks.map(t => t.id), f.tasks.map(t => t.id));
    for (const t of core.tasks) {
      assert.deepEqual(t.assigneeIds, f.assignments.filter(row => row.task_id === t.id).map(row => row.profile_id));
    }
    assert.equal(f.peak(), 2);
    assert.deepEqual([...f.headersUsed], [`Bearer ${initial}`]);
    for (const [name, total] of [["tasks", 1103], ["task_assignees", 1483]] as const) {
      assert.equal(f.pages.filter(page => page.table === name).length, Math.ceil(total / 137) + Number(!withCount));
    }
  }
});

test("Management Core rejects a failed continuation and starts the retry from the beginning", async () => {
  const f = managementPagingFixture();
  f.controls.onPage = (table, offset) => {
    if (table === "task_assignees" && offset === 137) throw Error("fixture transport failure");
  };
  await assert.rejects(f.read());
  f.controls.onPage = null;
  const core = await f.read();
  assert.equal(core.tasks.length, 1103);
  assert.equal(core.tasks.reduce((n, t) => n + t.assigneeIds.length, 0), 1483);
  assert.equal(f.pages.filter(p => p.table === "task_assignees" && !p.offset).length, 2);
});

test("Management Core rejects a session replacement or a revoked visit scope between pages", async () => {
  for (const change of ["session", "scope"]) {
    const f = managementPagingFixture();
    f.controls.onPage = () => {
      if (change === "session") f.controls.sessionId = "two";
      else f.controls.currentScope = false;
    };
    await assert.rejects(f.read(), SupabaseValidationError);
    assert.ok(f.pages.every(p => !p.offset));
  }
});

test("Management Core rejects an empty continuation before the server's exact total", async () => {
  const f = managementPagingFixture();
  f.controls.countDelta = 1;
  await assert.rejects(f.read(), /تغيّرت نتائج لوحة الإدارة/);
});

test("Management Core rechecks the owner after both scans even if the final page completes", async () => {
  const f = managementPagingFixture();
  f.controls.onPage = (table, offset) => {
    if (table === "task_assignees" && offset + 137 >= f.assignments.length) {
      f.controls.currentScope = false;
    }
  };
  await assert.rejects(f.read(), SupabaseValidationError);
  assert.equal(f.pages.filter(p => p.table === "task_assignees").length, Math.ceil(1483 / 137));
});

test("Supervisor Core exhausts capped pages, including shared and personally assigned external tasks", async () => {
  const currentUser = mapProfileRow({ ...profile, role: "department_supervisor", department_id: department.id });
  const session = { access_token: "fixture", user: { id: currentUser.id } } as Session;
  const additionalTasks = Array.from({ length: 1581 }, (_, i) => {
    const external = i % 3 === 0;
    return { ...task, id: `extra-${String(i).padStart(4, "0")}`,
      department_id: external ? "other" : department.id,
      requesting_department_id: external ? "other" : department.id };
  });
  const additionalAssignees = additionalTasks.map((row, i) => ({
    ...assignee, id: `personal-${String(i).padStart(4, "0")}`, task_id: row.id,
  }));
  for (let i = 0; i < 1005; i++) {
    additionalAssignees.push({ ...assignee, id: `co-${String(i).padStart(4, "0")}`, profile_id: `co-worker-${i}` });
  }
  const options = { session, pageCap: 43, additionalTasks, additionalAssignees };
  const { client, queryCalls } = readClient(options);
  const core = await createSupabaseDataAdapter(client).loadDashboardCore("department_supervisor", { currentUser });
  assert.deepEqual(new Set(core.tasks.map(t => t.id)), new Set([task.id, ...additionalTasks.map(t => t.id)]));
  const pairs = core.tasks.flatMap(t => t.assigneeIds.map(id => [t.id, id]));
  assert.deepEqual(pairs.sort(), [assignee, ...additionalAssignees].map(row => [row.task_id, row.profile_id]).sort());
  for (const call of queryCalls.filter(c => ["tasks", "task_assignees"].includes(c.table))) {
    for (const filter of call.filters.filter(f => f.kind === "in")) {
      assert.ok((filter.value as string[]).length <= 128);
    }
  }
  assert.ok(core.tasks.filter(t => t.departmentId === department.id).length > 1000);
  assert.ok(core.tasks.find(t => t.id === task.id)!.assigneeIds.length > 1000);
  for (const failure of [
    { failAssignmentContinuation: true },
    { sessionAtEnd: { ...session, access_token: "different-login" } },
    { session: { ...session, user: { ...session.user, id: "other-supervisor" } } },
  ]) {
    const failing = readClient({ ...options, ...failure });
    await assert.rejects(createSupabaseDataAdapter(failing.client).loadDashboardCore("department_supervisor", { currentUser }));
  }
});


test("Supervisor pagination continues without a count and fails on an incomplete or repeating page", async () => {
  const { supervisorPages, supervisorSessionKey } = await import("../src/data/supabase/supervisor-dashboard-work");
  async function consume(pages: Array<{ ids: string[]; count: number | null }>) {
    return supervisorPages<{ id: string }>("fixture", () => {
      const page = pages.shift();
      if (!page) throw Error("Unexpected continuation");
      const result = Promise.resolve({ data: page.ids.map(id => ({ id })), count: page.count, error: null });
      const query = Object.assign(result, { gt: () => query });
      return query;
    }, (_, result) => result.data!);
  }
  const sessionToken = (session: string, renewal: number) =>
    `fixture.${Buffer.from(JSON.stringify({ session_id: session, renewal })).toString("base64url")}.fixture`;
  assert.equal(supervisorSessionKey(sessionToken("same", 0)), supervisorSessionKey(sessionToken("same", 1)));
  assert.notEqual(supervisorSessionKey(sessionToken("first", 0)), supervisorSessionKey(sessionToken("second", 0)));
  assert.deepEqual(await consume([{ ids: ["a"], count: null }, { ids: ["b"], count: null }, { ids: [], count: null }]),
    [{ id: "a" }, { id: "b" }]);
  await assert.rejects(consume([{ ids: ["a"], count: 2 }, { ids: [], count: null }]));
  await assert.rejects(consume([{ ids: ["a"], count: 2 }, { ids: ["a"], count: null }]));
});
