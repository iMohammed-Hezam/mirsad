import assert from "node:assert/strict";
import test from "node:test";
import { createClient, type Session } from "@supabase/supabase-js";
import { getDashboardContentGate, type DashboardCoreState } from "../src/data/providers/dashboard-core-state";
import type { Database } from "../src/data/supabase/database";
import { readSupervisorTaskListDirectory, taskListDirectoryAccessMatches } from "../src/data/supabase/supervisor-task-list-directory";
import { createSupabaseTaskReadRepository } from "../src/data/tasks/supabase";
import type { SystemSettings, User } from "../src/types";

const actor = { id: "actor", role: "department_supervisor", isActive: true, departmentId: "primary",
  departmentIds: ["primary", "additional"], fullName: "actor" } as User;
const login = { user: { id: actor.id }, access_token: "synthetic" } as Session;
const id = (i: number) => String(i).padStart(6, "0");

function fixture() {
  const calls: string[] = [];
  const tasks = Array.from({ length: 1042 }, (_, i) => ({
    id: id(i), department_id: i === 0 || i === 1 ? "external" : i === 2 ? "additional" : "primary",
    requesting_department_id: "external", created_by: "creator-" + i,
  }));
  const tables: Record<string, { id: string }[]> = {
    tasks, task_assignees: [...tasks.map((t, i) => ({ id: id(i), profile_id: i === 1 ? "actor" : "p" + i, task_id: t.id })),
      ...tasks.slice(-42).map((t, i) => ({ id: id(1042+i), profile_id: "co-" + i, task_id: t.id }))],
    profiles: [{ id: actor.id }], departments: [], profile_departments: [], goal_approvers: [],
  };
  let failContinuation = false;
  const client = createClient<Database>("http://127.0.0.1:1", "test", {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: async (url, init) => {
      const u = new URL(String(url)), table = u.pathname.split("/").at(-1)!;
      calls.push(table);
      assert.equal(new Headers(init?.headers).get("authorization"), "Bearer synthetic");
      if (table === "system_settings") return Response.json({ locale: "ar", week_starts_on: 6 });
      assert.ok(table in tables);
      assert.equal(u.searchParams.get("order"), "id.asc");
      if (table === "tasks") assert.equal(u.searchParams.get("deleted_at"), "is.null");
      const after = u.searchParams.get("id")?.slice(3);
      if (table === "task_assignees" && after && failContinuation) return Response.json({ message: "denied" }, { status: 403 });
      const rows = tables[table].filter(row => !after || row.id > after);
      return Response.json(rows.slice(0, 250), { headers: { "content-range": "*/" + rows.length } });
    } },
  });
  return { calls, read: (user = actor) => readSupervisorTaskListDirectory(client, user, login, new AbortController().signal),
    fail: (value: boolean) => { failContinuation = value; } };
}

test("supervisor task filters cover later assignment pages, additional departments and personal external tasks", async () => {
  const { read, calls } = fixture();
  const directory = await read();
  assert.equal(directory.scopedIds.size, 1041);
  assert.ok(directory.related.has("co-41") && directory.related.has("p2") && directory.related.has("creator-1"));
  assert.ok(!directory.related.has("creator-0") && !directory.related.has("p0"));
  assert.deepEqual([...directory.assignedDepartments], ["external"]);
  assert.ok(!directory.primaryTasks.has(id(2)) && directory.primaryTasks.has(id(3)));
  assert.equal(calls.filter(t => t === "task_assignees").length, 5);
  assert.equal(calls.filter(t => t === "tasks").length, 5);
});

test("task-list directory rejects partial pages and can retry from the beginning", async () => {
  const f = fixture();
  f.fail(true);
  await assert.rejects(f.read(), /قائمة المهام/);
  f.fail(false);
  assert.equal((await f.read()).scopedIds.size, 1041);
});

test("a mismatched identity, role, support or unverified primary membership cannot start directory reads", async () => {
  const f = fixture();
  for (const change of [{ id: "next" }, { role: "management" as const }, { isActive: false },
    { supportAccessActive: true }, { departmentIds: ["additional"] }]) {
    await assert.rejects(f.read({ ...actor, ...change }));
  }
  assert.deepEqual(f.calls, []);
});

test("only the verified supervisor's exact task list can start without Dashboard Core", () => {
  const core: DashboardCoreState = { enabled: true, status: "pending", error: null, userId: actor.id,
    role: actor.role, retry() {}, supervisorList: { key: "visit", ready: false, check: async () => {}, retry() {} } };
  const gate = (user: User, pathname: string, state = core) => getDashboardContentGate({ currentUser: user, pathname,
    dashboardCore: state, fullSnapshotReady: false, fullSnapshotError: null });
  assert.equal(gate(actor, "/tasks").status, "ready");
  assert.equal(gate(actor, "/tasks", { ...core, supervisorList: { ...core.supervisorList!, key: null } }).status, "error");
  for (const path of ["/tasks/abc", "/tasks/new", "/department", "/my-tasks"]) assert.notEqual(gate(actor, path).source, "supervisor-list");
  for (const role of ["management", "employee", "super_admin"] as const) assert.notEqual(gate({ ...actor, role }, "/tasks").source, "supervisor-list");
});

test("a single task can have more assignees than the effective server page size", async () => {
  const assignments = Array.from({ length: 1042 }, (_, i) => ({ id: id(i), task_id: "task", profile_id: "person-" + i }));
  let denyLaterPage = false;
  const client = createClient<Database>("http://127.0.0.1:1", "test", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async url => {
      const u = new URL(String(url));
      if (u.pathname.endsWith("/tasks")) return Response.json([{ id: "task", title: "fixture",
        status: "in_progress", goal_id: null, planned_date: "2026-12-01", due_date: "2026-12-02" }]);
      assert.ok(u.pathname.endsWith("/task_assignees"));
      assert.equal(u.searchParams.get("task_id"), "in.(task)");
      const cursor = u.searchParams.get("id")?.slice(3);
      if (cursor && denyLaterPage) return Response.json({ message: "revoked" }, { status: 403 });
      const rows = assignments.filter(a => !cursor || a.id > cursor);
      return Response.json(rows.slice(0, 320), { headers: { "content-range": "*/" + rows.length } });
    } },
  });
  const repo = createSupabaseTaskReadRepository(client, { paginateListAssignees: true });
  denyLaterPage = true;
  await assert.rejects(repo.listTasks({}));
  denyLaterPage = false;
  assert.deepEqual((await repo.listTasks({})).items[0].assigneeIds, assignments.map(a => a.profile_id));
});

test("directory publication detects visibility-setting or goal-approval revocation under a valid session", async () => {
  const settings = { supervisorAssigneeVisibility: "all_active_users", goalApprovalEnabled: true,
    goalApproverMode: "specific_users", goalApproverIds: [actor.id] } as SystemSettings;
  let roster = "all_active_users";
  let selected = true;
  const client = createClient<Database>("http://127.0.0.1:1", "test", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async url => {
      const u = new URL(String(url));
      if (u.pathname.endsWith("/system_settings")) return Response.json({
        supervisor_assignee_visibility: roster, goal_approval_enabled: true, goal_approver_mode: "specific_users",
      });
      assert.equal(u.searchParams.get("profile_id"), "eq.actor");
      return Response.json(selected ? [{ profile_id: actor.id }] : []);
    } },
  });
  const check = () => taskListDirectoryAccessMatches(client, login, settings, new AbortController().signal);
  assert.ok(await check());
  roster = "department_only";
  assert.equal(await check(), false);
  roster = "all_active_users";
  selected = false;
  assert.equal(await check(), false);
});
