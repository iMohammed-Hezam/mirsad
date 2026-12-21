// Run against a local mock build with Playwright available through NODE_PATH.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const { Workbook } = require("exceljs");
const origin = new URL(process.env.REPORT_PREVIEW_URL ?? "http://127.0.0.1:3000");
assert.equal(origin.protocol, "http:");
assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname));

test("management pagination preserves ordered rows, totals, exports and the selected page", async () => {
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 980 } });
    await page.goto(new URL("/login", origin).href);
    await page.getByRole("button", { name: /الإدارة العامة/ }).click();
    await page.getByRole("button", { name: "دخول إلى النظام" }).click();
    await page.waitForURL("**/dashboard");
    await page.locator('a[href="/reports"]:visible').first().click();

    const report = page.locator("[data-report-document]");
    const rows = report.locator("table").last().locator("tbody tr");
    const readRows = () => rows.evaluateAll(items => items.map(row =>
      Array.from(row.cells, cell => cell.textContent)));
    const pager = report.getByRole("navigation", { name: "صفحات التقرير" });
    const next = pager.getByRole("button", { name: "الصفحة التالية" });
    const previous = pager.getByRole("button", { name: "الصفحة السابقة" });
    await pager.waitFor();
    assert.equal(await previous.isDisabled(), true);
    const first = await readRows();
    assert.equal(first.length, 25);
    const ordered = [...first];
    while (await next.isEnabled()) {
      await next.click();
      ordered.push(...await readRows());
    }
    assert.ok(ordered.length > first.length);
    const last = await readRows();

    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Excel", exact: true }).click();
    const workbook = new Workbook();
    await workbook.xlsx.readFile(await (await download).path());
    const sheet = workbook.getWorksheet("بيانات التقرير");
    const exported = sheet.getRows(3, sheet.rowCount - 2).map(row =>
      [1, 2, 3, 4, 5, 9, 10].map(index => row.getCell(index).text));
    assert.deepEqual(exported, ordered);
    const summary = workbook.getWorksheet("ملخص التقرير");
    const count = summary.getColumn(1).values.indexOf("عدد السجلات");
    assert.equal(summary.getCell(count, 2).value, ordered.length);

    // Check the exact document supplied to the rasterizer as well as the download.
    await page.evaluate(() => {
      const observer = new MutationObserver(() => {
        const host = document.querySelector("[data-pdf-export-host]");
        if (!host) return;
        const table = Array.from(host.querySelectorAll("table")).at(-1);
        window.reportPdfRows = Array.from(table.tBodies[0].rows, row =>
          Array.from(row.cells, cell => cell.textContent));
        observer.disconnect();
      });
      observer.observe(document.body, { childList: true });
    });
    const pdf = page.waitForEvent("download");
    await page.getByRole("button", { name: "PDF", exact: true }).click();
    assert.equal(await (await pdf).failure(), null);
    assert.deepEqual(await page.evaluate(() => window.reportPdfRows), ordered);
    assert.deepEqual(await readRows(), last);

    // Native browser printing runs these events independently of the app print button.
    await page.evaluate(() => window.dispatchEvent(new Event("beforeprint")));
    assert.deepEqual(await readRows(), ordered);
    assert.equal(await pager.count(), 0);
    await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
    await pager.waitFor();
    assert.deepEqual(await readRows(), last);

    await page.getByRole("button", { name: "المهام", exact: true }).click();
    await pager.waitFor();
    assert.equal(await previous.isDisabled(), true);
    assert.deepEqual(await readRows(), ordered.filter(row => row[0] === "مهمة").slice(0, 25));
    await next.click();
    await page.getByRole("button", { name: "إعادة الضبط" }).click();
    assert.deepEqual(await readRows(), first);
  } finally {
    await browser.close();
  }
});
