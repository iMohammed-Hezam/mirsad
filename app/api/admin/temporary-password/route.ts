import { NextResponse } from "next/server";
import { z } from "zod";

import {
  createSupabaseAdminClient,
  createSupabaseServerClient,
} from "@/data/supabase/server";

export const runtime = "nodejs";

const temporaryPasswordSchema = z.object({
  userId: z.uuid("معرف المستخدم غير صحيح."),
  password: z
    .string()
    .min(12, "كلمة المرور يجب ألا تقل عن 12 حرفًا.")
    .max(128, "كلمة المرور طويلة جدًا.")
    .regex(/\p{L}/u, "كلمة المرور يجب أن تحتوي على حرف واحد على الأقل.")
    .regex(/\d/, "كلمة المرور يجب أن تحتوي على رقم واحد على الأقل."),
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
      { error: "تعيين كلمة المرور المؤقتة متاح في وضع Supabase فقط." },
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

  const parsed = temporaryPasswordSchema.safeParse(unknownBody);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error:
          parsed.error.issues[0]?.message ??
          "بيانات كلمة المرور المؤقتة غير صحيحة.",
      },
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

    if (parsed.data.userId === caller.id) {
      return NextResponse.json(
        { error: "لا يمكن تعيين كلمة مؤقتة لحسابك الحالي من هذه الصفحة." },
        { status: 422 },
      );
    }

    const { data: target, error: targetError } = await adminClient
      .from("profiles")
      .select("id,is_active,role")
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
        { error: "فعّل حساب المستخدم قبل تعيين كلمة مرور مؤقتة." },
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

    const { error: updateError } = await adminClient.auth.admin.updateUserById(
      target.id,
      {
        password: parsed.data.password,
        email_confirm: true,
      },
    );

    if (updateError) {
      const notFound = updateError.status === 404;
      return NextResponse.json(
        {
          error: notFound
            ? "حساب المصادقة المرتبط بالمستخدم غير موجود."
            : "تعذر تعيين كلمة المرور المؤقتة حاليًا.",
        },
        { status: notFound ? 404 : 502 },
      );
    }

    return NextResponse.json({
      message: "تم تجهيز الحساب للدخول باستخدام كلمة المرور المؤقتة.",
    });
  } catch {
    return NextResponse.json(
      { error: "تعذر الاتصال بخدمة Supabase." },
      { status: 503 },
    );
  }
}
