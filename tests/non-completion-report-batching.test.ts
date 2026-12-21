import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { createClient } from "@supabase/supabase-js";

import { createSupabaseDataAdapter, SupabaseAdapterError } from "../src/data/supabase/adapter";
import type { Database, TaskNonCompletionReportRow } from "../src/data/supabase/database";

function uuid(n: number) {
  return `00000000-0000-0000-0000-${n.toString(16).padStart(12, "0")}`;
}

function report(n: number, taskId: string, timestamp = "2026-01-01T00:00:00Z"): TaskNonCompletionReportRow {
  return {
    id: uuid(n), task_id: taskId, profile_id: uuid(1),
    reason: "fixture", created_at: timestamp, resolved_at: null,
  };
}

function fixture(
  respond: (url: URL, init?: RequestInit) => Promise<Response> | Response,
  path = "",
  management = false,
) {
  let token: string | null = "fixture-session";
  const urls: URL[] = [];
  let active = 0;
  let peak = 0;
  const client = createClient<Database>(`https://fixture.invalid${path}`, "fixture-key", {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    global: {
      fetch: async (input, init) => {
        const url = new URL(String(input));
        assert.equal(url.hostname, "fixture.invalid");
        assert.ok(url.pathname.endsWith("/rest/v1/task_non_completion_reports"));
        assert.equal(init?.method, "GET");
        assert.equal(new Headers(init.headers).get("Authorization"), `Bearer ${token}`);
        assert.equal(url.searchParams.get("order"), "id.asc");
        assert.equal(url.searchParams.get("select"), management ? "*,tasks!inner()" : "*");
        if (management) assert.deepEqual([...url.searchParams.keys()].sort(),
          (url.searchParams.has("id") ? ["select", "order", "limit", "id"] : ["select", "order", "limit"]).sort());
        assert.equal(url.searchParams.get("limit"), "200");
        assert.ok(Buffer.byteLength(url.href) <= 4000);
        urls.push(url);
        peak = Math.max(peak, ++active);
        try {
          return await respond(url, init);
        } finally {
          active--;
        }
      },
    },
  });
  mock.method(client.auth, "getSession", async () => ({
    data: { session: token ? { access_token: token, user: { id: uuid(1) } } : null }, error: null,
  }));
  return {
    adapter: createSupabaseDataAdapter(client), urls, peak: () => peak,
    changeSession: (next: string | null) => { token = next; },
  };
}

function idsIn(url: URL) {
  const filter = url.searchParams.get("task_id") ?? "";
  assert.match(filter, /^in\.\(.+\)$/);
  return filter.slice(4, -1).split(",");
}

test("all 1000 unique tasks reach the wire exactly once on first pages, with bounded workers", async () => {
  const ids = Array.from({ length: 1000 }, (_, i) => uuid(i));
  const f = fixture(async () => { await delay(1); return Response.json([]); });
  assert.deepEqual(await f.adapter.getTaskNonCompletionReports([]), []);
  assert.equal(f.urls.length, 0);
  assert.deepEqual(await f.adapter.getTaskNonCompletionReports([...ids, ...ids, ids[15].toUpperCase()]), []);
  assert.deepEqual(f.urls.map(url => idsIn(url).length), [...Array(10).fill(96), 40]);
  assert.deepEqual(f.urls.flatMap(idsIn), ids);
  assert.equal(f.peak(), 2);
});

test("a long encoded base path forces smaller batches including room for each cursor", async () => {
  const ids = Array.from({ length: 100 }, (_, i) => uuid(i));
  const f = fixture(url => {
    if (url.searchParams.has("id")) return Response.json([]);
    return Response.json([report(1, idsIn(url)[0])]);
  }, "/" + "é".repeat(65));
  await f.adapter.getTaskNonCompletionReports(ids);
  const firstPages = f.urls.filter(url => !url.searchParams.has("id"));
  assert.ok(idsIn(firstPages[0]).length < 96);
  assert.deepEqual(firstPages.flatMap(idsIn), ids);
  assert.equal(f.urls.length, firstPages.length * 2);
  const oversized = fixture(() => Response.json([]), "/" + "x".repeat(3950));
  await assert.rejects(oversized.adapter.getTaskNonCompletionReports([uuid(1)]), SupabaseAdapterError);
  assert.equal(oversized.urls.length, 0);
});

