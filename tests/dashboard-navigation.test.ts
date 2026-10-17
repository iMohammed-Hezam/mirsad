import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { buildFilteredListHref } from "../src/lib/dashboard-navigation";

test("رابط بطاقة الإدارة يحفظ الفلاتر ويتجاوز الحالة الخاصة بالبطاقة", () => {
  const href = buildFilteredListHref(
    "/tasks",
    {
      year: 2026,
      quarter: "all",
      month: 8,
      department: "customer-service",
      status: "all",
      priority: "high",
      scope: "active",
    },
    { status: "overdue" },
  );

  assert.equal(
    href,
    "/tasks?year=2026&month=8&department=customer-service&status=overdue&priority=high&scope=active",
  );
});

test("منشئ الروابط يحذف قيم all والقيم الملغاة صراحة", () => {
  const href = buildFilteredListHref(
    "/goals",
    { year: "all", department: "marketing", owner: "user-1", scope: "active" },
    { owner: null, status: "achieved" },
  );

  assert.equal(href, "/goals?department=marketing&scope=active&status=achieved");
});

test("بطاقات اللوحتين وصفحتا القوائم تدعم الانتقال بالفلاتر", () => {
  const statCard = readFileSync(new URL("../src/components/stat-card.tsx", import.meta.url), "utf8");
  const management = readFileSync(new URL("../src/features/dashboard/management-dashboard.tsx", import.meta.url), "utf8");
  const department = readFileSync(new URL("../src/features/dashboard/department-dashboard.tsx", import.meta.url), "utf8");
  const goals = readFileSync(new URL("../src/features/goals/goals-module.tsx", import.meta.url), "utf8");
  const tasks = readFileSync(new URL("../src/features/tasks/tasks-module.tsx", import.meta.url), "utf8");
  const taskRouteState = readFileSync(new URL("../src/features/tasks/task-list-route-state.ts", import.meta.url), "utf8");

  assert.match(statCard, /href\?: string/);
  assert.match(statCard, /عرض تفاصيل/);
  assert.match(management, /goalListHref/);
  assert.match(management, /taskListHref/);
  assert.match(department, /dateFrom: weekStart, dateTo: weekEnd/);
  assert.match(goals, /goalFiltersFromSearchParams/);
  assert.match(tasks, /parseTaskListRouteState/);
  assert.match(taskRouteState, /filters\.timing === "on_time"/);
  assert.match(tasks, /router\.replace/);
});
