import assert from "node:assert/strict";
import test from "node:test";
import { getMonthWeekPeriod, getMonthWeeks } from "../src/lib/calculations";
import { copyWeekRoutines, previousRoutinePlan, emptyPlan, managementPlans, nearestAvailableWeek, planCounts, planDates, routineOccurrences, replaceWeeklyPlan, restorePreviewPlans, planningPeriods, previewPlansSchema, samplePlans, weeklyPlanValidation, weekRange, type RoutineTask } from "../src/features/plan-setup/weekly-plan";

test("weekly preview fixtures cover four states and use dates within each operational week", () => {
  const plans = previewPlansSchema.parse(samplePlans());
  assert.deepEqual(Object.keys(planningPeriods).filter(key => planningPeriods[key as keyof typeof planningPeriods].ready), ["weekly"]);
  assert.equal(new Set(plans.map(plan => plan.status)).size, 4);
  assert.equal(new Set(plans.map(plan => plan.start)).size, plans.length);
  for (const plan of plans) {
    const week = getMonthWeekPeriod(plan.start);
    assert.equal(week.startDate, plan.start);
    for (const task of [...plan.objectives.flatMap(goal => goal.tasks), ...plan.routines]) {
      assert.ok(task.date >= week.startDate && task.date <= week.endDate);
    }
    assert.deepEqual(planCounts(plan), { objectives: 2, tasks: 8, people: 2, objectiveTasks: 6, routineTasks: 2, routineExecutions: 8, expectedExecutions: 14 });
    assert.ok(plan.routines.some(task => task.date === week.endDate));
  }
});

test("the preview preserves partial weeks at year boundaries and starts new plans empty", () => {
  assert.equal(weekRange("2044-12-31"), "31 ديسمبر – 31 ديسمبر 2044");
  assert.equal(weekRange("2027-01-01"), "1 يناير – 1 يناير 2027");
  assert.equal(getMonthWeekPeriod("2044-12-31").weekNumber, 54);
  assert.deepEqual(planCounts(emptyPlan("2027-01-01")), { objectives: 0, tasks: 0, people: 0, objectiveTasks: 0, routineTasks: 0, routineExecutions: 0, expectedExecutions: 0 });
});

test("management counts and review queue exclude drafts and departments outside the supplied scope", () => {
  const plans = restorePreviewPlans(null, null);
  const scope = [{ id: "dept-operations" }, { id: "dept-warehouse" }, { id: "dept-printing" }];
  const visible = managementPlans(plans, scope);
  assert.ok(visible.every(plan => plan.status !== "draft"));
  assert.deepEqual(scope.map(({ id }) => {
    const department = visible.filter(plan => plan.departmentId === id);
    return ["approved", "pending"].map(status => department.filter(plan => plan.status === status).length);
  }), [[1, 2], [2, 0], [0, 0]]);
  assert.equal(visible.some(plan => plan.departmentId === "dept-marketing"), false);
  assert.deepEqual(managementPlans(plans, []), []);
});

test("reviewing one department preserves other plans in the same week and survives reload", () => {
  const plans = restorePreviewPlans(null, null);
  const pending = plans.find(plan => plan.start === "2026-12-12" && plan.departmentId === "dept-operations")!;
  const next = replaceWeeklyPlan(plans, { ...pending, status: "approved" });
  assert.equal(next.length, plans.length);
  assert.deepEqual(next.filter(plan => plan.departmentId !== pending.departmentId), plans.filter(plan => plan.departmentId !== pending.departmentId));
  assert.equal(next.find(plan => plan.start === pending.start && plan.departmentId === pending.departmentId)?.status, "approved");
  assert.deepEqual(restorePreviewPlans(JSON.stringify(next), null), next);
});

test("existing preview sessions keep their original marketing plans when departments are introduced", () => {
  const legacy = [{ ...samplePlans()[0], author: undefined, departmentId: undefined, reviewNote: "ملاحظة محفوظة" }];
  const restored = restorePreviewPlans(null, JSON.stringify(legacy));
  const marketing = restored.filter(plan => plan.departmentId === "dept-marketing");
  assert.equal(marketing.length, 1);
  assert.equal(marketing[0].author, "سارة العتيبي");
  assert.equal(marketing[0].reviewNote, "ملاحظة محفوظة");
  assert.ok(restored.some(plan => plan.departmentId === "dept-operations"));
});

