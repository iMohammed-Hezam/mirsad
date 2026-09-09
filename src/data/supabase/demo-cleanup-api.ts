import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

const requestSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("reset"),
    confirmation: z.literal("إعادة تعبئة"),
    reason: z.string().trim().min(5).max(500).optional(),
  }),
  z.object({
    action: z.literal("clear"),
    confirmation: z.literal("مسح النشاط"),
    reason: z.string().trim().min(5).max(500).optional(),
  }),
]);

type DemoDataAction = "clear" | "reset";
type SeedSummary = { goals: number; tasks: number; assignments: number };

type CleanupSummary = {
  operationId: string | null;
  mode: DemoDataAction;
  taskCount: number;
  goalCount: number;
  usersDeleted: 0;
  departmentsDeleted: 0;
};

export type DemoCleanupHttpResult = {
  status: number;
  body: Record<string, unknown>;
};

export type DemoCleanupDependencies = {
  createAuthClient: (accessToken: string) => SupabaseClient;
  createMaintenanceClient: () => SupabaseClient;
  runCleanup: (
    client: SupabaseClient,
    input: {
      actorId: string;
      mode: DemoDataAction;
      reason: string | null;
    },
  ) => Promise<{ data: unknown; error: { code?: string } | null }>;
  isVerifiedStagingRuntime: () => boolean;
  populateDemoActivity: (
    client: SupabaseClient,
    actorId: string,
  ) => Promise<SeedSummary>;
  now?: () => Date;
};

function result(status: number, body: Record<string, unknown>): DemoCleanupHttpResult {
  return { status, body };
}

function getBearerToken(request: Request): string | null {
  const authorization = request.headers.get("authorization");
  if (!authorization?.startsWith("Bearer ")) return null;
  const token = authorization.slice("Bearer ".length).trim();
  return token.length > 0 && token.length <= 8192 ? token : null;
}

function safeCount(value: unknown): number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? value
    : 0;
}

function normalizeCleanupSummary(
  value: unknown,
  action: DemoDataAction,
): CleanupSummary | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (
    record.cleanup_completed !== true ||
    record.requested_cleanup_mode !== action ||
    record.users_deleted !== 0 ||
    record.departments_deleted !== 0
  ) {
    return null;
  }

  return {
    operationId: typeof record.operation_id === "string" ? record.operation_id : null,
    mode: action,
    taskCount: safeCount(record.tasks),
    goalCount: safeCount(record.goals),
    usersDeleted: 0,
    departmentsDeleted: 0,
  };
}

function maintenanceErrorStatus(code: string | undefined): number {
  if (code === "42501") return 403;
  if (code === "22023") return 422;
  if (code === "55P03") return 409;
  if (code === "42883" || code === "PGRST202") return 503;
  return 500;
}

