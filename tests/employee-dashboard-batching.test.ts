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
  const finalTask = tasks.at(-1)!;
  const pauses = Array.from({ length: 1003 }, (_, i) => ({
    id: id(17000 + i), task_id: finalTask.id, profile_id: uid, created_at: at,
    started_at: at, ended_at: i === 1002 ? "" : at, duration_seconds: String(i),
  }));
  const profiles = [...new Set(tasks.map(row => row.created_by))].map((userId, i) => ({ id: userId, full_name: ["Å", "أ", "Alice", "É"][i % 4] }));
  // The transport owns the database order. Use one that a client-side Arabic
  // sort cannot reproduce, including ties spanning the batch boundary.
  const orderNames = new Intl.Collator("sv");
  profiles.sort((a, b) => orderNames.compare(a.full_name, b.full_name) || a.id.localeCompare(b.id));
  const data: Record<string, Record<string, string>[]> = { tasks, task_assignees: assignments,
    task_time_entries: timers, task_time_pauses: [], departments: [{ id: department }], profiles };
  type ProbeMode = "normal" | "404" | "forbidden" | "bodyless" | "timeout" | "replace";
  let mode: ProbeMode = "normal";
  const probeDeadlines: AbortController[] = [];
  const timeoutReason = new DOMException("Probe deadline expired", "TimeoutError");
  const timedOutProbes: string[] = [];
  let failHistoryPage = false, missingHistoryCount = false, changedTaskScope = false;
  let changeDuringHistory: "account" | "session" | "scope" | undefined;
  const scopedPages: string[] = [];
  const probes: string[] = [], pages: string[] = [];
  let mismatchedLink = false, missingCount = false;
  let active = 0, peak = 0, fail = false, replace = false, valid = true;
  let sameUser = false, invalidateScope = false, currentScope = true;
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
          if (table === "tasks") {
            assert.equal(u.searchParams.get("select"), "*,mine:task_assignees()");
            assert.equal(u.searchParams.get("mine.profile_id"), "eq." + uid);
            assert.equal(u.searchParams.get("or"), "(created_by.eq." + uid + ",mine.not.is.null)");
            const mine = new Set(data.task_assignees.filter(link => link.profile_id === uid).map(link => link.task_id));
            rows = rows.filter(row => row.created_by === uid || mine.has(row.id));
            if (missingCount) return Response.json([]);
          }
          const scopedHistory = u.searchParams.get("select") === "*,eligible:tasks!inner(mine:task_assignees())";
          if (scopedHistory) {
            assert.equal(u.searchParams.get("eligible.mine.profile_id"), "eq." + uid);
            assert.equal(u.searchParams.get("eligible.or"), "(created_by.eq." + uid + ",mine.not.is.null)");
            assert.equal(u.searchParams.has("task_id"), false);
            const mine = new Set(data.task_assignees.filter(link => link.profile_id === uid).map(link => link.task_id));
            const eligible = new Set(data.tasks.filter(t => t.created_by === uid || mine.has(t.id)).map(t => t.id));
            rows = rows.filter(row => eligible.has(row.task_id));
            if (changedTaskScope && table === "task_time_entries") {
              // A new assignment became visible after the task pages were read.
              rows = [{ ...timers[0], task_id: id(9000) }];
            }
            if (missingHistoryCount) return Response.json([], { status: 404 });
            if (changeDuringHistory && u.searchParams.has("id")) {
              if (changeDuringHistory === "scope") currentScope = false;
              else valid = false;
            }
            scopedPages.push(table);
          }
          if (table === "task_assignees" && mismatchedLink) {
            rows = rows.map(row => row.task_id === tasks[1].id ? { ...row, task_id: id(9999) } : row);
          }
          for (const [key, value] of u.searchParams) {
            if (key === "mine.profile_id" || key === "eligible.mine.profile_id") continue;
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
              if (table === "tasks" && invalidateScope) currentScope = false;
              if (table === "tasks" && replace)
                valid = false;
              rows = rows.filter(r => r[key] > value.slice(3));
            }
          }
          if (table.startsWith("task_time_")) {
            assert.equal(u.searchParams.get("profile_id"), "eq." + uid);
            if (u.searchParams.get("select") === "id") {
              probes.push(table);
              assert.equal(u.searchParams.get("limit"), "1");
              assert.equal(u.searchParams.has("task_id"), false);
              assert.match(new Headers(init?.headers).get("Accept") ?? "", /text\/csv/);
              if (mode === "replace") valid = false;
              if (mode === "404") return Response.json([], { status: 404 });
              if (mode === "forbidden") return Response.json({ code: "42501" }, { status: 403 });
              if (mode === "bodyless") return new Response(null, { status: 200 });
              if (mode === "timeout") {
                const signal = init?.signal;
                assert.ok(signal);
                // Advance the outstanding probe deadlines while fetch has the composed signal.
                for (const deadline of probeDeadlines.splice(0)) deadline.abort(timeoutReason);
                assert.equal(signal.reason, timeoutReason);
                timedOutProbes.push(table);
                signal.throwIfAborted();
              }
              return new Response(rows.length ? "id\n" + rows[0].id : "\n");
            }
            if (failHistoryPage && table === "task_time_pauses" && u.searchParams.has("id")) {
              return Response.json({ code: "57014", message: "cancelled page" }, { status: 500 });
            }
            pages.push(table);
            assert.ok(scopedHistory || u.searchParams.has("task_id"));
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
        user: { id: valid || sameUser ? uid : id(7000) } } as Session }, error: null }));
  const deps: SupabaseDashboardCoreDependencies = {
    client, role: "employee", context: { isCurrent: () => currentScope, currentUser: { id: uid, role: "employee", isActive: true,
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
  assert.deepEqual(probes.sort(), ["task_time_entries", "task_time_pauses"]);
  assert.ok(pages.includes("task_time_entries"));
  assert.equal(pages.includes("task_time_pauses"), false);
  assert.equal(scopedPages.length, Math.ceil(timers.length / 37));
  changedTaskScope = true;
  await assert.rejects(loadEmployeeWork(deps), /نطاق سجلات الوقت/);
  changedTaskScope = false;
  missingHistoryCount = true;
  await assert.rejects(loadEmployeeWork(deps), /عدد سجلات الوقت/);
  missingHistoryCount = false;

  // Another task can make the broader probe positive. The original filter
  // still excludes that history from the published workspace.
  data.task_time_entries = [{ ...timers[0], task_id: id(9000) }];
  data.task_time_pauses = pauses;
  const changed = await loadEmployeeWork(deps);
  assert.deepEqual(changed.timeEntryRows, []);
  assert.deepEqual(changed.timePauseRows, pauses);

  for (const change of ["account", "session", "scope"] as const) {
    changeDuringHistory = change;
    sameUser = change === "session";
    await assert.rejects(loadEmployeeWork(deps), /session changed/);
    valid = currentScope = true;
    sameUser = false;
    changeDuringHistory = undefined;
  }

  // A changed timestamp and duration on the same ID must survive a new read.
  const updated = { ...pauses[5], duration_seconds: "864", ended_at: "2026-12-22T00:00:00Z" };
  data.task_time_pauses = pauses.map(row => row.id === updated.id ? updated : row);
  assert.deepEqual((await loadEmployeeWork(deps)).timePauseRows[5], updated);
  data.task_time_pauses = pauses;
  data.task_time_entries = timers;
  for (const failure of ["404", "forbidden", "bodyless", "timeout"] as const) {
    mode = failure;
    pages.length = 0;
    const timeout = failure === "timeout" ? mock.method(AbortSignal, "timeout", () => {
      const deadline = new AbortController();
      probeDeadlines.push(deadline);
      return deadline.signal;
    }) : undefined;
    try {
      const fallback = await loadEmployeeWork(deps);
      assert.deepEqual(fallback.timeEntryRows, timers);
      assert.deepEqual(fallback.timePauseRows, pauses);
      assert.ok(pages.includes("task_time_entries") && pages.includes("task_time_pauses"));
      if (timeout) {
        assert.deepEqual(timeout.mock.calls.map(call => call.arguments[0]), [5000, 5000]);
        assert.deepEqual(timedOutProbes.sort(), ["task_time_entries", "task_time_pauses"]);
        assert.equal(probeDeadlines.length, 0);
        assert.equal(active, 0);
      }
    } finally {
      timeout?.mock.restore();
    }
  }
  mode = "404";
  failHistoryPage = true;
  await assert.rejects(loadEmployeeWork(deps), /load-dashboard-core-task-time-pauses/);
  failHistoryPage = false;
  mode = "replace";
  await assert.rejects(loadEmployeeWork(deps), /session changed/);
  valid = true;
  mode = "normal";
  data.task_time_entries = [];
  data.task_time_pauses = [];
  pages.length = 0;
  const retry = await loadEmployeeWork(deps);
  assert.deepEqual([retry.timeEntryRows, retry.timePauseRows, pages], [[], [], []]);
  assert.equal(peak, 2);
  for (const size of [0, 7, 96, 97]) {
    data.tasks = tasks.slice(0, size);
    data.task_assignees = assignments.slice(0, Math.max(0, size - 1));
    probes.length = 0;
    pages.length = 0;
    assert.equal((await loadEmployeeWork(deps)).taskRows.length, size);
    assert.equal(probes.length, size > 96 ? 2 : 0);
    assert.equal(pages.length, size && size <= 96 ? 2 : 0);
  }
  data.tasks = tasks;
  data.task_assignees = assignments;
  // RLS can expose a co-assignment row unrelated to the employee's business
  // scope. Preserve a shared task's links but exclude the unrelated task.
  const foreign = { ...tasks[1], id: id(9001) };
  const colleague = { ...assignments[0], profile_id: id(6001), id: id(30000) };
  data.tasks = [...tasks, foreign];
  data.task_assignees = [...assignments, colleague, { ...colleague, id: id(30001), task_id: foreign.id }];
  let fresh = await loadEmployeeWork(deps);
  assert.deepEqual(fresh.taskRows, tasks);
  assert.deepEqual(fresh.assigneeRows, [...assignments, colleague]);
  // A field edit with unchanged counts must be observed on the next load.
  data.tasks = data.tasks.map(row => row.id === finalTask.id ? { ...row, title: "revised", archived_at: at } : row);
  fresh = await loadEmployeeWork(deps);
  assert.deepEqual(fresh.taskRows.at(-1), { ...finalTask, title: "revised", archived_at: at });
  mismatchedLink = true;
  await assert.rejects(loadEmployeeWork(deps), /إسنادات/);
  mismatchedLink = false;
  missingCount = true;
  await assert.rejects(loadEmployeeWork(deps), /عدد مهام/);
  missingCount = false;
  assert.deepEqual((await loadEmployeeWork(deps)).taskRows, fresh.taskRows);
  invalidateScope = true;
  await assert.rejects(loadEmployeeWork(deps), /session changed/);
  currentScope = true;
  invalidateScope = false;
  replace = true;
  await assert.rejects(loadEmployeeWork(deps), /session changed/);
  valid = true;
  sameUser = true;
  await assert.rejects(loadEmployeeWork(deps), /session changed/);
});
