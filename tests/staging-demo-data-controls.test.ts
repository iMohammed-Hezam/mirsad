import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path: string) =>
  readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("أدوات بيانات Demo تظهر في Staging فقط وتوضح بقاء المستخدمين", () => {
  const controls = read("src/features/admin/demo-data-controls.tsx");
  const adminPage = read("src/features/admin/admin-pages.tsx");

  assert.match(controls, /dataMode !== "supabase" \|\| !isStagingEnvironment\(\)/);
  assert.match(controls, /إعادة ضبط وتعبئة بيانات Demo/);
  assert.match(controls, /مسح نشاط Demo/);
  assert.match(controls, /لا تحذف أي مستخدم أو قسم/);
  assert.match(controls, /confirmation !== currentCopy\.confirmation/);
  assert.match(adminPage, /<StagingDemoDataControls dataMode=\{dataMode\} \/>/);
});

test("مسار الخادم يفوض التحقق الكامل ثم يستخدم عميل الصيانة المخصص", () => {
  const route = read("app/api/admin/demo-data/route.ts");
  const handler = read("src/data/supabase/demo-cleanup-api.ts");

  assert.match(route, /handleDemoCleanupRequest/);
  assert.match(route, /createStagingDemoMaintenanceClient/);
  assert.match(route, /isVerifiedStagingMaintenanceRuntime/);
  assert.match(handler, /authClient\.auth\.getUser\(accessToken\)/);
  assert.match(handler, /profile\.role !== "super_admin"/);
  assert.match(handler, /from\("support_access_sessions"\)/);
  assert.match(route, /runStagingDemoCleanup/);
  assert.doesNotMatch(route, /admin_clear_staging_demo_activity/);
  assert.doesNotMatch(handler, /admin_clear_staging_demo_activity/);
});

test("دالة المسح تحفظ المستخدمين والأقسام والإعدادات وتعمل بوسم Staging", () => {
  const migration = read("supabase/migrations/202608110001_platform_access_roles.sql");

  assert.match(migration, /if not public\.is_super_admin\(\)/);
  assert.match(migration, /settings\.version = 'staging-demo'/);
  assert.match(migration, /CLEAR_STAGING_DEMO_ACTIVITY/);
  assert.match(migration, /delete from public\.tasks/);
  assert.match(migration, /delete from public\.goals/);
  assert.doesNotMatch(migration, /delete from public\.profiles/);
  assert.doesNotMatch(migration, /delete from public\.departments/);
  assert.doesNotMatch(migration, /delete from public\.system_settings/);
  assert.match(migration, /'users_deleted', 0/);
  assert.match(migration, /'departments_deleted', 0/);
});

test("التصحيح يضيف شرط WHERE لكل حذف شامل في Staging", () => {
  const migration = read(
    "supabase/migrations/202608060002_staging_demo_data_delete_guards.sql",
  );

  assert.match(migration, /task_non_completion_reports where true/i);
  assert.match(migration, /task_time_pauses where true/i);
  assert.match(migration, /task_time_entries where true/i);
  assert.match(migration, /task_assignees where true/i);
  assert.match(migration, /task_activity_events where true/i);
  assert.doesNotMatch(migration, /delete\s+from\s+public\.profiles/i);
  assert.doesNotMatch(migration, /delete\s+from\s+public\.departments/i);
  assert.doesNotMatch(migration, /delete\s+from\s+public\.system_settings/i);
});

test("إعادة التعبئة تنشئ نشاطًا فقط ولا تدير حسابات Auth أو الإعدادات", () => {
  const seeder = read("src/data/supabase/staging-demo-activity.ts");

  assert.match(seeder, /from\("goals"\)\.upsert/);
  assert.match(seeder, /from\("tasks"\)\.upsert/);
  assert.match(seeder, /from\("task_assignees"\)/);
  assert.doesNotMatch(seeder, /auth\.admin/);
  assert.doesNotMatch(seeder, /from\("profiles"\)\.(?:delete|update|upsert)/);
  assert.doesNotMatch(seeder, /from\("system_settings"\)\.(?:delete|update|upsert)/);
});