export async function handleDemoCleanupRequest(
  request: Request,
  dependencies: DemoCleanupDependencies,
): Promise<DemoCleanupHttpResult> {
  const accessToken = getBearerToken(request);
  if (!accessToken) {
    return result(401, { error: "يلزم تسجيل الدخول كمدير للمنصة." });
  }

  let authClient: SupabaseClient;
  try {
    authClient = dependencies.createAuthClient(accessToken);
  } catch {
    return result(503, { error: "تعذر التحقق من جلسة المستخدم حاليًا." });
  }

  let user: { id: string } | null = null;
  try {
    const userResult = await authClient.auth.getUser(accessToken);
    if (userResult.error || !userResult.data.user) {
      return result(401, { error: "جلسة المستخدم غير صالحة." });
    }
    user = userResult.data.user;
  } catch {
    return result(503, { error: "تعذر التحقق من جلسة المستخدم حاليًا." });
  }

  let profile: { role: string; is_active: boolean } | null = null;
  try {
    const profileResult = await authClient
      .from("profiles")
      .select("role,is_active")
      .eq("id", user.id)
      .maybeSingle<{ role: string; is_active: boolean }>();
    if (profileResult.error) {
      return result(503, { error: "تعذر التحقق من صلاحية الحساب حاليًا." });
    }
    profile = profileResult.data;
  } catch {
    return result(503, { error: "تعذر التحقق من صلاحية الحساب حاليًا." });
  }

  if (!profile || profile.role !== "super_admin" || !profile.is_active) {
    return result(403, { error: "هذه العملية متاحة لمدير منصة فعال فقط." });
  }

  const now = (dependencies.now ?? (() => new Date()))().toISOString();
  try {
    const supportResult = await authClient
      .from("support_access_sessions")
      .select("id")
      .eq("super_admin_id", user.id)
      .is("ended_at", null)
      .lte("started_at", now)
      .gt("expires_at", now)
      .order("started_at", { ascending: false })
      .limit(1)
      .maybeSingle<{ id: string }>();
    if (supportResult.error) {
      return result(503, { error: "تعذر التحقق من جلسة الدعم حاليًا." });
    }
    if (!supportResult.data) {
      return result(403, { error: "تتطلب العملية جلسة دعم فعالة." });
    }
  } catch {
    return result(503, { error: "تعذر التحقق من جلسة الدعم حاليًا." });
  }

  if (!dependencies.isVerifiedStagingRuntime()) {
    return result(403, {
      error: "إدارة بيانات Demo متاحة في Staging المعزول فقط.",
    });
  }

  const contentLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(contentLength) && contentLength > 2048) {
    return result(413, { error: "حجم الطلب أكبر من الحد المسموح." });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return result(400, { error: "محتوى الطلب غير صحيح." });
  }

  const parsed = requestSchema.safeParse(body);
  if (!parsed.success) {
    return result(400, { error: "عبارة التأكيد أو نوع العملية غير صحيح." });
  }

  let maintenanceClient: SupabaseClient;
  try {
    maintenanceClient = dependencies.createMaintenanceClient();
  } catch {
    return result(503, { error: "إعداد خدمة صيانة Staging غير مكتمل." });
  }

  let cleanupData: unknown;
  let cleanupError: { code?: string } | null;
  try {
    const cleanupResult = await dependencies.runCleanup(maintenanceClient, {
      actorId: user.id,
      mode: parsed.data.action,
      reason: parsed.data.reason ?? null,
    });
    cleanupData = cleanupResult.data;
    cleanupError = cleanupResult.error;
  } catch {
    return result(500, { error: "تعذر تنفيذ صيانة بيانات Demo بأمان." });
  }

  if (cleanupError) {
    const status = maintenanceErrorStatus(cleanupError.code);
    return result(status, {
      error:
        status === 503
          ? "يلزم تحديث أو استكمال إعداد خدمة صيانة Staging."
          : status === 409
            ? "توجد عملية صيانة أخرى قيد التنفيذ."
            : status === 403
              ? "رفضت خدمة الصيانة تنفيذ العملية."
              : "تعذر تنفيذ صيانة بيانات Demo بأمان.",
    });
  }

  const cleared = normalizeCleanupSummary(cleanupData, parsed.data.action);
  if (!cleared) {
    return result(500, { error: "أعادت خدمة الصيانة نتيجة غير متوقعة." });
  }

  if (parsed.data.action === "reset") {
    try {
      const seeded = await dependencies.populateDemoActivity(authClient, user.id);
      return result(200, {
        ok: true,
        action: "reset",
        cleanup: { ok: true },
        cleared,
        seed: { ok: true },
        seeded,
      });
    } catch {
      return result(500, {
        ok: false,
        action: "reset",
        error: "تم تنظيف بيانات Demo، لكن تعذرت إعادة تعبئة البيانات التجريبية.",
        cleanup: { ok: true },
        cleared,
        seed: { ok: false },
        seeded: null,
      });
    }
  }

  return result(200, {
    ok: true,
    action: "clear",
    cleanup: { ok: true },
    cleared,
    seed: null,
    seeded: null,
  });
}
