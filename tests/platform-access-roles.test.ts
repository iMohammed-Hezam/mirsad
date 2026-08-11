import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { createSeedData } from "../src/data/mock/seed";
import {
  canAccessRoute,
  canManageUser,
  canUpdateStaffProfile,
  getDefaultRouteForUser,
  hasPermission,
  isGoalLimitOnlyUpdate,
} from "../src/lib/permissions";

const seed = createSeedData(new Date("2026-08-11T12:00:00+03:00"));
const superAdmin = seed.users.find((user) => user.role === "super_admin")!;
const userAdmin = seed.users.find((user) => user.role === "admin")!;
const hr = seed.users.find((user) => user.role === "hr")!;
const management = seed.users.find((user) => user.role === "management")!;
const supervisor = seed.users.find((user) => user.role === "department_supervisor")!;

test("مدير المنصة لا يرى مساحة العمل إلا أثناء جلسة دعم مسجلة", () => {
  assert.equal(hasPermission(superAdmin, "platform:view"), true);
  assert.equal(hasPermission(superAdmin, "tasks:view"), false);
  assert.equal(canAccessRoute(superAdmin, "/platform"), true);
  assert.equal(canAccessRoute(superAdmin, "/dashboard"), false);

  const supporting = { ...superAdmin, supportAccessActive: true };
  assert.equal(hasPermission(supporting, "tasks:view"), true);
  assert.equal(canAccessRoute(supporting, "/dashboard"), true);
});

test("مسؤول النظام يدير الحسابات والأقسام وحدود الأهداف فقط", () => {
  assert.equal(hasPermission(userAdmin, "users:manage"), true);
  assert.equal(hasPermission(userAdmin, "departments:manage"), true);
  assert.equal(hasPermission(userAdmin, "goal_limits:manage"), true);
  assert.equal(hasPermission(userAdmin, "settings:manage"), false);
  assert.equal(hasPermission(userAdmin, "tasks:view"), false);
  assert.equal(canManageUser(userAdmin, supervisor), true);
  assert.equal(canManageUser(userAdmin, management), true);
  assert.equal(canManageUser(userAdmin, hr), false);
  assert.equal(canManageUser(userAdmin, superAdmin), false);
  assert.equal(canAccessRoute(userAdmin, "/admin/users"), true);
  assert.equal(canAccessRoute(userAdmin, "/admin/departments"), true);
  assert.equal(canAccessRoute(userAdmin, "/admin/goal-limits"), true);
  assert.equal(canAccessRoute(userAdmin, "/admin/settings"), false);
  assert.equal(isGoalLimitOnlyUpdate({ goalLimitPerPeriod: 20 }), true);
  assert.equal(
    isGoalLimitOnlyUpdate({ goalLimitPerPeriod: 20, systemName: "غير مسموح" }),
    false,
  );
});

test("الموارد البشرية ترى المؤشرات المجمعة وتعدل البيانات الوظيفية دون المهام", () => {
  assert.equal(hasPermission(hr, "staff:view_performance"), true);
  assert.equal(hasPermission(hr, "staff:update_profile"), true);
  assert.equal(hasPermission(hr, "tasks:view"), false);
  assert.equal(canUpdateStaffProfile(hr, supervisor), true);
  assert.equal(canUpdateStaffProfile(hr, superAdmin), false);
  assert.equal(canAccessRoute(hr, "/hr"), true);
  assert.equal(canAccessRoute(hr, "/tasks"), false);
});

test("كل دور إداري يبدأ في مساحته الصحيحة", () => {
  assert.equal(getDefaultRouteForUser(superAdmin), "/platform");
  assert.equal(getDefaultRouteForUser(userAdmin), "/admin/users");
  assert.equal(getDefaultRouteForUser(hr), "/hr");
});

test("Migration الأدوار الجديدة تحتوي دعمًا مؤقتًا وRLS وملخص HR آمنًا", () => {
  const migration = readFileSync(
    new URL(
      "../supabase/migrations/202608110001_platform_access_roles.sql",
      import.meta.url,
    ),
    "utf8",
  );
  assert.match(migration, /add value if not exists 'super_admin'/);
  assert.match(migration, /add value if not exists 'hr'/);
  assert.match(migration, /create table if not exists public\.support_access_sessions/);
  assert.match(migration, /create or replace function public\.start_support_access/);
  assert.match(migration, /create or replace function public\.end_support_access/);
  assert.match(migration, /create or replace function public\.get_hr_performance_summary/);
  assert.match(migration, /create or replace function public\.update_goal_limit_per_period/);
  assert.match(migration, /departments_admin_update[\s\S]*?public\.can_manage_users\(\)/);
  assert.match(migration, /مسؤول المستخدمين لا يدير الحسابات الإدارية الحساسة/);
  assert.doesNotMatch(
    migration.match(/create or replace function public\.get_hr_performance_summary[\s\S]*?\n\$\$;/)?.[0] ?? "",
    /task\.title|task\.notes/,
  );
});

test("مزامنة Supabase Auth تسمح بآخر دخول فقط ولا تتجاوز حقول الصلاحيات", () => {
  const migration = readFileSync(
    new URL(
      "../supabase/migrations/202608110002_auth_profile_sync_guard.sql",
      import.meta.url,
    ),
    "utf8",
  );

  assert.match(migration, /auth\.uid\(\) is null/);
  assert.match(migration, /pg_trigger_depth\(\) > 1/);
  assert.match(migration, /new\.role is not distinct from old\.role/);
  assert.match(migration, /new\.department_id is not distinct from old\.department_id/);
  assert.match(migration, /new\.is_active is not distinct from old\.is_active/);
  assert.match(migration, /new\.task_timer_enabled is not distinct from old\.task_timer_enabled/);
});
