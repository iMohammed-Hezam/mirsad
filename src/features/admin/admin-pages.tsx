"use client";

import { PlatformSeasonsSettings } from "@/features/seasons/platform-settings";

import { zodResolver } from "@hookform/resolvers/zod";
import type { ColumnDef } from "@tanstack/react-table";
import {
  ArrowDown,
  ArrowUp,
  Building2,
  Cable,
  CheckCircle2,
  ChevronLeft,
  CircleOff,
  Cloud,
  Database,
  Edit3,
  EllipsisVertical,
  Eye,
  EyeOff,
  ExternalLink,
  Gauge,
  Info,
  Link2,
  LockKeyhole,
  MailCheck,
  Plus,
  RefreshCcw,
  Save,
  ServerCog,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Timer,
  TimerOff,
  Users,
  Webhook,
} from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { useData } from "@/data/providers/data-provider";
import { DataTable } from "@/components/data-table";
import { PageHeader } from "@/components/page-header";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Checkbox,
  ConfirmDialog,
  FormField,
  Input,
  Modal,
  Select,
} from "@/components/ui";
import { formatArabicDate } from "@/lib/date-utils";
import {
  getUserOrganizationLabel,
  isDepartmentScopedRole,
  normalizeUserDepartmentIds,
} from "@/lib/user-departments";
import { getSupabaseBrowserClient } from "@/data/supabase/client";
import { canManageUser, canManageUserRole } from "@/lib/permissions";
import { StagingDemoDataControls } from "@/features/admin/demo-data-controls";
import { ROLE_LABELS, type Department, type User, type UserRole } from "@/types";

const userSchema = z.object({
  fullName: z.string().trim().min(3, "الاسم يجب ألا يقل عن 3 أحرف"),
  email: z.string().email("البريد الإلكتروني غير صحيح"),
  username: z.string().trim().min(3, "اسم المستخدم قصير"),
  jobTitle: z.string().trim().optional(),
  role: z.enum(["super_admin", "admin", "hr", "management", "department_supervisor", "employee"]),
  departmentId: z.string().optional(),
  departmentIds: z.array(z.string()).optional(),
  taskTimerEnabled: z.boolean().optional(),
  crossDepartmentRoutingOverride: z.enum(["inherit", "management_approval", "direct_all", "direct_selected"]).optional(),
  directRoutingDepartmentIds: z.array(z.string()).optional(),
}).refine(
  (values) =>
    (values.role !== "department_supervisor" && values.role !== "employee") ||
    Boolean(values.departmentId),
  { message: "اختر القسم الأساسي", path: ["departmentId"] },
).refine(
  (values) => values.crossDepartmentRoutingOverride !== "direct_selected" || Boolean(values.directRoutingDepartmentIds?.length),
  { message: "اختر قسمًا واحدًا على الأقل للتوجيه المباشر", path: ["directRoutingDepartmentIds"] },
);
type UserFormValues = z.infer<typeof userSchema>;

const temporaryPasswordSchema = z
  .object({
    password: z
      .string()
      .min(12, "كلمة المرور يجب ألا تقل عن 12 حرفًا")
      .max(128, "كلمة المرور طويلة جدًا")
      .regex(/\p{L}/u, "أضف حرفًا واحدًا على الأقل")
      .regex(/\d/, "أضف رقمًا واحدًا على الأقل"),
    confirmPassword: z.string().min(1, "أعد كتابة كلمة المرور"),
  })
  .refine((values) => values.password === values.confirmPassword, {
    message: "كلمتا المرور غير متطابقتين",
    path: ["confirmPassword"],
  });
type TemporaryPasswordFormValues = z.infer<typeof temporaryPasswordSchema>;

