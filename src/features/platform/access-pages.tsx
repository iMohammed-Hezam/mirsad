"use client";

import {
  Activity,
  Building2,
  Clock3,
  DoorOpen,
  History,
  KeyRound,
  Pencil,
  ShieldCheck,
  UserCog,
  Users,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { useData } from "@/data/providers/data-provider";
import { PageHeader } from "@/components/page-header";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Checkbox,
  FormField,
  Input,
  Modal,
  Select,
  Textarea,
} from "@/components/ui";
import { formatArabicDate } from "@/lib/date-utils";
import {
  getUserOrganizationLabel,
  normalizeUserDepartmentIds,
} from "@/lib/user-departments";
import { ROLE_LABELS, type User } from "@/types";

const STAFF_ROLES = ["management", "department_supervisor", "employee"] as const;

export function PlatformAccessPage() {
  const {
    allUsers,
    allDepartments,
    dataMode,
    connectionStatus,
    activeSupportSession,
    supportAccessSessions,
    startSupportAccess,
    endSupportAccess,
  } = useData();
  const [supportDialogOpen, setSupportDialogOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [durationMinutes, setDurationMinutes] = useState(60);
  const [submitting, setSubmitting] = useState(false);

  async function start() {
    setSubmitting(true);
    try {
      await startSupportAccess(reason, durationMinutes);
      toast.success("تم تشغيل وضع الدعم وتسجيل سبب الدخول");
      setReason("");
      setSupportDialogOpen(false);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر تشغيل وضع الدعم");
    } finally {
      setSubmitting(false);
    }
  }

  async function stop() {
    try {
      await endSupportAccess();
      toast.success("تم إنهاء وضع الدعم");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر إنهاء وضع الدعم");
    }
  }

  const roleCounts = Object.entries(ROLE_LABELS).map(([role, label]) => ({
    role,
    label,
    count: allUsers.filter((user) => user.role === role).length,
  }));
  const platformMetrics: Array<[string, string | number, LucideIcon, string]> = [
    ["إجمالي الحسابات", allUsers.length, Users, "text-[#2F80ED]"],
    ["الحسابات النشطة", allUsers.filter((user) => user.isActive).length, Activity, "text-[#2E8B57]"],
    ["الأقسام النشطة", allDepartments.filter((department) => department.isActive).length, Building2, "text-violet-600"],
    ["بيئة البيانات", dataMode === "mock" ? "محلية" : connectionStatus === "connected" ? "متصلة" : "تحتاج فحصًا", ShieldCheck, "text-[#D99A1E]"],
  ];

  return (
    <div>
      <PageHeader
        eyebrow="إدارة المنصة"
        title="مركز تحكم مدير المنصة"
        description="إدارة الحسابات والإعدادات العامة من خارج مساحة العمل، مع دخول دعم مؤقت ومراقب عند الحاجة."
        icon={ShieldCheck}
        actions={activeSupportSession ? (
          <Button variant="danger" leadingIcon={<DoorOpen className="h-4 w-4" />} onClick={() => void stop()}>
            إنهاء وضع الدعم
          </Button>
        ) : (
          <Button leadingIcon={<KeyRound className="h-4 w-4" />} onClick={() => setSupportDialogOpen(true)}>
            تشغيل وضع الدعم
          </Button>
        )}
      />

      {activeSupportSession ? (
        <div className="mb-5 flex flex-col justify-between gap-3 rounded-2xl border border-amber-300 bg-amber-50 p-5 sm:flex-row sm:items-center">
          <div>
            <div className="flex items-center gap-2">
              <Badge variant="amber" dot>وضع الدعم نشط</Badge>
              <span className="text-xs font-bold text-amber-900">ينتهي {formatArabicDate(activeSupportSession.expiresAt, "d MMM، HH:mm")}</span>
            </div>
            <p className="mt-2 text-xs leading-6 text-amber-800">السبب المسجل: {activeSupportSession.reason}</p>
          </div>
          <Link className="inline-flex h-10 items-center justify-center rounded-xl bg-[#123F5D] px-4 text-sm font-bold text-white" href="/dashboard">
            دخول مساحة العمل
          </Link>
        </div>
      ) : (
        <div className="mb-5 rounded-2xl border border-emerald-200 bg-emerald-50 p-5">
          <p className="text-sm font-black text-emerald-900">مساحة العمل محمية</p>
          <p className="mt-1 text-xs leading-6 text-emerald-700">لا تظهر لك أهداف أو مهام الموظفين افتراضيًا. افتح وضع الدعم فقط لسبب تشغيلي واضح ولمدة محددة.</p>
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {platformMetrics.map(([label, value, Icon, color]) => (
          <Card key={String(label)}><CardContent className="flex items-center justify-between p-5"><div><p className="text-xs text-slate-400">{label as string}</p><p className="mt-2 text-2xl font-black text-[#123F5D]">{value as string | number}</p></div><Icon className={`h-6 w-6 ${color}`} /></CardContent></Card>
        ))}
      </div>

      <div className="mt-5 grid gap-5 xl:grid-cols-[1fr_360px]">
        <Card>
          <CardHeader><CardTitle>توزيع الحسابات حسب الدور</CardTitle></CardHeader>
          <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {roleCounts.map((item) => (
              <div key={item.role} className="rounded-xl border border-slate-100 bg-slate-50/70 p-4">
                <p className="text-xs font-bold text-slate-500">{item.label}</p>
                <p className="mt-2 text-2xl font-black text-[#123F5D]">{item.count}</p>
              </div>
            ))}
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>إدارة مختصرة</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            <PlatformLink href="/admin/users" icon={UserCog} title="إدارة المستخدمين" description="الحسابات والأدوار والدعوات" />
            <PlatformLink href="/hr" icon={Users} title="الموارد البشرية" description="البيانات الوظيفية وملخص الأداء" />
            <PlatformLink href="/admin/settings" icon={ShieldCheck} title="إعدادات النظام" description="سياسات النظام والإعدادات العامة" />
          </CardContent>
        </Card>
      </div>

      <Card className="mt-5">
        <CardHeader><CardTitle>سجل دخول الدعم</CardTitle></CardHeader>
        <CardContent>
          {supportAccessSessions.length ? (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[700px] text-right text-xs">
                <thead className="text-slate-400"><tr><th className="pb-3">السبب</th><th className="pb-3">بدأ</th><th className="pb-3">الانتهاء المخطط</th><th className="pb-3">الحالة</th></tr></thead>
                <tbody>{[...supportAccessSessions].reverse().map((session) => <tr key={session.id} className="border-t border-slate-100"><td className="max-w-md py-3 font-bold text-[#123F5D]">{session.reason}</td><td className="py-3">{formatArabicDate(session.startedAt, "d MMM، HH:mm")}</td><td className="py-3">{formatArabicDate(session.expiresAt, "d MMM، HH:mm")}</td><td className="py-3"><Badge variant={session.endedAt ? "neutral" : new Date(session.expiresAt) > new Date() ? "amber" : "red"}>{session.endedAt ? "منتهية يدويًا" : new Date(session.expiresAt) > new Date() ? "نشطة" : "انتهت تلقائيًا"}</Badge></td></tr>)}</tbody>
              </table>
            </div>
          ) : <div className="py-10 text-center text-sm text-slate-400"><History className="mx-auto mb-3 h-7 w-7" />لم تُفتح أي جلسة دعم بعد.</div>}
        </CardContent>
      </Card>

      <Modal open={supportDialogOpen} onOpenChange={setSupportDialogOpen} title="تشغيل وضع الدعم" description="سيُسجل السبب والوقت، وينتهي الوصول تلقائيًا عند نهاية المدة." size="sm" footer={<><Button variant="outline" onClick={() => setSupportDialogOpen(false)}>إلغاء</Button><Button loading={submitting} onClick={() => void start()}>تأكيد وتشغيل</Button></>}>
        <div className="space-y-4">
          <FormField label="سبب الدخول" required hint="مثال: متابعة بلاغ رقم 241 بخصوص تعذر حفظ مهمة."><Textarea value={reason} onChange={(event) => setReason(event.target.value)} maxLength={500} /></FormField>
          <FormField label="مدة الوصول" required><Select value={durationMinutes} onChange={(event) => setDurationMinutes(Number(event.target.value))}><option value={15}>15 دقيقة</option><option value={30}>30 دقيقة</option><option value={60}>60 دقيقة</option><option value={120}>120 دقيقة</option></Select></FormField>
        </div>
      </Modal>
    </div>
  );
}

function PlatformLink({ href, icon: Icon, title, description }: { href: string; icon: LucideIcon; title: string; description: string }) {
  return <Link href={href} className="flex items-center gap-3 rounded-xl border border-slate-100 p-3 transition hover:border-blue-200 hover:bg-blue-50/40"><span className="grid h-9 w-9 place-items-center rounded-lg bg-blue-50 text-[#2F80ED]"><Icon className="h-4 w-4" /></span><span><span className="block text-xs font-black text-[#123F5D]">{title}</span><span className="mt-0.5 block text-[10px] text-slate-400">{description}</span></span></Link>;
}

export function HrWorkspacePage() {
  const { allUsers, allDepartments, getAssigneePerformance, updateUser } = useData();
  const staff = allUsers.filter((user) => STAFF_ROLES.includes(user.role as (typeof STAFF_ROLES)[number]));
  const performance = getAssigneePerformance();
  const performanceByUser = new Map(performance.map((item) => [item.userId, item]));
  const [selected, setSelected] = useState<User | null>(null);

  const averageScore = performance.length
    ? Math.round(performance.reduce((sum, item) => sum + item.score, 0) / performance.length)
    : 0;

  return (
    <div>
      <PageHeader eyebrow="الموارد البشرية" title="بيانات الموظفين" description="إدارة البيانات الوظيفية وعرض مؤشرات أداء مجمعة دون الاطلاع على عناوين المهام أو ملاحظاتها." icon={Users} />
      <div className="mb-5 grid gap-4 sm:grid-cols-3">
        <Metric label="إجمالي الكادر" value={staff.length} icon={Users} />
        <Metric label="الحسابات النشطة" value={staff.filter((user) => user.isActive).length} icon={Activity} />
        <Metric label="متوسط تقييم الأداء" value={`${averageScore}%`} icon={Clock3} />
      </div>
      <Card>
        <CardHeader><CardTitle>السجل الوظيفي وملخص الأداء</CardTitle></CardHeader>
        <CardContent className="overflow-x-auto">
          <table className="w-full min-w-[980px] text-right text-xs">
            <thead className="text-slate-400"><tr><th className="pb-3">الموظف</th><th className="pb-3">الدور</th><th className="pb-3">المسمى</th><th className="pb-3">الجهة / الأقسام</th><th className="pb-3">الإنجاز</th><th className="pb-3">في الموعد</th><th className="pb-3">التقييم</th><th className="pb-3">الإجراء</th></tr></thead>
            <tbody>{staff.map((user) => {
              const item = performanceByUser.get(user.id);
              const departments = normalizeUserDepartmentIds(user.role, user.departmentId, user.departmentIds).map((id) => allDepartments.find((department) => department.id === id)?.name).filter(Boolean);
              return <tr key={user.id} className="border-t border-slate-100"><td className="py-3"><p className="font-black text-[#123F5D]">{user.fullName}</p><p className="mt-0.5 text-[9px] text-slate-400" dir="ltr">{user.email}</p></td><td className="py-3"><Badge variant="neutral">{ROLE_LABELS[user.role]}</Badge></td><td className="py-3">{user.jobTitle || "—"}</td><td className="max-w-56 py-3">{getUserOrganizationLabel(user.role, departments as string[])}</td><td className="py-3 font-bold text-[#123F5D]">{Math.round(item?.completionRate ?? 0)}%</td><td className="py-3">{Math.round(item?.onTimeRate ?? 0)}%</td><td className="py-3"><Badge variant={(item?.score ?? 0) >= 80 ? "green" : (item?.score ?? 0) >= 60 ? "amber" : "red"}>{Math.round(item?.score ?? 0)}%</Badge></td><td className="py-3"><Button size="sm" variant="outline" leadingIcon={<Pencil className="h-3.5 w-3.5" />} onClick={() => setSelected(user)}>البيانات الوظيفية</Button></td></tr>;
            })}</tbody>
          </table>
        </CardContent>
      </Card>
      {selected ? <HrEditDialog user={selected} departments={allDepartments} onClose={() => setSelected(null)} onSave={async (input) => { await updateUser(selected.id, input); setSelected(null); toast.success("تم تحديث البيانات الوظيفية"); }} /> : null}
    </div>
  );
}

function Metric({ label, value, icon: Icon }: { label: string; value: string | number; icon: LucideIcon }) {
  return <Card><CardContent className="flex items-center justify-between p-5"><div><p className="text-xs text-slate-400">{label}</p><p className="mt-2 text-2xl font-black text-[#123F5D]">{value}</p></div><Icon className="h-6 w-6 text-[#2F80ED]" /></CardContent></Card>;
}

function HrEditDialog({ user, departments, onClose, onSave }: { user: User; departments: ReturnType<typeof useData>["allDepartments"]; onClose: () => void; onSave: (input: { fullName: string; jobTitle: string; departmentId: string | null; departmentIds: string[] }) => Promise<void> }) {
  const [fullName, setFullName] = useState(user.fullName);
  const [jobTitle, setJobTitle] = useState(user.jobTitle ?? "");
  const [departmentId, setDepartmentId] = useState(user.departmentId ?? "");
  const [departmentIds, setDepartmentIds] = useState(user.departmentIds);
  const [saving, setSaving] = useState(false);
  const departmentScoped = user.role === "department_supervisor" || user.role === "employee";
  async function save() {
    setSaving(true);
    try {
      await onSave({ fullName: fullName.trim(), jobTitle: jobTitle.trim(), departmentId: departmentScoped ? departmentId || null : null, departmentIds: departmentScoped ? normalizeUserDepartmentIds(user.role, departmentId, departmentIds) : [] });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر تحديث البيانات");
    } finally {
      setSaving(false);
    }
  }
  return <Modal open onOpenChange={(open) => { if (!open) onClose(); }} title="تحديث البيانات الوظيفية" description="لا يمكن للموارد البشرية تغيير الدور أو حالة الحساب أو بيانات الدخول." size="md" footer={<><Button variant="outline" onClick={onClose}>إلغاء</Button><Button loading={saving} onClick={() => void save()}>حفظ البيانات</Button></>}><div className="grid gap-4 sm:grid-cols-2"><FormField label="الاسم الكامل" required><Input value={fullName} onChange={(event) => setFullName(event.target.value)} /></FormField><FormField label="المسمى الوظيفي"><Input value={jobTitle} onChange={(event) => setJobTitle(event.target.value)} /></FormField>{departmentScoped ? <><FormField className="sm:col-span-2" label="القسم الأساسي" required><Select value={departmentId} onChange={(event) => setDepartmentId(event.target.value)}><option value="">اختر القسم</option>{departments.filter((department) => department.isActive || user.departmentIds.includes(department.id)).map((department) => <option key={department.id} value={department.id}>{department.name}</option>)}</Select></FormField><div className="sm:col-span-2 grid gap-2 sm:grid-cols-2">{departments.filter((department) => department.isActive && department.id !== departmentId).map((department) => <Checkbox key={department.id} checked={departmentIds.includes(department.id)} onChange={(event) => setDepartmentIds((current) => event.target.checked ? [...new Set([...current, department.id])] : current.filter((id) => id !== department.id))} label={department.name} className="border border-slate-200 p-3" />)}</div></> : null}</div></Modal>;
}
