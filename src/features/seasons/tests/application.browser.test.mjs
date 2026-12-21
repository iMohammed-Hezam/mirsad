import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const { chromium, expect } = createRequire(import.meta.url)("playwright/test");
const origin = "http://127.0.0.1:4396";

test("the mock application mounts authorized seasons before statistics and shares edits with the register", async () => {
  const browser = await chromium.launch();
  try {
    for (const [user, path, statistic, count] of [
      ["usr-management", "/dashboard", "إجمالي الأهداف", 5],
      ["usr-marketing-supervisor", "/department", "أهداف القسم", 3],
      ["usr-marketing-coordinator", "/employee", "مهام نشطة", 2],
    ]) {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      await context.addInitScript(id => localStorage.setItem("mirsad:demo-session:v1", id), user);
      const backend = [];
      const page = await context.newPage();
      page.on("request", req => {
        if (/\/(rest|auth|realtime)\/v1\//.test(new URL(req.url()).pathname)) backend.push(req.method());
      });
      await page.goto(origin + path);
      const region = page.getByRole("region", { name: "المواسم القادمة" });
      const cards = region.getByLabel("بطاقات المواسم").getByRole("heading");
      await expect(cards).toHaveCount(count, { timeout: 45000 });
      const stats = await page.getByText(statistic, { exact: true }).first().elementHandle();
      assert.ok(await region.evaluate((el, other) => Boolean(el.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING), stats));
      const link = page.getByRole("link", { name: "إدارة المواسم", exact: true });
      if (user === "usr-management") {
        await link.first().click();
        await page.getByRole("button", { name: "إضافة موسم" }).click();
        await page.getByLabel("اسم الموسم").fill("موسم اختبار الربط");
        await page.getByLabel("الحالة", { exact: true }).selectOption("published");
        await page.getByRole("button", { name: "حفظ الموسم" }).click();
        await expect(page.getByRole("button", { name: "موسم اختبار الربط", exact: true })).toBeVisible();
        await page.getByRole("button", { name: "العودة للوحة" }).click();
        await expect(cards.filter({ hasText: "موسم اختبار الربط" })).toHaveCount(1);
      } else {
        await expect(link).toHaveCount(0);
        await page.goto(origin + "/seasons");
        await page.waitForURL(origin + path);
        await expect(page.getByRole("button", { name: "إضافة موسم" })).toHaveCount(0);
      }
      assert.deepEqual(backend, []);
      await context.close();
    }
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
    await page.evaluate(() => window.authChange(null, 0));
    await expect(add).toHaveCount(0);
  } finally { await browser.close(); }
});
