import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const { chromium, expect } = createRequire(import.meta.url)("playwright/test");
const origin = "http://127.0.0.1:4396";

test("platform activation, delegation, audience isolation and live revocation across open tabs", async () => {
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const requests = [];
    context.on("request", req => {
      if (/\/(rest|auth|realtime)\/v1\//.test(new URL(req.url()).pathname)) requests.push(req.method());
    });
    async function open(id, path) {
      const page = await context.newPage();
      await page.addInitScript(actor => localStorage.setItem("mirsad:demo-session:v1", actor), id);
      await page.goto(origin + path);
      return page;
    }
    const link = page => page.getByRole("link", { name: "إدارة المواسم", exact: true }).first();
    const cards = page => page.getByLabel("بطاقات المواسم").getByRole("heading");
    const add = page => page.getByRole("button", { name: "إضافة موسم" });
    const owner = await open("usr-admin", "/admin/settings");
    const enabled = owner.getByRole("checkbox", { name: /تفعيل المواسم/ });
    await expect(enabled).toBeVisible({ timeout: 45000 });
    await expect(enabled).not.toBeChecked();
    await expect(owner.getByText("لا توجد تفويضات.")).toBeVisible();
    const employee = await open("usr-marketing-coordinator", "/employee");
    await expect(employee.getByText("مهام نشطة", { exact: true }).first()).toBeVisible();
    await expect(employee.getByRole("heading", { name: "المواسم القادمة" })).toHaveCount(0);
    await employee.goto(origin + "/seasons");
    await employee.waitForURL(origin + "/employee");

    await enabled.click();
    await expect(enabled).toBeChecked();
    await expect(link(owner)).toBeVisible();
    await expect(cards(employee)).toHaveCount(2);
    await expect(link(employee)).toHaveCount(0);
    await owner.getByLabel("تفويض دور", { exact: true }).selectOption("department_supervisor");
    await owner.getByRole("button", { name: "إضافة تفويض الدور" }).click();
    const supervisor = await open("usr-marketing-supervisor", "/department");
    await expect(cards(supervisor)).toHaveCount(3);
    await expect(link(supervisor)).toBeVisible();
    const management = await open("usr-management", "/dashboard");
    await expect(management.getByRole("heading", { name: "المواسم القادمة" })).toBeVisible();
    await expect(cards(management)).toHaveCount(5);
    await expect(link(management)).toHaveCount(0);
    const region = supervisor.getByRole("region", { name: "المواسم القادمة" });
    const statistic = await supervisor.getByText("أهداف القسم", { exact: true }).first().elementHandle();
    assert.ok(await region.evaluate((el, other) => Boolean(el.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING), statistic));

    await owner.getByLabel("البحث عن مستخدم").fill("marketing.coordinator");
    await owner.getByRole("button", { name: "تفويض نورة الحربي", exact: true }).click();
    await expect(link(employee)).toBeVisible();
    await expect(cards(employee)).toHaveCount(2);
    await link(employee).click();
    await add(employee).click();
    await employee.getByLabel("اسم الموسم").fill("مسودة قبل سحب التفويض");
    await owner.getByRole("button", { name: "سحب تفويض نورة الحربي" }).click();
    await employee.waitForURL(origin + "/employee");
    await expect(employee.getByRole("dialog")).toHaveCount(0);
    await expect(cards(employee)).toHaveCount(2);
    await expect(link(employee)).toHaveCount(0);

    await link(supervisor).click();
    await expect(add(supervisor)).toBeVisible();
    await enabled.click();
    await expect(enabled).not.toBeChecked();
    await expect(cards(management)).toHaveCount(0);
    await supervisor.waitForURL(origin + "/department");
    await expect(link(supervisor)).toHaveCount(0);
    await expect(employee.getByRole("heading", { name: "المواسم القادمة" })).toHaveCount(0);
    await owner.reload();
    await expect(enabled).not.toBeChecked();
    const revokeRole = owner.getByRole("button", { name: /سحب تفويض مشرف/ });
    await expect(revokeRole).toBeVisible();
    await enabled.click();
    await expect(enabled).toBeChecked();
    await expect(link(supervisor)).toBeVisible();
    await revokeRole.click();
    await expect(link(supervisor)).toHaveCount(0);
    await link(owner).click();
    await expect(add(owner)).toBeVisible();
    assert.deepEqual(requests, []);
  } finally { await browser.close(); }
});

