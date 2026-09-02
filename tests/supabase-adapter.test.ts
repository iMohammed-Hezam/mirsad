import assert from "node:assert/strict";
import test from "node:test";
import type { Session } from "@supabase/supabase-js";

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

function readClient(options: {
  tableErrors?: Partial<
    Record<
      string,
      { code: string; message: string; details: string | null; hint: string | null }
    >
  >;
  session?: Session | null;
} = {}) {
  const tables = {
    departments: [department],
    profiles: [profile],
    profile_departments: [profileDepartment],
    goals: [goal],
    tasks: [task],
    task_assignees: [assignee],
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
  const tableCalls: string[] = [];
  const queryCalls: Array<{
    table: string;
    columns: string;
    filters: Array<{ kind: "eq" | "in" | "gte"; column: string; value: unknown }>;
    order: { column: string; ascending: boolean } | null;
  }> = [];
  const authCalls: string[] = [];
  const client = {
    auth: {
      getSession: async () => {
        authCalls.push("getSession");
        return { data: { session: options.session ?? null }, error: null };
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
          kind: "eq" | "in" | "gte";
          column: string;
          value: unknown;
        }>,
        order: null as { column: string; ascending: boolean } | null,
      };
      queryCalls.push(call);
      const matches = (row: unknown) => call.filters.every((filter) => {
        const rowValue = (row as Record<string, unknown>)[filter.column];
        if (filter.kind === "eq") return rowValue === filter.value;
        if (filter.kind === "in") return (filter.value as unknown[]).includes(rowValue);
        return String(rowValue) >= String(filter.value);
      });
      const query = {
        select: (columns = "*") => {
          call.columns = columns;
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
        gte: (column: string, value: unknown) => {
          call.filters.push({ kind: "gte", column, value });
          return query;
        },
        order: (column: string, options?: { ascending?: boolean }) => {
          call.order = { column, ascending: options?.ascending ?? true };
          return query;
        },
        limit: () => query,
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
          return Promise.resolve({ data: rows, error: null }).then(resolve, reject);
        },
      };
      return query;
    },
    rpc(name: string) {
      rpcCalls.push(name);
      const data =
        name === "app_current_date"
          ? "2026-07-14"
          : name === "get_public_branding"
            ? [{ system_name: "مِرصد", company_name: "الشركة" }]
            : name === "get_hr_performance_summary"
              ? []
              : name === "record_task_first_view"
              ? [{ ...activityEvent, event_type: "first_viewed" }]
            : name === "soft_delete_goal" || name === "soft_delete_task"
              ? true
            : 0;
      return Promise.resolve({ data, error: null });
    },
  };
  return {
    client: client as unknown as MirsadSupabaseClient,
    authCalls,
    rpcCalls,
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
    "notifications",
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

test("P3A dashboard core is limited to lightweight roles and verified role context", async () => {
  assert.equal(isDashboardCoreRole("admin"), true);
  assert.equal(isDashboardCoreRole("hr"), true);
  assert.equal(isDashboardCoreRole("super_admin"), true);
  assert.equal(isDashboardCoreRole("management"), false);
  assert.equal(isDashboardCoreRole("department_supervisor"), false);
  assert.equal(isDashboardCoreRole("employee"), false);

  const { client } = readClient();
  const currentUser = mapProfileRow({ ...profile, role: "hr" }, [department.id]);
  await assert.rejects(
    createSupabaseDataAdapter(client).loadDashboardCore("admin", { currentUser }),
    /هوية المستخدم لا تطابق دور لوحة البداية/,
  );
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

test("soft delete uses permission-checked RPCs for goals and tasks", async () => {
  const { client, rpcCalls } = readClient();
  const adapter = createSupabaseDataAdapter(client);
  await adapter.deleteGoal(goal.id);
  await adapter.deleteTask(task.id);
  assert.deepEqual(rpcCalls, ["soft_delete_goal", "soft_delete_task"]);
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
