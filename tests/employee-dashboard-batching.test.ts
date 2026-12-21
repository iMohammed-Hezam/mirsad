import assert from "node:assert/strict";
import { test, mock } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { createClient, type Session } from "@supabase/supabase-js";
import type { Database } from "../src/data/supabase/database";
import type { SupabaseDashboardCoreDependencies } from "../src/data/supabase/dashboard-core";
import { boundedIdBatches, fitsReadUrl } from "../src/data/supabase/bounded-reads";
import { loadEmployeeWork } from "../src/data/supabase/employee-dashboard-work";
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const uid = id(6000), department = id(8000);
const at = "2026-12-21T00:00:00Z";
test("encoded URL uses the whole endpoint and reserves the continuation, including duplicate id parameters", () => {
  const urlFor = (ids: string[], padding = "") => {
    const url = new URL(`https://example.invalid/${padding}مهام/tasks`);
    url.searchParams.set("id", `in.(${ids.join(",")})`);
    url.searchParams.append("id", `gt.${id(2)}`);
    return url;
  };
  const ids = [id(1), id(2)];
  const padding = "a".repeat(4000 - Buffer.byteLength(urlFor(ids).href));
  assert.equal(Buffer.byteLength(urlFor(ids, padding).href), 4000);
  assert.deepEqual(boundedIdBatches(ids, values => urlFor(values, padding)), [ids]);
  assert.deepEqual(boundedIdBatches(ids, values => urlFor(values, padding + "x")), [[ids[0]], [ids[1]]]);
  assert.throws(() => boundedIdBatches(ids, values => urlFor(values, "a".repeat(4000))));
  assert.deepEqual(boundedIdBatches(Array.from({ length: 97 }, (_, i) => id(i)), urlFor).map(b => b.length), [96, 1]);
});
test("Employee Core exhausts capped batches under one load limit, rejects failed pages and stale sessions", async () => {
  const tasks = Array.from({ length: 2051 }, (_, i) => ({ id: id(i + 1), created_at: at,
    department_id: department, requesting_department_id: department, executing_department_id: department,
    created_by: i % 7 === 0 ? uid : id(6001 + i % 141) }));
  const assignments = tasks.slice(1).map((t, i) => ({ id: id(10000 + i), task_id: t.id, profile_id: uid, created_at: at }));
  const timers = tasks.slice(100, 250).map((t, i) => ({ id: id(16000 + i), task_id: t.id, profile_id: uid, created_at: at }));
  const profiles = [...new Set(tasks.map(row => row.created_by))].map((userId, i) => ({ id: userId, full_name: ["Å", "أ", "Alice", "É"][i % 4] }));
  // The transport owns the database order. Use one that a client-side Arabic
  // sort cannot reproduce, including ties spanning the batch boundary.
  const orderNames = new Intl.Collator("sv");
  profiles.sort((a, b) => orderNames.compare(a.full_name, b.full_name) || a.id.localeCompare(b.id));
  const data: Record<string, Record<string, string>[]> = { tasks, task_assignees: assignments,
    task_time_entries: timers, task_time_pauses: [], departments: [{ id: department }], profiles };
  let active = 0, peak = 0, fail = false, replace = false, valid = true;
  const client = createClient<Database>("http://localhost:54321", "local-test", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async (input, init) => {
        const u = new URL(String(input));
        assert.ok(fitsReadUrl(u));
        peak = Math.max(peak, ++active);
        try {
          await delay(0);
          const table = u.pathname.split("/").at(-1)!;
          if (table === "app_current_date")
            return Response.json("2026-12-21");
          if (table === "system_settings")
            return Response.json({});
          assert.equal(new Headers(init?.headers).get("Authorization"), "Bearer original");
          let rows = data[table];
          for (const [key, value] of u.searchParams) {
            if (value.startsWith("eq."))
              rows = rows.filter(r => r[key] === value.slice(3));
            if (value.startsWith("in.(")) {
              const ids = new Set(value.slice(4, -1).split(","));
              assert.ok(ids.size <= 96);
              rows = rows.filter(r => ids.has(r[key]));
            }
            if (value.startsWith("gt.")) {
              if (table === "tasks" && fail)
                return Response.json({ code: "42501", message: "fixture" }, { status: 403 });
              if (table === "tasks" && replace)
                valid = false;
              rows = rows.filter(r => r[key] > value.slice(3));
            }
          }
          const offset = Number(u.searchParams.get("offset") ?? 0);
          return Response.json(rows.slice(offset, offset + 37), { headers: { "Content-Range": `0-36/${rows.length}` } });
        }
        finally {
          active--;
        }
      } },
  });
  mock.method(client.auth, "getSession", async () => ({ data: { session: { access_token: valid ? "original" : "replacement",
        user: { id: valid ? uid : id(7000) } } as Session }, error: null }));
  const deps: SupabaseDashboardCoreDependencies = {
    client, role: "employee", context: { currentUser: { id: uid, role: "employee", isActive: true,
        departmentId: department, departmentIds: [department] } as SupabaseDashboardCoreDependencies["context"]["currentUser"] },
    requireData: (op, result) => { if (result.error || result.data === null)
      throw Error(op); return result.data; },
    createRoleMismatchError: () => Error("session changed"),
    membershipData: () => [], dateAtLocalNoon: () => new Date(at), mapSupportAccessSession: () => { throw Error("unused"); },
  };
  fail = true;
  await assert.rejects(loadEmployeeWork(deps), /load-dashboard-core-tasks/);
  await delay(5);
  fail = false;
  const work = await loadEmployeeWork(deps);
  assert.deepEqual(work.taskRows, tasks);
  assert.deepEqual(work.assigneeRows, assignments);
  assert.deepEqual(work.timeEntryRows, timers);
  assert.deepEqual(work.profileRows, profiles);
  assert.equal(peak, 2);
  replace = true;
  await assert.rejects(loadEmployeeWork(deps), /session changed/);
});
