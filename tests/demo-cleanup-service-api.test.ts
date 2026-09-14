import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  handleDemoCleanupRequest,
  type DemoCleanupDependencies,
} from "../src/data/supabase/demo-cleanup-api";
import { isVerifiedStagingMaintenanceRuntime } from "../src/data/supabase/staging-maintenance-environment";

const actorId = "40000000-0000-4000-8000-000000000001";

type Scenario = {
  user?: { id: string } | null;
  authError?: { code: string } | null;
  profile?: { role: string; is_active: boolean } | null;
  profileError?: { code: string } | null;
  support?: { id: string } | null;
  supportError?: { code: string } | null;
  environment?: boolean;
  maintenanceFactoryThrows?: boolean;
  cleanupData?: unknown;
  cleanupError?: { code?: string } | null;
  seedThrows?: boolean;
};

function validCleanupData(action: "clear" | "reset") {
  return {
    operation_id: "50000000-0000-4000-8000-000000000001",
    requested_cleanup_mode: action,
    cleanup_completed: true,
    tasks: 8,
    goals: 4,
    users_deleted: 0,
    departments_deleted: 0,
    seed_required: action === "reset",
  };
}

function createHarness(scenario: Scenario = {}) {
  const calls = {
    maintenanceFactory: 0,
    seed: 0,
    cleanup: [] as Array<{
      actorId: string;
      mode: "clear" | "reset";
      reason: string | null;
    }>,
    supportFilters: [] as Array<[string, ...unknown[]]>,
  };
  const profile =
    scenario.profile === undefined
      ? { role: "super_admin", is_active: true }
      : scenario.profile;
  const support = scenario.support === undefined ? { id: "support-1" } : scenario.support;

  const authClient = {
    auth: {
      getUser: async () => ({
        data: { user: scenario.user === undefined ? { id: actorId } : scenario.user },
        error: scenario.authError ?? null,
      }),
    },
    from(table: string) {
      const query = {
        select: (...args: unknown[]) => {
          if (table === "support_access_sessions") calls.supportFilters.push(["select", ...args]);
          return query;
        },
        eq: (...args: unknown[]) => {
          if (table === "support_access_sessions") calls.supportFilters.push(["eq", ...args]);
          return query;
        },
        is: (...args: unknown[]) => {
          if (table === "support_access_sessions") calls.supportFilters.push(["is", ...args]);
          return query;
        },
        lte: (...args: unknown[]) => {
          if (table === "support_access_sessions") calls.supportFilters.push(["lte", ...args]);
          return query;
        },
        gt: (...args: unknown[]) => {
          if (table === "support_access_sessions") calls.supportFilters.push(["gt", ...args]);
          return query;
        },
        order: (...args: unknown[]) => {
          if (table === "support_access_sessions") calls.supportFilters.push(["order", ...args]);
          return query;
        },
        limit: (...args: unknown[]) => {
          if (table === "support_access_sessions") calls.supportFilters.push(["limit", ...args]);
          return query;
        },
        maybeSingle: async () =>
          table === "profiles"
            ? { data: profile, error: scenario.profileError ?? null }
            : { data: support, error: scenario.supportError ?? null },
      };
      return query;
    },
  } as unknown as SupabaseClient;

  const maintenanceClient = {} as SupabaseClient;

  const dependencies: DemoCleanupDependencies = {
    createAuthClient: () => authClient,
    createMaintenanceClient: () => {
      calls.maintenanceFactory += 1;
      if (scenario.maintenanceFactoryThrows) throw new Error("not configured");
      return maintenanceClient;
    },
    runCleanup: async (client, input) => {
      assert.equal(client, maintenanceClient);
      calls.cleanup.push(input);
      return {
        data: scenario.cleanupData ?? validCleanupData(input.mode),
        error: scenario.cleanupError ?? null,
      };
    },
    isVerifiedStagingRuntime: () => scenario.environment ?? true,
    populateDemoActivity: async () => {
      calls.seed += 1;
      if (scenario.seedThrows) throw new Error("seed failed");
      return { goals: 4, tasks: 8, assignments: 8 };
    },
    now: () => new Date("2026-09-09T09:00:00.000Z"),
  };

  return { dependencies, calls };
}

function createRequest(
  action: "clear" | "reset" = "clear",
  options: { bearer?: boolean; body?: unknown } = {},
): Request {
  const headers = new Headers({ "content-type": "application/json" });
  if (options.bearer !== false) headers.set("authorization", "Bearer test-session-token");
  return new Request("https://example.invalid/api/admin/demo-data", {
    method: "POST",
    headers,
    body: JSON.stringify(
      options.body ?? {
        action,
        confirmation: action === "clear" ? "مسح النشاط" : "إعادة تعبئة",
      },
    ),
  });
}

