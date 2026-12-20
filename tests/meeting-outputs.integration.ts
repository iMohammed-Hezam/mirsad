// Explicit opt-in against the disposable loopback stack described in the feature README.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";
import { createClient } from "@supabase/supabase-js";
import { createSupabaseMeetingRepository } from "../src/data/meeting-outputs/supabase";
import { createMeetingEditReader, EditConflict, isEditableWorkingCopy, ReviewConflict, TransportFailure } from "../src/data/meeting-outputs/model";

test("real PostgREST meeting workflow, identity, offsets, conflicts and receipt recovery", async () => {
  const url = "http://127.0.0.1:59241";
  const key = process.env.MEETING_LOCAL_PUBLIC_KEY;
  const container = process.env.MEETING_DISPOSABLE_DB ?? "";
  assert.ok(key && /^supabase_db_meeting-b1-[a-z0-9]+$/.test(container), "configure the isolated test stack");
  assert.match(execFileSync("docker", ["port", container, "5432/tcp"], { encoding: "utf8" }), /:59242\b/);
  assert.match(execFileSync("docker", ["port", container.replace("_db_", "_kong_"), "8000/tcp"], { encoding: "utf8" }), /:59241\b/);
  function fixture(sql: string) {
    execFileSync("docker", ["exec", "-i", container, "psql", "-Xq", "-v", "ON_ERROR_STOP=1", "-U", "postgres", "-d", "postgres"],
      { input: sql, stdio: ["pipe", "ignore", "pipe"] });
  }
  const department = crypto.randomUUID(), other = crypto.randomUUID();
  fixture(`insert into public.departments(id,name,slug) values ('${department}','اجتماعات تجريبية ${department}','${department}'),('${other}','قسم آخر ${other}','${other}');`);
  let lose = "", remaining = 0, refuseReplay = false;
  const calls: { name: string; body: Record<string, unknown>; status: number }[] = [];
  const localFetch: typeof fetch = async (input, init) => {
    const target = new URL(input instanceof Request ? input.url : String(input));
    assert.equal(target.origin, url);
    if (refuseReplay && remaining === 0 && target.pathname.endsWith("/" + lose)) {
      refuseReplay = false;
      return Response.json({ code: "PGRST301", message: "local test session refresh" }, { status: 401 });
    }
    const response = await fetch(input, init);
    if (target.pathname.includes("/rpc/")) {
      const name = target.pathname.split("/").pop()!;
      calls.push({ name, body: JSON.parse(String(init?.body ?? "{}")), status: response.status });
      if (name === lose && remaining > 0 && response.ok) {
        remaining--; await response.arrayBuffer(); throw new TypeError("synthetic lost response");
      }
    }
    return response;
  };
  const cleanups: (() => void)[] = [];
  async function actor(role: string, dep: string | null) {
    const client = createClient(url, key!, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      global: { fetch: localFetch } });
    const { data, error } = await client.auth.signUp({ email: crypto.randomUUID() + "@example.com", password: crypto.randomUUID() });
    assert.ok(!error && data.session && data.user, "synthetic local signup must return an authenticated session");
    const id = data.user.id;
    fixture(`begin; select set_config('request.jwt.claim.role','service_role',true);
      update public.profiles set role='${role}', department_id=${dep ? "'" + dep + "'" : "null"}, is_active=true where id='${id}'; commit;`);
    const repo = createSupabaseMeetingRepository(id, client);
    cleanups.push(() => repo.dispose());
    return { client, repo };
  }
  try {
    const { repo: s, client } = await actor("department_supervisor", department);
    const { repo: m } = await actor("management", null);
    const { repo: outsider } = await actor("department_supervisor", other);
    const { repo: employee } = await actor("employee", department);
    const ctx = await s.context(), filter = { departmentId: department };
    assert.equal(ctx.primaryDepartment, department);
    assert.equal(ctx.role, "supervisor"); assert.equal((await m.context()).role, "management");
    assert.match(ctx.today, /^\d{4}-\d\d-\d\d$/);
    assert.deepEqual((await s.departments()).map(d => d.id), [department]);
    assert.equal((await s.page(filter, 0)).rows.length, 0);
    await assert.rejects(employee.context(), /صلاحية/);
    const points = ["أول", "ثان"].map(title => ({ id: crypto.randomUUID(), title, description: "وصف محلي" }));
    const body = { date: "2024-01-02", meeting_name: "اجتماع مسمّى", points };
    const week = "2044-12-31";
    const intent = {};
    lose = "save_meeting_output_working_with_name"; remaining = 2;
    const draft = () => s.create(week, body, false, intent);
    const pair = await Promise.allSettled([draft(), draft()]);
    assert.ok(pair.every(result => result.status === "rejected" && result.reason instanceof TransportFailure));
    const receipt = await draft();
    assert.equal(calls.filter(c => c.name === "create_meeting_output_with_name").length, 1);
    const retries = calls.filter(c => c.name === lose);
    assert.equal(retries.length, 3); assert.deepEqual(retries[0].body, retries[1].body); assert.deepEqual(retries[0].body, retries[2].body);
    assert.equal(Object.keys(receipt.added_points!).length, 2);
    const id = receipt.meeting_id;
    const saved = await s.get(id);
    assert.deepEqual(saved.points.map(p => p.point_id), points.map(p => receipt.added_points![p.id]));
    assert.equal(saved.public_ordinal, null); assert.equal(saved.operational_week_number, 54);
    assert.equal(saved.date, body.date); assert.equal(saved.week, week); assert.equal(saved.display_name, body.meeting_name);
    await assert.rejects(m.get(id), /غير موجود/); await assert.rejects(outsider.get(id), /غير موجود/);
    await assert.rejects(s.approved(id));
    const unnamed = await s.create(week, { ...body, meeting_name: null }, false);
    assert.equal((await s.get(unnamed.meeting_id)).display_name, "مسودة اجتماع – الأسبوع 54");
    assert.equal((await s.page({ ...filter, search: "مسودة اجتماع" }, 0)).rows.length, 0);
    const submitIntent = {};
    lose = "submit_meeting_output"; remaining = 2;
    const first = () => s.submit(id, saved.version, saved, submitIntent);
    const before = calls.filter(c => c.name === "save_meeting_output_working_with_name").length;
    await assert.rejects(first(), TransportFailure);
    await assert.rejects(s.save(id, saved.version, saved, submitIntent), TransportFailure);
    const submitted = await first();
    assert.equal(calls.filter(c => c.name === "save_meeting_output_working_with_name").length, before + 1);
    const baseline = await m.get(id);
    assert.equal(submitted.submission_no, 1); assert.equal(baseline.public_ordinal, 1);
    assert.equal(baseline.canEdit, false); assert.deepEqual(baseline.points, saved.points);
    await assert.rejects(s.save(id, saved.version, saved), EditConflict);
    await assert.rejects(m.review(id, 1, { decision: "returned", note: " " }));
    await m.review(id, 1, { decision: "returned", note: "ملاحظة عامة" });
    const reopen = createMeetingEditReader(s, () => {});
    const edit = await reopen(id, () => true); const again = await reopen(id, () => true);
    assert.deepEqual(again, edit); assert.ok(isEditableWorkingCopy(edit)); assert.equal(edit.note, "ملاحظة عامة");
    assert.equal(calls.filter(c => c.name === "begin_meeting_output_edit").length, 1);
    const updated = { ...edit, date: "2024-01-04", meeting_name: null, points: [
      { ...edit.points[0], title: "تعديل خاص" }, { id: crypto.randomUUID(), title: "مضاف", description: "" }] };
    const edited = await s.save(id, edit.version, updated);
    assert.ok(edited.added_points?.[updated.points[1].id]);
    await assert.rejects(s.save(id, edit.version, updated), EditConflict);
    assert.equal((await m.page({ ...filter, search: "تعديل خاص" }, 0)).rows.length, 0);
    assert.equal((await m.get(id)).display_name, body.meeting_name);
    const privateCopy = await reopen(id, () => true);
    assert.equal(privateCopy.points[0].id, edit.points[0].id);
    assert.equal(privateCopy.points[1].id, edited.added_points![updated.points[1].id]);
    await s.submit(id, privateCopy.version, privateCopy);
    const pending = await m.get(id);
    assert.equal(pending.comparison?.meeting_name?.current.meeting_name, null);
    assert.equal(pending.comparison?.points.length, 3); assert.equal(pending.comparison?.date?.after, updated.date);
    await assert.rejects(m.review(id, 1, { decision: "approved" }), ReviewConflict);
    await m.review(id, 2, { decision: "approved" });
    const doc = await m.approved(id);
    assert.equal(doc.display_name, "مخرجات الاجتماع الأول – الأسبوع 54");
    assert.equal(doc.public_ordinal, 1); assert.equal(doc.points[0].title, "تعديل خاص");
    await assert.rejects(s.save(id, privateCopy.version, updated), EditConflict);
    await Promise.all(Array.from({ length: 27 }, (_, i) => s.create(week, { ...body, meeting_name: "سجل " + i }, true)));
    const paged = { ...filter, week, date: body.date, search: "سجل", status: "pending" as const };
    const a = await m.page(paged, 0), b = await m.page(paged, a.nextOffset!);
    assert.equal(a.rows.length, 25); assert.equal(b.rows.length, 2); assert.equal(b.nextOffset, null);
    assert.equal(new Set([...a.rows, ...b.rows].map(r => r.id)).size, 27);
    const counts = (await m.departments(week)).find(d => d.id === department)!;
    assert.equal(counts.currentWeekCount, 28); assert.equal(counts.counts!.pending, 27);
    assert.equal((await outsider.page(filter, 0)).rows.length, 0);
    // The first create commits, its response is lost, and the gateway denies the replay.
    // Recovery must retain the original ID even though that second request never reached SQL.
    lose = "create_meeting_output_with_name"; remaining = 1; refuseReplay = true;
    const createIntent = {};
    const partial = { ...body, meeting_name: "استئناف", points: [{ ...points[0], title: " " }] };
    const resume = (copy = partial) => s.create(week, copy, false, createIntent);
    const countBefore = calls.filter(c => c.name === lose).length;
    await assert.rejects(resume(), TransportFailure);
    await assert.rejects(resume(), /تحقق/); // Real save rejects after create replay succeeds.
    const fixed = { ...partial, points: [{ ...partial.points[0], title: "تصحيح" }] };
    const recovered = await resume(fixed);
    const createCalls = calls.filter(c => c.name === lose).slice(countBefore);
    assert.equal(createCalls.length, 2); assert.deepEqual(createCalls[0].body, createCalls[1].body);
    const firstPoint = recovered.added_points![fixed.points[0].id];
    await s.save(recovered.meeting_id, recovered.edit_version, fixed);
    assert.equal((await s.get(recovered.meeting_id)).points[0].id, firstPoint);
    lose = "get_meeting_output"; remaining = 1;
    await assert.rejects(s.get(recovered.meeting_id), TransportFailure);
    const writesBefore = calls.length;
    assert.deepEqual(await resume(fixed), recovered); // A failed follow-up GET cannot repeat a completed intent.
    assert.equal(calls.length, writesBefore);
    assert.equal((await s.get(recovered.meeting_id)).points.length, 1);
    await client.auth.signOut({ scope: "local" });
    await assert.rejects(s.get(id));
    await assert.rejects(resume(fixed));
  } finally { for (const dispose of cleanups) dispose(); }
});