test("nearest available planning week uses the whole date range and prefers the future on a tie", () => {
  const weeks = getMonthWeeks(2026, 12);
  assert.equal(nearestAvailableWeek(weeks, "2026-12-18")?.startDate, "2026-12-12");
  const free = weeks.filter(week => week.startDate !== "2026-12-12");
  assert.equal(nearestAvailableWeek(free, "2026-12-13")?.startDate, "2026-12-05");
  assert.equal(nearestAvailableWeek(free, "2026-12-15")?.startDate, "2026-12-19");
  assert.equal(nearestAvailableWeek(weeks, "2027-01-05")?.startDate, "2026-12-26");
  assert.equal(nearestAvailableWeek(weeks, "2026-11-20")?.startDate, "2026-11-28");
  assert.equal(nearestAvailableWeek([], "2026-12-16"), undefined);
});

test("submission validates the existing objective/task minimum without requiring routines or a complete draft", () => {
  const plan = emptyPlan("2026-12-12");
  assert.equal(weeklyPlanValidation(plan, false), "");
  assert.ok(weeklyPlanValidation(plan, true));
  const goal = { id: "goal", title: "تحسين المحتوى", tasks: [] };
  plan.objectives = [goal];
  assert.ok(weeklyPlanValidation(plan, true));
  const task = { id: "task", title: "مراجعة المحتوى", assignee: "سارة", date: "2026-12-18" };
  plan.objectives[0].tasks = [task];
  assert.equal(weeklyPlanValidation(plan, true), "");
  for (const invalid of [{ date: "" }, { date: "2026-12-19" }, { assignee: "" }, { title: " " }]) {
    plan.routines = [{ ...task, ...invalid, schedule: { mode: "single" } }];
    assert.ok(weeklyPlanValidation(plan, true));
  }
});

test("routine dates use operational boundaries, ordering and distinct days", () => {
  const task: RoutineTask = { id: "routine", title: "الجرد", assignee: "سارة", date: "2026-12-12", schedule: { mode: "daily" } };
  const dates = planDates(task.date);
  assert.equal(dates.length, 7);
  assert.deepEqual(routineOccurrences(task, dates), dates);
  const selected: RoutineTask = { ...task, schedule: { mode: "weekdays", days: ["friday", "saturday", "friday"] } };
  assert.deepEqual(routineOccurrences(selected, dates), ["2026-12-12", "2026-12-18"]);
  for (const [start, expected] of [["2027-01-01", "friday"], ["2044-12-31", "saturday"]] as const) {
    const partial = planDates(start);
    assert.deepEqual(partial, [start]);
    assert.deepEqual(routineOccurrences(task, partial), [start]);
    assert.deepEqual(routineOccurrences({ ...task, schedule: { mode: "weekdays", days: [expected] } }, partial), [start]);
    assert.deepEqual(routineOccurrences({ ...task, schedule: { mode: "weekdays", days: ["wednesday"] } }, partial), []);
    assert.deepEqual(routineOccurrences({ ...task, schedule: { mode: "single" } }, partial), []);
  }
});

test("summary counts only named objectives, complete tasks and their distinct assignees", () => {
  const plan = emptyPlan("2026-12-12");
  const task = { id: "t", title: "الجرد", date: plan.start, assignee: "سارة" };
  plan.objectives = [{ id: "g", title: "المخزون", tasks: [task, { ...task, assignee: "" }, { ...task, date: "2027-01-01" }] },
    { id: "placeholder", title: " ", tasks: [] }];
  plan.routines = [
    { ...task, schedule: { mode: "weekdays", days: [] } },
    { ...task, schedule: { mode: "daily" } },
    { ...task, title: "", assignee: "نورة", schedule: { mode: "single" } },
  ];
  assert.deepEqual(planCounts(plan), { objectives: 1, tasks: 2, people: 1, objectiveTasks: 1, routineTasks: 1, routineExecutions: 7, expectedExecutions: 8 });
  const valid = { ...plan, objectives: [{ ...plan.objectives[0], tasks: [task] }], routines: [plan.routines[0]] };
  assert.ok(weeklyPlanValidation(valid, true));
  valid.routines[0] = { ...task, schedule: { mode: "weekdays", days: ["friday"] } };
  assert.equal(weeklyPlanValidation(valid, true), "");
  assert.deepEqual(restorePreviewPlans(JSON.stringify([valid]), null)[0], valid);
});

