// Run against the loopback mock preview. All fixture data belongs to the browser session.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const { chromium } = createRequire(import.meta.url)("playwright");
const preview = new URL(process.env.PLAN_PREVIEW_URL ?? "http://127.0.0.1:4371/dev/plan-setup");
assert.equal(preview.protocol, "http:");
assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(preview.hostname));

function plan(departmentId, start, status) {
  return { departmentId, start, status, period: "weekly", author: "معد سابق", objectives: [], routines: [], reviewNote: "" };
}

test("management cards show submitted weeks, responsive RTL layout and independent keyboard actions", async () => {
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE });
  try {
    const page = await browser.newPage({ timezoneId: "UTC" });
    // In Riyadh it is already Sunday, January 1. December 31 was W54.
    await page.clock.setFixedTime(new Date("2044-12-31T21:30:00Z"));
    await page.addInitScript(rows => sessionStorage.setItem("munjaz.plan-setup.preview.weekly.v2", JSON.stringify(rows)), [
      plan("dept-marketing", "2045-01-01", "pending"), plan("dept-marketing", "2044-12-31", "approved"),
      plan("dept-operations", "2045-01-01", "returned"), plan("dept-warehouse", "2045-01-01", "approved"),
      plan("dept-printing", "2045-01-01", "draft"),
    ]);
    await page.goto(preview.href);
    await page.getByRole("button", { name: "الإدارة", exact: true }).click();
    const section = page.getByRole("region", { name: "الأقسام", exact: true });
    const card = name => section.getByRole("heading", { name, exact: true }).locator("..");
    const marketing = card("التسويق");
    await marketing.waitFor();
    const heading = page.getByRole("heading", { level: 2 });
    const back = page.getByRole("button", { name: "العودة إلى الأقسام" });

    for (const [width, columns] of [[1512, 3], [820, 2], [390, 1]]) {
      await page.setViewportSize({ width, height: 900 });
      const dimensions = await marketing.evaluate(el => ({
        columns: getComputedStyle(el.parentElement).gridTemplateColumns.split(" ").length,
        direction: getComputedStyle(el).direction,
        overflow: document.documentElement.scrollWidth > innerWidth,
      }));
      assert.deepEqual(dimensions, { columns, direction: "rtl", overflow: false });
    }
    assert.equal(await section.locator("button button").count(), 0);
    assert.equal(await section.getByText(/مسودة|معد سابق/).count(), 0);
    assert.equal(await section.getByText(/سارة العتيبي|المشرف/).count(), 0);
    assert.equal(await section.locator(".lucide-user-round").count(), 0);
    await marketing.getByText("بانتظار الاعتماد", { exact: true }).waitFor();
    await card("التشغيل").getByText("معادة للتعديل", { exact: true }).waitFor();
    await card("المستودع").getByText("معتمدة", { exact: true }).waitFor();
    await card("الطباعة").getByText("لم تُرفع بعد", { exact: true }).waitFor();

    for (const [label, count] of [["بانتظار الاعتماد", 1], ["معادة للتعديل", 0], ["معتمدة", 1]]) {
      const counter = marketing.getByRole("button", { name: `التسويق، ${label}، ${count}` });
      assert.equal(await counter.locator("span").evaluate(el => el.classList.contains("bg-slate-100")), count === 0);
      await counter.focus();
      await page.keyboard.press("Enter");
      await heading.filter({ hasText: "سجل الخطط الأسبوعية · التسويق" }).waitFor();
      await page.getByText("المشرف المسؤول · سارة العتيبي", { exact: true }).waitFor();
      assert.ok((await page.locator('button[aria-pressed="true"]').innerText()).includes(label));
      await back.click();
    }

    await marketing.click({ position: { x: 12, y: 12 } });
    assert.match(await page.locator('button[aria-pressed="true"]').innerText(), /الكل/);
    await back.click();
    await marketing.getByRole("button", { name: "التسويق", exact: true }).press("Space");
    await heading.filter({ hasText: "سجل الخطط الأسبوعية · التسويق" }).waitFor();
    await back.click();
    await page.getByRole("button", { name: "متابعة الخطط" }).click();
    await heading.filter({ hasText: "الخطط بانتظار الاعتماد" }).waitFor();
    assert.equal(await page.getByText(/المشرف المسؤول/).count(), 0);
    await back.click();

    await page.clock.setFixedTime(new Date("2044-12-31T19:00:00Z"));
    await page.reload();
    await marketing.getByText("معتمدة", { exact: true }).waitFor();
  } finally {
    await browser.close();
  }
});