function UserActionOption({
  icon,
  title,
  description,
  tone = "blue",
  disabled = false,
  onClick,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
  tone?: "blue" | "amber" | "red" | "green";
  disabled?: boolean;
  onClick: () => void;
}) {
  const tones = {
    blue: "bg-blue-50 text-[#2F80ED] ring-blue-100",
    amber: "bg-amber-50 text-[#B77912] ring-amber-100",
    red: "bg-red-50 text-[#D64545] ring-red-100",
    green: "bg-emerald-50 text-[#2E8B57] ring-emerald-100",
  } as const;

  return (
    <button
      className="focus-ring group flex w-full items-center gap-3 rounded-2xl border border-slate-200 bg-white p-3 text-right transition hover:border-[#2F80ED]/30 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-45"
      disabled={disabled}
      onClick={onClick}
      type="button"
    >
      <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl ring-1 ${tones[tone]}`}>
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-black text-[#123F5D]">{title}</span>
        <span className="mt-0.5 block text-[11px] leading-5 text-slate-400">{description}</span>
      </span>
      <ChevronLeft className="h-4 w-4 shrink-0 text-slate-300 transition group-hover:-translate-x-0.5 group-hover:text-[#2F80ED]" />
    </button>
  );
}

function UserFormDialog({ open, onOpenChange, existing }: { open: boolean; onOpenChange: (open: boolean) => void; existing?: User }) {
  const { departments, createUser, updateUser, dataMode, currentUser } = useData();
  const allowedRoles = (Object.keys(ROLE_LABELS) as UserRole[]).filter((candidate) =>
    canManageUserRole(currentUser, candidate),
  );
  const { register, watch, handleSubmit, formState: { errors, isSubmitting } } = useForm<UserFormValues>({
    resolver: zodResolver(userSchema),
    defaultValues: {
      fullName: existing?.fullName ?? "",
      email: existing?.email ?? "",
      username: existing?.username ?? "",
      jobTitle: existing?.jobTitle ?? "",
      role: existing?.role ?? "employee",
      departmentId: existing?.departmentId ?? "",
      departmentIds: existing?.departmentIds ?? [],
      taskTimerEnabled: existing?.taskTimerEnabled ?? false,
      crossDepartmentRoutingOverride: existing?.crossDepartmentRoutingOverride ?? "inherit",
      directRoutingDepartmentIds: existing?.directRoutingDepartmentIds ?? [],
    },
  });
  const role = watch("role");
  const primaryDepartmentId = watch("departmentId");
  const staffRole = isDepartmentScopedRole(role);
  const routingOverride = watch("crossDepartmentRoutingOverride") ?? "inherit";
  const selectableDepartments = departments.filter(
    (department) => department.isActive || existing?.departmentIds.includes(department.id),
  );
  async function submit(values: UserFormValues) {
    try {
      const {
        crossDepartmentRoutingOverride,
        directRoutingDepartmentIds,
        ...baseValues
      } = values;
      const departmentId = staffRole ? values.departmentId || null : null;
      const payload = {
        ...baseValues,
        departmentId,
        departmentIds: normalizeUserDepartmentIds(
          values.role,
          departmentId,
          values.departmentIds,
        ),
        taskTimerEnabled:
          (values.role === "employee" || values.role === "department_supervisor") &&
          Boolean(values.taskTimerEnabled),
        ...(currentUser?.role === "super_admin" ? {
          crossDepartmentRoutingOverride:
            values.role === "department_supervisor"
              ? crossDepartmentRoutingOverride ?? "inherit"
              : "inherit",
          directRoutingDepartmentIds:
            values.role === "department_supervisor"
              ? directRoutingDepartmentIds ?? []
              : [],
        } : {}),
      };
      if (existing) {
        await updateUser(existing.id, payload);
      } else {
        await createUser(payload);
      }
      toast.success(
        existing
          ? "تم تحديث المستخدم"
          : dataMode === "supabase"
            ? "تم إرسال دعوة المستخدم"
            : "تمت إضافة المستخدم محليًا",
      );
      onOpenChange(false);
    } catch (error) { toast.error(error instanceof Error ? error.message : "تعذر حفظ المستخدم"); }
  }
  return (
    <Modal open={open} onOpenChange={onOpenChange} title={existing ? "تعديل المستخدم" : "إضافة مستخدم"} description={existing ? "تحديث الدور والقسم دون التأثير على البيانات السابقة." : "في الوضع الفعلي سترسل دعوة بريدية آمنة بدل إنشاء كلمة مرور من الواجهة."} size="lg">
      <form onSubmit={handleSubmit(submit)} className="grid gap-4 sm:grid-cols-2" noValidate>
        <FormField label="الاسم الكامل" required error={errors.fullName?.message}><Input {...register("fullName")} invalid={Boolean(errors.fullName)} /></FormField>
        <FormField label="المسمى الوظيفي" error={errors.jobTitle?.message}><Input {...register("jobTitle")} invalid={Boolean(errors.jobTitle)} /></FormField>
        <FormField
          label="البريد الإلكتروني"
          required
          error={errors.email?.message}
          hint={existing && dataMode === "supabase" ? "يُغيّر البريد لاحقًا من مسار إدارة الحساب الآمن." : undefined}
        >
          <Input
            {...register("email")}
            disabled={Boolean(existing && dataMode === "supabase")}
            invalid={Boolean(errors.email)}
            dir="ltr"
            type="email"
          />
        </FormField>
        <FormField label="اسم المستخدم" required error={errors.username?.message}><Input {...register("username")} invalid={Boolean(errors.username)} dir="ltr" /></FormField>
        <FormField label="الدور" required error={errors.role?.message}><Select {...register("role")} invalid={Boolean(errors.role)}>{allowedRoles.map((userRole) => <option key={userRole} value={userRole}>{ROLE_LABELS[userRole]}</option>)}</Select></FormField>
        <FormField
          label="القسم الأساسي"
          required={staffRole}
          error={errors.departmentId?.message}
          hint={staffRole ? "يستخدم في الصلاحيات والتقارير ويُضاف تلقائيًا إلى أقسام المستخدم." : "هذا الدور لا يحتاج إلى قسم."}
        >
          <Select {...register("departmentId")} invalid={Boolean(errors.departmentId)} disabled={!staffRole}>
            <option value="">اختر القسم الأساسي</option>
            {departments
              .filter((department) => department.isActive || department.id === existing?.departmentId)
              .map((department) => <option key={department.id} value={department.id}>{department.name}{department.isActive ? "" : " — معطل"}</option>)}
          </Select>
        </FormField>
        {staffRole ? (
          <div className="sm:col-span-2 rounded-2xl border border-slate-200 bg-slate-50/70 p-4">
            <div className="mb-3 flex items-start gap-3">
              <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-blue-50 text-[#2F80ED] ring-1 ring-blue-100">
                <Building2 className="size-4" />
              </span>
              <div>
                <p className="text-sm font-black text-[#123F5D]">الأقسام الإضافية</p>
                <p className="mt-0.5 text-xs leading-5 text-slate-500">اختيارية. يستطيع الموظف أو المشرف الانتماء إلى أكثر من قسم، والقسم الأساسي محسوب تلقائيًا.</p>
              </div>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              {selectableDepartments
                .filter((department) => department.id !== primaryDepartmentId)
                .map((department) => (
                  <Checkbox
                    {...register("departmentIds")}
                    key={department.id}
                    value={department.id}
                    label={department.name}
                    description={department.isActive ? "قسم إضافي" : "قسم معطل مرتبط مسبقًا"}
                    className="border border-slate-200 bg-white p-3"
                  />
                ))}
            </div>
            {selectableDepartments.filter((department) => department.id !== primaryDepartmentId).length === 0 ? (
              <p className="rounded-xl border border-dashed border-slate-200 bg-white p-3 text-center text-xs text-slate-400">لا توجد أقسام إضافية متاحة.</p>
            ) : null}
          </div>
        ) : null}
        {role === "employee" || role === "department_supervisor" ? (
          <Checkbox
            {...register("taskTimerEnabled")}
            className="sm:col-span-2 border border-blue-100 bg-blue-50/50 p-4"
            label="السماح للمستخدم باستخدام مؤقت المهام"
            description="يعمل للمهام المسندة شخصيًا للموظف أو المشرف، بعد تفعيل المفتاح الرئيسي."
          />
        ) : null}
        {role === "department_supervisor" && currentUser?.role === "super_admin" ? (
          <div className="sm:col-span-2 rounded-2xl border border-violet-100 bg-violet-50/40 p-4">
            <FormField label="سياسة إرسال المهام للأقسام الأخرى" required error={errors.crossDepartmentRoutingOverride?.message} hint="هذا الاستثناء يطبق على المهام الجديدة فقط.">
              <Select {...register("crossDepartmentRoutingOverride")}>
                <option value="inherit">اتباع إعداد النظام العام</option>
                <option value="management_approval">تمر دائمًا على الإدارة</option>
                <option value="direct_all">توجيه مباشر إلى كل الأقسام</option>
                <option value="direct_selected">توجيه مباشر إلى أقسام محددة</option>
              </Select>
            </FormField>
            {routingOverride === "direct_selected" ? (
              <FormField className="mt-4" label="الأقسام المسموح بها" required error={errors.directRoutingDepartmentIds?.message}>
                <div className="grid gap-2 sm:grid-cols-2">
                  {departments.filter((department) => department.isActive && !existing?.departmentIds.includes(department.id)).map((department) => (
                    <Checkbox {...register("directRoutingDepartmentIds")} key={department.id} value={department.id} label={department.name} className="border border-violet-100 bg-white p-3" />
                  ))}
                </div>
              </FormField>
            ) : null}
          </div>
        ) : null}
        <div className="sm:col-span-2 mt-2 flex justify-end gap-2"><Button variant="outline" onClick={() => onOpenChange(false)}>إلغاء</Button><Button type="submit" loading={isSubmitting} leadingIcon={<Save className="h-4 w-4" />}>{existing ? "حفظ التعديلات" : "إضافة المستخدم"}</Button></div>
      </form>
    </Modal>
  );
}

function TemporaryPasswordDialog({
  user,
  open,
  onOpenChange,
}: {
  user: User;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [showPassword, setShowPassword] = useState(false);
  const {
    register,
    handleSubmit,
    reset,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<TemporaryPasswordFormValues>({
    resolver: zodResolver(temporaryPasswordSchema),
    defaultValues: { password: "", confirmPassword: "" },
  });

  function close() {
    reset();
    setShowPassword(false);
    onOpenChange(false);
  }

  function syncSafariAutofill(event: React.FormEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    window.setTimeout(() => {
      let isAutofilled = false;
      try {
        isAutofilled = input.matches(":-webkit-autofill");
      } catch {
        // المتصفحات التي لا تدعم محدد WebKit لا تحتاج إلى هذه المزامنة.
      }
      if (!isAutofilled || !input.value) return;

      setValue("password", input.value, {
        shouldDirty: true,
        shouldTouch: true,
        shouldValidate: true,
      });
      setValue("confirmPassword", input.value, {
        shouldDirty: true,
        shouldTouch: true,
        shouldValidate: true,
      });
    }, 0);
  }

  async function submit(values: TemporaryPasswordFormValues) {
    try {
      const client = getSupabaseBrowserClient();
      if (!client) throw new Error("اتصال Supabase غير مفعل.");

      const { data, error } = await client.auth.getSession();
      if (error || !data.session?.access_token) {
        throw new Error("انتهت جلسة مسؤول إدارة المستخدمين. سجّل الدخول مجددًا.");
      }

      const response = await fetch("/api/admin/temporary-password", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${data.session.access_token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ userId: user.id, password: values.password }),
      });
      const body = (await response.json().catch(() => ({}))) as {
        error?: string;
        message?: string;
      };
      if (!response.ok) {
        throw new Error(body.error || "تعذر تعيين كلمة المرور المؤقتة.");
      }

      toast.success(body.message || "تم تجهيز الحساب للدخول");
      close();
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : "تعذر تعيين كلمة المرور المؤقتة.",
      );
    }
  }

  return (
    <Modal
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) close();
      }}
      title="تعيين كلمة مرور مؤقتة"
      description={<>تعيين كلمة مرور مؤقتة لحساب <strong>{user.fullName}</strong> دون الحاجة إلى رابط بريدي.</>}
      size="sm"
      closeOnBackdrop={!isSubmitting}
    >
      <form className="space-y-4" onSubmit={handleSubmit(submit)} noValidate>
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs leading-6 text-amber-900">
          شارك كلمة المرور مع المستخدم عبر وسيلة آمنة، واطلب منه تغييرها بعد أول تسجيل دخول. لا ترسلها في مجموعة أو قناة عامة.
        </div>
        <FormField
          htmlFor="temporary-password"
          label="كلمة المرور المؤقتة"
          required
          error={errors.password?.message}
          hint="12 حرفًا على الأقل، وتحتوي على حرف ورقم."
        >
          <Input
            {...register("password")}
            autoComplete="new-password"
            dir="ltr"
            id="temporary-password"
            invalid={Boolean(errors.password)}
            onInput={syncSafariAutofill}
            placeholder="••••••••••••"
            type={showPassword ? "text" : "password"}
            endAdornment={(
              <button
                aria-label={showPassword ? "إخفاء كلمتي المرور" : "إظهار كلمتي المرور"}
                className="rounded-md p-1 text-slate-400 transition hover:bg-slate-100 hover:text-[#123F5D]"
                onClick={() => setShowPassword((visible) => !visible)}
                title={showPassword ? "إخفاء كلمتي المرور" : "إظهار كلمتي المرور"}
                type="button"
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            )}
          />
        </FormField>
        <FormField
          htmlFor="temporary-password-confirmation"
          label="تأكيد كلمة المرور"
          required
          error={errors.confirmPassword?.message}
        >
          <Input
            {...register("confirmPassword")}
            autoComplete="new-password"
            dir="ltr"
            id="temporary-password-confirmation"
            invalid={Boolean(errors.confirmPassword)}
            onInput={syncSafariAutofill}
            placeholder="••••••••••••"
            type={showPassword ? "text" : "password"}
            endAdornment={(
              <button
                aria-label={showPassword ? "إخفاء كلمتي المرور" : "إظهار كلمتي المرور"}
                className="rounded-md p-1 text-slate-400 transition hover:bg-slate-100 hover:text-[#123F5D]"
                onClick={() => setShowPassword((visible) => !visible)}
                title={showPassword ? "إخفاء كلمتي المرور" : "إظهار كلمتي المرور"}
                type="button"
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            )}
          />
        </FormField>
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="outline" onClick={close} disabled={isSubmitting}>
            إلغاء
          </Button>
          <Button
            type="submit"
            loading={isSubmitting}
            loadingText="جارٍ التعيين"
            leadingIcon={<LockKeyhole className="h-4 w-4" />}
          >
            تعيين كلمة المرور
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function UsersAdminPage() {
  const { allUsers, allDepartments, currentUser, setUserActive, updateUser, updateSettings, settings, dataMode } = useData();
  const [formUser, setFormUser] = useState<User | "new" | null>(null);
  const [toggleUser, setToggleUser] = useState<User | null>(null);
  const [recoveryUser, setRecoveryUser] = useState<User | null>(null);
  const [temporaryPasswordUser, setTemporaryPasswordUser] = useState<User | null>(null);
  const [actionsUser, setActionsUser] = useState<User | null>(null);
  const [confirmGlobalTimerOff, setConfirmGlobalTimerOff] = useState(false);
  const manageableUsers = allUsers.filter((user) => canManageUser(currentUser, user));

  async function setGlobalTimerEnabled(enabled: boolean) {
    try {
      await updateSettings({ taskTimerEnabled: enabled });
      toast.success(enabled ? "تم تفعيل المؤقت على مستوى النظام" : "تم إيقاف المؤقت على مستوى النظام");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر تحديث إعداد المؤقت");
    }
  }

  async function sendPasswordRecovery(user: User) {
    const client = getSupabaseBrowserClient();
    if (!client) throw new Error("اتصال Supabase غير مفعل.");

    const { data, error } = await client.auth.getSession();
    if (error || !data.session?.access_token) {
      throw new Error("انتهت جلسة مسؤول إدارة المستخدمين. سجّل الدخول مجددًا.");
    }

    const response = await fetch("/api/admin/recovery", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${data.session.access_token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ userId: user.id }),
    });
    const body = (await response.json().catch(() => ({}))) as {
      error?: string;
      message?: string;
    };
    if (!response.ok) {
      throw new Error(body.error || "تعذر إرسال رابط تعيين كلمة المرور.");
    }
  }

  const columns: ColumnDef<User, unknown>[] = [
    { accessorKey: "fullName", header: "المستخدم", cell: ({ row }) => <div><p className="font-black text-[#123F5D]">{row.original.fullName}</p><p className="mt-1 text-[10px] text-slate-400" dir="ltr">{row.original.email}</p></div> },
    { accessorKey: "role", header: "الدور", cell: ({ row }) => <Badge variant={row.original.role === "super_admin" ? "navy" : row.original.role === "admin" ? "blue" : row.original.role === "hr" ? "purple" : row.original.role === "management" ? "blue" : "green"}>{ROLE_LABELS[row.original.role]}</Badge> },
    {
      accessorKey: "departmentId",
      header: "الجهة / الأقسام",
      cell: ({ row }) => {
        const userDepartments = normalizeUserDepartmentIds(
          row.original.role,
          row.original.departmentId,
          row.original.departmentIds,
        )
          .map((departmentId) => allDepartments.find((department) => department.id === departmentId))
          .filter((department): department is Department => Boolean(department));
        if (userDepartments.length === 0) {
          return (
            <span className="text-slate-500">
              {getUserOrganizationLabel(row.original.role)}
            </span>
          );
        }
        return (
          <div className="flex min-w-48 flex-wrap gap-1.5">
            {userDepartments.map((department) => (
              <Badge
                key={department.id}
                variant={department.id === row.original.departmentId ? "blue" : "neutral"}
                title={department.id === row.original.departmentId ? "القسم الأساسي" : "قسم إضافي"}
              >
                {department.name}
                {department.id === row.original.departmentId ? " · أساسي" : ""}
              </Badge>
            ))}
          </div>
        );
      },
    },
    { accessorKey: "isActive", header: "الحالة", cell: ({ row }) => <Badge variant={row.original.isActive ? "green" : "red"} dot>{row.original.isActive ? "نشط" : "معطل"}</Badge> },
    {
      accessorKey: "taskTimerEnabled",
      header: "مؤقت المهام",
      cell: ({ row }) =>
        row.original.role === "employee" || row.original.role === "department_supervisor" ? (
          <Badge variant={row.original.taskTimerEnabled && settings.taskTimerEnabled ? "green" : row.original.taskTimerEnabled ? "amber" : "neutral"} dot>
            {row.original.taskTimerEnabled
              ? settings.taskTimerEnabled
                ? "مفعّل"
                : "بانتظار التفعيل العام"
              : "متوقف"}
          </Badge>
        ) : <span className="text-slate-300">—</span>,
    },
    { accessorKey: "lastLoginAt", header: "آخر تسجيل", cell: ({ row }) => row.original.lastLoginAt ? formatArabicDate(row.original.lastLoginAt, "d MMM yyyy، HH:mm") : "لم يسجل" },
    { accessorKey: "createdAt", header: "تاريخ الإضافة", cell: ({ row }) => formatArabicDate(row.original.createdAt, "d MMM yyyy") },
    {
      id: "actions",
      header: "الإجراءات",
      enableSorting: false,
      cell: ({ row }) => (
        <Button
          className="min-w-28"
          size="sm"
          variant="outline"
          leadingIcon={<EllipsisVertical className="h-4 w-4" />}
          onClick={() => setActionsUser(row.original)}
        >
          الإجراءات
        </Button>
      ),
    },
  ];
  return (
    <div>
      <PageHeader eyebrow={currentUser?.role === "super_admin" ? "مدير المنصة" : "مسؤول المستخدمين"} title="إدارة المستخدمين" description="إضافة الحسابات وتغيير الأدوار المسموحة والأقسام وتعطيلها دون فقد البيانات التاريخية." icon={Users} actions={<Button leadingIcon={<Plus className="h-4 w-4" />} onClick={() => setFormUser("new")}>إضافة مستخدم</Button>} />
      {currentUser?.role === "super_admin" ? <Card className={`mb-5 ${settings.taskTimerEnabled ? "border-emerald-200 bg-emerald-50/40" : "border-slate-200"}`}>
        <CardContent className="flex flex-col justify-between gap-4 p-5 sm:flex-row sm:items-center">
          <div className="flex items-start gap-3">
            <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-xl ${settings.taskTimerEnabled ? "bg-emerald-100 text-[#2E8B57]" : "bg-slate-100 text-slate-500"}`}>
              {settings.taskTimerEnabled ? <Timer className="h-5 w-5" /> : <TimerOff className="h-5 w-5" />}
            </span>
            <div>
              <p className="text-sm font-black text-[#123F5D]">المفتاح الرئيسي لمؤقت المهام</p>
              <p className="mt-1 text-xs leading-5 text-slate-500">{settings.taskTimerEnabled ? "المؤقت متاح الآن للموظفين والمشرفين المفعّلين أدناه فقط." : "المؤقت مخفي عن جميع المنفذين حاليًا. يمكنك تجهيزه لكل مستخدم قبل تشغيله."}</p>
            </div>
          </div>
          <Button
            variant={settings.taskTimerEnabled ? "danger" : "success"}
            leadingIcon={settings.taskTimerEnabled ? <TimerOff className="h-4 w-4" /> : <Timer className="h-4 w-4" />}
            onClick={() => settings.taskTimerEnabled
              ? setConfirmGlobalTimerOff(true)
              : void setGlobalTimerEnabled(true)}
          >
            {settings.taskTimerEnabled ? "إيقاف المؤقت عامًّا" : "تفعيل المؤقت عامًّا"}
          </Button>
        </CardContent>
      </Card> : null}
      <div className="mb-5 grid gap-4 sm:grid-cols-3"><Card><CardContent className="flex items-center justify-between p-5"><div><p className="text-xs text-slate-400">الحسابات التي تديرها</p><p className="mt-2 text-2xl font-black text-[#123F5D]">{manageableUsers.length}</p></div><Users className="h-6 w-6 text-[#2F80ED]" /></CardContent></Card><Card><CardContent className="flex items-center justify-between p-5"><div><p className="text-xs text-slate-400">حسابات نشطة</p><p className="mt-2 text-2xl font-black text-[#2E8B57]">{manageableUsers.filter((user) => user.isActive).length}</p></div><CheckCircle2 className="h-6 w-6 text-[#2E8B57]" /></CardContent></Card><Card><CardContent className="flex items-center justify-between p-5"><div><p className="text-xs text-slate-400">حسابات معطلة</p><p className="mt-2 text-2xl font-black text-[#D64545]">{manageableUsers.filter((user) => !user.isActive).length}</p></div><CircleOff className="h-6 w-6 text-[#D64545]" /></CardContent></Card></div>
      <DataTable columns={columns} data={manageableUsers} pageSize={10} />
      <ConfirmDialog
        open={confirmGlobalTimerOff}
        onOpenChange={setConfirmGlobalTimerOff}
        title="إيقاف مؤقت المهام عامًّا"
        description="سيختفي المؤقت عن جميع الموظفين، وستُغلق جلسات الوقت التي تعمل الآن مع حفظ مدتها. يمكن إعادة التفعيل لاحقًا."
        confirmLabel="إيقاف المؤقت"
        confirmVariant="danger"
        onConfirm={async () => {
          await setGlobalTimerEnabled(false);
          setConfirmGlobalTimerOff(false);
        }}
      />
      {actionsUser ? (
        <Modal
          open
          onOpenChange={(open) => { if (!open) setActionsUser(null); }}
          title="إجراءات المستخدم"
          description={<>اختر الإجراء المطلوب لحساب <strong>{actionsUser.fullName}</strong>.</>}
          size="sm"
        >
          <div className="space-y-2">
            <UserActionOption
              icon={<Edit3 className="h-4.5 w-4.5" />}
              title="تعديل بيانات المستخدم"
              description="تحديث الاسم والدور والقسم الأساسي والأقسام الإضافية."
              onClick={() => { const selected = actionsUser; setActionsUser(null); setFormUser(selected); }}
            />
            {dataMode === "supabase" ? (
              <UserActionOption
                icon={<MailCheck className="h-4.5 w-4.5" />}
                title="إرسال رابط كلمة المرور"
                description={actionsUser.isActive ? "إرسال رابط آمن إلى البريد المسجل." : "فعّل الحساب أولًا لإرسال الرابط."}
                disabled={!actionsUser.isActive}
                onClick={() => { const selected = actionsUser; setActionsUser(null); setRecoveryUser(selected); }}
              />
            ) : null}
            {actionsUser.role === "employee" || actionsUser.role === "department_supervisor" ? (
              <UserActionOption
                icon={actionsUser.taskTimerEnabled ? <TimerOff className="h-4.5 w-4.5" /> : <Timer className="h-4.5 w-4.5" />}
                title={actionsUser.taskTimerEnabled ? "إيقاف مؤقت المهام" : "تفعيل مؤقت المهام"}
                description={actionsUser.taskTimerEnabled
                  ? "إيقاف المؤقت لهذا المستخدم وإغلاق أي جلسة وقت مفتوحة."
                  : settings.taskTimerEnabled
                    ? "السماح للمستخدم بتوقيت مهامه المسندة شخصيًا."
                    : "سيصبح متاحًا بعد تشغيل المفتاح الرئيسي من إعدادات النظام."}
                tone={actionsUser.taskTimerEnabled ? "red" : "green"}
                disabled={!actionsUser.isActive}
                onClick={async () => {
                  const selected = actionsUser;
                  setActionsUser(null);
                  try {
                    await updateUser(selected.id, { taskTimerEnabled: !selected.taskTimerEnabled });
                    toast.success(selected.taskTimerEnabled ? "تم إيقاف المؤقت للمستخدم" : "تم تفعيل المؤقت للمستخدم");
                  } catch (error) {
                    toast.error(error instanceof Error ? error.message : "تعذر تحديث المؤقت");
                  }
                }}
              />
            ) : null}
            {dataMode === "supabase" ? (
              <UserActionOption
                icon={<LockKeyhole className="h-4.5 w-4.5" />}
                title="تعيين كلمة مرور مؤقتة"
                description={!actionsUser.isActive ? "فعّل الحساب أولًا لتعيين كلمة مؤقتة." : actionsUser.id === currentUser?.id ? "غيّر كلمة مرورك من صفحة الملف الشخصي." : "دخول مباشر دون الاعتماد على رابط البريد."}
                tone="amber"
                disabled={!actionsUser.isActive || actionsUser.id === currentUser?.id}
                onClick={() => { const selected = actionsUser; setActionsUser(null); setTemporaryPasswordUser(selected); }}
              />
            ) : null}
            <div className="my-3 h-px bg-slate-100" />
            <UserActionOption
              icon={actionsUser.isActive ? <CircleOff className="h-4.5 w-4.5" /> : <CheckCircle2 className="h-4.5 w-4.5" />}
              title={actionsUser.isActive ? "تعطيل الحساب" : "إعادة تفعيل الحساب"}
              description={actionsUser.id === currentUser?.id ? "لا يمكنك تعطيل حسابك الحالي." : actionsUser.isActive ? "يُمنع الدخول مع بقاء البيانات التاريخية." : "السماح للمستخدم بتسجيل الدخول مجددًا."}
              tone={actionsUser.isActive ? "red" : "green"}
              disabled={actionsUser.id === currentUser?.id}
              onClick={() => { const selected = actionsUser; setActionsUser(null); setToggleUser(selected); }}
            />
          </div>
        </Modal>
      ) : null}
      {formUser ? <UserFormDialog key={formUser === "new" ? "new" : formUser.id} open onOpenChange={(open) => { if (!open) setFormUser(null); }} existing={formUser === "new" ? undefined : formUser} /> : null}
      {temporaryPasswordUser ? (
        <TemporaryPasswordDialog
          key={temporaryPasswordUser.id}
          user={temporaryPasswordUser}
          open
          onOpenChange={(open) => {
            if (!open) setTemporaryPasswordUser(null);
          }}
        />
      ) : null}
      <ConfirmDialog open={Boolean(recoveryUser)} onOpenChange={(open) => { if (!open) setRecoveryUser(null); }} title="إرسال رابط تعيين كلمة المرور" description={<>سيصل إلى بريد <strong>{recoveryUser?.fullName ?? "المستخدم"}</strong> رابط آمن جديد يُستخدم مرة واحدة لإنشاء كلمة المرور.</>} confirmLabel="إرسال الرابط" confirmVariant="primary" icon={<MailCheck className="size-5" />} onConfirm={async () => { if (!recoveryUser) return; try { await sendPasswordRecovery(recoveryUser); toast.success("تم إرسال رابط تعيين كلمة المرور"); } catch (error) { toast.error(error instanceof Error ? error.message : "تعذر إرسال الرابط"); } }} />
      <ConfirmDialog open={Boolean(toggleUser)} onOpenChange={(open) => { if (!open) setToggleUser(null); }} title={toggleUser?.isActive ? "تعطيل المستخدم" : "إعادة تفعيل المستخدم"} description={toggleUser?.isActive ? `سيُمنع ${toggleUser.fullName} من الدخول، مع الاحتفاظ بمهامه وأهدافه السابقة.` : `سيتمكن ${toggleUser?.fullName ?? "المستخدم"} من تسجيل الدخول مجددًا.`} confirmLabel={toggleUser?.isActive ? "تعطيل" : "إعادة التفعيل"} confirmVariant={toggleUser?.isActive ? "danger" : "success"} onConfirm={async () => { if (!toggleUser) return; await setUserActive(toggleUser.id, !toggleUser.isActive); toast.success(toggleUser.isActive ? "تم تعطيل المستخدم" : "تمت إعادة تفعيل المستخدم"); setToggleUser(null); }} />
    </div>
  );
}

