"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import {
  ArrowLeft,
  Check,
  Eye,
  EyeOff,
  LoaderCircle,
  LockKeyhole,
  ShieldCheck,
  Target,
  TriangleAlert,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useForm, type UseFormRegisterReturn } from "react-hook-form";
import { z } from "zod";
import type { Session } from "@supabase/supabase-js";
import { fetchActiveSupabaseProfile } from "@/data/supabase/auth";
import {
  getDataMode,
  getSupabaseBrowserClient,
} from "@/data/supabase/client";
import { useData } from "@/data/providers/data-provider";
import type { User } from "@/types";

const passwordSchema = z
  .object({
    password: z
      .string()
      .min(8, "كلمة المرور يجب ألا تقل عن 8 أحرف")
      .regex(/[\p{L}]/u, "أضف حرفًا واحدًا على الأقل")
      .regex(/\d/, "أضف رقمًا واحدًا على الأقل"),
    confirmPassword: z.string().min(1, "أعد كتابة كلمة المرور"),
  })
  .refine((values) => values.password === values.confirmPassword, {
    path: ["confirmPassword"],
    message: "كلمتا المرور غير متطابقتين",
  });

type PasswordValues = z.infer<typeof passwordSchema>;
type CallbackStage = "loading" | "ready" | "saving" | "success" | "error";