test("a 4000-byte continuation fits and one more encoded byte splits the batch", async () => {
  const ids = [uuid(1), uuid(2)];
  const respond = (url: URL) => Response.json(
    url.searchParams.has("id") ? [] : [report(1, idsIn(url)[0])],
  );
  const probe = fixture(respond);
  await probe.adapter.getTaskNonCompletionReports(ids);
  const padding = 4000 - Buffer.byteLength(probe.urls[1].href);
  const exactPath = "/" + "x".repeat(padding - 1);
  const exact = fixture(respond, exactPath);
  await exact.adapter.getTaskNonCompletionReports(ids);
  assert.equal(exact.urls.length, 2);
  assert.equal(Buffer.byteLength(exact.urls[1].href), 4000);

  const split = fixture(respond, exactPath + "x");
  await split.adapter.getTaskNonCompletionReports(ids);
  assert.deepEqual(split.urls.filter(url => !url.searchParams.has("id")).map(idsIn), [[ids[0]], [ids[1]]]);
});

test("pages through a server cap, merges multiple reports per task, and sorts exact instants globally", async () => {
  const ids = Array.from({ length: 97 }, (_, i) => uuid(i));
  const first = Array.from({ length: 205 }, (_, i) => report(i + 1, ids[0]));
  const later = "2026-01-01T01:00:00.000009+01:00";
  const second = [report(206, ids[96], later), report(207, ids[96], "2026-01-01T00:00:00.000008Z")];
  second[1].resolved_at = "2026-01-02T00:00:00Z";
  first[0].created_at = "2026-01-01T00:00:00.000009Z";
  const f = fixture(url => {
    const cursor = url.searchParams.get("id")?.slice(3) ?? "";
    const source = idsIn(url)[0] === ids[0] ? first : second;
    const page = source.filter(row => row.id > cursor).slice(0, 100);
    // Duplicate a row in a nonempty page to exercise primary-key merging.
    return Response.json(page.length ? [page[0], ...page] : []);
  });
  const results = await f.adapter.getTaskNonCompletionReports(ids);
  assert.equal(results.find(row => row.id === uuid(207))?.resolvedAt, second[1].resolved_at);
  assert.deepEqual(results.map(row => row.id), [
    uuid(206), uuid(1), uuid(207), ...first.slice(1).reverse().map(row => row.id),
  ]);
  assert.deepEqual(f.urls.filter(url => idsIn(url)[0] === ids[0]).map(url => url.searchParams.get("id")),
    [null, `gt.${uuid(100)}`, `gt.${uuid(200)}`, `gt.${uuid(205)}`]);
});

test("a failing continuation aborts the sibling, stops the queue, and allows a fresh retry", async () => {
  let fail = true;
  let siblingAborted = false;
  const ids = Array.from({ length: 193 }, (_, i) => uuid(i));
  const f = fixture(async (url, init) => {
    if (!fail) return Response.json([]);
    if (idsIn(url)[0] === ids[96]) {
      await delay(10_000, undefined, { signal: init?.signal ?? undefined }).catch(() => { siblingAborted = true; });
      return Response.json([]);
    }
    if (url.searchParams.has("id")) return Response.json({ message: "fixture error", code: "22023" }, { status: 400 });
    return Response.json([report(1, ids[0])]);
  });
  await assert.rejects(f.adapter.getTaskNonCompletionReports(ids), SupabaseAdapterError);
  await delay(0);
  assert.ok(siblingAborted);
  assert.ok(!f.urls.some(url => idsIn(url).includes(ids[192])));
  fail = false;
  const failureLength = f.urls.length;
  assert.deepEqual(await f.adapter.getTaskNonCompletionReports(ids), []);
  assert.deepEqual(f.urls.slice(failureLength).flatMap(idsIn), ids);
});

