import { NextResponse } from "next/server";
import { z } from "zod";

import { createSupabaseServerClient } from "@/data/supabase/server";
import { populateStagingDemoActivity } from "@/data/supabase/staging-demo-activity";

export const runtime = "nodejs";

const requestSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("reset"),
    confirmation: z.literal("إعادة تعبئة"),
  }),
  z.object({
    action: z.literal("clear"),
    confirmation: z.literal("مسح النشاط"),
  }),
]);

function getBearerToken(request: Request): string | null {
  const authorization = request.headers.get("authorization");
  if (!authorization?.startsWith("Bearer ")) return null;
  const token = authorization.slice("Bearer ".length).trim();
  return token.length > 0 && token.length <= 8192 ? token : null;
}

function isVerifiedStagingRuntime(): boolean {
  const environment = process.env.NEXT_PUBLIC_APP_ENV?.trim().toLowerCase();
  const dataMode = process.env.NEXT_PUBLIC_DATA_MODE?.trim().toLowerCase();
  const projectRef = process.env.STAGING_SUPABASE_PROJECT_REF?.trim();
  const rawUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  if (
    environment !== "staging" ||
    dataMode !== "supabase" ||
    !projectRef ||
    !rawUrl ||
    projectRef.toLowerCase().includes("production")
  ) {
    return false;
  }

  try {
    return new URL(rawUrl).hostname === `${projectRef}.supabase.co`;
  } catch {
    return false;
  }
}

export async function POST(request: Request): Promise<NextResponse> {
  if (!isVerifiedStagingRuntime()) {
    return NextResponse.json(
      { error: "إدارة بيانات Demo متاحة في Staging المعزول فقط." },
      { status: 403 },
    );
  }

  const accessToken = getBearerToken(request);
  if (!accessToken) {
    return NextResponse.json(
      { error: "يلزم تسجيل الدخول كمدير للنظام." },
      { status: 401 },
    );
  }

  const contentLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(contentLength) && contentLength > 2048) {
    return NextResponse.json(
      { error: "حجم الطلب أكبر من الحد المسموح." },
      { status: 413 },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "محتوى الطلب غير صحيح." }, { status: 400 });
  }

  const parsed = requestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "عبارة التأكيد أو نوع العملية غير صحيح." },
      { status: 422 },
    );
  }

  try {
    const authClient = createSupabaseServerClient(accessToken);
    const {
      data: { user },
      error: userError,
    } = await authClient.auth.getUser(accessToken);
    if (userError || !user) {
      return NextResponse.json({ error: "جلسة المستخدم غير صالحة." }, { status: 401 });
    }

    const { data: profile, error: profileError } = await authClient
      .from("profiles")
      .select("role,is_active")
      .eq("id", user.id)
      .maybeSingle();
    if (profileError || !profile || profile.role !== "super_admin" || !profile.is_active) {
      return NextResponse.json(
        { error: "هذه العملية متاحة لمدير المنصة فقط." },
        { status: 403 },
      );
    }

    const clearResult = await authClient.rpc("admin_clear_staging_demo_activity", {
      p_confirmation: "CLEAR_STAGING_DEMO_ACTIVITY",
    });
    if (clearResult.error) {
      const migrationMissing = ["42883", "PGRST202"].includes(clearResult.error.code ?? "");
      return NextResponse.json(
        {
          error: migrationMissing
            ? "يلزم تحديث قاعدة Staging قبل استخدام إدارة بيانات Demo."
            : "تعذر مسح نشاط Demo بأمان.",
        },
        { status: 503 },
      );
    }

    const seeded =
      parsed.data.action === "reset"
        ? await populateStagingDemoActivity(authClient, user.id)
        : null;

    return NextResponse.json(
      {
        ok: true,
        action: parsed.data.action,
        cleared: clearResult.data,
        seeded,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return NextResponse.json(
      { error: "تعذر إتمام العملية. لم يتم حذف المستخدمين أو الأقسام." },
      { status: 500 },
    );
  }
}
