import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

async function render(pathname, init) {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}-${Math.random()}`);
  const { default: worker } = await import(workerUrl.href);
  return worker.fetch(
    new Request(`http://localhost${pathname}`, {
      headers: { accept: "text/html", "content-type": "application/json" },
      ...init,
    }),
    { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } },
    { waitUntil() {}, passThroughOnException() {} },
  );
}

test("يوجه الجذر إلى صفحة تسجيل الدخول", async () => {
  const response = await render("/");
  assert.equal(response.status, 307);
  assert.equal(response.headers.get("location"), "http://localhost/login");
});

test("يعرض صفحة عربية RTL بهوية مِرصد", async () => {
  const response = await render("/login");
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/html\b/i);
  const html = await response.text();
  assert.match(html, /<html lang="ar" dir="rtl"/);
  assert.match(html, /مِرصد/);
  assert.match(html, /نظام متابعة أهداف ومهام الأقسام/);
  assert.doesNotMatch(html, /Your site is taking shape|codex-preview/);
});

test("يحمي مسار الدعوات في الوضعين التجريبي وSupabase", async () => {
  const response = await render("/api/admin/invite", {
    method: "POST",
    body: JSON.stringify({
      email: "new@example.com",
      fullName: "مستخدم جديد",
      role: "management",
    }),
  });
  const body = await response.json();
  if (response.status === 501) {
    assert.equal(body.code, "DEMO_MODE_NOT_IMPLEMENTED");
  } else {
    assert.equal(response.status, 401);
    assert.match(body.error, /تسجيل الدخول/);
  }
});

test("يتضمن المشروع طبقة البيانات وسياسات RLS والتوثيق العربي", async () => {
  const [provider, migration, readme] = await Promise.all([
    readFile(new URL("../src/data/providers/data-provider.tsx", import.meta.url), "utf8"),
    readFile(new URL("../supabase/migrations/202607130001_init.sql", import.meta.url), "utf8"),
    readFile(new URL("../README.md", import.meta.url), "utf8"),
  ]);
  assert.match(provider, /localStorage/);
  assert.match(provider, /goalLimitPerPeriod/);
  assert.match(migration, /enable row level security/i);
  assert.match(migration, /department_supervisor/);
  assert.match(readme, /NEXT_PUBLIC_DATA_MODE=mock/);
  assert.match(readme, /Admin123!/);
});

test("لا يتيح البناء مسار معاينة وضع الخطة حتى على localhost", async () => {
  const response = await render("/dev/plan-setup");
  assert.equal(response.status, 404);
});

test("يحجب البناء معاينة الاجتماعات على localhost ويتيح مسار التطبيق", async () => {
  assert.equal((await render("/dev/meeting-outputs")).status, 404);
  const response = await render("/meeting-outputs");
  assert.equal(response.status, 200);
  assert.doesNotMatch(await response.text(), /أدوات المعاينة|إعادة ضبط بيانات التبويب/);
});