const departmentSchema = z.object({
  name: z.string().trim().min(2, "اسم القسم قصير"),
  description: z.string().trim().optional(),
  supervisionMode: z.enum(["single", "multiple"]),
});
type DepartmentFormValues = z.infer<typeof departmentSchema>;

function DepartmentDialog({ open, onOpenChange, existing }: { open: boolean; onOpenChange: (open: boolean) => void; existing?: Department }) {
  const { createDepartment, updateDepartment } = useData();
  const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm<DepartmentFormValues>({ resolver: zodResolver(departmentSchema), defaultValues: { name: existing?.name ?? "", description: existing?.description ?? "", supervisionMode: existing?.supervisionMode ?? "single" } });
  async function submit(values: DepartmentFormValues) { try { if (existing) await updateDepartment(existing.id, values); else await createDepartment(values); toast.success(existing ? "تم تحديث القسم" : "تمت إضافة القسم"); onOpenChange(false); } catch (error) { toast.error(error instanceof Error ? error.message : "تعذر الحفظ"); } }
  return <Modal open={open} onOpenChange={onOpenChange} title={existing ? "تعديل القسم" : "إضافة قسم"}><form onSubmit={handleSubmit(submit)} className="space-y-4"><FormField label="اسم القسم" required error={errors.name?.message}><Input {...register("name")} invalid={Boolean(errors.name)} /></FormField><FormField label="وصف مختصر" error={errors.description?.message}><Input {...register("description")} invalid={Boolean(errors.description)} /></FormField><FormField label="نظام الإشراف" required error={errors.supervisionMode?.message} hint="عند وجود مشرف واحد يختاره النظام تلقائيًا. وعند السماح بعدة مشرفين يظهر الاختيار فقط إذا وُجد أكثر من مشرف فعال."><Select {...register("supervisionMode")} invalid={Boolean(errors.supervisionMode)}><option value="single">مشرف واحد للقسم</option><option value="multiple">السماح بأكثر من مشرف</option></Select></FormField><div className="flex justify-end gap-2"><Button variant="outline" onClick={() => onOpenChange(false)}>إلغاء</Button><Button type="submit" loading={isSubmitting}>حفظ</Button></div></form></Modal>;
}

