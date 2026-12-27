import assert from "node:assert/strict";
import test from "node:test";
import type { Session } from "@supabase/supabase-js";
import { acquireSupervisorWorkspace, bindWorkspace, SupervisorIneligible, WorkspaceReadUnavailable } from "../src/data/supabase/supervisor-workspace";
import { workspaceRowSchemas } from "../src/data/supabase/supervisor-workspace-schema";

const subject = "00000000-0000-4000-8000-000000000001";
const session = "00000000-0000-4000-8000-000000000002";
const department = "00000000-0000-4000-8000-000000000003";
const stamp = "2026-12-22T00:00:00Z";
const keys = Object.keys(workspaceRowSchemas);
const context = { version: 1, scope: "supervisor_legacy", subject, session, department, memberships: [], date: "2026-12-22" };
const reference = { context, collections: Object.fromEntries(keys.map(k => [k, "a".repeat(64)])) };
function full() {
  const data: Record<string, unknown[]> = Object.fromEntries(keys.map(k => [k, []]));
  data.profiles = [{ id: subject, full_name: "Fixture", email: "fixture@example.invalid", username: "fixture",
    role: "department_supervisor", department_id: department, is_active: true, job_title: null, avatar_url: null,
    task_timer_enabled: true, cross_department_routing_override: "inherit", direct_routing_department_ids: [],
    last_login_at: null, created_at: stamp, updated_at: stamp }];
  data.departments = [{ id: department, name: "Synthetic", slug: "synthetic", color: null, description: null,
    is_active: true, display_order: 0, supervision_mode: "single", created_at: stamp, updated_at: stamp }];
  data.system_settings = [{ id: department, singleton: true, system_name: "Fixture", company_name: "Fixture",
    timezone: "UTC", locale: "ar", date_format: "YYYY-MM-DD", week_starts_on: 0, goal_limit_per_period: 0,
    auto_archive_enabled: false, archive_after_days: 0, slack_enabled: false, slack_notification_events: {},
    created_at: stamp, updated_at: stamp, version: "1", supervisor_assignee_visibility: "department_only",
    task_timer_enabled: true, goal_approval_enabled: false, goal_approver_mode: "management",
    cross_department_routing_mode: "management_approval", seasons_enabled: false }];
  data.task_messages = [{ id: department, task_id: department, author_id: subject, body: "Fixture", created_at: stamp }];
  return { status: "full", reference, data };
}

test("atomic repair validates all roots, replacement shapes, scope and composite keys", () => {
  const old = bindWorkspace(full(), null, subject, session).binding;
  const unchanged = { status: "verified", reference, data: {} };
  assert.equal(bindWorkspace(unchanged, old, subject, session).binding.rows, old.rows);
  const changed = { ...unchanged, reference: { context, collections: { ...reference.collections, task_messages: "b".repeat(64) } } };
  assert.throws(() => bindWorkspace(changed, old, subject, session));
  const next = bindWorkspace({ ...changed, data: { task_messages: [] } }, old, subject, session).binding;
  assert.deepEqual(next.rows.task_messages, []);
  assert.equal(old.rows.task_messages.length, 1);
  assert.equal(next.rows.tasks, old.rows.tasks);
  assert.throws(() => bindWorkspace(unchanged, old, department, session));
  assert.throws(() => bindWorkspace(unchanged, old, subject, department));
  assert.throws(() => bindWorkspace({ ...unchanged, data: { tasks: [] } }, old, subject, session));
  const partial = full();
  delete partial.data.task_assignees;
  assert.throws(() => bindWorkspace(partial, null, subject, session));
  const duplicate = full();
  const mention = { message_id: department, profile_id: subject, created_at: stamp };
  duplicate.data.task_message_mentions = [mention, mention];
  assert.throws(() => bindWorkspace(duplicate, null, subject, session));
  const malformed = full();
  malformed.data.task_messages = [{ id: department, task_id: 42, author_id: subject, body: "", created_at: stamp }];
  assert.throws(() => bindWorkspace(malformed, null, subject, session));
});

