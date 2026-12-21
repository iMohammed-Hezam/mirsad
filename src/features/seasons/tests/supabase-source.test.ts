import assert from "node:assert/strict";
import test from "node:test";
import { createClient } from "@supabase/supabase-js";
import { SeasonAccessError, SeasonConflictError, type SeasonsScope } from "../data-source";
import { emptySeason } from "../model";
import { createSupabaseSeasonsSource, type SeasonsUserSession } from "../supabase-source";

const scope: SeasonsScope = { sessionId: "login-A", accountId: "employee-A", role: "management", access: { view: true, manage: true }, active: true,
  departmentIds: [], supportSession: null };
const signal = new AbortController().signal;
const id = (n: number) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const origin = "http://127.0.0.1:1"; // Injected fetch handles every request; no listener or database.
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

function fixture(handler: (url: URL, init: RequestInit, table: string) => Response | Promise<Response>, actor = scope) {
  let session: SeasonsUserSession | null = { scope: actor, lifetime: new AbortController().signal, accessToken: "fixture-owner" };
  const calls: string[] = [];
  const client = createClient(origin, "fixture-public", {
    accessToken: async () => "fixture-unrelated-default",
    global: { fetch: async (input, init = {}) => {
      const url = new URL(String(input));
      assert.equal(url.origin, origin);
      assert.ok(url.pathname.startsWith("/rest/v1/"));
      const table = url.pathname.slice("/rest/v1/".length);
      calls.push(table);
      assert.ok(new Headers(init.headers).get("Authorization") === "Bearer fixture-owner", "must pin the validated caller");
      assert.equal(new Headers(init.headers).get(init.method === "POST" ? "Content-Profile" : "Accept-Profile"), "public");
      return handler(url, init, table);
    } },
  });
  const source = createSupabaseSeasonsSource(client, () => session);
  return { source, calls, replace: (s: SeasonsUserSession | null) => { session = s; } };
}

type Cell = string | number | boolean | null;
type Row = Record<string, Cell>;
const keys: Record<string, string[]> = {
  seasons: ["id"], season_audience_feed: ["id"], stores: ["id"], departments: ["id"], profiles: ["id"],
  season_stores: ["season_id","store_id"], season_hijri_dates: ["season_id","hijri_year"],
  season_supervisor_departments: ["season_id","department_id"], season_employee_targets: ["season_id","employee_id"],
  season_notification_rules: ["season_id","days_before","notify_at"],
};

function relations(): Record<string, Row[]> {
  const headers = Array.from({ length: 54 }, (_,i) => ({
    id: id(i+1), title: "Season " + i, description: "", starts_on: null, ends_on: null, recurrence: "hijri_manual",
    status: i === 52 ? "draft" : "published", timezone: "Asia/Riyadh", version: 3,
  }));
  return {
    seasons: headers, season_audience_feed: headers, stores: [1,2,3,4].map(i => ({ id: id(i), slug: "store-"+i, name: "Store "+i })),
    departments: [1,2,3,4].map(i => ({ id: id(i), name: "Department "+i, is_active: i !== 4 })),
    profiles: [1,2,3,4,5].map(i => ({ id: id(i), full_name: "Person "+i, role: i === 4 ? "admin" : "employee", is_active: i !== 5 })),
    season_stores: headers.flatMap(s => [1,2,3].map(i => ({ season_id: s.id, store_id: id(i) }))),
    season_hijri_dates: headers.flatMap(s => [1448,1449,1450].map(y => ({ season_id: s.id, hijri_year: y, starts_on: "2027-02-08", ends_on: null }))),
    season_supervisor_departments: headers.map(s => ({ season_id: s.id, department_id: id(1) })),
    season_employee_targets: headers.flatMap(s => [1,2,3].map(i => ({ season_id: s.id, employee_id: id(i) }))),
    season_notification_rules: headers.flatMap(s => [0,2].flatMap(days => ["08:00:00","09:00:00","10:00:00"].map(time =>
      ({ season_id: s.id, days_before: days, notify_at: time, enabled: days === 0 })))),
  };
}

// Independently check the actual PostgREST wire predicate against the PK of the last row.
// The fixture is already sorted by each table's full PK.
function cursorMatches(row: Row, pk: string[], params: URLSearchParams) {
  if (pk.length === 1) return params.get(pk[0]) === "gt." + row[pk[0]];
  const [a,b,c] = pk;
  const A = JSON.stringify(row[a]), B = JSON.stringify(row[b]);
  const tail = c ? ',and(' + a + '.eq.' + A + ',' + b + '.eq.' + B + ',' + c + '.gt.' + JSON.stringify(row[c]) + ')' : '';
  return params.get("or") === '(' + a + '.gt.' + A + ',and(' + a + '.eq.' + A + ',' + b + '.gt.' + B + ')' + tail + ')';
}

