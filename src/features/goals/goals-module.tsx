"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import type { ColumnDef } from "@tanstack/react-table";
import {
  Archive,
  ArrowRight,
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Edit3,
  Eye,
  Filter,
  Goal as GoalIcon,
  Layers3,
  Link2,
  ListChecks,
  Plus,
  Save,
  Send,
  ShieldCheck,
  Target,
  Trash2,
  UserRound,
} from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { applyGoalTaskMetrics } from "@/data/goals";
import { useData } from "@/data/providers/data-provider";
import { DataTable } from "@/components/data-table";
import { PageHeader } from "@/components/page-header";
import {
  Badge,
  Breadcrumb,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  FormField,
  Input,
  Progress,
  Select,
  StatusBadge,
  Textarea,
} from "@/components/ui";
import { ARABIC_MONTHS, formatAnnualWeekLabel, formatArabicDate } from "@/lib/date-utils";
import {
  getMonthWeekDateRange,
  getMonthWeekPeriod,
  getMonthWeeks,
} from "@/lib/calculations";
import {
  canApproveGoals,
  canDeletePendingGoal,
  canEditGoal,
  getSupervisorDepartmentIds,
  hasPermission,
} from "@/lib/permissions";
import { GoalApprovalBadge } from "@/features/goals/goal-approval";
import { PendingGoalDeletionDialog } from "@/features/goals/pending-goal-deletion-dialog";
import { useTargetedGoalDetail } from "@/features/goals/use-targeted-goal-detail";
import { useTargetedGoalListMetrics } from "@/features/goals/use-targeted-goal-list-metrics";
import { getPendingGoalDeletionRelationshipError } from "@/lib/goal-deletion";
import {
  GOAL_APPROVAL_EVENT_LABELS,
  GOAL_APPROVAL_STATUS_LABELS,
  GOAL_STATUS_LABELS,
  GOAL_TYPE_LABELS,
  TASK_APPROVAL_STATUS_LABELS,
  TASK_STATUS_LABELS,
  type Goal,
  type GoalApprovalStatus,
  type GoalStatus,
  type GoalType,
} from "@/types";

function typeVariant(type: GoalType) {
  return type === "annual" ? "navy" : type === "quarterly" ? "blue" : type === "monthly" ? "green" : "amber";
}

const goalSchema = z
  .object({
    title: z.string().trim().min(3, "اسم الهدف يجب ألا يقل عن 3 أحرف").max(160, "اسم الهدف طويل جدًا"),
    description: z.string().trim().min(10, "اكتب وصفًا مختصرًا من 10 أحرف على الأقل").max(500, "الوصف طويل جدًا"),
    type: z.enum(["annual", "quarterly", "monthly", "weekly"]),
    departmentId: z.string().min(1, "اختر القسم"),
    ownerId: z.string().min(1, "اختر المسؤول"),
    year: z.number().min(2020).max(2100),
    quarter: z.string().optional(),
    month: z.string().optional(),
    weekNumber: z.string().optional(),
    startDate: z.string().min(1, "حدد تاريخ البداية"),
    endDate: z.string().min(1, "حدد تاريخ النهاية"),
    parentGoalId: z.string().optional(),
    status: z.enum(["in_progress", "achieved", "not_achieved", "archived", "cancelled"]).optional(),
  })
  .refine((values) => values.endDate >= values.startDate, { message: "تاريخ النهاية يجب أن يكون بعد تاريخ البداية", path: ["endDate"] })
  .refine((values) => values.type !== "quarterly" || Boolean(values.quarter), { message: "اختر الربع السنوي", path: ["quarter"] })
  .refine((values) => !["monthly", "weekly"].includes(values.type) || Boolean(values.month), { message: "اختر الشهر", path: ["month"] })
  .refine((values) => values.type !== "weekly" || Boolean(values.weekNumber), { message: "اختر الأسبوع", path: ["weekNumber"] })
  .refine(
    (values) => {
      if (values.type !== "weekly" || !values.startDate || !values.endDate) return true;
      try {
        const period = getMonthWeekDateRange(
          Number(values.year),
          Number(values.month),
          Number(values.weekNumber),
        );
        return (
          period.year === Number(values.year) &&
          period.weekNumber === Number(values.weekNumber) &&
          period.startDate === values.startDate &&
          period.endDate === values.endDate
        );
      } catch {
        return false;
      }
    },
    { message: "الأسبوع السنوي لا يطابق السنة والشهر المحددين", path: ["weekNumber"] },
  );

type GoalFormValues = z.infer<typeof goalSchema>;

type GoalListFilters = {
  type: string;
  status: string;
  approval: string;
  department: string;
  owner: string;
  year: string;
  quarter: string;
  month: string;
  week: string;
  scope: string;
};

function goalFiltersFromSearchParams(searchParams: Pick<URLSearchParams, "get">): GoalListFilters {
  return {
    type: searchParams.get("type") || "all",
    status: searchParams.get("status") || "all",
    approval: searchParams.get("approval") || "all",
    department: searchParams.get("department") || "all",
    owner: searchParams.get("owner") || "all",
    year: searchParams.get("year") || "all",
    quarter: searchParams.get("quarter") || "all",
    month: searchParams.get("month") || "all",
    week: searchParams.get("week") || "all",
    scope: searchParams.get("scope") || "all",
  };
}