test("يرفض الطلب غير المسجل قبل إنشاء عميل الصيانة", async () => {
  const harness = createHarness();
  const response = await handleDemoCleanupRequest(
    createRequest("clear", { bearer: false }),
    harness.dependencies,
  );

  assert.equal(response.status, 401);
  assert.equal(harness.calls.maintenanceFactory, 0);
});

for (const role of [
  "admin",
  "management",
  "hr",
  "department_supervisor",
  "employee",
]) {
  test(`يرفض دور ${role} قبل إنشاء عميل الصيانة`, async () => {
    const harness = createHarness({ profile: { role, is_active: true } });
    const response = await handleDemoCleanupRequest(
      createRequest(),
      harness.dependencies,
    );

    assert.equal(response.status, 403);
    assert.equal(harness.calls.maintenanceFactory, 0);
  });
}

test("يرفض Super Admin غير الفعال قبل إنشاء عميل الصيانة", async () => {
  const harness = createHarness({
    profile: { role: "super_admin", is_active: false },
  });
  const response = await handleDemoCleanupRequest(createRequest(), harness.dependencies);

  assert.equal(response.status, 403);
  assert.equal(harness.calls.maintenanceFactory, 0);
});

for (const supportState of ["missing", "expired", "ended"] as const) {
  test(`يرفض جلسة الدعم ${supportState} قبل إنشاء عميل الصيانة`, async () => {
    const harness = createHarness({ support: null });
    const response = await handleDemoCleanupRequest(
      createRequest(),
      harness.dependencies,
    );

    assert.equal(response.status, 403);
    assert.equal(harness.calls.maintenanceFactory, 0);
  });
}

test("استعلام جلسة الدعم يفرض المالك والبداية والنهاية والانتهاء", async () => {
  const harness = createHarness();
  const response = await handleDemoCleanupRequest(createRequest(), harness.dependencies);

  assert.equal(response.status, 200);
  assert.equal(harness.calls.maintenanceFactory, 1);
  assert.deepEqual(harness.calls.supportFilters, [
    ["select", "id"],
    ["eq", "super_admin_id", actorId],
    ["is", "ended_at", null],
    ["lte", "started_at", "2026-09-09T09:00:00.000Z"],
    ["gt", "expires_at", "2026-09-09T09:00:00.000Z"],
    ["order", "started_at", { ascending: false }],
    ["limit", 1],
  ]);
});

test("يرفض بيئة غير موثقة قبل إنشاء عميل الصيانة", async () => {
  const harness = createHarness({ environment: false });
  const response = await handleDemoCleanupRequest(createRequest(), harness.dependencies);

  assert.equal(response.status, 403);
  assert.equal(harness.calls.maintenanceFactory, 0);
});

test("يرفض الوضع أو عبارة التأكيد غير الصالحة قبل إنشاء عميل الصيانة", async () => {
  const harness = createHarness();
  const response = await handleDemoCleanupRequest(
    createRequest("clear", {
      body: { action: "delete-everything", confirmation: "مسح النشاط" },
    }),
    harness.dependencies,
  );

  assert.equal(response.status, 400);
  assert.equal(harness.calls.maintenanceFactory, 0);
});

test("فقدان إعداد عميل الخدمة يفشل مغلقًا بلا fallback", async () => {
  const harness = createHarness({ maintenanceFactoryThrows: true });
  const response = await handleDemoCleanupRequest(createRequest(), harness.dependencies);

  assert.equal(response.status, 503);
  assert.equal(harness.calls.maintenanceFactory, 1);
  assert.equal(harness.calls.cleanup.length, 0);
});

test("يرسل RPC اسمها ومعاملاتها المحدودة من هوية الجلسة", async () => {
  const harness = createHarness();
  const response = await handleDemoCleanupRequest(
    createRequest("clear", {
      body: {
        action: "clear",
        confirmation: "مسح النشاط",
        reason: "  تنظيف بيانات الاختبار بعد اكتمال الجولة  ",
        actorId: "attacker-controlled-actor",
      },
    }),
    harness.dependencies,
  );

  assert.equal(response.status, 200);
  assert.deepEqual(harness.calls.cleanup, [
    {
      actorId,
      mode: "clear",
      reason: "تنظيف بيانات الاختبار بعد اكتمال الجولة",
    },
  ]);
});

test("فشل التنظيف يمنع Seed ويعيد خطأ صيانة آمنًا", async () => {
  const harness = createHarness({ cleanupError: { code: "P0001" } });
  const response = await handleDemoCleanupRequest(
    createRequest("reset"),
    harness.dependencies,
  );

  assert.equal(response.status, 500);
  assert.equal(harness.calls.seed, 0);
  assert.deepEqual(response.body, {
    error: "تعذر تنفيذ صيانة بيانات Demo بأمان.",
  });
});