export function DepartmentsAdminPage() {
  const { allDepartments, allUsers, allGoals, allTasks, setDepartmentActive, reorderDepartments } = useData();
  const [formDepartment, setFormDepartment] = useState<Department | "new" | null>(null);
  const [toggleDepartment, setToggleDepartment] = useState<Department | null>(null);
  const ordered = [...allDepartments].sort((a, b) => a.displayOrder - b.displayOrder);
  async function move(id: string, direction: -1 | 1) { const index = ordered.findIndex((item) => item.id === id); const next = index + direction; if (next < 0 || next >= ordered.length) return; const copy = [...ordered]; [copy[index], copy[next]] = [copy[next], copy[index]]; try { await reorderDepartments(copy.map((item) => item.id)); toast.success("تم تحديث ترتيب الأقسام"); } catch (error) { toast.error(error instanceof Error ? error.message : "تعذر تحديث الترتيب"); } }
  return (
    <div>
      <PageHeader eyebrow="إدارة النظام" title="الأقسام والهيكل التنظيمي" description="تغيير الترتيب والحالة دون حذف الأهداف أو المهام السابقة للقسم." icon={Building2} actions={<Button leadingIcon={<Plus className="h-4 w-4" />} onClick={() => setFormDepartment("new")}>إضافة قسم</Button>} />
      <div className="grid gap-4 lg:grid-cols-2 xl:grid-cols-3">
        {ordered.map((department, index) => {
          const activeSupervisors = allUsers.filter(
            (user) =>
              user.isActive &&
              user.role === "department_supervisor" &&
              user.departmentIds.includes(department.id),
          );
          const configurationNeedsAttention =
            activeSupervisors.length === 0 ||
            (department.supervisionMode === "single" && activeSupervisors.length > 1);
          return (
            <Card key={department.id} className={!department.isActive ? "opacity-65" : ""}>
              <CardContent className="p-5">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <span className="grid h-11 w-11 place-items-center rounded-xl text-white" style={{ backgroundColor: department.color ?? "#123F5D" }}><Building2 className="h-5 w-5" /></span>
                    <div>
                      <h2 className="text-sm font-black text-[#123F5D]">{department.name}</h2>
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        <Badge variant={department.isActive ? "green" : "red"} dot>{department.isActive ? "فعال" : "معطل"}</Badge>
                        <Badge variant={department.supervisionMode === "multiple" ? "blue" : "outline"}>{department.supervisionMode === "multiple" ? "عدة مشرفين" : "مشرف واحد"}</Badge>
                      </div>
                    </div>
                  </div>
                  <div className="flex gap-1">
                    <button aria-label="رفع الترتيب" className="focus-ring rounded-lg p-2 text-slate-400 hover:bg-slate-100 disabled:opacity-30" disabled={index === 0} onClick={() => move(department.id, -1)} type="button"><ArrowUp className="h-4 w-4" /></button>
                    <button aria-label="خفض الترتيب" className="focus-ring rounded-lg p-2 text-slate-400 hover:bg-slate-100 disabled:opacity-30" disabled={index === ordered.length - 1} onClick={() => move(department.id, 1)} type="button"><ArrowDown className="h-4 w-4" /></button>
                  </div>
                </div>
                <p className="mt-4 min-h-10 text-xs leading-5 text-slate-400">{department.description || "قسم تشغيلي ضمن الهيكل التنظيمي."}</p>
                <div className={`mt-3 rounded-xl border px-3 py-2.5 text-xs ${configurationNeedsAttention ? "border-amber-200 bg-amber-50 text-amber-700" : "border-emerald-100 bg-emerald-50 text-emerald-700"}`}>
                  <span className="font-black">المشرفون الفعّالون: {activeSupervisors.length}</span>
                  {activeSupervisors.length === 0 ? <span className="mr-2">— لا يمكن استقبال مهام جديدة حتى إضافة مشرف.</span> : department.supervisionMode === "single" && activeSupervisors.length > 1 ? <span className="mr-2">— غيّر النمط إلى عدة مشرفين أو راجع حساباتهم.</span> : null}
                </div>
                <div className="mt-4 grid grid-cols-3 gap-2 border-y border-slate-100 py-4 text-center">
                  <div><p className="text-lg font-black text-[#123F5D]">{allUsers.filter((user) => user.departmentId === department.id).length}</p><p className="text-[9px] text-slate-400">مستخدمون</p></div>
                  <div><p className="text-lg font-black text-[#123F5D]">{allGoals.filter((goal) => goal.departmentId === department.id).length}</p><p className="text-[9px] text-slate-400">أهداف</p></div>
                  <div><p className="text-lg font-black text-[#123F5D]">{allTasks.filter((task) => task.departmentId === department.id).length}</p><p className="text-[9px] text-slate-400">مهام</p></div>
                </div>
                <div className="mt-4 flex gap-2">
                  <Button className="flex-1" size="sm" variant="outline" leadingIcon={<Edit3 className="h-3.5 w-3.5" />} onClick={() => setFormDepartment(department)}>تعديل</Button>
                  <Button className="flex-1" size="sm" variant={department.isActive ? "danger" : "success"} onClick={() => setToggleDepartment(department)}>{department.isActive ? "تعطيل" : "تفعيل"}</Button>
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>
      {formDepartment ? <DepartmentDialog key={formDepartment === "new" ? "new" : formDepartment.id} open onOpenChange={(open) => { if (!open) setFormDepartment(null); }} existing={formDepartment === "new" ? undefined : formDepartment} /> : null}
      <ConfirmDialog open={Boolean(toggleDepartment)} onOpenChange={(open) => { if (!open) setToggleDepartment(null); }} title={toggleDepartment?.isActive ? "تعطيل القسم" : "إعادة تفعيل القسم"} description={toggleDepartment?.isActive ? `سيختفي قسم ${toggleDepartment.name} من الاختيارات الجديدة، وتبقى كل بياناته السابقة محفوظة.` : `سيعود قسم ${toggleDepartment?.name ?? ""} إلى الاختيارات النشطة.`} confirmLabel={toggleDepartment?.isActive ? "تعطيل" : "تفعيل"} confirmVariant={toggleDepartment?.isActive ? "danger" : "success"} onConfirm={async () => { if (!toggleDepartment) return; await setDepartmentActive(toggleDepartment.id, !toggleDepartment.isActive); toast.success("تم تحديث حالة القسم"); setToggleDepartment(null); }} />
    </div>
  );
}

const settingsSchema = z.object({
  systemName: z.string().min(2, "أدخل اسم النظام"),
  companyName: z.string().min(2, "أدخل اسم الشركة"),
  timezone: z.string().min(1),
  dateFormat: z.string().min(1),
  goalLimitPerPeriod: z.number().min(1).max(100),
  archiveAfterDays: z.number().min(1).max(3650),
  supervisorAssigneeVisibility: z.enum(["department_only", "all_active_users"]),
  taskTimerEnabled: z.boolean(),
  crossDepartmentRoutingMode: z.enum(["management_approval", "direct"]),
  goalApprovalEnabled: z.boolean(),
  goalApproverMode: z.enum(["management", "specific_users", "management_and_specific"]),
  goalApproverIds: z.array(z.string()),
}).superRefine((values, context) => {
  if (
    values.goalApprovalEnabled &&
    values.goalApproverMode !== "management" &&
    values.goalApproverIds.length === 0
  ) {
    context.addIssue({ code: "custom", path: ["goalApproverIds"], message: "اختر شخصًا واحدًا على الأقل للاعتماد" });
  }
});
type SettingsFormValues = z.infer<typeof settingsSchema>;

export function SettingsAdminPage({ limitsOnly = false }: { limitsOnly?: boolean }) {
  const { settings, updateSettings, allDepartments, allUsers, setDepartmentActive, dataMode } = useData();
  const { register, handleSubmit, watch, setValue, formState: { errors, isSubmitting } } = useForm<SettingsFormValues>({ resolver: zodResolver(settingsSchema), defaultValues: { systemName: settings.systemName, companyName: settings.companyName, timezone: settings.timezone, dateFormat: settings.dateFormat, goalLimitPerPeriod: settings.goalLimitPerPeriod, archiveAfterDays: settings.archive.archiveAfterDays, supervisorAssigneeVisibility: settings.supervisorAssigneeVisibility, taskTimerEnabled: settings.taskTimerEnabled, crossDepartmentRoutingMode: settings.crossDepartmentRoutingMode, goalApprovalEnabled: settings.goalApprovalEnabled, goalApproverMode: settings.goalApproverMode, goalApproverIds: settings.goalApproverIds } });
  const approvalEnabled = watch("goalApprovalEnabled");
  const approverMode = watch("goalApproverMode");
  const selectedApproverIds = watch("goalApproverIds") ?? [];
  const approverCandidates = allUsers.filter(
    (user) =>
      user.isActive &&
      ["management", "department_supervisor"].includes(user.role),
  );
  async function submit(values: SettingsFormValues) {
    try {
      if (limitsOnly) {
        await updateSettings({ goalLimitPerPeriod: Number(values.goalLimitPerPeriod) });
        toast.success(dataMode === "supabase" ? "تم حفظ حد الأهداف" : "تم حفظ حد الأهداف محليًا");
        return;
      }
      await updateSettings({ systemName: values.systemName, companyName: values.companyName, timezone: values.timezone, dateFormat: values.dateFormat, goalLimitPerPeriod: Number(values.goalLimitPerPeriod), supervisorAssigneeVisibility: values.supervisorAssigneeVisibility, taskTimerEnabled: values.taskTimerEnabled, crossDepartmentRoutingMode: values.crossDepartmentRoutingMode, goalApprovalEnabled: values.goalApprovalEnabled, goalApproverMode: values.goalApproverMode, goalApproverIds: values.goalApproverIds, archive: { archiveAfterDays: Number(values.archiveAfterDays) } });
      toast.success(dataMode === "supabase" ? "تم حفظ إعدادات النظام" : "تم حفظ إعدادات النظام محليًا");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر حفظ الإعدادات");
    }
  }
  return (
    <div>
      <PageHeader eyebrow={limitsOnly ? "إدارة النظام" : "مدير المنصة"} title={limitsOnly ? "إعدادات الحد الأعلى للأهداف" : "إعدادات النظام"} description={limitsOnly ? "تحكم في عدد الأهداف المسموح به لكل قسم داخل كل فترة ومستوى." : "هوية النظام والمنطقة الزمنية وسياسة الأرشفة ونطاق إسناد المهام."} icon={limitsOnly ? SlidersHorizontal : Settings} />
      <form onSubmit={handleSubmit(submit)} className="grid gap-5 xl:grid-cols-[1fr_360px]">
        <Card>
          <CardHeader><CardTitle>{limitsOnly ? "حدود إنشاء الأهداف" : "الإعدادات العامة"}</CardTitle></CardHeader>
          <CardContent className="grid gap-5 sm:grid-cols-2">
            {!limitsOnly ? <><FormField label="اسم النظام" required error={errors.systemName?.message}><Input {...register("systemName")} invalid={Boolean(errors.systemName)} /></FormField><FormField label="اسم الشركة" required error={errors.companyName?.message}><Input {...register("companyName")} invalid={Boolean(errors.companyName)} /></FormField><FormField label="المنطقة الزمنية" required error={errors.timezone?.message}><Select {...register("timezone")}><option value="Asia/Riyadh">Asia/Riyadh</option><option value="Asia/Dubai">Asia/Dubai</option><option value="UTC">UTC</option></Select></FormField><FormField label="اللغة الافتراضية"><Input value="العربية" disabled /></FormField><FormField label="بداية الأسبوع"><Input value="السبت" disabled /></FormField><FormField label="تنسيق التاريخ" error={errors.dateFormat?.message}><Select {...register("dateFormat")}><option value="dd/MM/yyyy">dd/MM/yyyy</option><option value="yyyy-MM-dd">yyyy-MM-dd</option><option value="d MMMM yyyy">d MMMM yyyy</option></Select></FormField></> : null}
            {!limitsOnly ? <FormField className="sm:col-span-2" label="المستخدمون المتاحون لمشرف القسم عند إسناد مهمة" required error={errors.supervisorAssigneeVisibility?.message} hint="يطبق على مشرفي الأقسام فقط؛ مدير المنصة لا يدخل مساحة العمل إلا عبر جلسة دعم مسجلة."><Select {...register("supervisorAssigneeVisibility")} invalid={Boolean(errors.supervisorAssigneeVisibility)}><option value="department_only">موظفو ومشرفو قسم المهمة فقط</option><option value="all_active_users">جميع الموظفين والمشرفين النشطين</option></Select></FormField> : null}
            {!limitsOnly ? <Checkbox {...register("taskTimerEnabled")} className="sm:col-span-2 border border-blue-100 bg-blue-50/50 p-4" label="تفعيل مؤقت المهام في النظام" description="مفتاح رئيسي. عند إيقافه لا يظهر المؤقت للموظفين، وتُغلق جلسات الوقت المفتوحة بأمان." /> : null}
            {!limitsOnly ? <FormField className="sm:col-span-2" label="المسار الافتراضي للمهام بين الأقسام" required error={errors.crossDepartmentRoutingMode?.message} hint="يطبق على المهام الجديدة فقط، ويمكن لمدير المنصة وضع استثناء مستقل لكل مشرف من إدارة المستخدمين."><Select {...register("crossDepartmentRoutingMode")}><option value="management_approval">تمر على الإدارة قبل وصولها للقسم</option><option value="direct">تصل مباشرة إلى مشرف القسم المنفذ</option></Select></FormField> : null}
            {!limitsOnly ? <div className="sm:col-span-2 rounded-2xl border border-amber-100 bg-amber-50/35 p-5"><Checkbox {...register("goalApprovalEnabled")} label="اشتراط اعتماد الأهداف قبل بدء العمل" description="عند التفعيل تُحفظ أهداف المشرفين كمسودة ولا تدخل المؤشرات أو تقبل المهام حتى اعتمادها." />{approvalEnabled ? <div className="mt-5 grid gap-4"><FormField label="من يعتمد الأهداف؟" required error={errors.goalApproverMode?.message}><Select {...register("goalApproverMode")}><option value="management">جميع مستخدمي الإدارة العامة</option><option value="specific_users">أشخاص محددون فقط</option><option value="management_and_specific">الإدارة العامة وأشخاص محددون</option></Select></FormField>{approverMode !== "management" ? <FormField label="الأشخاص المفوضون" required error={errors.goalApproverIds?.message} hint="يحصل الشخص المحدد على صلاحية اعتماد الأهداف فقط، دون صلاحيات إدارة النظام."><div className="grid gap-2 sm:grid-cols-2">{approverCandidates.map((user) => { const checked = selectedApproverIds.includes(user.id); return <label key={user.id} className={`flex cursor-pointer items-center gap-3 rounded-xl border p-3 transition ${checked ? "border-blue-300 bg-blue-50" : "border-slate-200 bg-white"}`}><input type="checkbox" className="h-4 w-4 accent-[#2F80ED]" checked={checked} onChange={(event) => { const next = event.target.checked ? [...selectedApproverIds, user.id] : selectedApproverIds.filter((id) => id !== user.id); setValue("goalApproverIds", next, { shouldDirty: true, shouldValidate: true }); }} /><span className="min-w-0"><span className="block truncate text-xs font-black text-[#123F5D]">{user.fullName}</span><span className="mt-0.5 block truncate text-[9px] text-slate-400">{ROLE_LABELS[user.role]}{user.jobTitle ? ` • ${user.jobTitle}` : ""}</span></span></label>; })}</div></FormField> : null}<div className="rounded-xl bg-white p-3 text-[10px] leading-5 text-slate-500"><strong className="text-[#123F5D]">مدير المنصة:</strong> يستطيع التدخل فقط أثناء جلسة دعم مؤقتة ومسجلة، ولا يستقبل طلبات الاعتماد تلقائيًا.</div></div> : null}</div> : null}
            <FormField className={limitsOnly ? "sm:col-span-2" : ""} label="الحد الأعلى للأهداف لكل فترة ومستوى" required error={errors.goalLimitPerPeriod?.message} hint="يطبق مثلًا على أهداف القسم الأسبوعية داخل أسبوع محدد."><Input {...register("goalLimitPerPeriod", { valueAsNumber: true })} invalid={Boolean(errors.goalLimitPerPeriod)} min={1} max={100} type="number" /></FormField>
            {!limitsOnly ? <FormField label="الأرشفة التلقائية بعد (يوم)" error={errors.archiveAfterDays?.message}><Input {...register("archiveAfterDays", { valueAsNumber: true })} invalid={Boolean(errors.archiveAfterDays)} min={1} type="number" /></FormField> : null}
            <div className="sm:col-span-2 flex justify-end"><Button type="submit" loading={isSubmitting} leadingIcon={<Save className="h-4 w-4" />}>حفظ الإعدادات</Button></div>
          </CardContent>
        </Card>
        <div className="space-y-5">
          <Card className="border-blue-200 bg-blue-50/35"><CardContent className="p-5"><Info className="h-5 w-5 text-[#2F80ED]" /><h3 className="mt-3 text-sm font-black text-[#123F5D]">القيمة الحالية: {settings.goalLimitPerPeriod}</h3><p className="mt-2 text-xs leading-6 text-slate-500">عند بلوغ الحد، تمنع طبقة البيانات إنشاء هدف إضافي وتعرض رسالة عربية واضحة.</p></CardContent></Card>
          {!limitsOnly ? <Card><CardHeader><CardTitle>حالة الأقسام</CardTitle></CardHeader><CardContent className="space-y-2">{allDepartments.sort((a, b) => a.displayOrder - b.displayOrder).map((department) => <label key={department.id} className="flex items-center justify-between rounded-xl border border-slate-100 px-3 py-2.5"><span className="text-xs font-bold text-slate-600">{department.name}</span><input className="h-4 w-4 accent-[#2F80ED]" checked={department.isActive} onChange={async (event) => { try { await setDepartmentActive(department.id, event.target.checked); toast.success("تم تحديث حالة القسم"); } catch (error) { toast.error(error instanceof Error ? error.message : "تعذر تحديث القسم"); } }} type="checkbox" /></label>)}</CardContent></Card> : null}
        </div>
      </form>
      {!limitsOnly && <PlatformSeasonsSettings/>}
    </div>
  );
}

export function SetupAdminPage() {
  const { dataMode, connectionStatus, settings, resetDemoData } = useData();
  return (
    <div>
      <PageHeader
        eyebrow="مدير المنصة"
        title="إعداد وتشغيل النظام"
        description="ملخص واضح للوضع الحالي وأدوات إدارة النسخة التجريبية بأمان."
        icon={ServerCog}
      />
      <div className="grid gap-5 lg:grid-cols-3">
        <Card>
          <CardContent className="p-6">
            <Cloud className="h-6 w-6 text-[#2F80ED]" />
            <p className="mt-4 text-xs text-slate-400">وضع البيانات الحالي</p>
            <p className="mt-1 text-xl font-black text-[#123F5D]">
              {dataMode === "mock" ? "تجريبي محلي" : "Supabase"}
            </p>
            <Badge
              className="mt-3"
              variant={
                dataMode === "mock"
                  ? "amber"
                  : connectionStatus === "connected"
                    ? "green"
                    : "red"
              }
              dot
            >
              {dataMode === "mock"
                ? "لا يحتاج مفاتيح"
                : connectionStatus === "connected"
                  ? "متصل"
                  : "يحتاج فحصًا"}
            </Badge>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-6">
            <Database className="h-6 w-6 text-[#2E8B57]" />
            <p className="mt-4 text-xs text-slate-400">حالة الاتصال</p>
            <p className="mt-1 text-xl font-black text-[#123F5D]">
              {connectionStatus === "local"
                ? "التخزين المحلي يعمل"
                : connectionStatus === "connected"
                  ? "متصل بقاعدة البيانات"
                  : connectionStatus === "not_configured"
                    ? "الإعداد غير مكتمل"
                    : "خطأ في الاتصال"}
            </p>
            <Link
              className="mt-4 inline-flex items-center gap-1 text-xs font-bold text-[#2F80ED]"
              href="/admin/database"
            >
              فحص التفاصيل <ExternalLink className="h-3.5 w-3.5" />
            </Link>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-6">
            <Gauge className="h-6 w-6 text-[#D99A1E]" />
            <p className="mt-4 text-xs text-slate-400">إصدار النموذج</p>
            <p className="mt-1 text-xl font-black text-[#123F5D]">{settings.version}</p>
            <p className="mt-3 text-xs text-slate-500">App Router • TypeScript • RTL</p>
          </CardContent>
        </Card>
      </div>

      <StagingDemoDataControls dataMode={dataMode} />

      <Card className="mt-5">
        <CardHeader><CardTitle>خطوات الانتقال إلى Supabase</CardTitle></CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-3">
          {[
            ["1", "تشغيل المخطط", "نفّذ ملفات migration بالترتيب من supabase/migrations."],
            ["2", "ضبط البيئة", "أضف URL والمفتاح العام، واحفظ المفتاح السري في الخادم فقط."],
            ["3", "تغيير الوضع", "اضبط NEXT_PUBLIC_DATA_MODE=supabase ثم أعد التشغيل."],
          ].map(([number, title, text]) => (
            <div key={number} className="rounded-xl border border-slate-100 p-4">
              <span className="grid h-8 w-8 place-items-center rounded-lg bg-[#EAF3FF] text-xs font-black text-[#2F80ED]">{number}</span>
              <h3 className="mt-3 text-sm font-black text-[#123F5D]">{title}</h3>
              <p className="mt-2 text-xs leading-5 text-slate-500">{text}</p>
            </div>
          ))}
        </CardContent>
      </Card>

      <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-red-100 bg-red-50 p-5">
        <div className="flex items-start gap-3">
          <LockKeyhole className="mt-0.5 h-5 w-5 text-[#D64545]" />
          <div>
            <p className="text-sm font-black text-[#9F3030]">لا تعرض أي مفاتيح سرية</p>
            <p className="mt-1 text-xs text-red-500">Supabase Service Role Key يبقى في الخادم فقط ولا يُضاف إلى NEXT_PUBLIC_*.</p>
          </div>
        </div>
        {dataMode === "mock" ? (
          <Button
            variant="danger"
            leadingIcon={<RefreshCcw className="h-4 w-4" />}
            onClick={async () => {
              await resetDemoData();
              toast.success("أعيدت البيانات التجريبية إلى حالتها الأصلية");
            }}
          >
            إعادة ضبط البيانات التجريبية
          </Button>
        ) : null}
      </div>
    </div>
  );
}

export function DatabaseStatusPage() {
  const { dataMode, connectionStatus } = useData();
  return <div><PageHeader eyebrow="مدير المنصة" title="حالة الاتصال بقاعدة البيانات" description="مؤشر تشغيلي لا يكشف عناوين أو مفاتيح الاتصال." icon={Database} /><Card><CardContent className="p-8"><div className="flex flex-col items-center text-center"><span className="grid h-20 w-20 place-items-center rounded-3xl bg-emerald-50 text-[#2E8B57]"><CheckCircle2 className="h-10 w-10" /></span><h2 className="mt-5 text-2xl font-black text-[#123F5D]">{dataMode === "mock" ? "الوضع التجريبي جاهز" : "اتصال Supabase"}</h2><p className="mt-2 max-w-xl text-sm leading-7 text-slate-500">{dataMode === "mock" ? "البيانات تحفظ في localStorage على هذا الجهاز. لا توجد حاجة لاتصال خارجي لتجربة النظام." : connectionStatus === "connected" ? "تم الاتصال بنجاح." : "تحقق من متغيرات البيئة وسياسات RLS."}</p><div className="mt-7 grid w-full max-w-2xl gap-3 sm:grid-cols-3">{[["وضع البيانات", dataMode], ["حالة الاتصال", connectionStatus], ["السياسات", dataMode === "mock" ? "محاكاة محلية" : "RLS فعّال"]].map(([label, value]) => <div key={label} className="rounded-xl border border-slate-100 p-4"><p className="text-[10px] text-slate-400">{label}</p><p className="mt-1 text-xs font-black text-[#123F5D]">{value}</p></div>)}</div></div></CardContent></Card></div>;
}

export function IntegrationsAdminPage() {
  return <div><PageHeader eyebrow="مدير المنصة" title="التكاملات المستقبلية" description="أماكن آمنة ومخططة للتكامل دون إرسال فعلي في النموذج الحالي." icon={Cable} /><Card><CardHeader className="flex-row items-center justify-between"><div><CardTitle>تكامل Slack — قريبًا</CardTitle><p className="mt-1 text-xs text-slate-500">إشعارات تلقائية لأحداث المهام الأساسية.</p></div><Badge variant="neutral" dot>غير مفعل</Badge></CardHeader><CardContent className="grid gap-6 lg:grid-cols-[1fr_320px]"><div><FormField label="Webhook URL" hint="لن تحفظ الواجهة أي سر حاليًا. في المنتج الفعلي يخزن في متغير بيئة خادمي."><Input disabled placeholder="https://hooks.slack.com/services/••••••" dir="ltr" startAdornment={<Webhook className="h-4 w-4" />} /></FormField><div className="mt-5 grid gap-3 sm:grid-cols-2">{["عند إسناد مهمة جديدة", "صباح يوم الاستحقاق", "عند إكمال المهمة", "عند تأخر المهمة"].map((label) => <Checkbox key={label} disabled checked label={label} description="سيصبح قابلًا للتخصيص بعد تفعيل التكامل." />)}</div><Button className="mt-6" variant="outline" disabled leadingIcon={<Link2 className="h-4 w-4" />}>اختبار الاتصال — غير متاح حاليًا</Button></div><div className="rounded-2xl bg-[#123F5D] p-6 text-white"><ShieldCheck className="h-7 w-7 text-[#70B0FF]" /><h3 className="mt-5 text-lg font-black">أمان التكامل</h3><p className="mt-3 text-xs leading-6 text-white/60">لن يظهر Webhook أو أي مفتاح سري في المتصفح أو مستودع الكود. تنفيذ الإرسال سيكون من الخادم بعد التحقق من الصلاحية.</p></div></CardContent></Card></div>;
}
