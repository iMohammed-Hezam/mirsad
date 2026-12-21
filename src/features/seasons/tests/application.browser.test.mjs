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

test("a live SDK login change invalidates the old save before the new profile arrives", async () => {
  const { fileURLToPath } = await import("node:url");
  const { build } = await import("esbuild");
  const bundle = await build({ entryPoints: [fileURLToPath(new URL("./application-session-fixture.tsx", import.meta.url))],
    bundle: true, write: false, define: { "process.env.NODE_ENV": '"production"' } });
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.route(origin + "/session-fixture", route => route.fulfill({ contentType: "text/html",
      body: '<html dir="rtl"><body><div id="root"></div></body></html>' }));
    await page.goto(origin + "/session-fixture");
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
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