function pagedFixture(actor = scope) {
  const tables = relations();
  const f = fixture((url, init, table) => {
    if (table === "rpc/can_manage_seasons") return json(actor.role === "management");
    const q = url.searchParams, pk = keys[table];
    assert.equal(init.method, "GET");
    assert.equal(q.get("order"), pk.map(k => k + ".asc").join(","));
    assert.ok(!q.has("offset") && Number(q.get("limit")) > 2);
    let rows = tables[table];
    if (actor.role === "employee" || actor.role === "department_supervisor") { // simulate rows already removed by server RLS
      if (table === "season_audience_feed") assert.equal(q.get("status"), "eq.published");
      if (table === "season_audience_feed") rows = rows.filter(r => r.id !== id(54));
      if (table === "stores") rows = rows.filter(r => r.id !== id(4));
    }
    for (const key of ["status","role","is_active"]) {
      if (q.has(key)) rows = rows.filter(r => "eq." + r[key] === q.get(key));
    }
    if (pk.length > 1) {
      const ids = q.get("season_id")?.match(/^in\.\((.+)\)$/)?.[1].split(",");
      assert.ok(ids && ids.length <= 50, "child pages must be bounded to selected parents");
      rows = rows.filter(r => ids.includes(String(r.season_id)));
    }
    let start = 0;
    if (q.has("or") || q.has("id")) {
      const index = rows.findIndex(r => cursorMatches(r, pk, q));
      assert.notEqual(index, -1, "cursor uses every PK column and deterministic order");
      start = index+1;
    }
    // Server max-rows is only two, including on related tables and editor directories.
    return json(rows.slice(start,start+2).map(r => Object.fromEntries(q.get("select")!.split(",").map(field => {
      const [name, column = name] = field.split(":");
      assert.ok(column in r);
      return [name, r[column]];
    }))));
  }, actor);
  return { ...f, tables };
}

for (const role of ["department_supervisor", "employee"] as const) {
  test(`${role} fully pages the dashboard and issues no administrative requests`, async () => {
    const actor = { ...scope, role, access: {view: true, manage: false} };
    const f = pagedFixture(actor);
    await assert.rejects(f.source.readManagement(actor, signal), SeasonAccessError);
    await assert.rejects(f.source.save(actor, { ...emptySeason("2026-12-21"), id: id(1) }, signal), SeasonAccessError);
    assert.equal(f.calls.length, 0);
    const result = await f.source.readDashboard(actor, signal);
    assert.deepEqual(result.rows.map(r => r.id), Array.from({length:52}, (_,i) => id(i+1)));
    assert.deepEqual(result.stores.map(s => s.id), [id(1),id(2),id(3)]);
    for (const row of result.rows) {
      assert.deepEqual(row.store_ids, [id(1),id(2),id(3)]);
      assert.deepEqual(row.hijri_dates.map(d => d.hijri_year), [1448,1449,1450]);
      assert.ok(!("notification_rules" in row) && !("employee_ids" in row) && !("supervisor_department_ids" in row));
    }
    assert.deepEqual([...new Set(f.calls)].sort(), ["season_audience_feed","season_hijri_dates","season_stores","stores"]);
  });
}

test("management reads all statuses and all audience, rule and directory pages", async () => {
  const f = pagedFixture();
  const result = await f.source.readManagement(scope, signal);
  assert.equal(result.rows.length,54);
  assert.equal(result.rows[52].status,"draft");
  assert.equal(result.stores.length,4);
  assert.deepEqual(result.employees.map(e => e.name),["Person 1","Person 2","Person 3"]);
  assert.deepEqual(result.departments.map(d => d.id),[id(1),id(2),id(3)]);
  for (const row of result.rows) {
    assert.deepEqual(row.employee_ids,[id(1),id(2),id(3)]);
    assert.deepEqual(row.supervisor_department_ids,[id(1)]);
    assert.deepEqual(row.notification_rules, f.tables.season_notification_rules.filter(r => r.season_id === row.id)
      .map(r => ({ days_before:r.days_before,notify_at:r.notify_at,enabled:r.enabled })));
  }
});

test("save uses only save_season and sends the complete replace-all SQL contract", async () => {
  const saved: Record<string, unknown>[] = [];
  const f = fixture((_url, init, table) => {
    assert.equal(table,"rpc/save_season"); assert.equal(init.method,"POST");
    const args = JSON.parse(String(init.body)); saved.push(args);
    return json(args.p_expected_version + 1);
  });
  const draft = { ...emptySeason("2026-12-21"), id:id(1), title:"Season", store_ids:[id(2)] };
  const manual = { ...draft, version:1, recurrence:"hijri_manual" as const, starts_on:null, store_ids:[],
    employee_ids:[id(3)], supervisor_department_ids:[id(4)], hijri_dates:[{hijri_year:1448,starts_on:"2027-02-08",ends_on:null}],
    notification_rules:[{days_before:0,notify_at:"09:00",enabled:false}] };
  for (const row of [draft,manual]) {
    assert.equal(await f.source.save(scope,row,signal),row.version + 1);
    assert.deepEqual(saved.at(-1), {
      p_id:row.id,p_expected_version:row.version,p_title:row.title,p_description:row.description,p_status:row.status,
      p_recurrence:row.recurrence,p_starts_on:row.starts_on,p_ends_on:row.ends_on,
      p_store_ids:row.store_ids,p_supervisor_department_ids:row.supervisor_department_ids,p_employee_ids:row.employee_ids,
      p_hijri_dates:row.hijri_dates,p_notification_rules:row.notification_rules,
    });
  }
});

