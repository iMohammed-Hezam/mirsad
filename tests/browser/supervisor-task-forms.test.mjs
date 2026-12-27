// Run against an isolated local Supabase fixture and optimized local app.
// Supply an active narrow supervisor with a secondary membership, a broad supervisor
// from another department (>1000 tasks), and a supervisor of an inactive department.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import test from "node:test";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const { createClient } = require("@supabase/supabase-js");
function loopback(value) {
  const url = new URL(value);
  assert.equal(url.protocol, "http:");
  assert.ok(["127.0.0.1", "localhost"].includes(url.hostname));
  return url.origin;
}
const origin = loopback(process.env.FORM_TEST_APP_URL);
const api = loopback(process.env.FORM_TEST_SUPABASE_URL);
const storageKey = `sb-${new URL(api).hostname.split(".")[0]}-auth-token`;
const title = 'input[name="title"]';
const submit = 'form:has(input[name="title"]) button[type="submit"]:enabled';

async function account(email) {
  assert.match(email, /@example\.invalid$/);
  const client = createClient(api, process.env.FORM_TEST_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await client.auth.signInWithPassword({ email, password: process.env.FORM_TEST_PASSWORD });
  assert.equal(error, null);
  const profile = await client.from("profiles").select("role,department_id,is_active").eq("id", data.user.id).single();
  assert.equal(profile.data?.role, "department_supervisor");
  assert.equal(profile.data?.is_active, true);
  return { client, session: data.session, department: profile.data.department_id };
}

async function pageFor(t, browser, actor) {
  const context = await browser.newContext({
    baseURL: origin, locale: "ar-SA", serviceWorkers: "block",
    storageState: { cookies: [], origins: [{ origin, localStorage: [{ name: storageKey, value: JSON.stringify(actor.session) }] }] },
  });
  t.after(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  return page;
}

async function reverify(page, actor) {
  await page.evaluate(({ key, session }) => {
    const channel = new BroadcastChannel(key);
    channel.postMessage({ event: "USER_UPDATED", session });
    channel.close();
  }, { key: storageKey, session: actor.session });
}

async function referencePages(client, table, columns) {
  const rows = [];
  for (let start = 0;;) {
    const page = await client.from(table).select(columns).order("id").range(start, start + 199);
    assert.equal(page.error, null);
    if (!page.data.length) return rows;
    rows.push(...page.data);
    start += page.data.length;
  }
}

test("supervisor forms keep authorization, draft values, navigation and committed mutations consistent", async t => {
  const first = await account(process.env.FORM_TEST_SUPERVISOR);
  const other = await account(process.env.FORM_TEST_OTHER_SUPERVISOR);
  assert.notEqual(first.department, other.department);
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
    args: ["--disable-background-networking", "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1"] });
  t.after(() => browser.close());
  const selected = await first.client.from("tasks").select("id,title").eq("department_id", first.department)
    .eq("approval_status", "approved").eq("routing_status", "not_required").is("archived_at", null)
    .is("deleted_at", null).is("parent_task_id", null).order("id").limit(1).single();
  assert.equal(selected.error, null);
  const edit = `/tasks/${selected.data.id}/edit`;

  await t.test("failed references retry without enabling submit or replacing typed input", async t => {
    const p = await pageFor(t, browser, first);
    let fail = true;
    const forbidden = [];
    p.on("request", r => {
      const url = new URL(r.url());
      if (url.pathname.endsWith("/app_current_date") || url.pathname.endsWith("/task_messages")) forbidden.push(url.pathname);
    });
    await p.route(url => url.origin === api && url.pathname.endsWith("/system_settings") &&
      url.searchParams.get("select")?.startsWith("task_timer_enabled,"), route =>
      fail ? route.fulfill({ status: 400, contentType: "application/json", body: '{"message":"synthetic failed read"}' }) : route.continue());
    await p.goto("/tasks/new");
    await p.locator(title).fill("مسودة محلية للاختبار");
    const retry = p.getByRole("button", { name: "إعادة تحميل مراجع النموذج" });
    await retry.waitFor();
    assert.equal(await p.locator(submit).count(), 0);
    fail = false;
    await retry.click();
    await p.locator(submit).waitFor();
    assert.equal(await p.locator(title).inputValue(), "مسودة محلية للاختبار");
    assert.equal(await p.locator('select[name="departmentId"]').inputValue(), first.department);
    assert.deepEqual(forbidden, []);
  });

  await t.test("direct edit, refresh, list navigation and back/forward preserve the correct task", async t => {
    const p = await pageFor(t, browser, first);
    await p.goto(edit);
    await p.locator(submit).waitFor();
    assert.equal(await p.locator(title).inputValue(), selected.data.title);
    await p.reload();
    await p.locator(submit).waitFor();
    assert.equal(await p.locator(title).inputValue(), selected.data.title);
    await p.locator('main a[href="/tasks"]').first().click();
    await p.waitForURL("**/tasks");
    await p.goBack();
    await p.locator(submit).waitFor();
    assert.equal(await p.locator(title).inputValue(), selected.data.title);
    await p.goForward();
    await p.waitForURL("**/tasks");
    await p.locator('a[href="/tasks/new"]:visible').first().click();
    await p.locator(submit).waitFor();
    assert.equal(await p.locator(title).inputValue(), "");
    await p.locator('a[href="/department"]:visible').first().click();
    await p.getByRole("heading", { name: "مساهمة القسم والمهام المشتركة" }).waitFor();
  });

  await t.test("different department cannot open the selected task for editing", async t => {
    const p = await pageFor(t, browser, other);
    await p.goto(edit);
    await p.getByText(/تعذر العثور على المهمة المطلوبة|ليس لديك صلاحية تعديل هذه المهمة/).first().waitFor();
    assert.equal(await p.locator(title).count(), 0);
    assert.equal(await p.locator(submit).count(), 0);
  });

  await t.test("late task response cannot restore another supervisor's form", async t => {
    const p = await pageFor(t, browser, first);
    let release, captured;
    const hold = new Promise(resolve => { release = resolve; });
    const received = new Promise(resolve => { captured = resolve; });
    let firstRead = true;
    await p.route(url => url.origin === api && url.pathname.endsWith("/tasks") &&
      url.searchParams.get("id") === "eq." + selected.data.id, async route => {
      if (!firstRead) return route.continue();
      firstRead = false;
      const response = await route.fetch();
      captured();
      await hold;
      await route.fulfill({ response }).catch(() => {});
    });
    await p.goto(edit);
    try {
      await received;
      // Model the SDK's cross-tab sign-in notification without persisting any
      // credential beyond this throwaway browser context.
      await p.evaluate(({ storageKey, session }) => {
        localStorage.setItem(storageKey, JSON.stringify(session));
        const channel = new BroadcastChannel(storageKey);
        channel.postMessage({ event: "SIGNED_IN", session });
        channel.close();
      }, { storageKey, session: other.session });
      await p.getByText(/تعذر العثور على المهمة المطلوبة|ليس لديك صلاحية تعديل هذه المهمة/).first().waitFor();
    } finally { release(); }
    await p.waitForTimeout(180);
    assert.equal(await p.locator(title).count(), 0);
  });

  await t.test("dashboard return loads the complete scoped workspace before navigation back to create", async t => {
    const p = await pageFor(t, browser, other);
    await p.goto("/tasks/new");
    await p.locator(submit).waitFor();
    await p.locator('a[href="/department"]:visible').first().click();
    await p.getByRole("heading", { name: "مساهمة القسم والمهام المشتركة" }).waitFor();
    const current = await p.waitForFunction(() => {
      const main = document.querySelector("main");
      const key = main && Object.keys(main).find(name => name.startsWith("__reactFiber$"));
      for (let fiber = key && main[key]; fiber; fiber = fiber.return) {
        const state = fiber.memoizedProps?.value;
        if (state?.isHydrated && Array.isArray(state.allTasks)) {
          return { memberships: state.currentUser.departmentIds, tasks: state.allTasks.map(t => [t.id, [...t.assigneeIds].sort()]) };
        }
      }
      return false;
    }, null, { timeout: 30000 });
    const workspace = await current.jsonValue();
    const tasks = await referencePages(other.client, "tasks", "id,department_id,requesting_department_id,deleted_at");
    const links = await referencePages(other.client, "task_assignees", "id,task_id,profile_id");
    const assignments = new Map();
    for (const row of links) {
      if (!assignments.has(row.task_id)) assignments.set(row.task_id, []);
      assignments.get(row.task_id).push(row.profile_id);
    }
    const expected = tasks.filter(row => !row.deleted_at && (workspace.memberships.includes(row.department_id) ||
      workspace.memberships.includes(row.requesting_department_id) || assignments.get(row.id)?.includes(other.session.user.id)))
      .map(row => [row.id, (assignments.get(row.id) ?? []).sort()]);
    assert.ok(expected.length > 1000, "use a broad supervisor to cover the PostgREST row limit");
    const sorted = values => values.sort(([left], [right]) => left.localeCompare(right));
    assert.deepEqual(sorted(workspace.tasks), sorted(expected));
    t.diagnostic(`verified ${expected.length} tasks and ${expected.reduce((total, [, ids]) => total + ids.length, 0)} assignment pairs`);
    await p.locator('a[href="/tasks"]:visible').first().click();
    await p.locator('a[href="/tasks/new"]:visible').first().click();
    await p.locator(submit).waitFor();
  });

  await t.test("the atomic workspace includes secondary reports and a failed return stays gated until retry", async t => {
    const p = await pageFor(t, browser, first);
    const heading = p.getByRole("heading", { name: "مساهمة القسم والمهام المشتركة" });
    const full = p.waitForResponse(response => response.url().endsWith("/rpc/read_supervisor_workspace") && response.status() === 200);
    await p.goto("/department");
    const envelope = await (await full).json();
    assert.equal(envelope.status, "full");
    assert.ok(Array.isArray(envelope.data.task_non_completion_reports));
    await heading.waitFor();
    await p.locator('a[href="/tasks"]:visible').first().click();
    await p.locator('a[href="/tasks/new"]:visible').first().click();
    await p.locator(submit).waitFor();

    let failRead, started;
    const blocked = new Promise(resolve => { failRead = resolve; });
    const reading = new Promise(resolve => { started = resolve; });
    let coreReads = 0;
    p.on("request", req => {
      const url = new URL(req.url());
      if (req.method() === "GET" && url.pathname.endsWith("/task_assignees") &&
          url.searchParams.get("select") === "id,task_id") coreReads++;
    });
    let injectFailure = true;
    await p.route(url => url.origin === api && url.pathname.endsWith("/rpc/read_supervisor_workspace"), async route => {
      if (!injectFailure) return route.continue();
      assert.ok(route.request().postDataJSON()?.p_reference);
      started();
      await blocked;
      await route.fulfill({ status: 503, contentType: "application/json", body: '{"message":"fixture read failure"}' });
    });
    try {
      await p.locator('a[href="/department"]:visible').first().click();
      await Promise.race([reading, p.waitForTimeout(10000).then(() => { throw Error("return read did not start"); })]);
      assert.equal(await heading.count(), 0);
      await p.evaluate(() => window.dispatchEvent(new Event("focus")));
      assert.equal(await heading.count(), 0);
    } finally { failRead(); }
    const retry = p.getByRole("button", { name: /إعادة المحاولة/ }).first();
    await retry.waitFor();
    assert.equal(await heading.count(), 0);
    injectFailure = false;
    await retry.click();
    await heading.waitFor();
    assert.equal(coreReads, 0, "the fresh full workspace makes a second Core read unnecessary");
  });

  await t.test("a delayed fresh inbox stays gated and completes independently on dashboard return", async t => {
    const p = await pageFor(t, browser, first);
    const bell = p.getByRole("button", { name: /^الإشعارات/ });
    const heading = p.getByRole("heading", { name: "مساهمة القسم والمهام المشتركة" });
    await p.goto("/department");
    await heading.waitFor();
    await p.locator('a[href="/tasks"]:visible').first().click();
    await p.locator("main table").first().waitFor();
    await p.locator('a[href="/tasks/new"]:visible').first().click();
    await p.locator(submit).waitFor();
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    const matches = url => url.origin === api && url.pathname.endsWith("/notifications");
    await p.route(matches, async route => { await gate; await route.continue().catch(() => undefined); });
    try {
      await p.locator('a[href="/department"]:visible').first().click();
      await heading.waitFor();
      assert.equal(await bell.isDisabled(), true);
    } finally { release(); }
    await p.getByRole("button", { name: /^الإشعارات(?:$|، [0-9]+ غير مقروءة)/ }).waitFor();
    assert.equal(await bell.isEnabled(), true);
  });

  await t.test("revalidated secondary membership resets the old scope, primary department and role changes remove edit access", async t => {
    const p = await pageFor(t, browser, first);
    await p.goto(edit);
    await p.locator(submit).waitFor();
    await p.locator(title).fill("مسودة للنطاق السابق");
    const own = first.session.user.id;
    let checkedMembership = false;
    // Simulate the next verified profile response locally without changing any database entitlement.
    await p.route(url => url.origin === api && url.pathname.endsWith("/profile_departments") &&
      url.searchParams.get("profile_id") === "eq." + own, async route => {
      const response = await route.fetch();
      const rows = await response.json();
      checkedMembership ||= rows.some(row => row.department_id !== first.department);
      await route.fulfill({ response, json: rows.filter(row => row.department_id === first.department) });
    });
    await reverify(p, first);
    await p.waitForFunction(({ selector, value }) => document.querySelector(selector)?.value === value,
      { selector: title, value: selected.data.title });
    assert.ok(checkedMembership);
    let revokedRole = false;
    await p.route(url => url.origin === api && url.pathname.endsWith("/profiles") &&
      url.searchParams.get("id") === "eq." + own, async route => {
      const response = await route.fetch();
      const body = await response.json();
      const narrow = row => ({ ...row, department_id: other.department, ...(revokedRole ? { role: "hr" } : {}) });
      await route.fulfill({ response, json: Array.isArray(body) ? body.map(narrow) : narrow(body) });
    });
    await reverify(p, first);
    await p.getByText(/تعذر العثور على المهمة المطلوبة|ليس لديك صلاحية تعديل هذه المهمة/).first().waitFor();
    assert.equal(await p.locator(title).count(), 0);
    revokedRole = true;
    await reverify(p, first);
    await p.waitForURL(url => url.pathname !== edit);
    assert.equal(await p.locator(title).count(), 0);
  });

  await t.test("expired and revoked local session cannot restore the form", async t => {
    const disposable = await account(process.env.FORM_TEST_SUPERVISOR);
    const p = await pageFor(t, browser, disposable);
    await p.goto(edit);
    await p.locator(submit).waitFor();
    assert.equal((await disposable.client.auth.signOut({ scope: "local" })).error, null);
    await p.evaluate(key => {
      const session = JSON.parse(localStorage.getItem(key));
      session.expires_at = Math.floor(Date.now() / 1000) - 120;
      localStorage.setItem(key, JSON.stringify(session));
    }, storageKey);
    await p.reload();
    await p.waitForURL("**/login");
    assert.equal(await p.locator(title).count(), 0);
  });

  await t.test("inactive primary department cannot make a new task submittable", async t => {
    const inactive = await account(process.env.FORM_TEST_INACTIVE_DEPARTMENT_SUPERVISOR);
    const p = await pageFor(t, browser, inactive);
    await p.goto("/tasks/new");
    await p.locator(title).fill("اختبار القسم غير النشط");
    await p.getByText("القسم غير متاح لهذه المهمة.").waitFor();
    assert.equal(await p.locator('select[name="departmentId"]').inputValue(), "");
    assert.equal(await p.locator(submit).count(), 0);
  });

  await t.test("real local create, edit and subtask writes reconcile under the supervisor's RLS", async t => {
    const p = await pageFor(t, browser, first);
    const name = "اختبار محلي " + randomUUID();
    await p.goto("/tasks/new");
    await p.locator(title).fill(name);
    await p.locator(submit).waitFor();
    const goals = await first.client.from("goals").select("id").eq("department_id", first.department)
      .eq("approval_status", "approved").neq("status", "cancelled").is("deleted_at", null).is("archived_at", null);
    assert.equal(goals.error, null);
    const goalIds = goals.data.map(row => row.id).sort();
    assert.ok(goalIds.length > 0, "fixture requires an eligible goal");
    const goal = p.locator('select[name="goalId"]');
    assert.deepEqual(await goal.locator("option").evaluateAll(rows => rows.map(row => row.value).filter(Boolean).sort()), goalIds);
    await goal.selectOption(goalIds[0]);
    await p.locator('select[name="executionMode"]').selectOption("employee");
    const employee = p.locator('select[name="employeeAssigneeId"]');
    const employeeId = await employee.locator('option:not([value=""])').first().getAttribute("value");
    await employee.selectOption(employeeId);
    await p.locator(submit).click();
    await p.waitForURL(url => /^\/tasks\/[\da-f-]{36}$/.test(url.pathname));
    const id = new URL(p.url()).pathname.split("/").pop();
    const read = () => first.client.from("tasks").select("id,title,parent_task_id,goal_id").eq("id", id).single();
    const persisted = await read();
    assert.equal(persisted.data?.title, name);
    assert.equal(persisted.data?.goal_id, goalIds[0]);
    const linked = await first.client.from("task_assignees").select("profile_id").eq("task_id", id);
    assert.equal(linked.error, null);
    assert.deepEqual(linked.data.map(row => row.profile_id), [employeeId]);
    await p.locator(`a[href="/tasks/${id}/edit"]:visible`).first().click();
    await p.locator(title).fill(name + " معدل");
    await p.locator(submit).click();
    await p.waitForURL("**/tasks/" + id);
    assert.equal((await read()).data?.title, name + " معدل");
    await p.getByRole("button", { name: "إضافة مهمة تفصيلية" }).click();
    const modal = p.getByRole("dialog");
    await modal.locator(title).fill(name + " تفصيل");
    await modal.locator('button[type="submit"]').click();
    await modal.waitFor({ state: "hidden" });
    const children = await first.client.from("tasks").select("id,parent_task_id,title").eq("parent_task_id", id);
    assert.equal(children.error, null);
    assert.deepEqual(children.data.map(x => [x.title, x.parent_task_id]), [[name + " تفصيل", id]]);
    await p.locator(`main a[href="/tasks/${children.data[0].id}"]`).first().waitFor();
  });
});
