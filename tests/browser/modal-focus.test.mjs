// Run against the local mock server with node --test tests/browser/modal-focus.test.mjs.
// Supply Playwright via NODE_PATH if installed separately from this worktree.
import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";

const { chromium } = createRequire(import.meta.url)("playwright");
const preview = new URL(process.env.PLAN_PREVIEW_URL ?? "http://127.0.0.1:4371/dev/plan-setup");
assert.equal(preview.protocol, "http:");
assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(preview.hostname));

for (const viewport of [{ width: 1440, height: 980 }, { width: 390, height: 844 }]) {
  test(`objective deletion keeps focus in the active confirmation at ${viewport.width}px`, async () => {
    const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE });
    try {
      const page = await browser.newPage({ viewport });
      await page.goto(preview.href);
      await page.getByRole("button", { name: "مشرف القسم", exact: true }).click();
      const row = page.getByRole("button", { name: "فتح خطة الأسبوع 52، مسودة" });
      await row.click();
      await page.getByRole("button", { name: "تعديل الخطة" }).click();
      const editor = page.getByRole("dialog", { name: "إعداد الخطة الأسبوعية" });
      const trigger = editor.getByRole("button", { name: "حذف الهدف", exact: true }).first();
      await trigger.click();
      const confirm = page.getByRole("dialog", { name: "حذف الهدف", exact: true });
      const cancel = confirm.getByRole("button", { name: "إلغاء" });
      const remove = confirm.getByRole("button", { name: "تأكيد الحذف" });
      const close = confirm.getByRole("button", { name: "إغلاق النافذة" });
      const focused = locator => locator.evaluate(el => el === document.activeElement);
      assert.ok(await focused(cancel));
      // Recreate the original initial state even though Cancel now receives autofocus.
      await confirm.focus();
      await page.keyboard.press("Shift+Tab");
      assert.ok(await focused(remove));
      await page.keyboard.press("Tab");
      assert.ok(await focused(close));
      await page.keyboard.press("Shift+Tab");
      assert.ok(await focused(remove));
      await confirm.focus();
      await page.keyboard.press("Tab");
      assert.ok(await focused(close));
      await page.keyboard.press("Escape");
      await confirm.waitFor({ state: "hidden" });
      assert.ok(await focused(trigger));
      await page.keyboard.press("Escape");
      await editor.waitFor({ state: "hidden" });
      assert.ok(await focused(row));
    } finally {
      await browser.close();
    }
  });
}
