// Run with an existing Playwright installation on NODE_PATH against the local mock preview.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { join } from "node:path";
import test from "node:test";

const { chromium, expect } = createRequire(import.meta.url)("playwright/test");
const origin = "http://127.0.0.1:4396";
for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
  test("Seasons preview at " + viewport.width, async () => {
    const browser = await chromium.launch();
    try {
      const context = await browser.newContext({ viewport, timezoneId: "Asia/Riyadh", locale: "ar-SA", reducedMotion: "reduce" });
      const page = await context.newPage();
      const errors = [], backend = [];
      page.on("pageerror", e => errors.push(e.message));
      context.on("request", req => {
        const url = new URL(req.url());
        if (url.hostname.includes("supabase") || /^\/(rest|auth|storage|realtime)\/v1\//.test(url.pathname)) backend.push(url.pathname);
      });
      const button = name => page.getByRole("button", { name, exact: true });
      const role = page.getByLabel("دور المعاينة");
      const carousel = page.getByRole("region", { name: "المواسم القادمة" });
      const track = page.getByLabel("بطاقات المواسم");
      const dialog = page.getByRole("dialog");
      const capture = async name => {
        if (process.env.SEASONS_SCREENSHOTS) await page.screenshot({ path: join(process.env.SEASONS_SCREENSHOTS, viewport.width + "-" + name + ".png") });
      };
      const fits = async () => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await page.goto(origin + "/dev/seasons");
      await expect(track.getByRole("heading").first()).toBeVisible({ timeout: 30000 });
      await page.evaluate(() => document.fonts.ready);
      await fits();
      const dates = await track.locator("time").evaluateAll(els => els.map(el => el.dateTime));
      assert.deepEqual(dates, [...dates].sort());
      assert.ok(dates.length > 3);
      await capture("dashboard");
      await button("الموسم التالي").click();
      await expect.poll(() => track.evaluate(el => el.scrollLeft)).toBeLessThan(0);
      await button("الموسم السابق").click();
      await expect.poll(() => track.evaluate(el => Math.abs(el.scrollLeft))).toBeLessThanOrEqual(1);
      await button("خيمة الألعاب").click();
      await expect(track.getByText("أسبوع الهدايا")).toHaveCount(0);
      await expect(track.getByText("مهرجان الألعاب")).toBeVisible();
      await button("الكروان").click();
      await expect(track.getByText("مهرجان الألعاب")).toHaveCount(0);
      await button("الكل").click();
      await track.getByRole("button").filter({ hasText: "أسبوع الهدايا" }).click();
      await expect(dialog).toContainText("نهاية الموسم");
      const box = await dialog.boundingBox();
      if (viewport.width < 640) {
        assert.ok(Math.abs(box.y + box.height - viewport.height) <= 1);
        assert.equal(box.width, viewport.width);
      } else {
        assert.ok(box.width <= 448);
        assert.ok(Math.abs(box.x * 2 + box.width - viewport.width) <= 2);
        assert.ok(Math.abs(box.y * 2 + box.height - viewport.height) <= 2);
      }
      await capture("details");
      await page.keyboard.press("Escape");
      await expect(track.getByRole("button").filter({ hasText: "أسبوع الهدايا" })).toBeFocused();
      await button("إدارة المواسم").click();
      await capture("management");
      await button("إضافة موسم").click();
      await page.getByLabel("اسم الموسم").fill("موسم تجريبي");
      await page.getByLabel("الحالة", { exact: true }).selectOption("published");
      await page.getByLabel("التكرار").selectOption("hijri_manual");
      await button("حفظ الموسم").click();
      await expect(page.getByRole("alert")).toContainText("أضف تاريخًا");
      await button("إضافة موعد").click();
      await page.getByLabel("السنة الهجرية").fill("1460");
      await page.getByLabel("البداية الميلادية").fill("2038-10-10");
      await page.getByLabel("الكروان", { exact: true }).check();
      await page.getByLabel("سارة أحمد", { exact: true }).check();
      await button("إضافة تذكير").click();
      await page.getByLabel("قبل الموسم بأيام").fill("5");
      await button("حفظ الموسم").click();
      const row = page.getByRole("listitem").filter({ hasText: "موسم تجريبي" });
      await row.getByRole("button", { name: "تعديل" }).click();
      await expect(page.getByLabel("قبل الموسم بأيام")).toHaveValue("5");
      await expect(page.getByLabel("سارة أحمد")).toBeChecked();
      await page.getByLabel("اسم الموسم").fill("موسم معدل");
      await button("حفظ الموسم").click();
      await role.selectOption("employee");
      await expect(track.getByText("موسم معدل")).toHaveCount(1);
      await expect(button("إدارة المواسم")).toHaveCount(0);
      await expect(track.getByText("أيام العائلة")).toHaveCount(0);
      await role.selectOption("department_supervisor");
      await expect(track.getByText("موسم معدل")).toHaveCount(0);
      await expect(track.getByText("أسبوع الهدايا")).toBeVisible();
      await expect(button("إدارة المواسم")).toHaveCount(0);
      await role.selectOption("super_admin");
      await expect(carousel).toHaveCount(0);
      await page.getByLabel("جلسة دعم نشطة").check();
      await expect(button("إدارة المواسم")).toBeVisible();
      await role.selectOption("admin");
      await button("إدارة المواسم").click();
      await button("حذف موسم معدل").click();
      await button("إلغاء").click();
      await button("حذف موسم معدل").click();
      await button("تأكيد الحذف").click();
      await expect(page.getByRole("listitem").filter({ hasText: "موسم معدل" })).toHaveCount(0);
      await fits();
      assert.deepEqual(errors, []);
      assert.deepEqual(backend, []);
    } finally { await browser.close(); }
  });
}
