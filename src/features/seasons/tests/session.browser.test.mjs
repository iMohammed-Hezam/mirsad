import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { after, before, test } from "node:test";
import { build } from "esbuild";

const { chromium, expect } = createRequire(import.meta.url)("playwright/test");
const scope = { accountId: "A", sessionId: "login-1", role: "management", active: true, access: { view: true, manage: true }, departmentIds: [], supportSession: null };
let browser, script;
before(async () => {
  const bundle = await build({ entryPoints: [fileURLToPath(new URL("./session-fixture.tsx", import.meta.url))],
    bundle: true, write: false, define: { "process.env.NODE_ENV": '"production"' } });
  script = bundle.outputFiles[0].text;
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); });

async function fixture(t) {
  const page = await browser.newPage();
  t.after(() => page.close());
  await page.setContent('<html dir="rtl"><body><div id="root"></div></body></html>');
  await page.addScriptTag({ content: script });
  return {
    page,
    show: (actor, management = false) => page.evaluate(([a,m]) => window.show(a,m), [actor,management]),
    pending: (n) => expect.poll(() => page.evaluate(() => window.requests.length)).toBe(n),
    resolve: (i,title) => page.evaluate(([index,text]) => window.requests[index].resolve(text), [i,title]),
    reject: i => page.evaluate(index => window.requests[index].reject(), i),
    aborted: i => page.evaluate(index => window.requests[index].signal.aborted, i),
  };
}

test("only Seasons waits, fails and retries; the dashboard stays interactive", async t => {
  const f = await fixture(t);
  await f.show(scope); await f.pending(1);
  await f.page.getByRole("button", { name: "Dashboard 0" }).click();
  await expect(f.page.getByRole("status")).toContainText("تحميل المواسم");
  await f.reject(0);
  await expect(f.page.getByRole("alert")).toContainText("تعذّر تحميل المواسم");
  await f.page.getByRole("button", { name: "Dashboard 1" }).click();
  await f.page.getByText("إعادة المحاولة").click();
  await f.pending(2); assert.ok(await f.aborted(0));
  await f.resolve(1, "Retry succeeded");
  await expect(f.page.getByRole("heading", { name: "Retry succeeded" })).toBeVisible();
  await expect(f.page.getByText("Dashboard 2")).toBeVisible();
});

test("account, fresh login, role, department membership and support identity invalidate in-flight reads", async t => {
  const f = await fixture(t);
  const supervisor = { ...scope, role: "department_supervisor", departmentIds: ["one","two"] };
  const support = { ...scope, role: "super_admin", supportSession: { id: "S1", expiresAt: Date.now() + 60_000 } };
  const scopes = [scope, { ...scope, accountId: "B" }, { ...scope, accountId: "B", sessionId: "new-login" },
    { ...scope, accountId: "B", sessionId: "new-login", role: "employee" }, supervisor,
    { ...supervisor, departmentIds: ["one"] }, support, { ...support, supportSession: { ...support.supportSession, id: "S2" } }];
  for (const [i,actor] of scopes.entries()) {
    await f.show(actor); await f.pending(i + 1);
    if (i) assert.ok(await f.aborted(i - 1));
    if (actor === supervisor) {
      await f.show({ ...actor, departmentIds: ["two","one","one"] });
      await f.pending(i + 1);
      assert.equal(await f.aborted(i), false);
    }
  }
  await f.resolve(scopes.length-1, "Current season");
  for (let i = scopes.length-2; i >= 0; i--) {
    if (i % 2) await f.reject(i); else await f.resolve(i, "Stale season");
  }
  await expect(f.page.getByText("Current season")).toBeVisible();
  await expect(f.page.getByText("Stale season")).toHaveCount(0);
  await expect(f.page.getByRole("alert")).toHaveCount(0);
  await f.page.getByText("Current season").click();
  await expect(f.page.getByRole("dialog")).toBeVisible();
  assert.doesNotMatch(await f.show({ ...support, supportSession: null, access: { view: false, manage: false } }), /Current season/);
  await expect(f.page.getByRole("dialog")).toHaveCount(0);
  for (const denied of [null, { ...scope, active: false }, { ...scope, role: "hr", access: { view: false, manage: false } }]) await f.show(denied);
  await f.pending(scopes.length);
});

