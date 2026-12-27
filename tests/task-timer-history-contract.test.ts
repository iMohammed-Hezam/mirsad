import assert from "node:assert/strict";
import test from "node:test";
import { createClient, type Session } from "@supabase/supabase-js";
import { readTimerSummary, readVerifiedTimerHistory } from "../src/data/tasks/timer-history";
import type { Database } from "../src/data/supabase/database";

const uuid = (i: number) => "00000000-0000-4000-a000-" + String(i).padStart(12, "0");
const task = uuid(1), subject = uuid(2), stamp = "2026-01-01T00:00:00+00:00";

test("summary is independent, verified pages retry from scratch, stale owners never publish", async t => {
  let mode = "ok", attempts = 0, valid = true;
  const kinds: string[] = [];
  const sums = { entry_count: 1001, pause_count: 0, work_seconds: 1001, pause_seconds: 0 };
  const s = { task_id:task, subject_id:subject, as_of:stamp, ...sums,
    owners:[{profile_id:subject, first_entry_at:stamp, last_interval_at:stamp, active_entries:[], active_pauses:[], ...sums}] };
  const client = createClient<Database>("http://127.0.0.1:1","synthetic", { global: { fetch: async (input,init) => {
    const params = JSON.parse(String(init?.body));
    if (String(input).endsWith("read_task_timer_summary")) { attempts++; return Response.json(s); }
    const kind = params.p_kind; kinds.push(kind);
    if (kind === "verify") {
      if (mode === "invalidate") valid = false;
      return Response.json({ summary:{...s,as_of:"2026-01-01T00:00:02+00:00"},
        entries:[(mode === "mismatch" || (mode === "once" && attempts === 1) ? "c":"a").repeat(64),"b".repeat(64)], pauses:[] });
    }
    const next = Boolean(params.p_after_id);
    if (next && mode === "denied") return Response.json({code:"42501",message:"denied"}, { status:403 });
    if (next && mode === "network" && attempts===1) return Response.json({message:"error"}, {status:503});
    const rows = Array.from({length:next ? 1:1000},(_,i)=>({id:uuid(next?1001:i+1),task_id:task,
      profile_id:subject, duration_seconds:1, created_at:stamp, started_at:stamp, stopped_at:stamp}));
    return Response.json({kind,task_id:task,subject_id:subject,rows,proof:(next?"b":"a").repeat(64)});
  } } });
  t.mock.method(client.auth,"getSession",async()=>({data:{session:{access_token:"synthetic",user:{id:subject}} as Session},error:null}));
  const current=()=>valid;
  assert.equal((await readTimerSummary(client,task,current)).entry_count,1001);
  assert.deepEqual(kinds,[]);
  for(const failure of ["ok","once","network","mismatch","denied","invalidate"]) {
    mode=failure; attempts=0;
    const pending=readVerifiedTimerHistory(client,task,current);
    if (["denied","invalidate","mismatch"].includes(mode)) await assert.rejects(pending);
    else {
      const result=await pending;
      assert.equal(result.timeEntries.length,1001);
      assert.equal(result.summary.as_of,"2026-01-01T00:00:02+00:00");
      assert.deepEqual(result.timePauses,[]);
    }
    assert.equal(attempts,["once","network","mismatch"].includes(mode)?2:1);
  }
});

test("an in-flight overview is shared and discarded after an observed mutation, route or identity change", async t => {
  const { SessionIsolatedTaskDetailSectionsRepository, SupabaseTaskDetailSectionsRepository } =
    await import("../src/data/tasks/detail-sections");
  let release!: () => void;
  let started!: () => void;
  const counts = { entry_count: 0, pause_count: 0, work_seconds: 0, pause_seconds: 0 };
  const client = createClient<Database>("http://127.0.0.1:1", "synthetic", {
    global: { fetch: async () => {
      started();
      await new Promise<void>(resolve => { release = resolve; });
      return Response.json({ ...counts, task_id: task, subject_id: subject, as_of: stamp, owners: [] });
    } },
  });
  let token = "original-test-session";
  t.mock.method(client.auth, "getSession", async () => ({
    data: { session: { access_token: token, user: { id: subject } } as Session }, error: null,
  }));
  const repo = new SessionIsolatedTaskDetailSectionsRepository(new SupabaseTaskDetailSectionsRepository(client));
  const identity = { userId: subject, role: "employee" as const, workspaceId: "first visit" };
  for (const change of ["mutation", "task", "account", "session", "logout"]) {
    repo.setIdentity(identity);
    const began = new Promise<void>(resolve => { started = resolve; });
    const first = repo.getExecutionOverview(task);
    assert.equal(first, repo.getExecutionOverview(task));
    await began;
    if (change === "mutation") repo.invalidateExecution();
    if (change === "task") repo.setIdentity({ ...identity, workspaceId: "second visit" });
    if (change === "account") repo.setIdentity({ ...identity, userId: uuid(7) });
    if (change === "session") token = "replacement-test-session";
    if (change === "logout") repo.setIdentity(null);
    release();
    await assert.rejects(first);
  }
});

test("an explicit history action shares a pending overview but publishes the verifier's summary", async t => {
  const { SessionIsolatedTaskDetailSectionsRepository, SupabaseTaskDetailSectionsRepository } =
    await import("../src/data/tasks/detail-sections");
  const s = { entry_count: 0, pause_count: 0, work_seconds: 0, pause_seconds: 0,
    task_id: task, subject_id: subject, as_of: stamp, owners: [] };
  const calls: string[] = [];
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const final = { ...s, as_of: "2026-01-01T01:00:00+00:00" };
  const client = createClient<Database>("http://127.0.0.1:1", "fixture", { global: {
    fetch: async (input) => {
      if (String(input).endsWith("read_task_timer_summary")) {
        calls.push("summary");
        await gate;
        return Response.json(s);
      }
      calls.push("verify");
      return Response.json({ summary: final, entries: [], pauses: [] });
    },
  } });
  t.mock.method(client.auth, "getSession", async () => ({
    data: { session: { access_token: "one-session", user: { id: subject } } as Session }, error: null,
  }));
  const repo = new SessionIsolatedTaskDetailSectionsRepository(new SupabaseTaskDetailSectionsRepository(client));
  repo.setIdentity({ userId: subject, role: "employee" });
  const full = repo.getExecution(task);
  const overview = repo.getExecutionOverview(task);
  await new Promise(resolve => setTimeout(resolve, 5));
  release();
  assert.deepEqual((await overview).summary, s);
  assert.deepEqual((await full).summary, final);
  assert.deepEqual(calls, ["summary", "verify"]);
});
