"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import {
  ArrowLeft,
  BarChart3,
  Building2,
  Check,
  Eye,
  EyeOff,
  LockKeyhole,
  Mail,
  ShieldCheck,
  Target,
  UserRoundCheck,
  BriefcaseBusiness,
  Users,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import {
  useDashboardCoreState,
  type DashboardCoreState,
} from "@/data/providers/dashboard-core-state";
import { useData } from "@/data/providers/data-provider";
import { SupabaseAuthError } from "@/data/supabase/auth";
import { getDefaultRouteForUser } from "@/lib/permissions";
import type { User, UserRole } from "@/types";

const schema = z.object({
  email: z.string().min(1, "أدخل البريد الإلكتروني").email("صيغة البريد الإلكتروني غير صحيحة"),
  password: z.string().min(6, "كلمة المرور يجب ألا تقل عن 6 أحرف"),
});

type LoginValues = z.infer<typeof schema>;

export type LoginFlowPhase = "form" | "authenticating" | "preparing";
export type PostLoginPreparationState = "inactive" | "pending" | "ready" | "error";

export interface FreshLoginTarget {
  userId: string;
  role: UserRole;
}

export function getPostLoginPreparationState({
  phase,
  target,
  currentUser,
  dashboardCore,
  dataMode,
}: {
  phase: LoginFlowPhase;
  target: FreshLoginTarget | null;
  currentUser: User | null;
  dashboardCore: DashboardCoreState;
  dataMode: "mock" | "supabase";
}): PostLoginPreparationState {
  if (phase !== "preparing" || !target) return "inactive";
  if (
    !currentUser ||
    currentUser.id !== target.userId ||
    currentUser.role !== target.role
  ) {
    return "pending";
  }

  // Mock mode is synchronous and has no separate Dashboard Core loader.
  if (dataMode === "mock") return "ready";

  const belongsToCurrentUser =
    dashboardCore.userId === currentUser.id &&
    dashboardCore.role === currentUser.role;
  if (!belongsToCurrentUser) return "pending";
  if (dashboardCore.status === "error") return "error";
  return dashboardCore.status === "ready" ? "ready" : "pending";
}

const demoAccounts = [
  {
    title: "مدير المنصة",
    subtitle: "إدارة المنصة والدعم",
    email: "platform@mirsad.local",
    password: "Platform123!",
    icon: ShieldCheck,
    tone: "bg-[#EAF3FF] text-[#2F80ED]",
  },
  {
    title: "مسؤول المستخدمين",
    subtitle: "الحسابات والدعوات",
    email: "admin@mirsad.local",
    password: "Admin123!",
    icon: Users,
    tone: "bg-sky-50 text-sky-700",
  },
  {
    title: "الموارد البشرية",
    subtitle: "البيانات الوظيفية",
    email: "hr@mirsad.local",
    password: "HrDemo123!",
    icon: BriefcaseBusiness,
    tone: "bg-fuchsia-50 text-fuchsia-700",
  },
  {
    title: "الإدارة العامة",
    subtitle: "عرض وتحليل",
    email: "management@mirsad.local",
    password: "Manage123!",
    icon: BarChart3,
    tone: "bg-[#E8F6EF] text-[#2E8B57]",
  },
  {
    title: "مشرف التسويق",
    subtitle: "قسم واحد",
    email: "marketing@mirsad.local",
    password: "Dept123!",
    icon: Users,
    tone: "bg-[#FFF7E4] text-[#D99A1E]",
  },
  {
    title: "موظفة التسويق",
    subtitle: "مهامي فقط",
    email: "noura.marketing@mirsad.local",
    password: "Employee123!",
    icon: UserRoundCheck,
    tone: "bg-violet-50 text-violet-600",
  },
];