test("support expiry closes an open detail without waiting for new props", async t => {
  const f = await fixture(t);
  const now = Date.UTC(2026,11,21);
  await f.page.clock.install({ time: new Date(now) });
  await f.show({ ...scope, role: "super_admin", supportSession: { id: "support", expiresAt: now + 5000 } });
  await f.pending(1); await f.resolve(0, "Support season");
  await f.page.getByText("Support season").click();
  await expect(f.page.getByRole("dialog")).toBeVisible();
  await f.page.clock.fastForward(6000);
  await expect(f.page.getByText("Support season")).toHaveCount(0);
  await expect(f.page.getByRole("dialog")).toHaveCount(0);
  assert.ok(await f.aborted(0));
});

test("same-account re-login clears the manager draft immediately and ignores the previous save", async t => {
  const f = await fixture(t);
  await f.show(scope, true); await f.pending(1); await f.resolve(0, "Former season");
  await f.page.getByRole("button", { name: "تعديل", exact: true }).click();
  await f.page.getByLabel("اسم الموسم").fill("Former draft");
  await f.page.getByRole("button", { name: "حفظ الموسم" }).click();
  await f.pending(2);
  const text = await f.show({ ...scope, sessionId: "login-2" }, true);
  assert.doesNotMatch(text, /Former season/);
  await expect(f.page.getByRole("dialog")).toHaveCount(0);
  assert.ok(await f.aborted(1));
  await f.pending(3); await f.resolve(2, "New session"); await f.resolve(1, "");
  await expect(f.page.getByText("New session")).toBeVisible();
  await expect(f.page.getByText("تم حفظ الموسم في المعاينة.")).toHaveCount(0);
  await f.pending(3);
});

test("a conflicting save preserves the draft; closing it reloads the record before editing again", async t => {
  const f = await fixture(t);
  await f.show(scope, true); await f.pending(1); await f.resolve(0, "Original");
  await f.page.getByRole("button", { name: "تعديل", exact: true }).click();
  const title = f.page.getByLabel("اسم الموسم");
  const save = f.page.getByRole("button", { name: "حفظ الموسم" });
  await title.fill("My draft"); await save.click(); await f.pending(2);
  await f.page.evaluate(() => window.failWrite(1, "PT409"));
  await expect(f.page.getByRole("alert")).toContainText("تغيّر إصدار الموسم");
  await expect(title).toHaveValue("My draft"); await expect(save).toBeDisabled();
  await f.page.getByRole("button", { name: "إلغاء", exact:true }).click();
  await f.pending(3); await f.resolve(2, "Latest version");
  await expect(f.page.getByText("Latest version")).toBeVisible();
  assert.deepEqual(await f.page.evaluate(() => window.requests.map(r => r.kind)), ["manage","save","manage"]);
});

test("permission loss closes the administrative view and retry rechecks management access", async t => {
  const f = await fixture(t);
  await f.show(scope, true); await f.pending(1); await f.resolve(0, "Admin-only season");
  await f.page.getByRole("button", { name: "تعديل", exact: true }).click();
  await f.page.getByRole("button", { name: "حفظ الموسم" }).click(); await f.pending(2);
  await f.page.evaluate(() => window.failWrite(1, "42501"));
  await expect(f.page.getByRole("dialog")).toHaveCount(0);
  await expect(f.page.getByText("Admin-only season")).toHaveCount(0);
  await expect(f.page.getByRole("alert")).toContainText("صلاحية إدارة المواسم");
  await f.page.getByRole("button", { name: "إعادة التحقق" }).click();
  await f.pending(3); await f.page.evaluate(() => window.failWrite(2, "42501"));
  await expect(f.page.getByRole("alert")).toContainText("ليست لديك صلاحية");
  await expect(f.page.getByRole("button", { name: "إضافة موسم" })).toHaveCount(0);
});