test("Reset الناجح ينظف ثم يعبئ عبر عميل المستخدم", async () => {
  const harness = createHarness();
  const response = await handleDemoCleanupRequest(
    createRequest("reset"),
    harness.dependencies,
  );

  assert.equal(response.status, 200);
  assert.equal(harness.calls.seed, 1);
  assert.deepEqual(response.body.seed, { ok: true });
});

test("نجاح التنظيف وفشل Seed يظهران كنتيجتين منفصلتين", async () => {
  const harness = createHarness({ seedThrows: true });
  const response = await handleDemoCleanupRequest(
    createRequest("reset"),
    harness.dependencies,
  );

  assert.equal(response.status, 500);
  assert.equal(response.body.ok, false);
  assert.deepEqual(response.body.cleanup, { ok: true });
  assert.deepEqual(response.body.seed, { ok: false });
  assert.equal(response.body.seeded, null);
});

test("حاجز البيئة يرفض القيم المفقودة وProduction والمجهولة وعدم التطابق", () => {
  const valid = {
    NEXT_PUBLIC_APP_ENV: "staging",
    NEXT_PUBLIC_DATA_MODE: "supabase",
    NEXT_PUBLIC_SUPABASE_URL: "https://abcdefghij.supabase.co",
    STAGING_SUPABASE_PROJECT_REF: "abcdefghij",
  };

  assert.equal(isVerifiedStagingMaintenanceRuntime(valid), true);
  assert.equal(
    isVerifiedStagingMaintenanceRuntime({ ...valid, STAGING_SUPABASE_PROJECT_REF: undefined }),
    false,
  );
  assert.equal(
    isVerifiedStagingMaintenanceRuntime({ ...valid, NEXT_PUBLIC_APP_ENV: "production" }),
    false,
  );
  assert.equal(
    isVerifiedStagingMaintenanceRuntime({ ...valid, NEXT_PUBLIC_APP_ENV: "unknown" }),
    false,
  );
  assert.equal(
    isVerifiedStagingMaintenanceRuntime({
      ...valid,
      NEXT_PUBLIC_SUPABASE_URL: "https://differentref.supabase.co",
    }),
    false,
  );
});

function sourceFiles(path: string): string[] {
  return readdirSync(path, { withFileTypes: true }).flatMap((entry) => {
    const child = `${path}/${entry.name}`;
    if (entry.isDirectory()) return sourceFiles(child);
    return /\.(?:ts|tsx)$/.test(entry.name) ? [child] : [];
  });
}

test("عميل الصيانة Server-only ولا يملك Production fallback أو تسريبًا", () => {
  const serviceSource = readFileSync(
    new URL("../src/data/supabase/service-server.ts", import.meta.url),
    "utf8",
  );
  const handlerSource = readFileSync(
    new URL("../src/data/supabase/demo-cleanup-api.ts", import.meta.url),
    "utf8",
  );

  assert.match(serviceSource, /^import "server-only";/);
  assert.match(serviceSource, /STAGING_SUPABASE_SECRET_KEY/);
  assert.match(serviceSource, /service_clear_staging_demo_activity/);
  assert.match(serviceSource, /p_actor_id: input\.actorId/);
  assert.match(serviceSource, /p_requested_cleanup_mode: input\.mode/);
  assert.match(serviceSource, /p_reason: input\.reason/);
  assert.doesNotMatch(serviceSource, /SUPABASE_SERVICE_ROLE_KEY/);
  assert.doesNotMatch(serviceSource, /SUPABASE_SECRET_KEY(?!\?)/);
  assert.doesNotMatch(serviceSource, /NEXT_PUBLIC_[A-Z_]*(?:SECRET|SERVICE)/);
  assert.doesNotMatch(serviceSource, /console\./);
  assert.doesNotMatch(handlerSource, /STAGING_SUPABASE_SECRET_KEY/);
  assert.doesNotMatch(handlerSource, /console\./);
});

test("لا يوجد Runtime caller للـRPC القديم ولا Client Component يستورد عميل الخدمة", () => {
  const runtimeFiles = [...sourceFiles("app"), ...sourceFiles("src")];
  const sources = runtimeFiles.map((path) => [path, readFileSync(path, "utf8")] as const);

  assert.deepEqual(
    sources.filter(([, source]) => source.includes("admin_clear_staging_demo_activity")),
    [],
  );
  assert.deepEqual(
    sources.filter(
      ([, source]) =>
        /^\s*["']use client["'];/m.test(source) && source.includes("service-server"),
    ),
    [],
  );
  assert.deepEqual(
    sources.filter(
      ([path, source]) =>
        source.includes("service_clear_staging_demo_activity") &&
        path !== "src/data/supabase/service-server.ts",
    ),
    [],
  );
});