function readCallbackError(url: URL): string | null {
  const hash = new URLSearchParams(url.hash.replace(/^#/, ""));
  const description =
    url.searchParams.get("error_description") ??
    hash.get("error_description") ??
    url.searchParams.get("error") ??
    hash.get("error");

  if (!description) return null;

  const normalized = description.toLowerCase();
  if (normalized.includes("expired")) {
    return "استُخدم رابط التفعيل أو انتهت صلاحيته. اطلب من مدير النظام تعيين كلمة مرور مؤقتة.";
  }
  if (normalized.includes("access_denied")) {
    return "هذا الرابط غير صالح أو تم استخدامه سابقًا.";
  }
  return "تعذر التحقق من رابط الدعوة. اطلب رابطًا جديدًا من مدير النظام.";
}

function toArabicCallbackError(error: unknown): string {
  const message = error instanceof Error ? error.message.toLowerCase() : "";

  if (message.includes("expired") || message.includes("otp_expired")) {
    return "استُخدم رابط التفعيل أو انتهت صلاحيته. اطلب من مدير النظام تعيين كلمة مرور مؤقتة.";
  }
  if (
    message.includes("code verifier") ||
    message.includes("invalid flow state") ||
    message.includes("invalid grant")
  ) {
    return "تعذر إكمال الدعوة على هذا المتصفح. افتح أحدث رابط دعوة أُرسل إليك.";
  }
  if (message.includes("not configured") || message.includes("requires")) {
    return "اتصال Supabase غير مكتمل. تواصل مع مدير النظام.";
  }
  if (message.includes("profile") || message.includes("الحساب")) {
    return error instanceof Error ? error.message : "تعذر التحقق من الحساب.";
  }
  return "تعذر تفعيل الحساب الآن. تحقق من الاتصال ثم حاول مجددًا.";
}

function toArabicPasswordError(error: unknown): string {
  const message = error instanceof Error ? error.message.toLowerCase() : "";
  if (message.includes("same password") || message.includes("different from")) {
    return "اختر كلمة مرور جديدة تختلف عن كلمة المرور السابقة.";
  }
  if (message.includes("weak") || message.includes("password")) {
    return "لم تُقبل كلمة المرور. استخدم 8 أحرف على الأقل مع حرف ورقم.";
  }
  return "تعذر حفظ كلمة المرور. تحقق من الاتصال وحاول مجددًا.";
}

function destinationFor(user: User): "/dashboard" | "/department" | "/employee" {
  if (user.role === "employee") return "/employee";
  return user.role === "department_supervisor" ? "/department" : "/dashboard";
}

/**
 * An invite can already have been consumed by an older app build (or by a
 * reload while that build was running). In that case Supabase has persisted a
 * valid session but the one-time URL now reports `otp_expired`. Only use that
 * fallback for a user that was actually created through an invitation; this
 * prevents an unrelated, already signed-in admin session from winning over a
 * callback intended for another account.
 */
function isPersistedInvitationSession(session: Session | null): session is Session {
  return Boolean(session?.user.invited_at);
}

export function AuthCallbackPage() {
  const router = useRouter();
  const { settings } = useData();
  const systemName = settings.systemName?.trim() || "مُنجز";
  const initialized = useRef(false);
  const [stage, setStage] = useState<CallbackStage>("loading");
  const [errorMessage, setErrorMessage] = useState("");
  const [successDestination, setSuccessDestination] = useState<
    "/dashboard" | "/department" | "/employee" | null
  >(null);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmation, setShowConfirmation] = useState(false);
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<PasswordValues>({
    resolver: zodResolver(passwordSchema),
    defaultValues: { password: "", confirmPassword: "" },
  });

  useEffect(() => {
    document.title = `تفعيل الحساب | ${systemName}`;
  }, [systemName]);

  useEffect(() => {
    if (initialized.current) return;
    initialized.current = true;

    let active = true;

    function fail(message: string) {
      if (!active) return;
      setErrorMessage(message);
      setStage("error");
    }

    async function initializeSession() {
      if (getDataMode() !== "supabase") {
        fail("رابط تفعيل الحساب متاح عند تشغيل وضع Supabase فقط.");
        return;
      }

      try {
        const client = getSupabaseBrowserClient();
        if (!client) {
          fail("اتصال Supabase غير مفعل. تواصل مع مدير النظام.");
          return;
        }

        const callbackUrl = new URL(window.location.href);
        const hash = new URLSearchParams(callbackUrl.hash.replace(/^#/, ""));
        const code = callbackUrl.searchParams.get("code");
        const accessToken = hash.get("access_token");
        const refreshToken = hash.get("refresh_token");

        // Read storage once before processing the URL. This supports a reload
        // after a successful exchange, without letting an unrelated existing
        // session take precedence over fresh callback credentials.
        const existing = await client.auth.getSession();
        if (existing.error) throw existing.error;
        let session: Session | null = null;
        let callbackFailure: unknown = null;

        // Supabase invitation links can arrive as either an implicit hash or a
        // PKCE query code. Process exactly one form, explicitly and once.
        if (accessToken && refreshToken) {
          const restored = await client.auth.setSession({
            access_token: accessToken,
            refresh_token: refreshToken,
          });
          callbackFailure = restored.error;
          session = restored.data.session;
        } else if (code) {
          const exchange = await client.auth.exchangeCodeForSession(code);
          callbackFailure = exchange.error;
          session = exchange.data.session;
        } else {
          const providerError = readCallbackError(callbackUrl);
          if (providerError) callbackFailure = new Error(providerError);
          else session = existing.data.session;
        }

        // Compatibility fallback for a one-time link already consumed by the
        // previous automatic URL handler. Supabase persists the invited user's
        // session before the duplicate exchange fails, so the invitation can
        // still be completed without sending another email.
        if (
          (!session || callbackFailure) &&
          isPersistedInvitationSession(existing.data.session)
        ) {
          session = existing.data.session;
          callbackFailure = null;
        }

        if (callbackFailure) {
          const providerError = readCallbackError(callbackUrl);
          if (providerError) {
            fail(providerError);
            return;
          }
          throw callbackFailure;
        }

        if (!session) {
          fail("لا توجد جلسة تفعيل صالحة على هذا الجهاز. اطلب من مدير النظام تعيين كلمة مرور مؤقتة.");
          return;
        }

        try {
          await fetchActiveSupabaseProfile(client, session.user.id);
        } catch (error) {
          await client.auth.signOut({ scope: "local" });
          throw error;
        }

        // Remove one-time codes and tokens from browser history/address bar.
        window.history.replaceState({}, document.title, "/auth/callback");
        if (active) setStage("ready");
      } catch (error) {
        fail(toArabicCallbackError(error));
      }
    }

    void initializeSession();

    return () => {
      active = false;
    };
  }, [router]);

  useEffect(() => {
    if (stage !== "success" || !successDestination) return;
    const timer = window.setTimeout(
      () => router.replace(successDestination),
      1400,
    );
    return () => window.clearTimeout(timer);
  }, [router, stage, successDestination]);

  async function onSubmit(values: PasswordValues) {
    setStage("saving");
    setErrorMessage("");

    try {
      const client = getSupabaseBrowserClient();
      if (!client) throw new Error("Supabase is not configured");

      const { data, error } = await client.auth.updateUser({
        password: values.password,
      });
      if (error || !data.user) throw error ?? new Error("Missing user");

      const user = await fetchActiveSupabaseProfile(client, data.user.id);
      setSuccessDestination(destinationFor(user));
      setStage("success");
    } catch (error) {
      setErrorMessage(toArabicPasswordError(error));
      setStage("ready");
    }
  }

  function goToLogin() {
    router.replace("/login");
  }

  return (
    <main className="grid min-h-screen place-items-center bg-[#F6F8FB] p-4 sm:p-8">
      <div className="page-enter w-full max-w-lg overflow-hidden rounded-[1.75rem] border border-slate-200 bg-white shadow-[0_26px_70px_rgba(18,63,93,0.12)]">
        <div className="relative overflow-hidden bg-[#123F5D] px-6 py-7 text-white sm:px-9">
          <div className="absolute -left-10 -top-20 h-48 w-48 rounded-full border-[38px] border-white/[0.04]" />
          <div className="relative flex items-center gap-3">
            <span className="grid h-11 w-11 place-items-center rounded-xl bg-white/10 ring-1 ring-white/15">
              <Target className="h-5 w-5 text-[#70B0FF]" />
            </span>
            <div>
              <p className="text-xl font-black">{settings.systemName || "مِرصد"}</p>
              <p className="mt-0.5 text-[11px] text-white/60">تفعيل حسابك بأمان</p>
            </div>
          </div>
        </div>

        <section className="p-6 sm:p-9" aria-live="polite">
          {stage === "loading" ? (
            <StatusPanel
              icon={<LoaderCircle className="h-7 w-7 animate-spin" />}
              title="جارٍ التحقق من الدعوة"
              description="نتأكد من صلاحية الرابط ونجهّز حسابك. لن يستغرق ذلك طويلًا."
              tone="blue"
            />
          ) : null}

          {stage === "error" ? (
            <>
              <StatusPanel
                icon={<TriangleAlert className="h-7 w-7" />}
                title="تعذر تفعيل الحساب"
                description={errorMessage}
                tone="red"
              />
              <button
                className="focus-ring mt-7 flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-slate-200 text-sm font-black text-[#123F5D] transition hover:bg-slate-50"
                onClick={goToLogin}
                type="button"
              >
                العودة إلى تسجيل الدخول
                <ArrowLeft className="h-4 w-4" />
              </button>
            </>
          ) : null}

          {stage === "success" ? (
            <StatusPanel
              icon={<Check className="h-7 w-7" />}
              title="تم تفعيل حسابك"
              description="حُفظت كلمة المرور بنجاح. ننقلك الآن إلى مساحة العمل."
              tone="green"
            />
          ) : null}

          {stage === "ready" || stage === "saving" ? (
            <>
              <div className="mb-7 flex items-start gap-3">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[#EAF3FF] text-[#2F80ED]">
                  <ShieldCheck className="h-5 w-5" />
                </span>
                <div>
                  <h1 className="text-xl font-black text-[#123F5D]">أنشئ كلمة مرور جديدة</h1>
                  <p className="mt-1 text-sm leading-6 text-slate-500">
                    استخدم 8 أحرف على الأقل، وأن تتضمن حرفًا ورقمًا.
                  </p>
                </div>
              </div>

              <form className="space-y-5" onSubmit={handleSubmit(onSubmit)} noValidate>
                <PasswordField
                  autoComplete="new-password"
                  error={errors.password?.message}
                  label="كلمة المرور الجديدة"
                  registration={register("password")}
                  shown={showPassword}
                  toggle={() => setShowPassword((value) => !value)}
                />
                <PasswordField
                  autoComplete="new-password"
                  error={errors.confirmPassword?.message}
                  label="تأكيد كلمة المرور"
                  registration={register("confirmPassword")}
                  shown={showConfirmation}
                  toggle={() => setShowConfirmation((value) => !value)}
                />

                {errorMessage ? (
                  <p className="rounded-xl bg-[#FCECEC] px-4 py-3 text-xs font-bold leading-6 text-[#B63333]" role="alert">
                    {errorMessage}
                  </p>
                ) : null}

                <button
                  className="focus-ring flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#2F80ED] px-5 text-sm font-black text-white shadow-lg shadow-blue-500/15 transition hover:bg-[#2472d8] disabled:cursor-not-allowed disabled:opacity-60"
                  disabled={stage === "saving"}
                  type="submit"
                >
                  {stage === "saving" ? (
                    <>
                      <LoaderCircle className="h-4.5 w-4.5 animate-spin" />
                      جارٍ حفظ كلمة المرور...
                    </>
                  ) : (
                    <>
                      تفعيل الحساب والدخول
                      <ArrowLeft className="h-4.5 w-4.5" />
                    </>
                  )}
                </button>
              </form>
            </>
          ) : null}
        </section>
      </div>
    </main>
  );
}

function StatusPanel({
  icon,
  title,
  description,
  tone,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
  tone: "blue" | "green" | "red";
}) {
  const tones = {
    blue: "bg-[#EAF3FF] text-[#2F80ED]",
    green: "bg-[#E8F6EF] text-[#2E8B57]",
    red: "bg-[#FCECEC] text-[#D64545]",
  } as const;

  return (
    <div className="py-5 text-center">
      <span className={`mx-auto grid h-16 w-16 place-items-center rounded-2xl ${tones[tone]}`}>
        {icon}
      </span>
      <h1 className="mt-5 text-2xl font-black text-[#123F5D]">{title}</h1>
      <p className="mx-auto mt-2 max-w-sm text-sm leading-7 text-slate-500">{description}</p>
    </div>
  );
}

function PasswordField({
  autoComplete,
  error,
  label,
  registration,
  shown,
  toggle,
}: {
  autoComplete: string;
  error?: string;
  label: string;
  registration: UseFormRegisterReturn;
  shown: boolean;
  toggle: () => void;
}) {
  return (
    <label className="block">
      <span className="mb-2 block text-sm font-bold text-slate-700">{label}</span>
      <span className="relative block">
        <LockKeyhole className="pointer-events-none absolute right-3.5 top-1/2 h-4.5 w-4.5 -translate-y-1/2 text-slate-400" />
        <input
          {...registration}
          autoComplete={autoComplete}
          className="focus-ring h-12 w-full rounded-xl border border-slate-200 bg-slate-50/70 pr-11 pl-11 text-left text-sm outline-none transition focus:border-[#2F80ED] focus:bg-white"
          dir="ltr"
          type={shown ? "text" : "password"}
        />
        <button
          aria-label={shown ? "إخفاء كلمة المرور" : "إظهار كلمة المرور"}
          className="focus-ring absolute left-3 top-1/2 -translate-y-1/2 rounded-md p-1 text-slate-400 hover:text-slate-600"
          onClick={toggle}
          type="button"
        >
          {shown ? <EyeOff className="h-4.5 w-4.5" /> : <Eye className="h-4.5 w-4.5" />}
        </button>
      </span>
      {error ? <span className="mt-1.5 block text-xs font-bold text-[#D64545]">{error}</span> : null}
    </label>
  );
}
