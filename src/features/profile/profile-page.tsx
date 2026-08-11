"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import {
  Building2,
  CalendarDays,
  Eye,
  EyeOff,
  KeyRound,
  Mail,
  ShieldCheck,
  UserRound,
} from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { useData } from "@/data/providers/data-provider";
import { PageHeader } from "@/components/page-header";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  FormField,
  Input,
} from "@/components/ui";
import { getSupabaseBrowserClient } from "@/data/supabase/client";
import { formatArabicDate } from "@/lib/date-utils";
import {
  getUserOrganizationLabel,
  normalizeUserDepartmentIds,
} from "@/lib/user-departments";
import { initials } from "@/lib/utils";
import { ROLE_LABELS } from "@/types";

const passwordSchema = z
  .object({
    newPassword: z
      .string()
      .min(10, "كلمة المرور يجب ألا تقل عن 10 أحرف")
      .regex(/[\p{L}]/u, "أضف حرفًا واحدًا على الأقل")
      .regex(/\d/, "أضف رقمًا واحدًا على الأقل"),
    confirmPassword: z.string().min(1, "أعد كتابة كلمة المرور الجديدة"),
  })
  .refine((values) => values.newPassword === values.confirmPassword, {
    path: ["confirmPassword"],
    message: "كلمتا المرور غير متطابقتين",
  });

type PasswordFormValues = z.infer<typeof passwordSchema>;

function passwordErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message.toLowerCase() : "";

  if (message.includes("same password") || message.includes("different from")) {
    return "اختر كلمة مرور مختلفة عن كلمة المرور الحالية.";
  }
  if (
    message.includes("session") ||
    message.includes("jwt") ||
    message.includes("not authenticated")
  ) {
    return "انتهت جلسة تسجيل الدخول. سجّل الدخول مجددًا ثم حاول مرة أخرى.";
  }
  if (message.includes("weak") || message.includes("password")) {
    return "لم تُقبل كلمة المرور. استخدم 10 أحرف على الأقل تتضمن حرفًا ورقمًا.";
  }
  return "تعذر تغيير كلمة المرور الآن. تحقق من الاتصال وحاول مجددًا.";
}

