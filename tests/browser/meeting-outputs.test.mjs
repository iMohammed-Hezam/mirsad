// Opt-in acceptance test for a disposable local Supabase project with the Phase 2.C inbox schema.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import test from "node:test";
import { createClient } from "@supabase/supabase-js";

const app = new URL(process.env.MEETING_APP_URL ?? "http://127.0.0.1:4392");
const db = "http://127.0.0.1:59241";
const key = process.env.MEETING_LOCAL_PUBLIC_KEY;
const container = process.env.MEETING_DISPOSABLE_DB;
const { chromium, expect } = createRequire(import.meta.url)("playwright/test");

test("integrated Arabic meeting register, scoped inbox links and direct URL boundaries", {
  skip: !key || !container, timeout: 150000,
}, async () => {
  assert.ok(app.protocol === "http:" && ["127.0.0.1", "localhost"].includes(app.hostname));
  assert.match(container, /^supabase_db_meeting-b1-[a-z0-9]+$/);
  assert.match(execFileSync("docker", ["port", container, "5432/tcp"], { encoding: "utf8" }), /:59242\b/);
  assert.match(execFileSync("docker", ["port", container.replace("_db_", "_kong_"), "8000/tcp"], { encoding: "utf8" }), /:59241\b/);
  const sql = statement => execFileSync("docker", ["exec", "-i", container, "psql", "-XqAt", "-v",
    "ON_ERROR_STOP=1", "-U", "postgres"], { input: statement, encoding: "utf8" }).trim();
  const dep = crypto.randomUUID(), other = crypto.randomUUID();
  sql(`insert into public.departments(id,name,slug) values ('${dep}','قسم الاجتماع المحلي ${dep}','${dep}'),('${other}','قسم ثان محلي ${other}','${other}');`);
  async function actor(role, department, secondary) {
    const client = createClient(db, key, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data, error } = await client.auth.signUp({ email: crypto.randomUUID() + "@example.com", password: crypto.randomUUID() });
    assert.ok(!error && data.session);
    const id = data.user.id;
    sql(`begin; set local request.jwt.claim.role='service_role'; update public.profiles set role='${role}',
      is_active=true, department_id=${department ? "'" + department + "'" : "null"} where id='${id}';
      ${secondary ? "insert into public.profile_departments(profile_id,department_id) values ('" + id + "','" + secondary + "') on conflict do nothing;" : ""} commit;`);
    return { id, session: data.session, client };
  }
  async function rpc(client, name, args = {}) {
    const { data, error } = await client.rpc(name, args);
    assert.ok(!error, name + " " + (error?.code ?? ""));
    return data;
  }
  const supervisor = await actor("department_supervisor", dep);
  const manager = await actor("management", null);
  const outsider = await actor("department_supervisor", other, dep);
  const employee = await actor("employee", dep);
  const { week_start, today } = await rpc(supervisor.client, "get_meeting_output_context");
  const title = "اجتماع الربط " + crypto.randomUUID();
  const create = meetingName => rpc(supervisor.client, "create_meeting_output_with_name", {
    p_request_id: crypto.randomUUID(), p_week_start: week_start, p_meeting_date: today, p_meeting_name: meetingName,
  });
  const draft = await create("مسودة خاصة");
  const created = await create(title);
  const id = created.meeting_id;
  const saved = await rpc(supervisor.client, "save_meeting_output_working_with_name", { p_meeting_id: id,
    p_expected_edit_version: created.edit_version, p_request_id: crypto.randomUUID(), p_meeting_date: today,
    p_meeting_name: title, p_points: [{ client_id: crypto.randomUUID(), title: "نقطة للاعتماد", description: "" }] });
  await rpc(supervisor.client, "submit_meeting_output", { p_request_id: crypto.randomUUID(),
    p_meeting_id: id, p_expected_edit_version: saved.edit_version });
  assert.equal(sql("select tgenabled from pg_trigger where tgname='deliver_meeting_output_notifications';"), "D");
  // Insert a sample inbox row directly. Generation remains disabled for the whole test.
  sql(`insert into public.notifications(notification_type, recipient_id, actor_id, meeting_id, submission_no, title, message)
    values ('meeting_output_submitted','${manager.id}','${supervisor.id}','${id}',1,'اجتماع للمراجعة','افتح تفاصيل الاجتماع');`);
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE });
  async function pageFor(user, width) {
    const context = await browser.newContext({ viewport: { width, height: 860 }, locale: "ar-SA",
      storageState: { cookies: [], origins: [{ origin: app.origin, localStorage: [
        { name: "sb-127-auth-token", value: JSON.stringify(user.session) },
      ] }] } });
    const page = await context.newPage();
    page.setDefaultTimeout(30000);
    const reads = [];
    page.on("request", request => {
      const u = new URL(request.url());
      if (u.origin === db && u.pathname.startsWith("/rest/v1/")) reads.push(u.pathname.slice(9));
    });
    return { page, reads };
  }
  const href = (meetingId, submission) => "/meeting-outputs?meeting=" + meetingId + "&submission=" + submission;
  const go = (page, path) => page.goto(new URL(path, app).href, { waitUntil: "domcontentloaded", timeout: 60000 });
  try {
    const { page: m, reads } = await pageFor(manager, 390);
    await go(m, "/meeting-outputs");
    await m.getByLabel("تصفية القسم").waitFor();
    assert.equal(await m.locator("html").getAttribute("dir"), "rtl");
    assert.ok(await m.locator('a[href="/meeting-outputs"]').count());
    assert.ok(await m.locator('a[href="/plan-setup"]').count());
    await m.getByRole("button", { name: /^الإشعارات/ }).click();
    await m.locator('a[href="' + href(id, 1) + '"]').click();
    await m.getByRole("dialog").getByRole("heading", { name: title }).waitFor();
    assert.equal(reads.filter(n => n === "rpc/get_meeting_output").length, 1);
    assert.equal(reads.filter(n => n === "rpc/get_meeting_output_context").length, 1);
    assert.equal(reads.includes("rpc/begin_meeting_output_edit"), false);
    assert.equal(await m.getByRole("button", { name: "تصدير PDF" }).count(), 0);
    await m.emulateMedia({ media: "print" });
    await expect(m.getByRole("dialog")).toBeHidden();
    await m.emulateMedia({ media: "screen" });
    await m.getByRole("button", { name: "اعتماد الاجتماع" }).click();
    await m.getByRole("button", { name: "تأكيد الاعتماد النهائي" }).click();
    await expect(m.getByRole("dialog")).toHaveCount(0);
    await go(m, href(id, 1));
    await m.getByRole("button", { name: "تصدير PDF" }).waitFor();
    assert.equal(reads.filter(n => n === "rpc/get_approved_meeting_output").length, 1);
    await m.emulateMedia({ media: "print" });
    await expect(m.locator("[data-approved-meeting]")).toBeVisible();
    await m.emulateMedia({ media: "screen" });
    await go(m, href(id, 99));
    await m.getByText("تعذر فتح الإرسال المطلوب.", { exact: false }).waitFor();
    await go(m, href(draft.meeting_id, 1));
    await m.getByRole("dialog").getByRole("alert").waitFor();
    assert.equal(await m.getByText("مسودة خاصة", { exact: true }).count(), 0);
    const { page: s, reads: ownReads } = await pageFor(supervisor, 1360);
    await go(s, "/meeting-outputs");
    await s.getByRole("heading", { name: "مسودة خاصة", exact: true }).waitFor();
    await s.getByRole("button", { name: "اجتماع جديد" }).waitFor();
    await s.evaluate(() => window.dispatchEvent(new Event("focus")));
    assert.equal(ownReads.filter(n => n === "rpc/list_meeting_outputs").length, 1);
    assert.equal(ownReads.includes("weekly_plans"), false);
    assert.equal(ownReads.includes("goal_approval_events"), false);
    const { page: o } = await pageFor(outsider, 390);
    await go(o, href(id, 1));
    await o.getByRole("dialog").getByRole("alert").waitFor();
    assert.equal(await o.getByText(title, { exact: true }).count(), 0);
    const { page: e, reads: deniedReads } = await pageFor(employee, 390);
    await go(e, href(id, 1));
    await e.waitForURL(url => url.pathname === "/employee");
    assert.equal(deniedReads.some(n => n.includes("meeting_output")), false);
    assert.equal(await e.locator('a[href="/meeting-outputs"]').count(), 0);
  } finally { await browser.close(); }
});
