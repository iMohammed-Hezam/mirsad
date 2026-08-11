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
  const stagingRunner = read("scripts/run-staging-local.mjs");
  const viteConfig = read("vite.config.ts");
  assert.match(packageJson.scripts.dev, /run-safe-local/);
  assert.match(packageJson.scripts.build, /run-safe-local/);
  assert.match(packageJson.scripts["dev:staging"], /run-staging-local/);
  assert.match(safeRunner, /NEXT_PUBLIC_DATA_MODE: "mock"/);
  assert.match(safeRunner, /NEXT_PUBLIC_SUPABASE_URL: ""/);
  assert.match(safeRunner, /SUPABASE_SECRET_KEY: ""/);
  assert.match(safeRunner, /STAGING_SUPABASE_SECRET_KEY: ""/);
  assert.match(safeRunner, /MIRSAD_LOCAL_PORT: "3000"/);
  assert.match(safeRunner, /"-p", "3000"/);
  assert.match(stagingRunner, /NEXT_PUBLIC_APP_URL: "http:\/\/localhost:3001"/);
  assert.match(stagingRunner, /SUPABASE_SECRET_KEY: ""/);
  assert.match(stagingRunner, /MIRSAD_LOCAL_PORT: "3001"/);
  assert.match(stagingRunner, /"-p", "3001"/);
  assert.match(viteConfig, /dataMode === "supabase" && !isStagingRuntime/);
  assert.match(viteConfig, /strictPort: true/);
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

test("عمليات الخادم في Staging تستخدم مفتاح Staging فقط وتتحقق من المشروع", () => {
  const server = read("src/data/supabase/server.ts");
  const viteConfig = read("vite.config.ts");
  const stagingExample = read(".env.staging.example");
  assert.match(server, /STAGING_SUPABASE_SECRET_KEY/);
  assert.match(server, /STAGING_SUPABASE_PROJECT_REF/);
  assert.match(server, /url\?\.includes\(stagingProjectRef\)/);
  assert.match(viteConfig, /STAGING_SUPABASE_SECRET_KEY/);
  assert.doesNotMatch(
    viteConfig.match(/const stagingRuntimeVars[\s\S]*?const localBindingConfig/)?.[0] ?? "",
    /"SUPABASE_SECRET_KEY"/,
  );
  assert.match(stagingExample, /^STAGING_SUPABASE_SECRET_KEY=/m);
  assert.doesNotMatch(stagingExample, /^SUPABASE_SECRET_KEY=/m);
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
  assert.match(seed, /role: "super_admin"/);
  assert.match(seed, /role: "hr"/);
  assert.match(seed, /client[\s\S]*task_assignees/);
  assert.doesNotMatch(seed, /process\.env\.SUPABASE_SECRET_KEY/);
  assert.match(seed, /verifyRemoteProjectIsStaging/);
});

test("تهيئة الحسابات الإدارية في Staging لا تلمس بيانات العمل", () => {
  const source = read("scripts/ensure-staging-access-accounts.mjs");
  assert.match(source, /verifyRemoteProjectIsStaging\(projectRef\)/);
  assert.match(source, /STAGING_SUPABASE_SECRET_KEY/);
  assert.match(source, /platform@mirsad-demo\.invalid/);
  assert.match(source, /admin@mirsad-demo\.invalid/);
  assert.match(source, /hr@mirsad-demo\.invalid/);
  assert.doesNotMatch(source, /from\("(?:goals|tasks|departments|system_settings)"\)/);
  assert.doesNotMatch(source, /\.delete\(/);
});

test("شارة البيئة تميز Staging عن التطوير وتختفي في Production", () => {
  const badge = read("src/components/environment-badge.tsx");
  const layout = read("app/layout.tsx");
  assert.match(badge, /environment === "production"/);
  assert.match(badge, /نسخة تجريبية/);
  assert.match(badge, /تطوير محلي — بيانات غير حقيقية/);
  assert.match(layout, /<EnvironmentBadge \/>/);
});
