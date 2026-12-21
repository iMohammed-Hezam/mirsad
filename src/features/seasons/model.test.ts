import assert from "node:assert/strict";
import test from "node:test";
import { countdown, emptySeason, nextOccurrence, validateSeason } from "./model";

test("annual occurrences skip missing leap days and keep the first occurrence as the lower bound", () => {
  const season = { ...emptySeason("2028-02-29"), recurrence: "gregorian_annual" as const, ends_on: "2028-03-02" };
  for (const [today, next] of [["2027-01-01", "2028-02-29"], ["2028-02-29", "2028-02-29"], ["2028-03-01", "2032-02-29"]]) {
    assert.equal(nextOccurrence(season, today)?.starts_on, next);
  }
  const spanning = { ...season, starts_on: "2026-12-30", ends_on: "2027-01-02" };
  assert.deepEqual(nextOccurrence(spanning, "2027-01-01"), { starts_on: "2027-12-30", ends_on: "2028-01-02" });
});

test("manual Hijri dates use only supplied civil dates, including today", () => {
  const season = { ...emptySeason("2026-12-21"), recurrence: "hijri_manual" as const, starts_on: null,
    hijri_dates: [{ hijri_year: 1449, starts_on: "2027-12-12", ends_on: null }, { hijri_year: 1448, starts_on: "2026-12-21", ends_on: null }] };
  assert.equal(nextOccurrence(season, "2026-12-21")?.starts_on, "2026-12-21");
  assert.equal(nextOccurrence(season, "2027-12-13"), undefined);
  assert.equal(countdown("2027-01-01", "2026-12-31"), "غدًا");
  assert.equal(nextOccurrence(emptySeason("2026-12-20"), "2026-12-21"), undefined);
});

test("published manual seasons need an occurrence and the rule collection has composite uniqueness", () => {
  const manual = { ...emptySeason("2026-12-21"), title: "موسم", status: "published" as const, recurrence: "hijri_manual" as const };
  assert.ok(validateSeason(manual));
  const rule = { days_before: 0, notify_at: "09:00", enabled: false };
  assert.ok(validateSeason({ ...manual, recurrence: "once", notification_rules: [rule, rule] }));
  assert.equal(validateSeason({ ...manual, recurrence: "once", notification_rules: [rule] }), undefined);
});

test("dashboard includes active date ranges through the last Riyadh day", () => {
  const dates = { starts_on: "2026-12-30", ends_on: "2027-01-02" };
  const season = { ...emptySeason(dates.starts_on), ...dates };
  const options = { includeActive: true };
  for (const recurrence of ["once", "gregorian_annual", "hijri_manual"] as const) {
    const row = { ...season, recurrence, hijri_dates: [{ ...dates, hijri_year: 1448 }] };
    assert.equal(nextOccurrence(row, dates.ends_on, options)?.starts_on, dates.starts_on);
    const following = recurrence === "gregorian_annual" ? "2027-12-30" : undefined;
    assert.equal(nextOccurrence(row, "2027-01-03", options)?.starts_on, following);
  }
  assert.equal(nextOccurrence({ ...season, ends_on: null }, "2026-12-31", options), undefined);
  assert.equal(countdown(dates.starts_on, dates.ends_on), "جارٍ الآن");
});