export function ProfilePage() {
  const { currentUser, departments, dataMode } = useData();
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmation, setShowConfirmation] = useState(false);
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<PasswordFormValues>({
    resolver: zodResolver(passwordSchema),
    defaultValues: { newPassword: "", confirmPassword: "" },
  });

  if (!currentUser) return null;
  const organizationLabel = getUserOrganizationLabel(
    currentUser.role,
    normalizeUserDepartmentIds(
      currentUser.role,
      currentUser.departmentId,
      currentUser.departmentIds,
    )
      .map((departmentId) => departments.find((item) => item.id === departmentId)?.name)
      .filter((name): name is string => Boolean(name)),
  );

  async function changePassword(values: PasswordFormValues) {
    try {
      const client = getSupabaseBrowserClient();
      if (!client) throw new Error("Supabase is not configured");

      const { error } = await client.auth.updateUser({
        password: values.newPassword,
      });
      if (error) throw error;

      reset();
      setShowNewPassword(false);
      setShowConfirmation(false);
      toast.success("تم تغيير كلمة المرور بنجاح");
    } catch (error) {
      toast.error(passwordErrorMessage(error));
    }
  }

  return (
    <div>
      <PageHeader eyebrow="حسابي" title="الملف الشخصي" description="بيانات الحساب والدور وإعدادات الأمان." icon={UserRound} />
      <div className="grid gap-5 lg:grid-cols-[340px_1fr]">
        <Card className="overflow-hidden">
          <div className="h-28 bg-[#123F5D]" />
          <CardContent className="relative p-6 pt-0 text-center">
            <span className="mx-auto -mt-12 grid h-24 w-24 place-items-center rounded-3xl border-4 border-white bg-[#2F80ED] text-2xl font-black text-white shadow-lg">{initials(currentUser.fullName)}</span>
            <h2 className="mt-4 text-xl font-black text-[#123F5D]">{currentUser.fullName}</h2>
            <p className="mt-1 text-xs text-slate-400">{currentUser.jobTitle}</p>
            <Badge className="mt-3" variant="blue">{ROLE_LABELS[currentUser.role]}</Badge>
          </CardContent>
        </Card>
        <div className="space-y-5">
          <Card>
            <CardHeader><CardTitle>معلومات الحساب</CardTitle></CardHeader>
            <CardContent className="grid gap-4 sm:grid-cols-2">
              {[
                [Mail, "البريد الإلكتروني", currentUser.email],
                [Building2, "الجهة / القسم", organizationLabel],
                [ShieldCheck, "الدور والصلاحية", ROLE_LABELS[currentUser.role]],
                [CalendarDays, "تاريخ إضافة الحساب", formatArabicDate(currentUser.createdAt, "d MMMM yyyy")],
                [CalendarDays, "آخر تسجيل دخول", currentUser.lastLoginAt ? formatArabicDate(currentUser.lastLoginAt, "d MMM yyyy، HH:mm") : "هذه أول جلسة"],
                [ShieldCheck, "وضع البيانات", dataMode === "mock" ? "تجريبي محلي" : "Supabase"],
              ].map(([Icon, label, value]) => <div key={String(label)} className="flex items-start gap-3 rounded-xl border border-slate-100 p-4"><span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-[#EAF3FF] text-[#2F80ED]"><Icon className="h-4 w-4" /></span><div><p className="text-[10px] text-slate-400">{label as string}</p><p className="mt-1 text-xs font-black text-[#123F5D]">{value as string}</p></div></div>)}
            </CardContent>
          </Card>

          {dataMode === "supabase" ? (
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <KeyRound className="h-5 w-5 text-[#2F80ED]" />
                  تغيير كلمة المرور
                </CardTitle>
                <CardDescription>
                  استخدم 10 أحرف على الأقل تتضمن حرفًا ورقمًا. لا نطلب منك إدخال كلمة المرور الحالية.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <form className="grid max-w-2xl gap-4 sm:grid-cols-2" onSubmit={handleSubmit(changePassword)}>
                  <FormField
                    error={errors.newPassword?.message}
                    htmlFor="profile-new-password"
                    label="كلمة المرور الجديدة"
                    required
                  >
                    <Input
                      {...register("newPassword")}
                      autoComplete="new-password"
                      id="profile-new-password"
                      invalid={Boolean(errors.newPassword)}
                      placeholder="10 أحرف على الأقل"
                      type={showNewPassword ? "text" : "password"}
                      endAdornment={(
                        <button
                          aria-label={showNewPassword ? "إخفاء كلمة المرور" : "إظهار كلمة المرور"}
                          className="rounded-md p-1 text-slate-400 transition hover:bg-slate-100 hover:text-[#123F5D]"
                          onClick={() => setShowNewPassword((visible) => !visible)}
                          type="button"
                        >
                          {showNewPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                        </button>
                      )}
                    />
                  </FormField>

                  <FormField
                    error={errors.confirmPassword?.message}
                    htmlFor="profile-confirm-password"
                    label="تأكيد كلمة المرور"
                    required
                  >
                    <Input
                      {...register("confirmPassword")}
                      autoComplete="new-password"
                      id="profile-confirm-password"
                      invalid={Boolean(errors.confirmPassword)}
                      placeholder="أعد كتابة كلمة المرور"
                      type={showConfirmation ? "text" : "password"}
                      endAdornment={(
                        <button
                          aria-label={showConfirmation ? "إخفاء تأكيد كلمة المرور" : "إظهار تأكيد كلمة المرور"}
                          className="rounded-md p-1 text-slate-400 transition hover:bg-slate-100 hover:text-[#123F5D]"
                          onClick={() => setShowConfirmation((visible) => !visible)}
                          type="button"
                        >
                          {showConfirmation ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                        </button>
                      )}
                    />
                  </FormField>

                  <div className="sm:col-span-2">
                    <Button
                      loading={isSubmitting}
                      loadingText="جارٍ حفظ كلمة المرور..."
                      type="submit"
                      leadingIcon={<ShieldCheck className="h-4 w-4" />}
                    >
                      حفظ كلمة المرور الجديدة
                    </Button>
                  </div>
                </form>
              </CardContent>
            </Card>
          ) : null}
        </div>
      </div>
    </div>
  );
}
