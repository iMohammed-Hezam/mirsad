import { NextResponse } from "next/server";
import { z } from "zod";

import {
  createSupabaseAdminClient,
  createSupabaseServerClient,
} from "@/data/supabase/server";
import {
  isDepartmentScopedRole,
  normalizeUserDepartmentIds,
} from "@/lib/user-departments";

export const runtime = "nodejs";

const invitationSchema = z
  .object({
    email: z.email("البريد الإلكتروني غير صحيح.").max(254),
    fullName: z
      .string()
      .trim()
      .min(2, "الاسم مطلوب.")
      .max(120, "الاسم طويل جدًا."),
    jobTitle: z
      .string()
      .trim()
      .max(120, "المسمى الوظيفي طويل جدًا.")
      .optional(),
    username: z
      .string()
      .trim()
      .min(3, "اسم المستخدم قصير جدًا.")
      .max(40, "اسم المستخدم طويل جدًا.")
      .regex(
        /^[\p{L}\p{N}._-]+$/u,
        "اسم المستخدم يحتوي على رموز غير مسموحة.",
      )
      .optional(),
    role: z.enum(["super_admin", "admin", "hr", "management", "department_supervisor", "employee"]),
    departmentId: z.uuid("معرف القسم غير صحيح.").nullable().optional(),
    departmentIds: z
      .array(z.uuid("أحد معرفات الأقسام غير صحيح."))
      .max(20, "عدد الأقسام المختارة أكبر من الحد المسموح.")
      .optional(),
    taskTimerEnabled: z.boolean().optional().default(false),
    crossDepartmentRoutingOverride: z
      .enum(["inherit", "management_approval", "direct_all", "direct_selected"])
      .optional()
      .default("inherit"),
    directRoutingDepartmentIds: z
      .array(z.uuid("أحد معرفات أقسام التوجيه غير صحيح."))
      .max(20, "عدد أقسام التوجيه أكبر من الحد المسموح.")
      .optional()
      .default([]),
  })
  .superRefine((value, context) => {
    if (
      isDepartmentScopedRole(value.role) &&
      !value.departmentId
    ) {
      context.addIssue({
        code: "custom",
        path: ["departmentId"],
        message: "القسم الأساسي مطلوب للمشرف والموظف.",
      });
    }
    if (
      value.role === "department_supervisor" &&
      value.crossDepartmentRoutingOverride === "direct_selected" &&
      value.directRoutingDepartmentIds.length === 0
    ) {
      context.addIssue({
        code: "custom",
        path: ["directRoutingDepartmentIds"],
        message: "اختر قسمًا واحدًا على الأقل للتوجيه المباشر.",
      });
    }
  });

function getBearerToken(request: Request): string | null {
  const authorization = request.headers.get("authorization");

  if (!authorization?.startsWith("Bearer ")) {
    return null;
  }

  const token = authorization.slice("Bearer ".length).trim();
  return token.length > 0 && token.length <= 8192 ? token : null;
}

function makeGeneratedUsername(email: string, userId: string): string {
  const localPart = email
    .split("@", 1)[0]
    .replace(/[^a-zA-Z0-9._-]/g, "")
    .slice(0, 28);

  return `${localPart || "user"}-${userId.slice(0, 8)}`;
}

