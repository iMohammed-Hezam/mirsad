// Use a disposable local employee with at least one supervisor-assigned task
// created by someone else. The supervisor must be allowed to manage its assignees.
import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const { createClient } = require("@supabase/supabase-js");
function loopback(input) {
  const url = new URL(input);
  assert.equal(url.protocol, "http:");
  assert.ok(["localhost", "127.0.0.1"].includes(url.hostname));
  return url.origin;
}
const origin = loopback(process.env.FORM_TEST_APP_URL);
const api = loopback(process.env.FORM_TEST_SUPABASE_URL);

async function account(email, role) {
  assert.match(email, /@example\.invalid$/);
  const client = createClient(api, process.env.FORM_TEST_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const auth = await client.auth.signInWithPassword({ email, password: process.env.FORM_TEST_PASSWORD });
  assert.equal(auth.error, null);
  const profile = await client.from("profiles").select("role,is_active").eq("id", auth.data.user.id).single();
  assert.equal(profile.data?.role, role);
  assert.equal(profile.data?.is_active, true);
  return { client, id: auth.data.user.id, session: auth.data.session };
}
test("an employee refresh from an old visit cannot restore a revoked assignment", async t => {
  const employee = await account(process.env.REFRESH_TEST_EMPLOYEE, "employee");
  const supervisor = await account(process.env.FORM_TEST_SUPERVISOR, "department_supervisor");
  const link = await supervisor.client.from("task_assignees").select("id,task_id,created_at")
    .eq("profile_id", employee.id).order("id").limit(1).single();
  assert.equal(link.error, null);
  const id = link.data.task_id;
  const read = async () => {
    const r = await employee.client.from("tasks").select("id,created_by").eq("id", id).maybeSingle();
    assert.equal(r.error, null);
    return r.data;
  };
  assert.notEqual((await read()).created_by, employee.id);
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
    args: ["--disable-background-networking", "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1"] });
  t.after(() => browser.close());
  const key = `sb-${new URL(api).hostname.split(".")[0]}-auth-token`;
  const context = await browser.newContext({ baseURL: origin, serviceWorkers: "block", storageState: {
    cookies: [], origins: [{ origin, localStorage: [{ name: key, value: JSON.stringify(employee.session) }] }],
  } });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  await page.addInitScript(() => {
    window.employeeStore = () => {
      const main = document.querySelector("main");
      const key = main && Object.keys(main).find(k => k.startsWith("__reactFiber$"));
      let node = key && main[key];
      let root = node;
      while (root?.return) root = root.return;
      if (root && root.stateNode.current !== root) node = node.alternate;
      for (let f = node; f; f = f.return) {
        const v = f.memoizedProps?.value;
        if (v?.isHydrated && v.currentUser?.role === "employee") return v;
      }
    };
    window.employeeWork = () => window.employeeStore()?.allTasks.map(t => t.id);
  });
  const finished = [];
  const started = [];
  page.on("console", msg => {
    const prefix = "[legacy-snapshot] ";
    if (msg.text().startsWith(prefix)) {
      const metric = JSON.parse(msg.text().slice(prefix.length));
      if (metric.event === "finish") finished.push(metric);
      else started.push([metric.trigger, metric.activeRoute]);
    }
  });
  let fail = true;
  await page.route(url => url.origin === api && url.pathname.endsWith("/task_messages"), route =>
    fail ? route.fulfill({ status: 400, contentType: "application/json", body: '{"message":"fixture read failure"}' }) : route.continue());
  await page.goto("/my-tasks");
  const retry = page.getByRole("button", { name: "إعادة المحاولة", exact: true });
  await retry.waitFor();
  assert.equal(await page.evaluate(() => Boolean(window.employeeWork())), false);
  fail = false;
  await retry.click();
  await page.waitForFunction(id => window.employeeWork()?.includes(id), id);
  assert.ok(finished.some(m => m.trigger === "initial" && !m.success));
  assert.ok(finished.some(m => m.trigger === "initial" && m.success));
  await page.goto("/employee");
  await page.waitForFunction(id => window.employeeWork()?.includes(id), id);
  let captured, release;
  const hold = new Promise(resolve => { release = resolve; });
  const received = new Promise(resolve => { captured = resolve; });
  let held = false;
  await page.route(url => url.origin === api && url.pathname.endsWith("/tasks") &&
    url.searchParams.get("select") === "*", async route => {
    if (held) return route.continue();
    held = true;
    const response = await route.fetch();
    captured();
    await hold;
    await route.fulfill({ response }).catch(() => undefined);
  });
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  let removed = false;
  try {
    let timeout;
    try {
      await Promise.race([received, new Promise((_, reject) => {
        timeout = setTimeout(() => reject(new Error("Employee task read did not start")), 15000);
      })]);
    } finally { clearTimeout(timeout); }
    const revoked = await supervisor.client.from("task_assignees").delete().eq("id", link.data.id).select("id").single();
    assert.equal(revoked.error, null);
    removed = true;
    assert.equal(await read(), null);
    await page.locator('a[href="/my-tasks"]:visible').first().click();
    await page.waitForURL("**/my-tasks");
    await page.getByRole("heading", { name: "مهامي", exact: true }).waitFor();
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    const absent = id => { const ids = window.employeeWork(); return Array.isArray(ids) && !ids.includes(id); };
    try {
      await page.waitForFunction(absent, id);
    } catch (error) {
      t.diagnostic(JSON.stringify({ started, finished: finished.map(m => [m.trigger, m.activeRoute, m.success]),
        visibleTasks: await page.evaluate(() => window.employeeWork()?.length) }));
      throw error;
    }
    release();
    for (let i = 0; i < 300 && !finished.some(m => m.trigger === "focus" && m.activeRoute === "/employee"); i++) {
      await page.waitForTimeout(50);
    }
    assert.ok(finished.some(m => m.trigger === "focus" && m.activeRoute === "/employee"));
    assert.equal(await page.evaluate(absent, id), true);
    assert.equal(await read(), null);
  } finally {
    release();
    if (removed) {
      const restore = await supervisor.client.from("task_assignees").insert({ ...link.data, profile_id: employee.id });
      assert.equal(restore.error, null);
      assert.equal((await read())?.id, id);
    }
  }
  await t.test("a confirmed employee submission survives an older in-flight snapshot", async () => {
    await page.goto("/employee");
    await page.waitForFunction(id => window.employeeWork()?.includes(id), id);
    let unblock;
    const gate = new Promise(resolve => { unblock = resolve; });
    let parked = false;
    await page.route(url => url.origin === api && url.pathname.endsWith("/system_settings"), async route => {
      if (parked) return route.continue();
      const response = await route.fetch();
      parked = true;
      await gate;
      await route.fulfill({ response }).catch(() => undefined);
    });
    const from = finished.length;
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    try {
      for (let i = 0; i < 300 && !parked; i++) await page.waitForTimeout(50);
      assert.ok(parked, "hold the pre-mutation read");
      const created = await page.evaluate(async () => {
        const store = window.employeeStore();
        const today = new Date().toISOString().slice(0, 10);
        const task = await store.submitEmployeeTask({
          departmentId: store.currentUser.departmentId, title: "Local refresh test " + crypto.randomUUID(),
          notes: "", priority: "medium", plannedDate: today, dueDate: today,
        });
        return task.id;
      });
      await page.waitForFunction(id => window.employeeWork()?.includes(id), created);
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      unblock();
      for (let i = 0; i < 300 && !finished.slice(from).some(m => m.trigger === "mutation"); i++) {
        await page.waitForTimeout(50);
      }
      assert.deepEqual(finished.slice(from).map(m => [m.trigger, m.success]), [["focus", true], ["mutation", true]]);
      assert.equal(await page.evaluate(id => window.employeeWork()?.includes(id), created), true);
      const saved = await employee.client.from("tasks").select("id,created_by").eq("id", created).single();
      assert.equal(saved.error, null);
      assert.deepEqual(saved.data, { id: created, created_by: employee.id });
    } finally { unblock(); }
  });
});