test("typed conflicts and permission denials never retry a write or load a denied management directory", async () => {
  for (const [code, Type] of [["PT409",SeasonConflictError],["42501",SeasonAccessError]] as const) {
    const f = fixture(() => json({ code, message:"fixture failure" }, code === "42501" ? 403 : 409));
    await assert.rejects(f.source.save(scope,{...emptySeason("2026-12-21"),id:id(1)},signal), Type);
    assert.deepEqual(f.calls,["rpc/save_season"]);
  }
  const denied = fixture(() => json(false));
  await assert.rejects(denied.source.readManagement(scope,signal),SeasonAccessError);
  assert.deepEqual(denied.calls,["rpc/can_manage_seasons"]);
  const readDenied = fixture(() => json({code:"42501",message:"denied"},403));
  await assert.rejects(readDenied.source.readDashboard(scope,signal),SeasonAccessError);
});

test("other HTTP conflicts and serialization errors stay outside the season version conflict flow", async () => {
  const draft = { ...emptySeason("2026-12-21"), id: id(1) };
  const isGeneric = (error: unknown) => error instanceof Error && !(error instanceof SeasonConflictError)
    && !(error instanceof SeasonAccessError);
  for (const [code, status] of [["23505", 409], ["", 409], ["40001", 500]] as const) {
    const f = fixture(() => json({ code, message: "Season version conflict or missing season" }, status));
    await assert.rejects(f.source.save(scope, draft, signal), isGeneric);
    assert.deepEqual(f.calls, ["rpc/save_season"]);
  }
  const read = fixture(() => json({ code: "PT409", message: "fixture failure" }, 409));
  await assert.rejects(read.source.readManagement(scope, signal), isGeneric);
  assert.deepEqual(read.calls, ["rpc/can_manage_seasons"]);
});

test("account/scope mismatches and late responses cannot cross login or cancellation boundaries", async () => {
  let finish!: (r: Response) => void, started!: () => void;
  const dispatched = new Promise<void>(r => { started = r; });
  const f = fixture(async () => { started(); return new Promise<Response>(r => { finish = r; }); });
  const draft = {...emptySeason("2026-12-21"),id:id(1)};
  for (const other of [{...scope,accountId:"B"}, {...scope,sessionId:"new"}, {...scope,departmentIds:["new"]},
    {...scope,role:"employee" as const}, {...scope,supportSession:{id:"s",expiresAt:Date.now()+5000}}]) {
    await assert.rejects(f.source.save(other,draft,signal),SeasonAccessError);
  }
  await assert.rejects(f.source.save(scope,draft,AbortSignal.abort()),{name:"AbortError"});
  assert.equal(f.calls.length,0);
  const save = f.source.save(scope,draft,signal);
  await dispatched;
  f.replace(null); finish(json(1));
  await assert.rejects(save,SeasonAccessError);
  assert.equal(f.calls.length,1);
});

test("revocation aborts transport and discards a read even if fetch delivers a late result", async () => {
  const lifetime = new AbortController();
  const started = Promise.withResolvers<void>();
  const pending = Promise.withResolvers<Response>();
  let requestSignal: AbortSignal | null | undefined;
  const f = fixture(async (_url, init) => {
    requestSignal = init.signal; started.resolve(); return pending.promise;
  });
  f.replace({scope,lifetime:lifetime.signal,accessToken:"fixture-owner"});
  const result = f.source.readManagement(scope,signal);
  await started.promise; lifetime.abort(); assert.ok(requestSignal?.aborted);
  pending.resolve(json(true));
  await assert.rejects(result,{name:"AbortError"});
  assert.deepEqual(f.calls,["rpc/can_manage_seasons"]);
});

test("a second-page denial rejects the entire load; a capability revoked during assembly publishes nothing", async () => {
  const first = { ...emptySeason("2026-12-21"), id:id(1), version:1, status:"published" };
  const failed = fixture((url, _init, table) => {
    if (table === "stores") return json([]);
    assert.equal(table,"season_audience_feed");
    return url.searchParams.has("id") ? json({code:"42501",message:"denied"},403) : json([first]);
  });
  await assert.rejects(failed.source.readDashboard(scope,signal),SeasonAccessError);
  assert.ok(!failed.calls.includes("season_stores"));
  let checks = 0;
  const revoked = fixture((_url, _init, table) => table === "rpc/can_manage_seasons" ? json(++checks === 1) : json([]));
  await assert.rejects(revoked.source.readManagement(scope,signal),SeasonAccessError);
  assert.equal(checks,2);
});