export async function POST(request: Request): Promise<NextResponse> {
  if (process.env.NEXT_PUBLIC_DATA_MODE?.toLowerCase() !== "supabase") {
    return NextResponse.json(
      {
        error: "الدعوات البريدية غير متاحة في الوضع التجريبي.",
        code: "DEMO_MODE_NOT_IMPLEMENTED",
      },
      { status: 501 },
    );
  }

  const accessToken = getBearerToken(request);
  if (!accessToken) {
    return NextResponse.json(
      { error: "يلزم تسجيل الدخول لإرسال الدعوة." },
      { status: 401 },
    );
  }

  const contentLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(contentLength) && contentLength > 16_384) {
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

  const parsed = invitationSchema.safeParse(unknownBody);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "تعذر إرسال الدعوة بسبب بعض الحقول.",
        fields: z.flattenError(parsed.error).fieldErrors,
      },
      { status: 422 },
    );
  }

  try {
    // First validate the caller's JWT with the anon client. Only then is the
    // server-only service role client instantiated.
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

    // Verify the application role with the caller-scoped client first. This
    // keeps the privileged client out of the authorization decision and avoids
    // treating a valid Admin session as non-admin when a server key cannot read
    // the profile in the current runtime.
    const { data: callerProfile, error: profileError } = await authClient
      .from("profiles")
      .select("role,is_active")
      .eq("id", caller.id)
      .maybeSingle();

    if (
      profileError ||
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

    const input = parsed.data;
    if (
      callerProfile.role === "admin" &&
      !["management", "department_supervisor", "employee"].includes(input.role)
    ) {
      return NextResponse.json(
        { error: "مسؤول المستخدمين لا يستطيع إنشاء حسابات إدارية حساسة." },
        { status: 403 },
      );
    }
    const normalizedEmail = input.email.trim().toLowerCase();
    const departmentId = isDepartmentScopedRole(input.role)
      ? input.departmentId!
      : null;
    const departmentIds = normalizeUserDepartmentIds(
      input.role,
      departmentId,
      input.departmentIds,
    );
    const routingOverride = callerProfile.role === "super_admin"
      ? input.crossDepartmentRoutingOverride
      : "inherit";
    const directRoutingDepartmentIds = callerProfile.role === "super_admin"
      ? [...new Set(input.directRoutingDepartmentIds)]
      : [];

    if (input.username) {
      const escapedUsername = input.username.replace(/_/g, "\\_");
      const { data: existingUsername, error: usernameError } = await adminClient
        .from("profiles")
        .select("id")
        .ilike("username", escapedUsername)
        .limit(1)
        .maybeSingle();

      if (usernameError) {
        return NextResponse.json(
          { error: "تعذر التحقق من اسم المستخدم." },
          { status: 503 },
        );
      }

      if (existingUsername) {
        return NextResponse.json(
          { error: "اسم المستخدم مستخدم بالفعل." },
          { status: 409 },
        );
      }
    }

    if (departmentIds.length > 0) {
      const { data: selectedDepartments, error: departmentError } = await adminClient
        .from("departments")
        .select("id")
        .in("id", departmentIds)
        .eq("is_active", true);

      if (
        departmentError ||
        !selectedDepartments ||
        selectedDepartments.length !== departmentIds.length
      ) {
        return NextResponse.json(
          { error: "أحد الأقسام المختارة غير موجود أو غير فعال." },
          { status: 422 },
        );
      }
    }
    if (directRoutingDepartmentIds.length > 0) {
      const { data: routingDepartments, error: routingDepartmentError } = await adminClient
        .from("departments")
        .select("id")
        .in("id", directRoutingDepartmentIds)
        .eq("is_active", true);
      if (
        routingDepartmentError ||
        !routingDepartments ||
        routingDepartments.length !== directRoutingDepartmentIds.length
      ) {
        return NextResponse.json(
          { error: "أحد أقسام التوجيه المباشر غير موجود أو غير فعال." },
          { status: 422 },
        );
      }
    }

    const appUrl = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "");
    const { data: invitation, error: invitationError } =
      await adminClient.auth.admin.inviteUserByEmail(normalizedEmail, {
        data: { full_name: input.fullName },
        redirectTo: appUrl ? `${appUrl}/auth/callback` : undefined,
      });

    if (invitationError || !invitation.user) {
      const isConflict =
        invitationError?.status === 422 ||
        /already|exist|registered/i.test(invitationError?.message ?? "");

      return NextResponse.json(
        {
          error: isConflict
            ? "يوجد حساب مرتبط بهذا البريد بالفعل."
            : "تعذر إرسال الدعوة حاليًا.",
        },
        { status: isConflict ? 409 : 502 },
      );
    }

    const username =
      input.username ??
      makeGeneratedUsername(normalizedEmail, invitation.user.id);
    const { error: upsertError } = await adminClient.from("profiles").upsert(
      {
        id: invitation.user.id,
        full_name: input.fullName,
        job_title: input.jobTitle || null,
        email: normalizedEmail,
        username,
        role: input.role,
        department_id: departmentId,
        is_active: true,
        task_timer_enabled:
          (input.role === "employee" || input.role === "department_supervisor") &&
          input.taskTimerEnabled,
        cross_department_routing_override:
          input.role === "department_supervisor"
            ? routingOverride
            : "inherit",
        direct_routing_department_ids:
          input.role === "department_supervisor"
            ? directRoutingDepartmentIds
            : [],
      },
      { onConflict: "id" },
    );

    if (upsertError) {
      // The migration creates an inactive placeholder profile. If finalizing
      // it fails, that user remains blocked by RLS and can be repaired safely.
      return NextResponse.json(
        {
          error:
            "أُرسلت الدعوة لكن تعذر تهيئة الملف الشخصي. راجع سجل الخادم.",
        },
        { status: 500 },
      );
    }

    if (departmentIds.length > 0) {
      const { error: membershipsError } = await adminClient
        .from("profile_departments")
        .upsert(
          departmentIds.map((selectedDepartmentId) => ({
            profile_id: invitation.user.id,
            department_id: selectedDepartmentId,
          })),
          { onConflict: "profile_id,department_id", ignoreDuplicates: true },
        );

      if (membershipsError) {
        return NextResponse.json(
          {
            error:
              "أُرسلت الدعوة لكن تعذر حفظ أقسام المستخدم. يمكنك تعديل الحساب من إدارة المستخدمين.",
          },
          { status: 500 },
        );
      }
    }

    return NextResponse.json(
      {
        message: "تم إرسال الدعوة بنجاح.",
        user: {
          id: invitation.user.id,
          email: normalizedEmail,
          fullName: input.fullName,
          jobTitle: input.jobTitle || null,
          role: input.role,
          departmentId,
          departmentIds,
          taskTimerEnabled:
            (input.role === "employee" || input.role === "department_supervisor") &&
            input.taskTimerEnabled,
          crossDepartmentRoutingOverride:
            input.role === "department_supervisor"
              ? routingOverride
              : "inherit",
          directRoutingDepartmentIds:
            input.role === "department_supervisor"
              ? directRoutingDepartmentIds
              : [],
        },
      },
      { status: 201 },
    );
  } catch {
    return NextResponse.json(
      {
        error:
          "تعذر الاتصال بخدمة Supabase. تحقق من متغيرات الخادم.",
      },
      { status: 503 },
    );
  }
}