export function GoalsPage() {
  const {
    currentUser,
    goals,
    allGoals,
    allTasks,
    departments,
    users,
    archiveGoal,
  } = useData();
  const searchParams = useSearchParams();
  const [filters, setFilters] = useState<GoalListFilters>(() => goalFiltersFromSearchParams(searchParams));
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const canCreate = hasPermission(currentUser, "goals:create");
  const supervisorDepartmentIds = useMemo(
    () => getSupervisorDepartmentIds(currentUser),
    [currentUser],
  );
  const supervisorDepartmentLocked =
    currentUser?.role === "department_supervisor" &&
    supervisorDepartmentIds.length === 1;
  const selectableDepartments = useMemo(
    () =>
      currentUser?.role === "department_supervisor"
        ? departments.filter((department) =>
            supervisorDepartmentIds.includes(department.id),
          )
        : departments,
    [currentUser?.role, departments, supervisorDepartmentIds],
  );
  const effectiveDepartmentFilter = currentUser?.role === "department_supervisor"
    ? supervisorDepartmentLocked
      ? supervisorDepartmentIds[0]
      : filters.department === "all" || supervisorDepartmentIds.includes(filters.department)
        ? filters.department
        : "all"
    : filters.department;
  const visible = useMemo(
    () =>
      goals.filter((goal) => {
        if (goal.deletedAt || goal.archivedAt) return false;
        if (filters.scope === "active" && goal.status === "cancelled") return false;
        if (filters.type !== "all" && goal.type !== filters.type) return false;
        if (filters.status !== "all" && goal.status !== filters.status) return false;
        if (filters.approval !== "all" && goal.approvalStatus !== filters.approval) return false;
        if (effectiveDepartmentFilter !== "all" && goal.departmentId !== effectiveDepartmentFilter) return false;
        if (filters.owner !== "all" && goal.ownerId !== filters.owner) return false;
        if (filters.year !== "all" && goal.year !== Number(filters.year)) return false;
        if (filters.quarter !== "all" && goal.quarter !== Number(filters.quarter)) return false;
        if (filters.month !== "all" && goal.month !== Number(filters.month)) return false;
        if (filters.week !== "all" && goal.weekNumber !== Number(filters.week)) return false;
        return true;
      }),
    [effectiveDepartmentFilter, filters, goals],
  );
  const visibleGoalIds = useMemo(() => visible.map((goal) => goal.id), [visible]);
  const goalListMetrics = useTargetedGoalListMetrics(visibleGoalIds);
  const visibleWithTargetedMetrics = useMemo(
    () => visible.map((goal) => {
      const metrics = goalListMetrics.data[goal.id];
      return metrics ? applyGoalTaskMetrics(goal, metrics) : goal;
    }),
    [goalListMetrics.data, visible],
  );
  const years = Array.from(new Set(goals.map((goal) => goal.year))).sort((a, b) => b - a);
  const allowedMonths = filters.quarter === "all"
    ? ARABIC_MONTHS.map((label, index) => ({ label, value: String(index + 1) }))
    : ARABIC_MONTHS
      .slice((Number(filters.quarter) - 1) * 3, Number(filters.quarter) * 3)
      .map((label, index) => ({ label, value: String((Number(filters.quarter) - 1) * 3 + index + 1) }));
  const monthWeeks = filters.year !== "all" && filters.month !== "all"
    ? getMonthWeeks(Number(filters.year), Number(filters.month))
    : [];
  const targetToDelete = goals.find((goal) => goal.id === deleteId);

  const columns: ColumnDef<Goal, unknown>[] = [
    {
      accessorKey: "title",
      header: "الهدف",
      cell: ({ row }) => (
        <div className="max-w-72">
          <Link className="font-black text-[#123F5D] hover:text-[#2F80ED]" href={`/goals/${row.original.id}`}>{row.original.title}</Link>
          <p className="mt-1 line-clamp-1 text-[10px] text-slate-400">{row.original.description}</p>
        </div>
      ),
    },
    { accessorKey: "type", header: "المستوى", cell: ({ row }) => <Badge variant={typeVariant(row.original.type)}>{GOAL_TYPE_LABELS[row.original.type]}</Badge> },
    { accessorKey: "departmentId", header: "القسم", cell: ({ row }) => departments.find((item) => item.id === row.original.departmentId)?.name ?? "—" },
    { accessorKey: "ownerId", header: "المسؤول", cell: ({ row }) => users.find((item) => item.id === row.original.ownerId)?.fullName ?? "—" },
    { accessorKey: "endDate", header: "نهاية الفترة", cell: ({ row }) => formatArabicDate(row.original.endDate, "d MMM yyyy") },
    {
      accessorKey: "progress",
      header: "التقدم",
      cell: ({ row }) => {
        const targetedMetrics = goalListMetrics.data[row.original.id];
        if (!targetedMetrics) {
          return (
            <div className="w-40 text-[10px]">
              {goalListMetrics.status === "error" ? (
                <div className="flex flex-col items-start gap-1 text-red-600">
                  <span>تعذر تحميل التقدم</span>
                  <button className="font-black text-[#2F80ED]" onClick={goalListMetrics.reload} type="button">
                    إعادة المحاولة
                  </button>
                </div>
              ) : (
                <span className="text-slate-400">جارٍ تحميل التقدم...</span>
              )}
            </div>
          );
        }
        return (
          <div className="w-40">
            <Progress value={row.original.progress} showValue size="sm" color={row.original.progress === 100 ? "green" : "blue"} />
            <p className="mt-1 text-[9px] text-slate-400">{row.original.completedTaskCount} من {row.original.taskCount} مهام مكتملة</p>
          </div>
        );
      },
    },
    { accessorKey: "status", header: "الحالة", cell: ({ row }) => <StatusBadge status={GOAL_STATUS_LABELS[row.original.status]} /> },
    { accessorKey: "approvalStatus", header: "الاعتماد", cell: ({ row }) => <GoalApprovalBadge status={row.original.approvalStatus} /> },
    {
      id: "actions",
      header: "الإجراءات",
      enableSorting: false,
      cell: ({ row }) => {
        const editable = canEditGoal(currentUser, row.original);
        const deletable = canDeletePendingGoal(currentUser, row.original);
        const deletionBlockReason = deletable
          ? getPendingGoalDeletionRelationshipError(
              row.original.id,
              allGoals,
              allTasks,
            )
          : null;
        return (
          <div className="flex items-center gap-1">
            <Link aria-label="عرض الهدف" className="focus-ring rounded-lg p-2 text-slate-500 hover:bg-slate-100" href={`/goals/${row.original.id}`}><Eye className="h-4 w-4" /></Link>
            {editable ? (
              <>
                <Link aria-label="تعديل الهدف" className="focus-ring rounded-lg p-2 text-[#2F80ED] hover:bg-blue-50" href={`/goals/${row.original.id}/edit`}><Edit3 className="h-4 w-4" /></Link>
                <button aria-label="أرشفة الهدف" className="focus-ring rounded-lg p-2 text-[#D99A1E] hover:bg-amber-50" onClick={async () => { try { await archiveGoal(row.original.id); toast.success("تمت أرشفة الهدف"); } catch (error) { toast.error(error instanceof Error ? error.message : "تعذرت أرشفة الهدف"); } }} type="button"><Archive className="h-4 w-4" /></button>
              </>
            ) : null}
            {deletable ? (
              <button
                aria-label="حذف الهدف"
                className="focus-ring rounded-lg p-2 text-[#D64545] hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-40"
                disabled={Boolean(deletionBlockReason)}
                title={deletionBlockReason ?? "حذف الهدف"}
                onClick={() => setDeleteId(row.original.id)}
                type="button"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            ) : null}
          </div>
        );
      },
    },
  ];

  return (
    <div>
      <PageHeader
        eyebrow="التخطيط والمواءمة"
        title="الأهداف"
        description="أهداف مترابطة اختياريًا على أربعة مستويات، ويتحدث تقدمها تلقائيًا من المهام الفعالة المرتبطة."
        icon={Target}
        actions={canCreate ? <Link className="focus-ring inline-flex h-10 items-center gap-2 rounded-xl bg-[#2F80ED] px-4 text-xs font-black text-white hover:bg-[#2472D8]" href="/goals/new"><Plus className="h-4 w-4" /> إضافة هدف</Link> : <Badge variant="outline">وضع العرض فقط</Badge>}
      />

      <Card className="no-print mb-5">
        <CardContent className="py-4">
          <div className="mb-3 flex flex-wrap items-center gap-2 text-xs font-black text-[#123F5D]">
            <Filter className="h-4 w-4 text-[#2F80ED]" /> تصفية الأهداف
            {filters.scope === "active" ? (
              <button className="focus-ring mr-auto rounded-full bg-blue-50 px-3 py-1 text-[10px] text-[#2F80ED]" onClick={() => setFilters((current) => ({ ...current, scope: "all" }))} type="button">
                البيانات الفعالة فقط ×
              </button>
            ) : null}
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Select value={filters.type} onChange={(event) => setFilters((current) => ({ ...current, type: event.target.value }))} aria-label="نوع الهدف">
              <option value="all">كل المستويات</option>
              {(Object.keys(GOAL_TYPE_LABELS) as GoalType[]).map((type) => <option key={type} value={type}>{GOAL_TYPE_LABELS[type]}</option>)}
            </Select>
            <Select value={filters.status} onChange={(event) => setFilters((current) => ({ ...current, status: event.target.value, scope: "all" }))} aria-label="حالة الهدف">
              <option value="all">كل الحالات</option>
              {(Object.keys(GOAL_STATUS_LABELS) as GoalStatus[]).map((status) => <option key={status} value={status}>{GOAL_STATUS_LABELS[status]}</option>)}
            </Select>
            <Select value={filters.approval} onChange={(event) => setFilters((current) => ({ ...current, approval: event.target.value }))} aria-label="حالة الاعتماد">
              <option value="all">كل حالات الاعتماد</option>
              {(Object.keys(GOAL_APPROVAL_STATUS_LABELS) as GoalApprovalStatus[]).map((status) => <option key={status} value={status}>{GOAL_APPROVAL_STATUS_LABELS[status]}</option>)}
            </Select>
            <Select value={effectiveDepartmentFilter} onChange={(event) => setFilters((current) => ({ ...current, department: event.target.value, owner: "all" }))} aria-label="القسم" disabled={supervisorDepartmentLocked}>
              {!supervisorDepartmentLocked ? (
                <option value="all">
                  {currentUser?.role === "department_supervisor" ? "كل أقسامي" : "كل الأقسام"}
                </option>
              ) : null}
              {selectableDepartments.map((department) => <option key={department.id} value={department.id}>{department.name}</option>)}
            </Select>
            <Select value={filters.owner} onChange={(event) => setFilters((current) => ({ ...current, owner: event.target.value }))} aria-label="المسؤول">
              <option value="all">كل المسؤولين</option>
              {users.filter((user) => {
                if (!user.isActive) return false;
                if (effectiveDepartmentFilter !== "all") {
                  return user.departmentIds.includes(effectiveDepartmentFilter);
                }
                if (currentUser?.role !== "department_supervisor") return true;
                return user.departmentIds.some((departmentId) =>
                  supervisorDepartmentIds.includes(departmentId),
                );
              }).map((user) => <option key={user.id} value={user.id}>{user.fullName}</option>)}
            </Select>
            <Select value={filters.year} onChange={(event) => setFilters((current) => ({ ...current, year: event.target.value, week: "all" }))} aria-label="السنة">
              <option value="all">كل السنوات</option>
              {years.map((year) => <option key={year} value={year}>{year}</option>)}
            </Select>
            <Select value={filters.quarter} onChange={(event) => setFilters((current) => {
              const quarter = event.target.value;
              const monthMatches = current.month === "all" || quarter === "all" || Math.ceil(Number(current.month) / 3) === Number(quarter);
              return { ...current, quarter, month: monthMatches ? current.month : "all", week: monthMatches ? current.week : "all" };
            })} aria-label="الربع">
              <option value="all">كل الأرباع</option>
              {[1, 2, 3, 4].map((quarter) => <option key={quarter} value={quarter}>الربع {quarter}</option>)}
            </Select>
            <Select value={filters.month} onChange={(event) => setFilters((current) => ({ ...current, month: event.target.value, week: "all" }))} aria-label="الشهر">
              <option value="all">كل الأشهر</option>
              {allowedMonths.map((month) => <option key={month.value} value={month.value}>{month.label}</option>)}
            </Select>
            <Select value={filters.week} onChange={(event) => setFilters((current) => ({ ...current, week: event.target.value }))} aria-label="الأسبوع" disabled={filters.year === "all" || filters.month === "all"}>
              <option value="all">كل الأسابيع</option>
              {monthWeeks.map((week) => <option key={week.weekNumber} value={week.weekNumber}>{formatAnnualWeekLabel(week)}</option>)}
            </Select>
          </div>
        </CardContent>
      </Card>

      <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {([
          ["الكل", visibleWithTargetedMetrics.length, "navy"],
          ["محققة", visibleWithTargetedMetrics.filter((goal) => goal.status === "achieved").length, "green"],
          ["قيد التنفيذ", visibleWithTargetedMetrics.filter((goal) => goal.status === "in_progress").length, "blue"],
          ["غير محققة", visibleWithTargetedMetrics.filter((goal) => goal.status === "not_achieved").length, "red"],
          ["بانتظار الاعتماد", visibleWithTargetedMetrics.filter((goal) => goal.approvalStatus === "pending").length, "amber"],
        ] as const).map(([label, value, tone]) => (
          <div key={label} className="surface flex items-center justify-between p-4"><span className="text-xs font-bold text-slate-500">{label}</span><Badge variant={tone}>{value}</Badge></div>
        ))}
      </div>

      <DataTable columns={columns} data={visibleWithTargetedMetrics} emptyMessage="لا توجد أهداف مطابقة. غيّر الفلاتر أو أضف هدفًا جديدًا." />

      {targetToDelete ? (
        <PendingGoalDeletionDialog
          goal={targetToDelete}
          open={Boolean(deleteId)}
          onOpenChange={(open) => { if (!open) setDeleteId(null); }}
        />
      ) : null}
    </div>
  );
}