async function loadPolicyFixture(page) {
  const { fileURLToPath } = await import("node:url");
  const { build } = await import("esbuild");
  const bundle = await build({ entryPoints: [fileURLToPath(new URL("./application-session-fixture.tsx", import.meta.url))],
    bundle: true, write: false, define: { "process.env.NODE_ENV": '"production"' } });
  await page.route(origin + "/session-fixture", route => route.fulfill({ contentType: "text/html",
    body: '<html dir="rtl"><body><div id="root"></div></body></html>' }));
  await page.goto(origin + "/session-fixture");
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
}

test("a live SDK login change invalidates the old save before the new profile arrives", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await loadPolicyFixture(page);
    await page.evaluate(() => window.validate("first"));
    const add = page.getByRole("button", { name: "إضافة موسم" });
    await expect(page.getByText("Dashboard ready")).toBeVisible();
    await expect.poll(() => page.evaluate(() => window.reads())).toContain("system_settings");
    await expect(add).toHaveCount(0);
    assert.ok(!(await page.evaluate(() => window.reads())).includes("can_manage_seasons"));
    await page.evaluate(() => window.policy(true, true));
    await add.click();
    const name = page.getByLabel("اسم الموسم");
    await name.fill("Old draft");
    await page.evaluate(() => window.authChange("first", 2));
    await expect(name).toHaveValue("Old draft");
    await page.getByRole("button", { name: "حفظ الموسم" }).click();
    await expect.poll(() => page.evaluate(() => window.saveCount())).toBe(1);
    await page.evaluate(() => window.authChange("second", 3));
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(add).toHaveCount(0);
    assert.ok(await page.evaluate(() => window.saveAborted()));
    await page.evaluate(() => { window.validate("second"); window.finishSave(); });
    await expect(add).toBeVisible();
    await expect(page.getByText("تم حفظ الموسم.", { exact: true })).toHaveCount(0);
    await add.click();
    await name.fill("Revoked draft");
    await page.evaluate(() => window.policy(true, false));
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(add).toHaveCount(0);
    await page.evaluate(() => window.policy(true, true));
    await expect(add).toBeVisible();
    await page.evaluate(() => window.authChange(null, 0));
    await expect(add).toHaveCount(0);
  } finally { await browser.close(); }
});

test("enabling Seasons for untargeted accounts leaves the statistics in place", async () => {
  const browser = await chromium.launch();
  try {
    for (const [actor, path, label] of [
      ["usr-warehouse-supervisor", "/department", "مهام الأسبوع"],
      ["usr-warehouse-coordinator", "/employee", "مهام نشطة"],
    ]) {
      const page = await browser.newPage();
      await page.addInitScript(id => localStorage.setItem("mirsad:demo-session:v1", id), actor);
      await page.goto(origin + path);
      const statistic = page.getByText(label, { exact: true }).first();
      await expect(statistic).toBeVisible();
      const gapAboveStats = () => statistic.evaluate(label => {
        const grid = label.closest(".grid");
        const header = grid.parentElement.querySelector("h1").closest(".mb-6");
        return grid.getBoundingClientRect().top - header.getBoundingClientRect().bottom;
      });
      const gapWhenDisabled = await gapAboveStats();
      await page.evaluate(id => {
        const key = "mirsad:demo-data:v1:seasons-policy:v1";
        localStorage.setItem(key, JSON.stringify({ enabled: true, grants: [{ kind: "user", value: id }] }));
        window.dispatchEvent(new Event(key));
      }, actor);
      // A management grant confirms activation but does not add dashboard audience rows.
      await expect(page.getByRole("link", { name: "إدارة المواسم", exact: true }).first()).toBeVisible();
      await expect(page.getByRole("region", { name: "المواسم القادمة" })).toHaveCount(0);
      await expect.poll(gapAboveStats).toBeCloseTo(gapWhenDisabled, 0);
      await page.close();
    }
  } finally { await browser.close(); }
});

