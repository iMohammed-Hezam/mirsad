import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { normalizeAppEnvironment } from "../src/lib/app-environment";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("بيئة التطبيق تفصل Development وStaging وProduction بقيمة آمنة", () => {
  assert.equal(normalizeAppEnvironment("staging"), "staging");
  assert.equal(normalizeAppEnvironment("production"), "production");
  assert.equal(normalizeAppEnvironment("unknown"), "development");
  assert.equal(normalizeAppEnvironment(), "development");
});

test("أوامر قاعدة البيانات العامة محظورة وStaging يملك أوامر صريحة", () => {
  const packageJson = JSON.parse(read("package.json"));
  assert.match(packageJson.scripts["db:push"], /block-remote-db-command/);
  assert.match(packageJson.scripts["db:check"], /block-remote-db-command/);
  assert.match(packageJson.scripts["db:status"], /block-remote-db-command/);
  assert.match(packageJson.scripts["db:staging:check"], /supabase-staging/);
  assert.match(packageJson.scripts["db:staging:push"], /supabase-staging/);
});

test("التشغيل والبناء المحليان يفرضان Mock ولا يقرآن قاعدة بعيدة", () => {
  const packageJson = JSON.parse(read("package.json"));
  const safeRunner = read("scripts/run-safe-local.mjs");
  assert.match(packageJson.scripts.dev, /run-safe-local/);
  assert.match(packageJson.scripts.build, /run-safe-local/);
  assert.match(packageJson.scripts["dev:staging"], /run-staging-local/);
  assert.match(safeRunner, /NEXT_PUBLIC_DATA_MODE: "mock"/);
  assert.match(safeRunner, /NEXT_PUBLIC_SUPABASE_URL: ""/);
  assert.match(safeRunner, /SUPABASE_SECRET_KEY: ""/);
});

test("حاجز Staging يفرض اسم المشروع ويرفض أي اسم Production", () => {
  const safety = read("scripts/lib/staging-safety.mjs");
  const runner = read("scripts/supabase-staging.mjs");
  assert.match(safety, /mirsad-staging/);
  assert.match(safety, /includes\("production"\)/);
  assert.ok(safety.includes('"projects", "list"'));
  assert.match(runner, /YES_I_CONFIRM_STAGING/);
  assert.doesNotMatch(runner, /--linked/);
  assert.match(runner, /--db-url/);
});

test("CI يفحص الكود فقط ولا يتصل بـSupabase أو ينشر", () => {
  const workflow = read(".github/workflows/ci.yml");
  for (const command of ["npm run lint", "npm run typecheck", "npm run test:unit", "npm run build"]) {
    assert.match(workflow, new RegExp(command.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  }
  assert.doesNotMatch(workflow, /supabase\s+(db|migration)/);
  assert.doesNotMatch(workflow, /vercel\s+deploy|wrangler\s+deploy/);
});

test("Seed يستخدم حسابات وهمية ومفتاح Staging مستقلًا", () => {
  const seed = read("scripts/seed-staging.mjs");
  assert.match(seed, /@mirsad-demo\.invalid/);
  assert.match(seed, /STAGING_SUPABASE_SECRET_KEY/);
  assert.match(seed, /NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY/);
  assert.match(seed, /signInWithPassword/);
  assert.match(seed, /actingClient[\s\S]*task_assignees/);
  assert.doesNotMatch(seed, /process\.env\.SUPABASE_SECRET_KEY/);
  assert.match(seed, /verifyRemoteProjectIsStaging/);
});

test("شارة النسخة التجريبية لا تظهر إلا في Staging", () => {
  const badge = read("src/components/environment-badge.tsx");
  const layout = read("app/layout.tsx");
  assert.match(badge, /isStagingEnvironment/);
  assert.match(badge, /نسخة تجريبية/);
  assert.match(layout, /<EnvironmentBadge \/>/);
});
