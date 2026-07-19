import assert from "node:assert/strict";
import test from "node:test";

import {
  getMonthWeekDateRange,
  getMonthWeekPeriod,
  getMonthWeeks,
} from "../src/lib/calculations";

test("الأسبوع الثاني من يوليو 2026 هو 8–14 يوليو", () => {
  const range = getMonthWeekDateRange(2026, 7, 2);
  assert.deepEqual(range, {
    weekNumber: 2,
    year: 2026,
    month: 7,
    startDate: "2026-07-08",
    endDate: "2026-07-14",
  });
  assert.deepEqual(getMonthWeekPeriod(range.startDate), range);
  assert.deepEqual(getMonthWeekPeriod(range.endDate), range);
});

test("يوليو 2026 مقسم إلى خمسة أسابيع تبدأ من يوم 1", () => {
  assert.deepEqual(
    getMonthWeeks(2026, 7).map((week) => [week.weekNumber, week.startDate, week.endDate]),
    [
      [1, "2026-07-01", "2026-07-07"],
      [2, "2026-07-08", "2026-07-14"],
      [3, "2026-07-15", "2026-07-21"],
      [4, "2026-07-22", "2026-07-28"],
      [5, "2026-07-29", "2026-07-31"],
    ],
  );
});

test("الأسبوع الخامس ينتهي عند آخر يوم ولا يمتد إلى الشهر التالي", () => {
  const cases = [
    [2026, 2, 4, "2026-02-22", "2026-02-28"],
    [2024, 2, 5, "2024-02-29", "2024-02-29"],
    [2026, 4, 5, "2026-04-29", "2026-04-30"],
    [2026, 7, 5, "2026-07-29", "2026-07-31"],
  ] as const;

  for (const [year, month, count, startDate, endDate] of cases) {
    const weeks = getMonthWeeks(year, month);
    assert.equal(weeks.length, count);
    assert.equal(weeks.at(-1)?.startDate, startDate);
    assert.equal(weeks.at(-1)?.endDate, endDate);
  }
});

test("كل يوم يرجع إلى أسبوعه الصحيح داخل الشهر", () => {
  const months = [
    [2026, 2, 28],
    [2024, 2, 29],
    [2026, 4, 30],
    [2026, 7, 31],
  ] as const;

  for (const [year, month, days] of months) {
    for (let day = 1; day <= days; day += 1) {
      const date = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
      const period = getMonthWeekPeriod(date);
      assert.equal(period.weekNumber, Math.ceil(day / 7));
      assert.ok(date >= period.startDate && date <= period.endDate);
    }
  }
});

test("الانتقال بين الأشهر لا ينسب اليوم للشهر السابق", () => {
  assert.equal(getMonthWeekPeriod("2026-07-31").weekNumber, 5);
  assert.deepEqual(getMonthWeekPeriod("2026-08-01"), {
    weekNumber: 1,
    year: 2026,
    month: 8,
    startDate: "2026-08-01",
    endDate: "2026-08-07",
  });
});

test("يرفض رقم أسبوع أو تاريخًا غير موجود", () => {
  assert.throws(() => getMonthWeekDateRange(2026, 7, 0));
  assert.throws(() => getMonthWeekDateRange(2026, 7, 1.5));
  assert.throws(() => getMonthWeekDateRange(2026, 7, 6));
  assert.throws(() => getMonthWeekDateRange(2026, 2, 5));
  assert.throws(() => getMonthWeekPeriod("2026-02-31"));
});
