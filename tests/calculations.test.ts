import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";

import {
  getMonthWeekDateRange,
  getMonthWeekPeriod,
  getMonthWeeks,
  getYearWeekDateRange,
  getYearWeeks,
} from "../src/lib/calculations";
import { formatAnnualWeekLabel } from "../src/lib/date-utils";

test("الأسبوع 33 من 2026 يمتد من السبت 8 أغسطس إلى الجمعة 14 أغسطس", () => {
  const range = getYearWeekDateRange(2026, 33);
  assert.deepEqual(range, {
    weekNumber: 33,
    year: 2026,
    month: 8,
    startDate: "2026-08-08",
    endDate: "2026-08-14",
  });
  assert.equal(
    formatAnnualWeekLabel(range),
    "الأسبوع 33 — من 8 أغسطس إلى 14 أغسطس 2026",
  );
});

test("فلتر أغسطس يعرض أرقام الأسابيع السنوية المتقاطعة معه", () => {
  assert.deepEqual(
    getMonthWeeks(2026, 8).map((week) => [week.weekNumber, week.startDate, week.endDate]),
    [
      [32, "2026-08-01", "2026-08-07"],
      [33, "2026-08-08", "2026-08-14"],
      [34, "2026-08-15", "2026-08-21"],
      [35, "2026-08-22", "2026-08-28"],
      [36, "2026-08-29", "2026-09-04"],
    ],
  );
});

test("الأسبوع السنوي المتداخل يظهر في كلا الشهرين دون قص فترته", () => {
  const expected = {
    weekNumber: 23,
    year: 2026,
    startDate: "2026-05-30",
    endDate: "2026-06-05",
  };
  assert.deepEqual(getMonthWeekDateRange(2026, 5, 23), {
    ...expected,
    month: 5,
  });
  assert.deepEqual(getMonthWeekDateRange(2026, 6, 23), {
    ...expected,
    month: 6,
  });
});

test("كل تاريخ يرجع إلى أسبوعه السنوي الصحيح", () => {
  assert.deepEqual(getMonthWeekPeriod("2026-08-13"), {
    weekNumber: 33,
    year: 2026,
    month: 8,
    startDate: "2026-08-08",
    endDate: "2026-08-14",
  });
  assert.equal(getMonthWeekPeriod("2026-05-31").weekNumber, 23);
  assert.equal(getMonthWeekPeriod("2026-06-01").weekNumber, 23);
});

test("الأسبوع الأول والأخير يبقيان داخل السنة", () => {
  assert.deepEqual(getYearWeekDateRange(2026, 1), {
    weekNumber: 1,
    year: 2026,
    month: 1,
    startDate: "2026-01-01",
    endDate: "2026-01-02",
  });
  const last = getYearWeeks(2026).at(-1);
  assert.equal(last?.weekNumber, 53);
  assert.equal(last?.startDate, "2026-12-26");
  assert.equal(last?.endDate, "2026-12-31");
});

test("يرفض سنة أو شهرًا أو رقم أسبوع غير موجود", () => {
  assert.throws(() => getYearWeekDateRange(2026, 0));
  assert.throws(() => getYearWeekDateRange(2026, 54));
  assert.throws(() => getMonthWeekDateRange(2026, 8, 12));
  assert.throws(() => getMonthWeeks(2026, 13));
  assert.throws(() => getMonthWeekPeriod("2026-02-31"));
});

test("مرجع تطابق SQL يغطي جميع فترات الأسابيع التشغيلية في النطاق المدعوم", () => {
  const weeks = Array.from({ length: 81 }, (_, index) => getYearWeeks(2020 + index)).flat();
  // Keep this fingerprint in sync with the executable pgTAP parity test.
  const fingerprint = createHash("sha256")
    .update(weeks.map(({ year, weekNumber, startDate, endDate }) =>
      [year, weekNumber, startDate, endDate].join("|"),
    ).join("\n"))
    .digest("hex");
  assert.equal(weeks.length, 4295);
  assert.equal(fingerprint, "3e3dfaf49c862c7fecf0a21269fea903e88629af5ebca274120823cfb63f41b3");
});