test("settings visits preserve verified navigation while administrative reads are pending or fail", async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  await loadPolicyFixture(page);
  const link = page.getByRole("link", { name: "إدارة المواسم" });
  const settings = page.locator("output");
  await page.evaluate(() => { window.setPolicy(true, true); window.showPolicy(false); });
  await expect(link).toBeVisible();
  const initial = await page.evaluate(() => window.subscriptionCounts());
  await page.evaluate(() => {
    window.removals = 0;
    new MutationObserver(records => {
      for (const record of records) for (const node of record.removedNodes)
        if (node.nodeName === "A") window.removals++;
    }).observe(document.querySelector("nav"), { childList: true });
    window.holdNext("profiles");
    window.showPolicy(true);
  });
  await expect.poll(() => page.evaluate(() => window.readIsHeld())).toBe(true);
  await expect(link).toBeVisible();
  await page.evaluate(() => { window.showPolicy(false); window.releaseRead(); });
  await expect(settings).toHaveCount(0);
  await page.evaluate(() => { window.failSettings(true); window.showPolicy(true); });
  await expect.poll(() => page.evaluate(() => window.reads().filter(p => p === "get_season_settings").length)).toBe(2);
  await expect(link).toBeVisible();
  await page.evaluate(() => { window.showPolicy(false); window.failSettings(false); window.showPolicy(true); });
  await expect(settings).toHaveText("Delegate");
  assert.deepEqual(await page.evaluate(() => window.subscriptionCounts()), initial);
  assert.equal(await page.evaluate(() => window.reads().filter(p => p === "can_manage_seasons").length), 1);
  assert.equal(await page.evaluate(() => window.removals), 0);

  await page.evaluate(() => { window.setPolicy(true, false); document.dispatchEvent(new Event("visibilitychange")); });
  await expect(link).toHaveCount(0);
  await page.evaluate(() => { window.setPolicy(false, false); window.dispatchEvent(new Event("focus")); });
  await expect.poll(() => page.evaluate(() => window.reads().filter(p => p === "system_settings").length)).toBe(3);
  await expect(settings).toHaveText("Delegate");
  await expect(link).toHaveCount(0);
});

test("a changed policy principal cannot inherit an old or in-flight management decision", async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  await loadPolicyFixture(page);
  const link = page.getByRole("link", { name: "إدارة المواسم" });
  await page.evaluate(() => { window.setPolicy(true, true); window.showPolicy(false); });
  await expect(link).toBeVisible();
  for (const profile of [{ departmentIds: ["new"] }, { role: "employee", departmentIds: ["new"] }]) {
    await page.evaluate(() => { window.holdNext("can_manage_seasons"); window.dispatchEvent(new Event("focus")); });
    await expect.poll(() => page.evaluate(() => window.readIsHeld())).toBe(true);
    const visibleAtSwitch = await page.evaluate(next => {
      window.setPolicy(true, false);
      window.showPolicy(false, next);
      const visible = Boolean(document.querySelector("nav a"));
      window.releaseRead();
      return visible;
    }, profile);
    assert.equal(visibleAtSwitch, false);
    await expect.poll(() => page.evaluate(() => window.subscriptionCounts()[1])).toBe(2);
    await expect(link).toHaveCount(0);
    await page.evaluate(() => window.policy(true, true));
    await expect(link).toBeVisible();
  }

  await page.evaluate(() => {
    window.holdNext("can_manage_seasons");
    window.showPolicy(true, { supportAccessActive: true }, {
      id: "support", superAdminId: "manager", endedAt: null, expiresAt: new Date(Date.now() + 600).toISOString(),
    });
  });
  await expect.poll(() => page.evaluate(() => window.readIsHeld())).toBe(true);
  await page.waitForTimeout(650);
  await page.evaluate(() => window.releaseRead());
  await expect(link).toHaveCount(0);
  await expect(page.locator("output")).toHaveCount(0);
  await page.evaluate(() => window.showPolicy(false));
  await expect(link).toBeVisible();

  await page.evaluate(() => { window.authChange("other-login", 2, "other"); window.setPolicy(true, false); });
  await expect(link).toHaveCount(0);
  await page.evaluate(() => window.showPolicy(false, { id: "other" }, null, "other-login"));
  await expect.poll(() => page.evaluate(() => window.subscriptionCounts()[1])).toBe(2);
  await expect(link).toHaveCount(0);
});

test("a persistent resource denial cannot start a capability recheck loop", async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  await loadPolicyFixture(page);
  await page.evaluate(() => {
    window.setPolicy(true, true);
    window.denySeasons(true);
    window.validate("first");
  });
  const reads = () => page.evaluate(() => window.reads().filter(p => p === "seasons").length);
  await expect.poll(reads).toBe(2);
  await page.waitForTimeout(150);
  assert.equal(await reads(), 2);
  await expect(page.getByRole("button", { name: "إضافة موسم" })).toHaveCount(0);
  await page.evaluate(() => { window.denySeasons(false); window.dispatchEvent(new Event("focus")); });
  await expect(page.getByRole("button", { name: "إضافة موسم" })).toBeVisible();
});
