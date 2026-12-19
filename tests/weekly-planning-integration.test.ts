import test from "node:test";
import assert from "node:assert/strict";
import { emptyPlan, type WeeklyPlan } from "../src/features/plan-setup/weekly-plan";
import { liveValidation, planPayload } from "../src/features/plan-setup/weekly-plan-store";
import { shouldRunLegacySnapshot } from "../src/data/providers/snapshot-route-policy";

const routine = {
  id: "client-id",
  title: "متابعة الموظف",
  assignee: "profile-id",
  date: "2026-01-01",
  schedule: { mode: "daily" as const },
};
const plan = (): WeeklyPlan => emptyPlan("2026-01-01", "department", "المشرف");

test("routine-only and incomplete drafts follow the weekly submission contract", () => {
  const draft = plan();
  assert.equal(liveValidation(draft, false), "");
  assert.ok(liveValidation(draft, true));
  draft.routines = [routine];
  assert.equal(liveValidation(draft, true), "");
  draft.objectives = [{ id: "new", ownerId: "", title: "هدف القسم", tasks: [] }];
  assert.ok(liveValidation(draft, true));
  assert.equal(liveValidation(draft, false), "");
  draft.objectives[0].ownerId = "owner";
  assert.ok(liveValidation(draft, true));
  draft.objectives[0].tasks = [routine];
  assert.equal(liveValidation(draft, true), "");
});

test("partial weeks require correction of every unavailable selected weekday", () => {
  const draft = plan();
  draft.routines = [{ ...routine, schedule: { mode: "weekdays", days: ["friday", "saturday"] } }];
  assert.ok(liveValidation(draft, true));
  draft.routines[0].schedule = { mode: "weekdays", days: ["friday"] };
  assert.equal(liveValidation(draft, true), "");
  const [payload] = planPayload(plan(), draft).p_routines;
  assert.equal(payload.weekday_mask, 32);
  assert.equal(payload.execution_date, null);
  assert.equal(payload.assignee_id, "profile-id");
  assert.equal(Object.hasOwn(payload, "id"), false);
});

test("save keys are preserved only for existing children of the edited revision", () => {
  const base = plan();
  base.routines = [routine];
  const edited = structuredClone(base);
  edited.routines.push({
    ...routine,
    id: "second",
    assignee: "",
    date: "",
    schedule: { mode: "single" },
  });
  const [old, added] = planPayload(base, edited).p_routines;
  assert.equal(old.id, routine.id);
  assert.equal(added.id, undefined);
  assert.equal(added.assignee_id, null);
  assert.equal(added.execution_date, null);
});

test("opening weekly planning does not trigger full workspace polling or focus refresh", () => {
  for (const trigger of ["initial", "focus", "poll"] as const)
    assert.equal(shouldRunLegacySnapshot("/plan-setup", trigger), false);
});
