import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const reportsSource = readFileSync(
  new URL("../src/features/reports/reports-page.tsx", import.meta.url),
  "utf8",
);
const exportSource = readFileSync(
  new URL("../src/features/reports/export.ts", import.meta.url),
  "utf8",
);

test("صفحة التقارير تفصل أدوات التحكم عن ورقة التقرير الرسمية", () => {
  assert.match(reportsSource, /data-report-document/);
  assert.match(reportsSource, /معاينة التقرير/);
  assert.match(reportsSource, /هذا المحتوى فقط سيظهر في PDF والطباعة/);
  assert.match(reportsSource, /data-pdf-hidden/);
});

test("صفحة التقارير تستخدم إعدادًا موحدًا للمحتوى والفترة والنطاق", () => {
  assert.match(reportsSource, /إعداد التقرير/);
  assert.match(reportsSource, /1\. محتوى التقرير/);
  assert.match(reportsSource, /2\. فترة التقرير/);
  assert.match(reportsSource, /3\. نطاق البيانات/);
  assert.match(reportsSource, /reportContent/);
  assert.match(reportsSource, /reportPeriod/);
  assert.doesNotMatch(reportsSource, /تخصيص نطاق التقرير/);
});

test("حقول الفترة تظهر ديناميكيًا حسب نوع الفترة", () => {
  assert.match(reportsSource, /reportPeriod === "quarterly"/);
  assert.match(reportsSource, /reportPeriod === "monthly" \|\| reportPeriod === "weekly"/);
  assert.match(reportsSource, /reportPeriod === "weekly"/);
  assert.match(reportsSource, /applyPeriod/);
});

test("تصدير PDF يلتقط نسخة معزولة من التقرير ويدعم عدم قطع الصفوف", () => {
  assert.match(exportSource, /dataset\.pdfExportHost/);
  assert.match(exportSource, /cloneNode\(true\)/);
  assert.match(exportSource, /data-pdf-keep-together/);
  assert.match(exportSource, /pageSlices/);
});

test("Excel يحتوي ملخص التقرير والتواريخ الحقيقية واسم ملف مؤرخ", () => {
  assert.match(exportSource, /summarySheetName = "ملخص التقرير"/);
  assert.match(exportSource, /تاريخ ووقت إنشاء التقرير/);
  assert.match(exportSource, /cell\.numFmt = "yyyy-mm-dd"/);
  assert.match(reportsSource, /صادر-\$\{format\(exportedAt, "yyyy-MM-dd"\)\}/);
  assert.match(reportsSource, /تاريخ الاستحقاق/);
});
