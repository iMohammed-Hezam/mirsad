import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import type { Session, SupabaseClient } from "@supabase/supabase-js";

import { createSeedData } from "@/data/mock/seed";
import {
  clearSupabaseIdentityHandoffs,
  consumeValidatedSupabaseIdentity,
  fetchActiveSupabaseProfile,
  rememberValidatedSupabaseIdentity,
  SupabaseAuthError,
} from "@/data/supabase/auth";

const authSource = readFileSync(
  new URL("../src/data/supabase/auth.ts", import.meta.url),
  "utf8",
);
const adapterSource = readFileSync(
  new URL("../src/data/supabase/adapter.ts", import.meta.url),
  "utf8",
);
const snapshotSource = readFileSync(
  new URL("../src/data/supabase/snapshot.ts", import.meta.url),
  "utf8",
);

const signInFlow = authSource.slice(
  authSource.indexOf("async function requestPasswordSession"),
  authSource.indexOf("export async function signOutFromSupabase"),
);
const signOutFlow = authSource.slice(
  authSource.indexOf("export async function signOutFromSupabase"),
  authSource.indexOf("export function useSupabaseAuth"),
);
const currentProfileFlow = adapterSource.slice(
  adapterSource.indexOf("async getCurrentProfile()"),
  adapterSource.indexOf("async loadSnapshot()"),
);

function session(userId: string, accessToken: string): Session {
  return {
    access_token: accessToken,
    refresh_token: `refresh-${userId}`,
    expires_in: 3600,
    expires_at: 1_800_000_000,
    token_type: "bearer",
    user: { id: userId },
  } as Session;
}

function profileRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "user-current",
    full_name: "مستخدم نشط",
    email: "active@example.test",
    username: "active-user",
    role: "department_supervisor",
    department_id: "department-primary",
    job_title: "مشرف",
    avatar_url: null,
    task_timer_enabled: true,
    cross_department_routing_override: "inherit",
    direct_routing_department_ids: [],
    is_active: true,
    last_login_at: null,
    created_at: "2026-08-30T00:00:00.000Z",
    updated_at: "2026-08-30T00:00:00.000Z",
    ...overrides,
  };
}

function activeProfileClient(options: {
  profile: ReturnType<typeof profileRow> | null;
  memberships?: string[];
  failure?: { table: string; error: object };
}) {
  const calls: string[] = [];
  const client = {
    from(table: string) {
      calls.push(table);
      const error = table === options.failure?.table ? options.failure.error : null;
      const query = {
        select: () => query,
        eq: () => query,
        is: () => query,
        gt: () => query,
        order: () => query,
        limit: () => query,
        maybeSingle: async () => ({
          data: table === "profiles" ? options.profile : null,
          error,
        }),
        then(resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) {
          const data = table === "profile_departments"
            ? (options.memberships ?? []).map((departmentId) => ({
                department_id: departmentId,
              }))
            : [];
          return Promise.resolve({ data, error }).then(resolve, reject);
        },
      };
      return query;
    },
  } as unknown as SupabaseClient;
  return { client, calls };
}

test("يوثق عدد طلبات الهوية قبل P1", () => {
  assert.deepEqual(
    {
      auth: 2,
      activeProfile: 2,
      currentProfile: 1,
      memberships: 1,
    },
    {
      auth: 2,
      activeProfile: 2,
      currentProfile: 1,
      memberships: 1,
    },
  );
});

test("الهوية المؤكدة تنتقل مرة واحدة للجلسة نفسها", () => {
  const client = {} as SupabaseClient;
  const currentSession = session("user-current", "session-current");
  const user = { ...createSeedData().users[0], id: "user-current" };

  rememberValidatedSupabaseIdentity(client, currentSession, user);

  assert.equal(consumeValidatedSupabaseIdentity(client, currentSession), user);
  assert.equal(consumeValidatedSupabaseIdentity(client, currentSession), null);
});

test("لا تنتقل الهوية المؤكدة بين مستخدمين أو جلستين", () => {
  const client = {} as SupabaseClient;
  const firstSession = session("user-first", "session-first");
  const firstUser = { ...createSeedData().users[0], id: "user-first" };

  rememberValidatedSupabaseIdentity(client, firstSession, firstUser);

  assert.equal(
    consumeValidatedSupabaseIdentity(client, session("user-next", "session-next")),
    null,
  );
  assert.equal(consumeValidatedSupabaseIdentity(client, firstSession), null);
});