export function LoginPage() {
  const router = useRouter();
  const dashboardCoreState = useDashboardCoreState();
  const { login, currentUser, isAuthenticated, isLoading, settings, dataMode } = useData();
  const systemName = settings.systemName?.trim() || "مُنجز";
  const [showPassword, setShowPassword] = useState(false);
  const [flowPhase, setFlowPhase] = useState<LoginFlowPhase>("form");
  const [freshLoginTarget, setFreshLoginTarget] = useState<FreshLoginTarget | null>(null);
  const submitting = flowPhase === "authenticating";
  const preparationState = getPostLoginPreparationState({
    phase: flowPhase,
    target: freshLoginTarget,
    currentUser,
    dashboardCore: dashboardCoreState,
    dataMode,
  });
  const {
    register,
    handleSubmit,
    setValue,
    formState: { errors },
  } = useForm<LoginValues>({
    resolver: zodResolver(schema),
    defaultValues: { email: "", password: "" },
  });

  useEffect(() => {
    document.title = `تسجيل الدخول | ${systemName}`;
  }, [systemName]);

  useEffect(() => {
    if (
      flowPhase === "preparing" &&
      preparationState === "ready" &&
      currentUser
    ) {
      router.replace(getDefaultRouteForUser(currentUser));
      return;
    }

    if (flowPhase === "form") {
      if (!isLoading && isAuthenticated && currentUser) {
        router.replace(getDefaultRouteForUser(currentUser));
      }
    }
  }, [
    currentUser,
    flowPhase,
    isAuthenticated,
    isLoading,
    preparationState,
    router,
  ]);

  async function onSubmit(values: LoginValues) {
    setFreshLoginTarget(null);
    setFlowPhase("authenticating");
    try {
      const result = await login(values.email, values.password);
      if (result === false) {
        toast.error("بيانات الدخول غير صحيحة أو أن الحساب معطل");
        setFlowPhase("form");
        return;
      }
      setFreshLoginTarget({ userId: result.user.id, role: result.user.role });
      setFlowPhase("preparing");
      toast.success(`مرحبًا بك في ${settings.systemName || "مِرصد"}`);
    } catch (error) {
      const message =
        error instanceof SupabaseAuthError
          ? error.message
          : "تعذر تسجيل الدخول. تحقق من البيانات وحاول مجددًا";
      toast.error(message);
      setFlowPhase("form");
    }
  }

  function fillDemo(email: string, password: string) {
    setValue("email", email, { shouldValidate: true });
    setValue("password", password, { shouldValidate: true });
    toast.info("تمت تعبئة بيانات الحساب التجريبي");
  }

  if (flowPhase === "preparing") {
    const preparationFailed = preparationState === "error";
    return (
      <main
        aria-live="polite"
        className="grid min-h-screen place-items-center bg-[#F6F8FB] p-5"
        role="status"
      >
        <section className="w-full max-w-md rounded-[1.75rem] border border-slate-200 bg-white px-7 py-10 text-center shadow-[0_26px_70px_rgba(18,63,93,0.12)] sm:px-10 sm:py-12">
          <span className="mx-auto grid h-16 w-16 place-items-center rounded-2xl bg-[#123F5D] text-white shadow-lg shadow-slate-900/10">
            <Target className="h-8 w-8 text-[#70B0FF]" />
          </span>
          <p className="mt-4 text-sm font-black text-[#123F5D]">{systemName}</p>

          {preparationFailed ? (
            <>
              <h1 className="mt-7 text-2xl font-black text-[#123F5D]">تعذر تجهيز مساحة العمل</h1>
              <p className="mt-3 text-sm leading-7 text-slate-500">
                تعذر تحميل بيانات لوحة البداية. يمكنك إعادة المحاولة دون تسجيل الدخول من جديد.
              </p>
              <button
                className="focus-ring mt-7 inline-flex h-11 items-center justify-center rounded-xl bg-[#123F5D] px-6 text-sm font-black text-white transition hover:bg-[#0d334d]"
                onClick={() => dashboardCoreState.retry()}
                type="button"
              >
                إعادة المحاولة
              </button>
            </>
          ) : (
            <>
              <span
                aria-hidden="true"
                className="mx-auto mt-8 block h-9 w-9 animate-spin rounded-full border-[3px] border-[#D8E9FF] border-t-[#2F80ED]"
              />
              <h1 className="mt-6 text-2xl font-black text-[#123F5D]">جاري تجهيز مساحة العمل</h1>
              <p className="mt-3 text-sm leading-7 text-slate-500">
                نجهز لوحة البداية والبيانات الأساسية لحسابك.
              </p>
            </>
          )}
        </section>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-[#F6F8FB] p-3 sm:p-6 lg:p-8">
      <div className="mx-auto grid min-h-[calc(100vh-1.5rem)] max-w-[1440px] overflow-hidden rounded-[1.75rem] border border-slate-200 bg-white shadow-[0_26px_70px_rgba(18,63,93,0.12)] sm:min-h-[calc(100vh-3rem)] lg:grid-cols-[1.05fr_.95fr]">
        <section className="relative hidden overflow-hidden bg-[#123F5D] p-10 text-white lg:flex lg:flex-col lg:justify-between xl:p-14">
          <div className="absolute -left-32 -top-32 h-96 w-96 rounded-full border-[70px] border-white/[0.035]" />
          <div className="absolute -bottom-48 -right-48 h-[34rem] w-[34rem] rounded-full border-[90px] border-[#2F80ED]/20" />

          <div className="relative z-10">
            <div className="flex items-center gap-3">
              <span className="grid h-12 w-12 place-items-center rounded-2xl bg-white/10 ring-1 ring-white/15">
                <Target className="h-6 w-6 text-[#70B0FF]" />
              </span>
              <div>
                <h1 className="text-3xl font-black">{settings.systemName || "مِرصد"}</h1>
                <p className="mt-0.5 text-xs text-white/60">نظام متابعة أهداف ومهام الأقسام</p>
              </div>
            </div>

            <div className="mt-24 max-w-lg">
              <span className="inline-flex items-center gap-2 rounded-full bg-[#2F80ED]/20 px-3 py-1.5 text-xs font-bold text-[#A9D1FF] ring-1 ring-[#70B0FF]/20">
                <span className="h-1.5 w-1.5 rounded-full bg-[#70B0FF]" />
                رؤية أوضح، أداء أدق
              </span>
              <h2 className="mt-6 text-4xl font-black leading-[1.35] xl:text-5xl">
                من الهدف الكبير
                <br />
                إلى إنجاز هذا الأسبوع.
              </h2>
              <p className="mt-5 max-w-md text-sm leading-7 text-white/65">
                خطط أهداف الأقسام، وزّع المهام، وتابع مؤشرات الأداء من مساحة واحدة سريعة وواضحة.
              </p>
            </div>
          </div>

          <div className="relative z-10 grid grid-cols-3 gap-3">
            {[
              ["7", "أقسام", Building2],
              ["4", "مستويات أهداف", Target],
              ["لحظي", "قياس الأداء", BarChart3],
            ].map(([value, label, Icon]) => (
              <div key={String(label)} className="rounded-2xl bg-white/[0.07] p-4 ring-1 ring-white/10 backdrop-blur-sm">
                <Icon className="mb-3 h-5 w-5 text-[#70B0FF]" />
                <p className="text-xl font-black">{value as string}</p>
                <p className="mt-0.5 text-[11px] text-white/50">{label as string}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="flex items-center justify-center p-5 sm:p-10 xl:p-16">
          <div className="w-full max-w-xl">
            <div className="mb-9 flex items-center gap-3 lg:hidden">
              <span className="grid h-11 w-11 place-items-center rounded-xl bg-[#123F5D] text-white">
                <Target className="h-5 w-5" />
              </span>
              <div>
                <p className="text-2xl font-black text-[#123F5D]">{settings.systemName || "مِرصد"}</p>
                <p className="text-xs text-slate-500">متابعة أهداف ومهام الأقسام</p>
              </div>
            </div>

            <div>
              <p className="text-xs font-bold text-[#2F80ED]">تسجيل الدخول</p>
              <h2 className="mt-2 text-3xl font-black tracking-tight text-[#123F5D]">أهلًا بعودتك</h2>
              <p className="mt-2 text-sm text-slate-500">أدخل بيانات حسابك للانتقال إلى مساحة العمل.</p>
            </div>

            <form className="mt-8 space-y-5" onSubmit={handleSubmit(onSubmit)} noValidate>
              <label className="block">
                <span className="mb-2 block text-sm font-bold text-slate-700">البريد الإلكتروني</span>
                <span className="relative block">
                  <Mail className="pointer-events-none absolute right-3.5 top-1/2 h-4.5 w-4.5 -translate-y-1/2 text-slate-400" />
                  <input
                    {...register("email")}
                    autoComplete="email"
                    className="focus-ring h-12 w-full rounded-xl border border-slate-200 bg-slate-50/70 pr-11 pl-4 text-left text-sm outline-none transition focus:border-[#2F80ED] focus:bg-white"
                    dir="ltr"
                    placeholder="name@company.com"
                    type="email"
                  />
                </span>
                {errors.email ? <span className="mt-1.5 block text-xs font-bold text-[#D64545]">{errors.email.message}</span> : null}
              </label>

              <label className="block">
                <span className="mb-2 block text-sm font-bold text-slate-700">كلمة المرور</span>
                <span className="relative block">
                  <LockKeyhole className="pointer-events-none absolute right-3.5 top-1/2 h-4.5 w-4.5 -translate-y-1/2 text-slate-400" />
                  <input
                    {...register("password")}
                    autoComplete="current-password"
                    className="focus-ring h-12 w-full rounded-xl border border-slate-200 bg-slate-50/70 pr-11 pl-11 text-left text-sm outline-none transition focus:border-[#2F80ED] focus:bg-white"
                    dir="ltr"
                    placeholder="••••••••"
                    type={showPassword ? "text" : "password"}
                  />
                  <button
                    aria-label={showPassword ? "إخفاء كلمة المرور" : "إظهار كلمة المرور"}
                    className="focus-ring absolute left-3 top-1/2 -translate-y-1/2 rounded-md p-1 text-slate-400 hover:text-slate-600"
                    onClick={() => setShowPassword((value) => !value)}
                    type="button"
                  >
                    {showPassword ? <EyeOff className="h-4.5 w-4.5" /> : <Eye className="h-4.5 w-4.5" />}
                  </button>
                </span>
                {errors.password ? <span className="mt-1.5 block text-xs font-bold text-[#D64545]">{errors.password.message}</span> : null}
              </label>

              <button
                className="focus-ring flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#2F80ED] px-5 text-sm font-black text-white shadow-lg shadow-blue-500/15 transition hover:bg-[#2472d8] disabled:cursor-not-allowed disabled:opacity-60"
                disabled={submitting || isLoading}
                type="submit"
              >
                {submitting ? "جارٍ التحقق..." : "دخول إلى النظام"}
                {!submitting ? <ArrowLeft className="h-4.5 w-4.5" /> : null}
              </button>
            </form>

            {dataMode === "mock" ? (
              <>
                <div className="my-7 flex items-center gap-3 text-[11px] text-slate-400">
                  <span className="h-px flex-1 bg-slate-200" />
                  حسابات التجربة السريعة
                  <span className="h-px flex-1 bg-slate-200" />
                </div>

                <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
                  {demoAccounts.map((account) => {
                    const Icon = account.icon;
                    return (
                      <button
                        key={account.email}
                        className="focus-ring group rounded-xl border border-slate-200 p-3 text-right transition hover:border-[#2F80ED]/40 hover:bg-slate-50"
                        onClick={() => fillDemo(account.email, account.password)}
                        type="button"
                      >
                        <span className={`mb-3 grid h-8 w-8 place-items-center rounded-lg ${account.tone}`}>
                          <Icon className="h-4 w-4" />
                        </span>
                        <span className="block text-xs font-black text-[#123F5D]">{account.title}</span>
                        <span className="mt-0.5 block text-[10px] text-slate-400">{account.subtitle}</span>
                        <span className="mt-2 inline-flex items-center gap-1 text-[10px] font-bold text-[#2F80ED] opacity-0 transition group-hover:opacity-100">
                          <Check className="h-3 w-3" /> تعبئة البيانات
                        </span>
                      </button>
                    );
                  })}
                </div>
              </>
            ) : (
              <>
                <div className="my-7 flex items-center gap-3 text-[11px] text-slate-400">
                  <span className="h-px flex-1 bg-slate-200" />
                  أو
                  <span className="h-px flex-1 bg-slate-200" />
                </div>
                <button
                  aria-describedby="google-login-note"
                  className="flex h-12 w-full cursor-not-allowed items-center justify-center gap-3 rounded-xl border border-slate-200 bg-slate-50 text-sm font-bold text-slate-400"
                  disabled
                  type="button"
                >
                  <span className="grid h-6 w-6 place-items-center rounded-full bg-white font-black shadow-sm">G</span>
                  الدخول بحساب Google — قريبًا
                </button>
                <p className="mt-2 text-center text-[10px] text-slate-400" id="google-login-note">
                  سيُفعّل بعد إعداد موفر Google داخل Supabase.
                </p>
              </>
            )}

            <p className="mt-7 text-center text-[11px] leading-5 text-slate-400">
              {dataMode === "mock"
                ? "النموذج يعمل محليًا ولا يرسل أي بيانات خارج جهازك."
                : "تتم حماية جلسة الدخول وبيانات الحساب بواسطة Supabase."}
              <br />
              تسجيل Google والدعوات البريدية مُجهّزان للمرحلة الفعلية.
            </p>
          </div>
        </section>
      </div>
    </main>
  );
}