test("a stalled cursor or a changed session rejects the whole result", async () => {
  const stalled = fixture(() => Response.json([report(1, uuid(1))]));
  await assert.rejects(stalled.adapter.getTaskNonCompletionReports([uuid(1)]), SupabaseAdapterError);
  assert.equal(stalled.urls.length, 2);

  const changed = fixture(() => {
    changed.changeSession("other-fixture-session");
    return Response.json([report(1, uuid(1))]);
  });
  await assert.rejects(changed.adapter.getTaskNonCompletionReports([uuid(1)]), SupabaseAdapterError);
  assert.equal(changed.urls.length, 1);

  const signedOut = fixture(() => {
    signedOut.changeSession(null);
    return Response.json([]);
  });
  await assert.rejects(signedOut.adapter.getTaskNonCompletionReports([uuid(1)]), SupabaseAdapterError);
  assert.equal(signedOut.urls.length, 1);
});

const managementOwner = {
  user: { id: uuid(1), role: "management" as const, isActive: true },
  sessionKey: "fixture-session",
  isCurrent: () => true,
};

test("management pages all report history under a low server cap and intersects with the complete Core", async () => {
  const tasks = Array.from({ length: 1483 }, (_, i) => uuid(i + 1));
  const history = Array.from({ length: 1003 }, (_, i) => report(i + 1, tasks[i]));
  history[7].resolved_at = "2026-01-12T00:00:00Z";
  // Visible to the current account but added after the Core read. Its row
  // must advance the cursor without becoming part of this generation.
  const extra = report(1004, uuid(2000));
  const f = fixture(url => {
    const cursor = url.searchParams.get("id")?.slice(3) ?? "";
    return Response.json([...history, extra].filter(r => r.id > cursor).slice(0, 31));
  }, "", true);
  const rows = await f.adapter.getTaskNonCompletionReports(tasks, managementOwner);
  assert.deepEqual(rows.map(r => r.id), history.map(r => r.id).reverse());
  assert.equal(rows.find(r => r.id === history[7].id)?.resolvedAt, history[7].resolved_at);
  assert.equal(f.urls.length, Math.ceil((history.length + 1) / 31) + 1);
  assert.equal(f.peak(), 1);
  history[2].reason = "Updated with unchanged task IDs";
  const refreshed = await f.adapter.getTaskNonCompletionReports(tasks, managementOwner);
  assert.equal(refreshed.find(r => r.id === history[2].id)?.reason, history[2].reason);
});

test("management refuses mismatched owners and discards partial pages on failure or replacement", async () => {
  let current = true;
  let fail = true;
  const owner = { ...managementOwner, isCurrent: () => current };
  const f = fixture(url => {
    if (!url.searchParams.has("id")) return Response.json([report(1, uuid(1))]);
    if (fail) return Response.json({ code: "57014" }, { status: 500 });
    current = false;
    return Response.json([]);
  }, "", true);
  for (const user of [{ ...owner.user, role: "department_supervisor" as const },
    { ...owner.user, id: uuid(2) }, { ...owner.user, isActive: false }]) {
    await assert.rejects(f.adapter.getTaskNonCompletionReports([uuid(1)], { ...owner, user }), SupabaseAdapterError);
  }
  await assert.rejects(f.adapter.getTaskNonCompletionReports([uuid(1)], { ...owner, sessionKey: "replacement" }), SupabaseAdapterError);
  assert.equal(f.urls.length, 0);
  await assert.rejects(f.adapter.getTaskNonCompletionReports([uuid(1)], owner), SupabaseAdapterError);
  fail = false;
  await assert.rejects(f.adapter.getTaskNonCompletionReports([uuid(1)], owner), SupabaseAdapterError);
  assert.equal(f.urls.length, 4);
});