test("a reset uses at most two concurrent Auth/RPC pairs and denial never initializes again", async t => {
  const original = { url: process.env.NEXT_PUBLIC_SUPABASE_URL, key: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY };
  t.after(() => {
    if (original.url === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL; else process.env.NEXT_PUBLIC_SUPABASE_URL = original.url;
    if (original.key === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY; else process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = original.key;
  });
  process.env.NEXT_PUBLIC_SUPABASE_URL = "http://127.0.0.1";
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "fixture";
  const fixture = { user: { id: subject }, access_token: "fixture." + btoa(JSON.stringify({ sub: subject, session_id: session })) + ".fixture" } as Session;
  const signal = new AbortController().signal;
  const old = bindWorkspace(full(), null, subject, session).binding;
  const replies: unknown[] = [];
  let authStatus = 200, outstanding = 0, peak = 0, requests = 0, discards = 0;
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(new Headers(init.headers).get("Authorization"), "Bearer " + fixture.access_token);
    assert.equal(init.cache, "no-store");
    peak = Math.max(peak, ++outstanding);
    requests++;
    await Promise.resolve();
    outstanding--;
    return url.endsWith("/auth/v1/user") ? Response.json({ id: subject }, { status: authStatus }) : Response.json(replies.shift());
  });
  const acquire = () => acquireSupervisorWorkspace(fixture, old, signal, () => { discards++; }, async () => {});
  replies.push({ status: "reset_required" }, full());
  assert.equal((await acquire()).binding.rows.profiles.length, 1);
  assert.deepEqual([requests, discards, peak], [4, 1, 2]);
  replies.push({ status: "reset_required" }, { status: "reset_required" });
  await assert.rejects(acquire);
  assert.equal(requests, 8);
  replies.push({ status: "ineligible" });
  await assert.rejects(acquire, SupervisorIneligible);
  assert.equal(requests, 10);
  authStatus = 403;
  replies.push({ status: "verified", reference, data: {} });
  await assert.rejects(acquire);
  assert.equal(requests, 12);
});

test("retryable workspace timeouts require a successful identity check and a fresh verified response", async t => {
  t.mock.method(globalThis, "fetch", async (url: RequestInfo | URL, init?: RequestInit) => {
    if (String(url).endsWith("/auth/v1/user")) return Response.json({ id: authId });
    assert.deepEqual(JSON.parse(String(init?.body)), { p_reference: old.reference });
    return rpc();
  });
  const old = bindWorkspace(full(), null, subject, session).binding;
  const token = "fixture." + btoa(JSON.stringify({ sub: subject, session_id: session })) + ".fixture";
  const fixture = { user: { id: subject }, access_token: token } as Session;
  const originalUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const originalKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  process.env.NEXT_PUBLIC_SUPABASE_URL = "http://127.0.0.1";
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "fixture";
  t.after(() => {
    if (originalUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL; else process.env.NEXT_PUBLIC_SUPABASE_URL = originalUrl;
    if (originalKey === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY; else process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = originalKey;
  });
  let authId = subject;
  let rpc = () => Response.json({ code: "57014" }, { status: 500 });
  const acquire = () => acquireSupervisorWorkspace(fixture, old, new AbortController().signal, () => {}, async () => {});
  await assert.rejects(acquire, WorkspaceReadUnavailable);
  authId = department;
  await assert.rejects(acquire, error => !(error instanceof WorkspaceReadUnavailable));
  authId = subject;
  rpc = () => Response.json({}, { status: 403 });
  await assert.rejects(acquire, error => !(error instanceof WorkspaceReadUnavailable));
  rpc = () => Response.json({ status: "verified", reference, data: {} });
  assert.equal((await acquire()).binding.rows, old.rows);
});