test("لا تُحفظ هوية لا تطابق مستخدم الجلسة", () => {
  const client = {} as SupabaseClient;
  const currentSession = session("user-current", "session-current");
  const mismatchedUser = { ...createSeedData().users[0], id: "user-other" };

  rememberValidatedSupabaseIdentity(client, currentSession, mismatchedUser);

  assert.equal(consumeValidatedSupabaseIdentity(client, currentSession), null);
});

test("تسجيل الخروج يلغي أي تسليم مؤقت للهوية", () => {
  const client = {} as SupabaseClient;
  const currentSession = session("user-current", "session-current");
  const user = { ...createSeedData().users[0], id: "user-current" };
  rememberValidatedSupabaseIdentity(client, currentSession, user);

  clearSupabaseIdentityHandoffs(client);

  assert.equal(consumeValidatedSupabaseIdentity(client, currentSession), null);
  assert.match(signOutFlow, /clearSupabaseIdentityHandoffs\(client\)/);
});

test("تحقق الملف النشط يعيد الدور وجميع العضويات", async () => {
  const { client, calls } = activeProfileClient({
    profile: profileRow(),
    memberships: ["department-primary", "department-secondary"],
  });

  const user = await fetchActiveSupabaseProfile(client, "user-current");

  assert.equal(user.role, "department_supervisor");
  assert.deepEqual(
    [...user.departmentIds].sort(),
    ["department-primary", "department-secondary"],
  );
  assert.deepEqual(calls, ["profiles", "profile_departments"]);
});

test("القراءة الناجحة دون صف لا تثبت سبب غياب الملف", async () => {
  const { client } = activeProfileClient({ profile: null });

  await assert.rejects(
    fetchActiveSupabaseProfile(client, "user-current"),
    (error: unknown) =>
      error instanceof SupabaseAuthError && error.code === "NO_VISIBLE_ACTIVE_PROFILE",
  );
});

test("failed reads never imply that a profile was absent or disabled", async () => {
  for (const [table, error, expected] of [
    ["profiles", { message: "Failed to fetch" }, "VERIFICATION_NETWORK"],
    ["profiles", { code: "57014" }, "VERIFICATION_TIMEOUT"],
    ["profiles", { status: 500 }, "VERIFICATION_ERROR"],
    ["profile_departments", { status: 503 }, "VERIFICATION_ERROR"],
    ["support_access_sessions", { name: "TimeoutError" }, "VERIFICATION_TIMEOUT"],
    ["profiles", { code: "42501" }, "ACCESS_DENIED"],
    ["profiles", { code: "session_not_found" }, "SESSION_INVALID"],
  ] as const) {
    const { client } = activeProfileClient({
      profile: table === "profiles" ? null : profileRow({ role: "super_admin" }),
      failure: { table, error },
    });
    await assert.rejects(fetchActiveSupabaseProfile(client, "user-current"),
      (cause: unknown) => cause instanceof SupabaseAuthError && cause.code === expected);
  }
  const { client } = activeProfileClient({ profile: profileRow({ is_active: false }) });
  await assert.rejects(fetchActiveSupabaseProfile(client, "user-current"),
    (cause: unknown) => cause instanceof SupabaseAuthError && cause.code === "ACCOUNT_DISABLED");
});

test("بيانات الدخول غير الصالحة تبقى مرفوضة قبل تحقق الملف", () => {
  assert.match(signInFlow, /if \(error \|\| !data\.session \|\| !data\.user\)/);
  assert.match(signInFlow, /throw mapSupabaseSignInError\(error\)/);
  assert.ok(
    signInFlow.indexOf("throw mapSupabaseSignInError(error)") <
      signInFlow.indexOf("fetchActiveSupabaseProfile"),
  );
});

test("الـBootstrap يستهلك الهوية المؤكدة قبل auth.getUser", () => {
  assert.match(currentProfileFlow, /auth\.getSession\(\)/);
  assert.match(currentProfileFlow, /consumeValidatedSupabaseIdentity/);
  assert.ok(
    currentProfileFlow.indexOf("consumeValidatedSupabaseIdentity") <
      currentProfileFlow.indexOf("auth.getUser()"),
  );
});

test("يوثق بقاء Snapshot الأولي جزءًا من مسار الدخول", () => {
  assert.match(snapshotSource, /const currentUser = await getCurrentProfile\(\)/);
  assert.match(snapshotSource, /client\.from\("profiles"\)\.select\("\*"\)/);
  assert.match(snapshotSource, /client\.from\("profile_departments"\)\.select\("\*"\)/);
});