test("old daily and dated routines reopen with their original schedules", () => {
  const plan = samplePlans()[0];
  const old = { ...plan, routines: plan.routines.map(({ schedule, ...task }) => ({ ...task, daily: schedule.mode === "daily" })) };
  assert.deepEqual(restorePreviewPlans(JSON.stringify([old]), null)[0], plan);
});

test("management execution totals count only occurrences inside a partial operational week", () => {
  for (const start of ["2027-01-01", "2044-12-31"]) {
    const plan = emptyPlan(start);
    const task = { id: "task", title: "مراجعة الطلبات", assignee: "سارة", date: start };
    plan.objectives = [{ id: "objective", title: "تحسين الخدمة", tasks: [task] }];
    plan.routines = [
      { ...task, id: "daily", schedule: { mode: "daily" } },
      { ...task, id: "weekdays", schedule: { mode: "weekdays", days: ["friday", "saturday"] } },
      { ...task, id: "single", assignee: "نورة", schedule: { mode: "single" } },
    ];
    assert.deepEqual(planCounts(plan), {
      objectives: 1, objectiveTasks: 1, routineTasks: 3, routineExecutions: 3,
      tasks: 4, expectedExecutions: 4, people: 2,
    });
  }
});

test("routine copy source is the nearest earlier weekly plan with routines in the same department", () => {
  const base = samplePlans()[0];
  const target = "2027-01-02";
  const nearest = { ...base, status: "returned" as const, start: "2026-12-26" };
  const others = [
    { ...base, start: target }, { ...base, start: "2027-01-09" },
    { ...base, start: "2027-01-01", departmentId: "other" },
    { ...base, start: "2027-01-01", routines: [] },
  ];
  assert.equal(previousRoutinePlan([nearest, ...others, base], base.departmentId, target), nearest);
  assert.equal(previousRoutinePlan(others, base.departmentId, target), undefined);
});

test("daily, weekday and single-date copies cross months and years independently", () => {
  const source = emptyPlan("2026-12-26");
  const task = { id: "r", title: "الجرد", assignee: "سارة", date: "2026-12-29" };
  source.routines = [
    { ...task, id: "daily", schedule: { mode: "daily" } },
    { ...task, id: "select", schedule: { mode: "weekdays", days: ["friday", "tuesday"] } },
    { ...task, schedule: { mode: "single" } },
  ];
  const original = structuredClone(source);
  const target = "2027-01-02";
  const copied = copyWeekRoutines(source, target);
  const dates = planDates(target);
  assert.deepEqual(copied.map(t => routineOccurrences(t, dates)), [
    dates, ["2027-01-05", "2027-01-08"], ["2027-01-05"],
  ]);
  assert.ok(copied.every(t => t.title === task.title && t.assignee === task.assignee));
  assert.equal(new Set([...source.routines, ...copied, ...copyWeekRoutines(source, target)].map(t => t.id)).size, 9);
  copied[0].title = "تعديل";
  const selected = copied[1].schedule;
  assert.ok(selected.mode === "weekdays");
  selected.days.pop();
  assert.deepEqual(source, original);
});

test("partial W1 and W54 copies keep unavailable schedules unresolved until explicitly corrected", () => {
  const source = emptyPlan("2026-12-19");
  const task = { id: "task", title: "الجرد", assignee: "سارة", date: "2026-12-21" };
  source.routines = [
    { ...task, schedule: { mode: "single" } }, { ...task, schedule: { mode: "daily" } },
    { ...task, schedule: { mode: "weekdays", days: ["monday"] } },
  ];
  for (const start of ["2027-01-01", "2044-12-31"]) {
    const plan = emptyPlan(start);
    plan.objectives = [{ id: "goal", title: "جرد المخزون", tasks: [{ ...task, date: start }] }];
    plan.routines = copyWeekRoutines(source, start);
    const dates = planDates(start);
    assert.equal(plan.routines[0].date, "");
    assert.deepEqual(plan.routines.map(t => routineOccurrences(t, dates)), [[], [start], []]);
    assert.equal(weeklyPlanValidation(plan, false), "");
    assert.deepEqual(restorePreviewPlans(JSON.stringify([plan]), null), [plan]);
    assert.ok(weeklyPlanValidation(plan, true));
    plan.routines[0].date = start;
    assert.ok(weeklyPlanValidation(plan, true));
    plan.routines[2].schedule = { mode: "weekdays", days: ["saturday", "friday"] };
    assert.equal(weeklyPlanValidation(plan, true), "");
    assert.deepEqual(routineOccurrences(plan.routines[2], dates), [start]);
  }
});
