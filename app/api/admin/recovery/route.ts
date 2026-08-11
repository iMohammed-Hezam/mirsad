import { NextResponse } from "next/server";
import { z } from "zod";

import {
  createSupabaseAdminClient,
  createSupabaseServerClient,
} from "@/data/supabase/server";

export const runtime = "nodejs";

const recoverySchema = z.object({
  userId: z.uuid("معرف المستخدم غير صحيح."),
});

function getBearerToken(request: Request): string | null {
  const authorization = request.headers.get("authorization");
  if (!authorization?.startsWith("Bearer ")) return null;

  const token = authorization.slice("Bearer ".length).trim();
  return token.length > 0 && token.length <= 8192 ? token : null;
}

export async function POST(request: Request): Promise<NextResponse> {
  if (process.env.NEXT_PUBLIC_DATA_MODE?.toLowerCase() !== "supabase") {
    return NextResponse.json(
      { error: "إرسال روابط كلمة المرور متاح في وضع Supabase فقط." },
      { status: 501 },
    );
  }

  const accessToken = getBearerToken(request);
  if (!accessToken) {
    return NextResponse.json(
      { error: "يلزم تسجيل الدخول كمدير نظام." },
      { status: 401 },
    );
  }

  const contentLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(contentLength) && contentLength > 4_096) {
    return NextResponse.json(
      { error: "حجم الطلب أكبر من الحد المسموح." },
      { status: 413 },
    );
  }

  let unknownBody: unknown;
  try {
    unknownBody = await request.json();
  } catch {
    return NextResponse.json(
      { error: "محتوى الطلب غير صحيح." },
      { status: 400 },
    );
  }

  const parsed = recoverySchema.safeParse(unknownBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "المستخدم المحدد غير صحيح." },
      { status: 422 },
    );
  }

  try {
    const authClient = createSupabaseServerClient(accessToken);
    const {
      data: { user: caller },
      error: callerError,
    } = await authClient.auth.getUser(accessToken);

    if (callerError || !caller) {
      return NextResponse.json(
        { error: "جلسة المستخدم غير صالحة." },
        { status: 401 },
      );
    }

    const { data: callerProfile, error: callerProfileError } = await authClient
      .from("profiles")
      .select("role,is_active")
      .eq("id", caller.id)
      .maybeSingle();

    if (
      callerProfileError ||
      !callerProfile ||
      !["super_admin", "admin"].includes(callerProfile.role) ||
      !callerProfile.is_active
    ) {
      return NextResponse.json(
        { error: "هذه العملية متاحة لمدير النظام فقط." },
        { status: 403 },
      );
    }

    const adminClient = createSupabaseAdminClient();

    const { data: target, error: targetError } = await adminClient
      .from("profiles")
      .select("email,is_active,role")
      .eq("id", parsed.data.userId)
      .maybeSingle();

    if (targetError || !target) {
      return NextResponse.json(
        { error: "المستخدم غير موجود." },
        { status: 404 },
      );
    }
    if (!target.is_active) {
      return NextResponse.json(
        { error: "فعّل حساب المستخدم قبل إرسال رابط كلمة المرور." },
        { status: 422 },
      );
    }
    if (
      callerProfile.role === "admin" &&
      !["management", "department_supervisor", "employee"].includes(target.role)
    ) {
      return NextResponse.json(
        { error: "لا يمكنك إدارة بيانات دخول هذا الحساب الإداري." },
        { status: 403 },
      );
    }

    const configuredAppUrl = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "");
    const appUrl = configuredAppUrl || new URL(request.url).origin;
    const { error: recoveryError } =
      await adminClient.auth.resetPasswordForEmail(target.email, {
        redirectTo: `${appUrl}/auth/callback`,
      });

    if (recoveryError) {
      const rateLimited =
        recoveryError.status === 429 ||
        /rate|limit|security purposes/i.test(recoveryError.message);
      return NextResponse.json(
        {
          error: rateLimited
            ? "تم إرسال رابط مؤخرًا. انتظر قليلًا قبل إعادة المحاولة."
            : "تعذر إرسال رابط تعيين كلمة المرور حاليًا.",
        },
        { status: rateLimited ? 429 : 502 },
      );
    }

    return NextResponse.json({
      message: "تم إرسال رابط تعيين كلمة المرور.",
    });
  } catch {
    return NextResponse.json(
      { error: "تعذر الاتصال بخدمة Supabase." },
      { status: 503 },
    );
  }
}