export function GoalFormPage({ goalId }: { goalId?: string }) {
  const router = useRouter();
  const { currentUser, goals, departments, users, createGoal, updateGoal, submitGoalForApproval, settings } = useData();
  const existing = goalId ? goals.find((goal) => goal.id === goalId) : undefined;
  const isEdit = Boolean(existing);
  const today = new Date();
  const year = today.getFullYear();
  const supervisorDepartmentIds = getSupervisorDepartmentIds(currentUser);
  const supervisorDepartmentLocked =
    currentUser?.role === "department_supervisor" &&
    supervisorDepartmentIds.length === 1;
  const selectableDepartments = currentUser?.role === "department_supervisor"
    ? departments.filter(
        (department) =>
          supervisorDepartmentIds.includes(department.id) &&
          (department.isActive || department.id === existing?.departmentId),
      )
    : departments.filter(
        (department) => department.isActive || department.id === existing?.departmentId,
      );
  const defaultDepartment = currentUser?.role === "department_supervisor"
    ? supervisorDepartmentIds[0] ?? ""
    : departments.find((item) => item.isActive)?.id ?? "";
  const {
    register,
    watch,
    handleSubmit,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<GoalFormValues>({
    resolver: zodResolver(goalSchema),
    defaultValues: {
      title: existing?.title ?? "",
      description: existing?.description ?? "",
      type: existing?.type ?? "monthly",
      departmentId: existing?.departmentId ?? defaultDepartment,
      ownerId: existing?.ownerId ?? currentUser?.id ?? "",
      year: existing?.year ?? year,
      quarter: existing?.quarter ? String(existing.quarter) : "",
      month: existing?.month ? String(existing.month) : String(today.getMonth() + 1),
      weekNumber: existing?.weekNumber ? String(existing.weekNumber) : "",
      startDate: existing?.startDate ?? `${year}-${String(today.getMonth() + 1).padStart(2, "0")}-01`,
      endDate: existing?.endDate ?? `${year}-${String(today.getMonth() + 1).padStart(2, "0")}-28`,
      parentGoalId: existing?.parentGoalId ?? "",
      status: existing?.status ?? "in_progress",
    },
  });
  const type = watch("type");
  const departmentId = watch("departmentId");
  const selectedYear = watch("year");
  const selectedMonth = watch("month");
  const selectedWeekNumber = watch("weekNumber");
  const monthWeeks = useMemo(() => {
    try {
      return getMonthWeeks(Number(selectedYear), Number(selectedMonth));
    } catch {
      return [];
    }
  }, [selectedMonth, selectedYear]);

  useEffect(() => {
    if (type !== "weekly" || monthWeeks.length === 0) return;
    const requestedWeek = Number(selectedWeekNumber);
    const currentPeriod = getMonthWeekPeriod(new Date());
    const defaultPeriod = currentPeriod.year === Number(selectedYear) && currentPeriod.month === Number(selectedMonth)
      ? monthWeeks.find((week) => week.weekNumber === currentPeriod.weekNumber) ?? monthWeeks[0]
      : monthWeeks[0];
    const period = Number.isInteger(requestedWeek)
      ? monthWeeks.find((week) => week.weekNumber === requestedWeek) ?? defaultPeriod
      : defaultPeriod;
    if (requestedWeek !== period.weekNumber) {
      setValue("weekNumber", String(period.weekNumber), { shouldDirty: true, shouldValidate: true });
    }
    setValue("startDate", period.startDate, { shouldDirty: true, shouldValidate: true });
    setValue("endDate", period.endDate, { shouldDirty: true, shouldValidate: true });
  }, [monthWeeks, selectedMonth, selectedWeekNumber, selectedYear, setValue, type]);

  async function submit(values: GoalFormValues, intent: "draft" | "submit") {
    try {
      const payload = {
        title: values.title,
        description: values.description,
        type: values.type,
        departmentId: values.departmentId,
        ownerId: values.ownerId,
        year: Number(values.year),
        quarter: values.quarter ? (Number(values.quarter) as 1 | 2 | 3 | 4) : null,
        month: values.month ? Number(values.month) : null,
        weekNumber: values.weekNumber ? Number(values.weekNumber) : null,
        startDate: values.startDate,
        endDate: values.endDate,
        parentGoalId: values.parentGoalId || null,
        status: values.status ?? "in_progress",
      };
      const saved = existing
        ? await updateGoal(existing.id, payload)
        : await createGoal(payload);
      if (
        intent === "submit" &&
        settings.goalApprovalEnabled &&
        ["draft", "changes_requested"].includes(saved.approvalStatus)
      ) {
        await submitGoalForApproval(saved.id);
        toast.success("تم حفظ الهدف وإرساله إلى جهة الاعتماد");
      } else if (saved.approvalStatus === "pending") {
        toast.success("تم حفظ التعديلات وإرسال الهدف للاعتماد من جديد");
      } else if (settings.goalApprovalEnabled && saved.approvalStatus !== "approved") {
        toast.success("تم حفظ الهدف كمسودة");
      } else {
        toast.success(existing ? "تم تحديث الهدف بنجاح" : "تم إنشاء الهدف بنجاح");
      }
      router.push(`/goals/${saved.id}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : `تعذر حفظ الهدف. الحد الحالي ${settings.goalLimitPerPeriod} هدفًا للفترة.`);
    }
  }

  if (goalId && !existing) return <MissingGoal />;
  if (existing && !canEditGoal(currentUser, existing)) {
    return <Card><CardContent className="py-16 text-center text-sm text-slate-500">ليس لديك صلاحية تعديل هذا الهدف.</CardContent></Card>;
  }

  const departmentUsers = users.filter((user) => user.isActive && user.departmentIds.includes(departmentId));
  const parentGoals = goals.filter((goal) => goal.id !== existing?.id && goal.departmentId === departmentId && goal.approvalStatus === "approved" && !goal.deletedAt && !goal.archivedAt);

  return (
    <div>
      <Breadcrumb className="mb-4" homeHref="/dashboard" items={[{ label: "الأهداف", href: "/goals" }, { label: isEdit ? "تعديل الهدف" : "إضافة هدف" }]} />
      <PageHeader
        title={isEdit ? "تعديل الهدف" : "إضافة هدف جديد"}
        description={`الحد الأعلى الحالي ${settings.goalLimitPerPeriod} هدفًا لكل قسم في كل فترة ومستوى. الربط بهدف أعلى اختياري.`}
        icon={isEdit ? Edit3 : Plus}
        actions={<button className="focus-ring inline-flex h-10 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-xs font-bold text-slate-600" onClick={() => router.back()} type="button"><ArrowRight className="h-4 w-4" /> رجوع</button>}
      />

      <form onSubmit={handleSubmit((values) => submit(values, "submit"))} noValidate>
        <div className="grid gap-5 xl:grid-cols-[1fr_360px]">
          <Card>
            <CardHeader><CardTitle>بيانات الهدف</CardTitle></CardHeader>
            <CardContent className="grid gap-5 md:grid-cols-2">
              <FormField className="md:col-span-2" label="اسم الهدف" required error={errors.title?.message}>
                <Input {...register("title")} invalid={Boolean(errors.title)} placeholder="مثال: رفع معدل تكرار الطلبات" />
              </FormField>
              <FormField className="md:col-span-2" label="ما الذي نريد تحقيقه خلال هذه الفترة؟" required error={errors.description?.message}>
                <Textarea {...register("description")} invalid={Boolean(errors.description)} placeholder="وصف واضح ومختصر للنتيجة المتوقعة..." />
              </FormField>
              <FormField label="مستوى الهدف" required error={errors.type?.message}>
                <Select {...register("type")} invalid={Boolean(errors.type)}>
                  {(Object.keys(GOAL_TYPE_LABELS) as GoalType[]).map((item) => <option key={item} value={item}>{GOAL_TYPE_LABELS[item]}</option>)}
                </Select>
              </FormField>
              <FormField label="القسم" required error={errors.departmentId?.message}>
                <Select {...register("departmentId")} invalid={Boolean(errors.departmentId)} disabled={supervisorDepartmentLocked}>
                  {selectableDepartments.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                </Select>
              </FormField>
              <FormField label="المسؤول عن الهدف" required error={errors.ownerId?.message}>
                <Select {...register("ownerId")} invalid={Boolean(errors.ownerId)}>
                  <option value="">اختر المسؤول</option>
                  {departmentUsers.map((user) => <option key={user.id} value={user.id}>{user.fullName}</option>)}
                </Select>
              </FormField>
              <FormField label="السنة" required error={errors.year?.message}>
                <Input {...register("year", { valueAsNumber: true })} invalid={Boolean(errors.year)} min={2020} max={2100} type="number" />
              </FormField>
              {type === "quarterly" ? (
                <FormField label="الربع السنوي" required error={errors.quarter?.message}>
                  <Select {...register("quarter")} invalid={Boolean(errors.quarter)}><option value="">اختر الربع</option>{[1, 2, 3, 4].map((item) => <option key={item} value={item}>الربع {item}</option>)}</Select>
                </FormField>
              ) : null}
              {["monthly", "weekly"].includes(type) ? (
                <FormField label="الشهر" required error={errors.month?.message}>
                  <Select {...register("month")} invalid={Boolean(errors.month)}><option value="">اختر الشهر</option>{ARABIC_MONTHS.map((month, index) => <option key={month} value={index + 1}>{month}</option>)}</Select>
                </FormField>
              ) : null}
              {type === "weekly" ? (
                <FormField label="الأسبوع" required error={errors.weekNumber?.message}>
                  <Select {...register("weekNumber")} invalid={Boolean(errors.weekNumber)}>
                    <option value="">اختر الأسبوع</option>
                    {monthWeeks.map((week) => (
                      <option key={week.weekNumber} value={week.weekNumber}>
                        {formatAnnualWeekLabel(week)}
                      </option>
                    ))}
                  </Select>
                </FormField>
              ) : null}
              <FormField label="تاريخ البداية" required error={errors.startDate?.message} hint={type === "weekly" ? "يُحدد تلقائيًا من الأسبوع السنوي المختار." : undefined}>
                <Input {...register("startDate")} invalid={Boolean(errors.startDate)} type="date" dir="ltr" readOnly={type === "weekly"} />
              </FormField>
              <FormField label="تاريخ النهاية" required error={errors.endDate?.message} hint={type === "weekly" ? "نهاية الأسبوع السنوي (الجمعة عادةً)." : undefined}>
                <Input {...register("endDate")} invalid={Boolean(errors.endDate)} type="date" dir="ltr" readOnly={type === "weekly"} />
              </FormField>
              <FormField className="md:col-span-2" label="الهدف الأعلى المرتبط" hint="اختياري — يمكن أن يكون الهدف مستقلًا.">
                <Select {...register("parentGoalId")}><option value="">هدف مستقل</option>{parentGoals.map((goal) => <option key={goal.id} value={goal.id}>{goal.title}</option>)}</Select>
              </FormField>
              {isEdit && (currentUser?.role === "super_admin" || existing?.approvalStatus === "approved") ? (
                <FormField className="md:col-span-2" label="الحالة">
                  <Select {...register("status")}>{(Object.keys(GOAL_STATUS_LABELS) as GoalStatus[]).filter((status) => status !== "archived").map((status) => <option key={status} value={status}>{GOAL_STATUS_LABELS[status]}</option>)}</Select>
                </FormField>
              ) : null}
            </CardContent>
          </Card>

          <div className="space-y-5">
            <Card>
              <CardHeader><CardTitle>كيف يحسب التقدم؟</CardTitle></CardHeader>
              <CardContent className="space-y-4 text-xs leading-6 text-slate-500">
                <p>عدد المهام المكتملة ÷ إجمالي المهام الفعالة المرتبطة × 100.</p>
                <div className="rounded-xl bg-[#EAF3FF] p-4 text-[#1B64B8]"><ListChecks className="mb-2 h-5 w-5" />المهام الملغاة مستبعدة، بينما المعلقة والمتأخرة تبقيان ضمن الإجمالي.</div>
              </CardContent>
            </Card>
            {settings.goalApprovalEnabled ? (
              <Card className="border-amber-100 bg-amber-50/35">
                <CardContent className="p-5">
                  <div className="flex items-start gap-3"><ShieldCheck className="mt-0.5 h-5 w-5 text-[#D99A1E]" /><div><p className="text-sm font-black text-[#123F5D]">الاعتماد قبل بدء العمل</p><p className="mt-1 text-xs leading-5 text-slate-500">يمكن حفظ الهدف كمسودة، أو إرساله للاعتماد. لا يمكن ربط مهام به ولن يدخل في المؤشرات حتى تتم الموافقة.</p></div></div>
                </CardContent>
              </Card>
            ) : null}
            <Card>
              <CardContent className="p-5">
                <div className="flex items-start gap-3"><Layers3 className="mt-0.5 h-5 w-5 text-[#2F80ED]" /><div><p className="text-sm font-black text-[#123F5D]">هيكل مرن</p><p className="mt-1 text-xs leading-5 text-slate-500">يمكن ربط الهدف بمستوى أعلى أو تركه مستقلًا دون التأثير على صلاحية الإنشاء.</p></div></div>
              </CardContent>
            </Card>
          </div>
        </div>

        <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
          <Button variant="outline" onClick={() => router.back()}>إلغاء</Button>
          {settings.goalApprovalEnabled && existing?.approvalStatus !== "approved" ? (
            <Button type="button" variant="outline" disabled={isSubmitting} leadingIcon={<Save className="h-4 w-4" />} onClick={handleSubmit((values) => submit(values, "draft"))}>حفظ كمسودة</Button>
          ) : null}
          <Button type="submit" loading={isSubmitting} loadingText="جارٍ الحفظ..." leadingIcon={settings.goalApprovalEnabled && existing?.approvalStatus !== "approved" ? <Send className="h-4 w-4" /> : <Save className="h-4 w-4" />}>{settings.goalApprovalEnabled && existing?.approvalStatus !== "approved" ? "حفظ وإرسال للاعتماد" : isEdit ? "حفظ التعديلات" : "إنشاء الهدف"}</Button>
        </div>
      </form>
    </div>
  );
}

export function GoalDetailsPage({ goalId }: { goalId: string }) {
  const {
    currentUser,
    users,
    departments,
    settings,
    archiveGoal,
    submitGoalForApproval,
    withdrawGoalApproval,
  } = useData();
  const router = useRouter();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [taskPage, setTaskPage] = useState(1);
  const detail = useTargetedGoalDetail(goalId, taskPage);
  if (detail.core.status === "idle" || detail.core.status === "loading") {
    return <GoalDetailsSkeleton />;
  }
  if (detail.core.status === "error" || !detail.goal) {
    return <MissingGoal error={detail.core.error} onRetry={detail.core.reload} />;
  }
  const goal = detail.goal;
  const department = detail.department.data ?? departments.find((item) => item.id === goal.departmentId);
  const owner = detail.owner.data ?? users.find((item) => item.id === goal.ownerId);
  const parent = detail.parent.data;
  const relatedTasks = detail.tasks.data?.items ?? [];
  const childrenByParent = new Map<string, typeof detail.children.data>();
  for (const child of detail.children.data ?? []) {
    const current = childrenByParent.get(child.parentTaskId ?? "") ?? [];
    childrenByParent.set(child.parentTaskId ?? "", [...current, child]);
  }
  const editable = canEditGoal(currentUser, goal);
  const deletable = canDeletePendingGoal(currentUser, goal);
  const deletionBlockReason = !deletable
    ? null
    : detail.relationships.status === "loading" || detail.relationships.status === "idle"
      ? "جارٍ التحقق من ارتباطات الهدف."
      : detail.relationships.status === "error"
        ? "تعذر التحقق من ارتباطات الهدف. أعد المحاولة."
        : detail.relationships.data?.hasTasks
          ? "لا يمكن حذف هدف مرتبط بمهام."
          : detail.relationships.data?.hasChildGoals
            ? "لا يمكن حذف هدف يحتوي على أهداف فرعية."
            : null;
  const approver = canApproveGoals(currentUser, settings);
  const approvalEvents = detail.approval.data ?? [];

  async function sendForApproval() {
    try {
      await submitGoalForApproval(goalId);
      detail.reloadAll();
      toast.success("تم إرسال الهدف للاعتماد");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر إرسال الهدف للاعتماد");
    }
  }

  async function withdrawApproval() {
    try {
      await withdrawGoalApproval(goalId);
      detail.reloadAll();
      toast.success("تم سحب طلب الاعتماد وإعادة الهدف إلى المسودة");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر سحب طلب الاعتماد");
    }
  }

  return (
    <div>
      <Breadcrumb className="mb-4" homeHref="/dashboard" items={[{ label: "الأهداف", href: "/goals" }, { label: goal.title }]} />
      <PageHeader
        eyebrow={`${GOAL_TYPE_LABELS[goal.type]} • ${department?.name ?? ""}`}
        title={goal.title}
        description={goal.description}
        icon={GoalIcon}
        actions={editable || deletable ? <>
          {editable ? <><Link className="focus-ring inline-flex h-10 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-xs font-bold text-[#2F80ED]" href={`/goals/${goal.id}/edit`}><Edit3 className="h-4 w-4" /> تعديل</Link><Button variant="outline" leadingIcon={<Archive className="h-4 w-4" />} onClick={async () => { try { await archiveGoal(goal.id); toast.success("تمت أرشفة الهدف"); router.push("/archive"); } catch (error) { toast.error(error instanceof Error ? error.message : "تعذرت أرشفة الهدف"); } }}>أرشفة</Button></> : null}
          {deletable ? <Button variant="danger" disabled={Boolean(deletionBlockReason)} title={deletionBlockReason ?? "حذف الهدف"} leadingIcon={<Trash2 className="h-4 w-4" />} onClick={() => setConfirmDelete(true)}>حذف</Button> : null}
        </> : <Badge variant="outline">عرض فقط</Badge>}
      />

      {deletable && detail.relationships.status === "error" ? (
        <div className="mb-5 flex items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-bold text-amber-800">
          <span>تعذر التحقق من ارتباطات الحذف دون التأثير على بقية الصفحة.</span>
          <Button size="sm" variant="outline" onClick={detail.relationships.reload}>إعادة المحاولة</Button>
        </div>
      ) : null}

      <div className="grid gap-5 xl:grid-cols-[1fr_360px]">
        <div className="space-y-5">
          <Card className={goal.approvalStatus === "pending" ? "border-amber-200" : goal.approvalStatus === "rejected" ? "border-red-200" : goal.approvalStatus === "approved" ? "border-emerald-100" : "border-blue-100"}>
            <CardContent className="p-5">
              <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
                <div>
                  <div className="flex items-center gap-2"><ShieldCheck className="h-5 w-5 text-[#2F80ED]" /><p className="text-sm font-black text-[#123F5D]">حالة اعتماد الهدف</p></div>
                  <div className="mt-3"><GoalApprovalBadge status={goal.approvalStatus} /></div>
                  <p className="mt-2 text-xs leading-5 text-slate-500">
                    {goal.approvalStatus === "approved"
                      ? "الهدف معتمد ويمكن إنشاء المهام وربطها به."
                      : goal.approvalStatus === "pending"
                        ? "الهدف بانتظار قرار جهة الاعتماد، ولا يبدأ العمل عليه بعد."
                        : goal.approvalStatus === "changes_requested"
                          ? "أعادت جهة الاعتماد الهدف لإجراء تعديلات ثم إرساله مجددًا."
                          : goal.approvalStatus === "rejected"
                            ? "تم رفض الهدف، ويظل محفوظًا في السجل دون بدء العمل عليه."
                            : "الهدف محفوظ كمسودة ولم يُرسل للاعتماد بعد."}
                  </p>
                  {goal.approvalNote ? <p className="mt-3 rounded-xl bg-slate-50 px-3 py-2 text-xs font-bold text-slate-600">ملاحظة الاعتماد: {goal.approvalNote}</p> : null}
                </div>
                <div className="flex shrink-0 flex-wrap gap-2">
                  {["draft", "changes_requested"].includes(goal.approvalStatus) && editable ? <Button size="sm" leadingIcon={<Send className="h-3.5 w-3.5" />} onClick={sendForApproval}>إرسال للاعتماد</Button> : null}
                  {goal.approvalStatus === "pending" && (currentUser?.role === "super_admin" || currentUser?.id === goal.createdBy) ? <Button size="sm" variant="outline" onClick={withdrawApproval}>سحب الطلب</Button> : null}
                  {goal.approvalStatus === "pending" && approver ? <Link className="focus-ring inline-flex h-8 items-center rounded-lg bg-[#123F5D] px-3 text-xs font-bold text-white" href="/goal-approvals">اتخاذ قرار</Link> : null}
                </div>
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-6">
              <div className="flex flex-wrap items-center justify-between gap-3"><div><p className="text-xs font-bold text-slate-400">نسبة الإنجاز</p><p className="mt-1 text-4xl font-black text-[#123F5D]">{detail.metrics.status === "loaded" ? `${goal.progress}٪` : "—"}</p></div><StatusBadge status={GOAL_STATUS_LABELS[goal.status]} /></div>
              <Progress className="mt-6" value={detail.metrics.status === "loaded" ? goal.progress : 0} size="lg" color={goal.progress === 100 ? "green" : goal.status === "not_achieved" ? "red" : "blue"} />
              {detail.metrics.status === "error" ? <div className="mt-3 flex items-center gap-2 text-xs text-red-600"><span>تعذر تحميل مؤشرات الهدف.</span><button className="font-black text-[#2F80ED]" onClick={detail.metrics.reload}>إعادة المحاولة</button></div> : <p className="mt-3 text-xs text-slate-500">{detail.metrics.status === "loaded" ? `${goal.completedTaskCount} من ${goal.taskCount} مهام مكتملة` : "جارٍ احتساب المهام المباشرة..."}</p>}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex-row items-center justify-between"><div><CardTitle>المهام المرتبطة</CardTitle><p className="mt-1 text-xs text-slate-500">{goal.approvalStatus === "approved" ? "المهام الملغاة لا تدخل في حساب الإنجاز." : "تظهر إمكانية إضافة المهام بعد اعتماد الهدف."}</p></div>{editable && goal.approvalStatus === "approved" ? <Link className="focus-ring inline-flex h-9 items-center gap-2 rounded-lg bg-[#2F80ED] px-3 text-xs font-bold text-white" href={`/tasks/new?goal=${goal.id}`}><Plus className="h-3.5 w-3.5" /> إضافة مهمة</Link> : null}</CardHeader>
            <CardContent className="space-y-2">
              {detail.tasks.status === "loading" || detail.tasks.status === "idle" ? <div className="space-y-2 py-2">{[1, 2, 3].map((item) => <div key={item} className="h-16 animate-pulse rounded-xl bg-slate-100" />)}</div> : null}
              {detail.tasks.status === "error" ? <div className="rounded-xl border border-red-100 bg-red-50 px-4 py-6 text-center"><p className="text-sm font-bold text-red-700">{detail.tasks.error ?? "تعذر تحميل مهام الهدف."}</p><Button className="mt-3" size="sm" variant="outline" onClick={detail.tasks.reload}>إعادة المحاولة</Button></div> : null}
              {detail.tasks.status === "loaded" && relatedTasks.length ? relatedTasks.map((task) => (
                <div key={task.id} className="space-y-2">
                  <GoalTaskLink task={task} />
                  {(childrenByParent.get(task.id) ?? []).map((child) => <GoalTaskLink key={child.id} task={child} child />)}
                </div>
              )) : null}
              {detail.tasks.status === "loaded" && relatedTasks.length === 0 ? <div className="py-12 text-center"><ListChecks className="mx-auto h-8 w-8 text-slate-300" /><p className="mt-3 text-sm text-slate-400">لا توجد مهام مرتبطة بعد، لذلك نسبة الإنجاز 0٪.</p></div> : null}
              {detail.children.status === "error" ? <div className="flex items-center justify-between gap-3 rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-800"><span>تعذر تحميل المهام التفصيلية فقط.</span><button className="font-black text-[#2F80ED]" onClick={detail.children.reload}>إعادة المحاولة</button></div> : null}
              {detail.tasks.data && (detail.tasks.data.hasPreviousPage || detail.tasks.data.hasNextPage) ? <div className="flex items-center justify-between border-t border-slate-100 pt-3"><Button size="sm" variant="outline" disabled={!detail.tasks.data.hasPreviousPage || detail.tasks.status === "loading"} leadingIcon={<ChevronRight className="h-4 w-4" />} onClick={() => setTaskPage((page) => Math.max(1, page - 1))}>السابق</Button><span className="text-xs font-bold text-slate-500">صفحة {taskPage}</span><Button size="sm" variant="outline" disabled={!detail.tasks.data.hasNextPage || detail.tasks.status === "loading"} leadingIcon={<ChevronLeft className="h-4 w-4" />} onClick={() => setTaskPage((page) => page + 1)}>التالي</Button></div> : null}
            </CardContent>
          </Card>
        </div>

        <div className="space-y-5">
          <Card>
            <CardHeader><CardTitle>تفاصيل الفترة</CardTitle></CardHeader>
            <CardContent className="space-y-4 text-xs">
              {[
                [CalendarDays, "الفترة", `${formatArabicDate(goal.startDate, "d MMM yyyy")} — ${formatArabicDate(goal.endDate, "d MMM yyyy")}`],
                [UserRound, "المسؤول", owner?.fullName ?? "—"],
                [Layers3, "القسم", department?.name ?? "—"],
                [Target, "المستوى", GOAL_TYPE_LABELS[goal.type]],
              ].map(([Icon, label, value]) => (
                <div key={String(label)} className="flex items-start gap-3"><Icon className="mt-0.5 h-4 w-4 shrink-0 text-[#2F80ED]" /><div><p className="text-[10px] text-slate-400">{label as string}</p><p className="mt-1 font-black text-[#123F5D]">{value as string}</p></div></div>
              ))}
            </CardContent>
          </Card>
          {parent ? <Card><CardContent className="p-5"><div className="flex items-start gap-3"><Link2 className="mt-0.5 h-5 w-5 text-[#2F80ED]" /><div><p className="text-[10px] text-slate-400">مرتبط بهدف أعلى</p><Link className="mt-1 block text-xs font-black text-[#123F5D] hover:text-[#2F80ED]" href={`/goals/${parent.id}`}>{parent.title}</Link></div></div></CardContent></Card> : null}
          {detail.parent.status === "error" ? <Card><CardContent className="p-5 text-xs text-amber-800"><p>تعذر تحميل الهدف الأعلى فقط.</p><button className="mt-2 font-black text-[#2F80ED]" onClick={detail.parent.reload}>إعادة المحاولة</button></CardContent></Card> : null}
          <Card><CardContent className="p-5 text-xs leading-6 text-slate-500"><p className="font-black text-[#123F5D]">سجل الاعتماد</p><div className="mt-3 space-y-3">{detail.approval.status === "loading" || detail.approval.status === "idle" ? <p className="text-slate-400">جارٍ تحميل سجل الاعتماد...</p> : null}{detail.approval.status === "error" ? <div><p className="text-red-600">تعذر تحميل سجل الاعتماد فقط.</p><button className="font-black text-[#2F80ED]" onClick={detail.approval.reload}>إعادة المحاولة</button></div> : null}{detail.approval.status === "loaded" && approvalEvents.length ? approvalEvents.map((event) => { const actor = users.find((user) => user.id === event.actorId); return <div key={event.id} className="border-r-2 border-blue-100 pr-3"><p className="font-black text-[#123F5D]">{GOAL_APPROVAL_EVENT_LABELS[event.eventType]}</p><p className="text-[10px] text-slate-400">{actor?.fullName ?? "النظام"} • {formatArabicDate(event.createdAt, "d MMM yyyy، HH:mm")}</p>{event.note ? <p className="mt-1 text-[10px] text-slate-500">{event.note}</p> : null}</div>; }) : null}{detail.approval.status === "loaded" && approvalEvents.length === 0 ? <p className="text-slate-400">لم تُسجل قرارات بعد.</p> : null}</div><div className="mt-4 border-t border-slate-100 pt-3"><p>أنشئ في {formatArabicDate(goal.createdAt, "d MMM yyyy")}</p><p>آخر تحديث {formatArabicDate(goal.updatedAt, "d MMM yyyy")}</p></div></CardContent></Card>
        </div>
      </div>

      <PendingGoalDeletionDialog
        goal={goal}
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        onDeleted={() => router.replace("/goals")}
      />
    </div>
  );
}

function GoalTaskLink({ task, child = false }: { task: { id: string; title: string; dueDate: string; status: keyof typeof TASK_STATUS_LABELS; approvalStatus: keyof typeof TASK_APPROVAL_STATUS_LABELS }; child?: boolean }) {
  return <Link href={`/tasks/${task.id}`} className={`focus-ring flex items-center gap-3 rounded-xl border border-slate-100 p-3 transition hover:border-blue-200 hover:bg-blue-50/25 ${child ? "mr-8 border-r-4 border-r-blue-100 bg-slate-50/60" : ""}`}><span className={`grid h-9 w-9 shrink-0 place-items-center rounded-lg ${task.status === "completed" ? "bg-emerald-50 text-[#2E8B57]" : task.status === "overdue" ? "bg-red-50 text-[#D64545]" : "bg-blue-50 text-[#2F80ED]"}`}><CheckCircle2 className="h-4 w-4" /></span><div className="min-w-0 flex-1"><p className="truncate text-xs font-black text-[#123F5D]">{task.title}</p><p className="mt-1 text-[10px] text-slate-400">{child ? "مهمة تفصيلية • " : ""}استحقاق {formatArabicDate(task.dueDate, "d MMM yyyy")}</p></div>{task.approvalStatus !== "approved" ? <Badge variant="outline">{TASK_APPROVAL_STATUS_LABELS[task.approvalStatus]}</Badge> : null}<StatusBadge status={TASK_STATUS_LABELS[task.status]} /></Link>;
}

function GoalDetailsSkeleton() {
  return <div className="space-y-5"><div className="h-24 animate-pulse rounded-2xl bg-slate-200" /><div className="grid gap-5 xl:grid-cols-[1fr_360px]"><div className="h-96 animate-pulse rounded-2xl bg-white" /><div className="h-64 animate-pulse rounded-2xl bg-white" /></div></div>;
}

function MissingGoal({ error, onRetry }: { error?: string | null; onRetry?: () => void }) {
  return <Card><CardContent className="py-16 text-center"><GoalIcon className="mx-auto h-10 w-10 text-slate-300" /><p className="mt-4 text-sm font-bold text-slate-500">{error ?? "تعذر العثور على الهدف المطلوب."}</p><div className="mt-4 flex justify-center gap-3">{onRetry ? <Button size="sm" variant="outline" onClick={onRetry}>إعادة المحاولة</Button> : null}<Link className="inline-flex items-center text-xs font-bold text-[#2F80ED]" href="/goals">العودة إلى الأهداف</Link></div></CardContent></Card>;
}