test("employee dashboard withholds partial task pages and retries the entire scope", {
  skip: process.env.REFRESH_TEST_BROAD_EMPLOYEE ? false : "Requires a local employee with multiple task pages",
}, async t => {
  const employee = await account(process.env.REFRESH_TEST_BROAD_EMPLOYEE, "employee");
  const mine = new Set();
  for (let offset = 0; ; offset += 250) {
    const { data, error } = await employee.client.from("task_assignees").select("task_id")
      .eq("profile_id", employee.id).order("id").range(offset, offset + 249);
    assert.equal(error, null);
    for (const link of data) mine.add(link.task_id);
    if (!data.length) break;
  }
  const expected = [];
  for (let offset = 0; ; offset += 250) {
    const { data, error } = await employee.client.from("tasks").select("id,created_by")
      .order("id").range(offset, offset + 249);
    assert.equal(error, null);
    for (const row of data) if (row.created_by === employee.id || mine.has(row.id)) expected.push(row.id);
    if (!data.length) break;
  }
  assert.ok(expected.length > 2000);
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
    args: ["--disable-background-networking", "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1"] });
  t.after(() => browser.close());
  const key = `sb-${new URL(api).hostname.split(".")[0]}-auth-token`;
  const page = await browser.newPage({ baseURL: origin, serviceWorkers: "block", storageState: {
    cookies: [], origins: [{ origin, localStorage: [{ name: key, value: JSON.stringify(employee.session) }] }],
  } });
  await page.addInitScript(() => {
    window.currentStore = () => {
      const main = document.querySelector("main");
      let node = main[Object.keys(main).find(k => k.startsWith("__reactFiber$"))];
      let root = node;
      while (root.return) root = root.return;
      if (root.stateNode.current !== root) node = node.alternate;
      for (; node; node = node.return) {
        const store = node.memoizedProps?.value;
        if (store?.sessionAccess) return store;
      }
    };
  });
  let fail = true, starts = 0, rejected = 0;
  await page.route(url => url.origin === api && url.pathname.endsWith("/tasks") &&
    url.searchParams.has("mine.profile_id"), route => {
    if (!new URL(route.request().url()).searchParams.has("id")) starts++;
    else if (fail) {
      rejected++;
      return route.fulfill({ status: 500, contentType: "application/json", body: '{"code":"57014","message":"fixture page failure"}' });
    }
    return route.continue();
  });
  await page.goto("/employee");
  const retry = page.getByRole("button", { name: "إعادة المحاولة", exact: true });
  await retry.first().waitFor();
  assert.equal(rejected, 1);
  assert.equal(await page.getByText("مهمتك التالية", { exact: true }).count(), 0);
  fail = false;
  await retry.first().click();
  await page.getByText("مهمتك التالية", { exact: true }).waitFor();
  assert.equal(starts, 2);
  const ids = await page.evaluate(() => window.currentStore().allTasks.map(task => task.id).sort());
  assert.deepEqual(ids, expected);
  if (process.env.REFRESH_TEST_DENSE_TIMERS === "1") {
    for (const [table, field, end] of [
      ["task_time_entries", "timeEntries", "stopped_at"],
      ["task_time_pauses", "timePauses", "ended_at"],
    ]) await t.test(`partial ${table} page is rejected and retry restores complete history`, async () => {
      const reference = [];
      const taskIds = new Set(expected);
      for (let offset = 0; ; offset += 250) {
        const { data, error } = await employee.client.from(table).select("*").eq("profile_id", employee.id)
          .order("created_at").order("id").range(offset, offset + 249);
        assert.equal(error, null);
        for (const row of data) if (taskIds.has(row.task_id)) {
          reference.push([row.id, row.task_id, row.profile_id, row.started_at, row[end], row.duration_seconds, row.created_at]);
        }
        if (!data.length) break;
      }
      assert.ok(reference.length > 5000);
      let interrupt = true, failures = 0;
      const match = url => url.origin === api && url.pathname.endsWith("/" + table) &&
        url.searchParams.has("eligible.or") && url.searchParams.has("id");
      await page.route(match, route => {
        if (!interrupt) return route.continue();
        failures++;
        return route.fulfill({ status: 500, contentType: "application/json", body: '{"code":"57014","message":"timer page failure"}' });
      });
      try {
        await page.reload();
        await retry.first().waitFor();
        assert.equal(failures, 1);
        assert.equal(await page.getByText("مهمتك التالية", { exact: true }).count(), 0);
        interrupt = false;
        await retry.first().click();
        await page.getByText("مهمتك التالية", { exact: true }).waitFor();
        const restored = await page.evaluate(({ field, end }) => window.currentStore()[field].map(row =>
          [row.id, row.taskId, row.profileId, row.startedAt, end === "ended_at" ? row.endedAt : row.stoppedAt,
            row.durationSeconds, row.createdAt]), { field, end });
        assert.deepEqual(restored, reference);
      } finally { await page.unroute(match); }
    });
  }
});
