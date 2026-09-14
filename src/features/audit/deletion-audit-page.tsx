"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Eye,
  FileClock,
  FilterX,
  RefreshCw,
  ShieldAlert,
} from "lucide-react";

import { PageHeader } from "@/components/page-header";
import {
  Badge,
  Button,
  Card,
  CardContent,
  EmptyState,
  FormField,
  Input,
  Modal,
  Select,
  TableSkeleton,
} from "@/components/ui";
import { useData } from "@/data/providers/data-provider";
import {
  DELETION_AUDIT_ENTITY_LABELS,
  DELETION_AUDIT_MODE_LABELS,
  DELETION_AUDIT_REASON_LABELS,
  getDeletionAuditApprovalLabel,
  getDeletionAuditRoleLabel,
  getDeletionAuditStateLabel,
} from "@/lib/deletion-audit";
import { formatArabicDate } from "@/lib/date-utils";
import { canViewDeletionAuditLogs } from "@/lib/permissions";
import type {
  DeletionAuditLog,
  DeletionAuditLogFilters,
  DeletionAuditLogPage,
} from "@/types";

const PAGE_SIZE = 25;
const EMPTY_PAGE: DeletionAuditLogPage = {
  items: [],
  total: 0,
  page: 1,
  pageSize: PAGE_SIZE,
};

type LoadStatus = "idle" | "pending" | "ready" | "error";

function statusLabel(item: DeletionAuditLog): string {
  return `${getDeletionAuditStateLabel(item.entityType, item.stateAtDeletion)} — ${getDeletionAuditApprovalLabel(item.entityType, item.approvalStateAtDeletion)}`;
}

function formatAuditDate(value: string): string {
  return formatArabicDate(value, "d MMMM yyyy، HH:mm");
}

function AuditBadges({ item }: { item: DeletionAuditLog }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      <Badge variant={item.entityType === "task" ? "blue" : "purple"}>
        {DELETION_AUDIT_ENTITY_LABELS[item.entityType]}
      </Badge>
      <Badge variant={item.deleteMode === "soft" ? "neutral" : "amber"}>
        {DELETION_AUDIT_MODE_LABELS[item.deleteMode]}
      </Badge>
    </div>
  );
}

function DetailsRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-slate-100 bg-slate-50/70 px-4 py-3">
      <dt className="text-[11px] font-bold text-slate-400">{label}</dt>
      <dd className="mt-1 break-words text-sm font-semibold leading-6 text-slate-700">
        {value || "—"}
      </dd>
    </div>
  );
}

export function DeletionAuditDetails({ item }: { item: DeletionAuditLog }) {
  const operation = item.operation;
  return (
    <div className="space-y-5">
      <section>
        <h3 className="mb-3 text-sm font-black text-[#123F5D]">بيانات العنصر وقت الحذف</h3>
        <dl className="grid gap-3 sm:grid-cols-2">
          <DetailsRow label="النوع" value={DELETION_AUDIT_ENTITY_LABELS[item.entityType]} />
          <DetailsRow label="العنوان المحفوظ" value={item.entityTitleSnapshot} />
          <DetailsRow label="القسم المحفوظ" value={item.departmentNameSnapshot} />
          <DetailsRow label="الحالة وقت الحذف" value={statusLabel(item)} />
        </dl>
      </section>

      <section>
        <h3 className="mb-3 text-sm font-black text-[#123F5D]">بيانات المنفّذ والسبب</h3>
        <dl className="grid gap-3 sm:grid-cols-2">
          <DetailsRow label="المنفّذ" value={item.deletedByNameSnapshot} />
          <DetailsRow label="الدور وقت الحذف" value={getDeletionAuditRoleLabel(item.deletedByRole)} />
          <DetailsRow label="التاريخ والوقت" value={formatAuditDate(item.deletedAt)} />
          <DetailsRow label="نوع الحذف" value={DELETION_AUDIT_MODE_LABELS[item.deleteMode]} />
          <DetailsRow label="سبب الحذف" value={DELETION_AUDIT_REASON_LABELS[item.deleteReasonCode]} />
          <DetailsRow label="تفاصيل السبب" value={item.deleteReason} />
        </dl>
      </section>

      {operation ? (
        <section className="rounded-2xl border border-amber-200 bg-amber-50/60 p-4">
          <h3 className="text-sm font-black text-amber-900">سياق عملية الصيانة الجماعية</h3>
          <p className="mt-1 text-xs leading-5 text-amber-800/75">
            معلومات آمنة للعرض عن العملية التي حذفت هذا السجل ضمن تنظيف النسخة التجريبية.
          </p>
          <dl className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <DetailsRow
              label="نوع العملية"
              value={operation.requestedCleanupMode === "reset" ? "إعادة ضبط وتعبئة" : "تنظيف البيانات"}
            />
            <DetailsRow label="طالب العملية" value={operation.requestedByNameSnapshot} />
            <DetailsRow
              label="دور طالب العملية"
              value={getDeletionAuditRoleLabel(operation.requestedByRoleSnapshot)}
            />
            <DetailsRow
              label="حالة العملية"
              value={operation.cleanupStatus === "completed" ? "مكتملة" : "قيد التنفيذ"}
            />
            <DetailsRow label="المهام المحذوفة" value={operation.taskCount.toLocaleString("ar-SA")} />
            <DetailsRow label="الأهداف المحذوفة" value={operation.goalCount.toLocaleString("ar-SA")} />
            <DetailsRow label="بدأت في" value={formatAuditDate(operation.startedAt)} />
            <DetailsRow
              label="اكتملت في"
              value={operation.completedAt ? formatAuditDate(operation.completedAt) : "لم تكتمل بعد"}
            />
            <DetailsRow label="سبب العملية" value={operation.reason} />
          </dl>
        </section>
      ) : null}
    </div>
  );
}

export function DeletionAuditPage() {
  const {
    currentUser,
    allDepartments,
    allUsers,
    listDeletionAuditLogs,
  } = useData();
  const allowed = canViewDeletionAuditLogs(currentUser);
  const currentUserId = currentUser?.id ?? null;
  const listLogsRef = useRef(listDeletionAuditLogs);
  const requestSequence = useRef(0);
  const [filters, setFilters] = useState<DeletionAuditLogFilters>({});
  const [page, setPage] = useState(1);
  const [retryVersion, setRetryVersion] = useState(0);
  const [status, setStatus] = useState<LoadStatus>("idle");
  const [result, setResult] = useState<DeletionAuditLogPage>(EMPTY_PAGE);
  const [selected, setSelected] = useState<DeletionAuditLog | null>(null);

  useEffect(() => {
    listLogsRef.current = listDeletionAuditLogs;
  }, [listDeletionAuditLogs]);

  const request = useMemo(
    () => ({ ...filters, page, pageSize: PAGE_SIZE }),
    [filters, page],
  );

  useEffect(() => {
    if (!allowed || !currentUserId) return;
    const sequence = ++requestSequence.current;

    void Promise.resolve(listLogsRef.current(request))
      .then((next) => {
        if (sequence !== requestSequence.current) return;
        setResult(next);
        setStatus("ready");
      })
      .catch(() => {
        if (sequence !== requestSequence.current) return;
        setStatus("error");
      });

    return () => {
      requestSequence.current += 1;
    };
  }, [allowed, currentUserId, request, retryVersion]);

  const departments = useMemo(
    () => [...allDepartments].sort((left, right) => left.displayOrder - right.displayOrder),
    [allDepartments],
  );
  const actors = useMemo(
    () => [...allUsers].sort((left, right) => left.fullName.localeCompare(right.fullName, "ar")),
    [allUsers],
  );
  const hasActiveFilters = Object.values(filters).some(Boolean);
  const pageCount = Math.max(1, Math.ceil(result.total / PAGE_SIZE));

  function updateFilter(key: keyof DeletionAuditLogFilters, value: string) {
    setStatus("pending");
    setFilters((current) => ({
      ...current,
      [key]: value || undefined,
    }) as DeletionAuditLogFilters);
    setPage(1);
  }

  function resetFilters() {
    setStatus("pending");
    setFilters({});
    setPage(1);
  }

  if (!allowed) {
    return (
      <EmptyState
        icon={<ShieldAlert className="size-6" />}
        title="هذه الصفحة غير متاحة"
        description="سجلات الحذف متاحة للإدارة العامة ومدير المنصة فقط."
      />
    );
  }

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="سجل رقابي للقراءة فقط"
        icon={FileClock}
        title="سجلات الحذف"
        description="راجع العناصر المحذوفة وبياناتها التاريخية وقت الحذف دون فتح العنصر المحذوف أو تغييره."
      />

      <Card>
        <CardContent className="space-y-4 p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-black text-[#123F5D]">تخصيص السجل</h2>
              <p className="mt-1 text-xs text-slate-400">تُطبّق الفلاتر على الخادم قبل جلب الصفحة.</p>
            </div>
            <Button
              leadingIcon={<FilterX className="size-4" />}
              onClick={resetFilters}
              size="sm"
              variant="ghost"
            >
              مسح الفلاتر
            </Button>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <FormField label="نوع العنصر">
              <Select
                onChange={(event) => updateFilter("entityType", event.target.value)}
                value={filters.entityType ?? ""}
              >
                <option value="">كل العناصر</option>
                <option value="task">مهمة</option>
                <option value="goal">هدف</option>
              </Select>
            </FormField>
            <FormField label="القسم">
              <Select
                onChange={(event) => updateFilter("departmentId", event.target.value)}
                value={filters.departmentId ?? ""}
              >
                <option value="">كل الأقسام</option>
                {departments.map((department) => (
                  <option key={department.id} value={department.id}>{department.name}</option>
                ))}
              </Select>
            </FormField>
            <FormField label="المنفّذ">
              <Select
                onChange={(event) => updateFilter("actorId", event.target.value)}
                value={filters.actorId ?? ""}
              >
                <option value="">كل المنفّذين</option>
                {actors.map((actor) => (
                  <option key={actor.id} value={actor.id}>{actor.fullName}</option>
                ))}
              </Select>
            </FormField>
            <FormField label="دور المنفّذ">
              <Select
                onChange={(event) => updateFilter("actorRole", event.target.value)}
                value={filters.actorRole ?? ""}
              >
                <option value="">كل الأدوار</option>
                <option value="super_admin">مدير المنصة</option>
                <option value="department_supervisor">مشرف القسم</option>
              </Select>
            </FormField>
            <FormField label="من تاريخ">
              <Input
                max={filters.dateTo}
                onChange={(event) => updateFilter("dateFrom", event.target.value)}
                type="date"
                value={filters.dateFrom ?? ""}
              />
            </FormField>
            <FormField label="إلى تاريخ">
              <Input
                min={filters.dateFrom}
                onChange={(event) => updateFilter("dateTo", event.target.value)}
                type="date"
                value={filters.dateTo ?? ""}
              />
            </FormField>
            <FormField label="سبب الحذف">
              <Select
                onChange={(event) => updateFilter("reasonCode", event.target.value)}
                value={filters.reasonCode ?? ""}
              >
                <option value="">كل الأسباب</option>
                {Object.entries(DELETION_AUDIT_REASON_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>{label}</option>
                ))}
              </Select>
            </FormField>
            <FormField label="نوع الحذف">
              <Select
                onChange={(event) => updateFilter("deleteMode", event.target.value)}
                value={filters.deleteMode ?? ""}
              >
                <option value="">كل الأنواع</option>
                <option value="soft">حذف عادي</option>
                <option value="hard">حذف صيانة</option>
              </Select>
            </FormField>
          </div>
        </CardContent>
      </Card>

      <div aria-live="polite">
        {status === "idle" || status === "pending" ? (
          <TableSkeleton columns={8} rows={6} />
        ) : status === "error" ? (
          <EmptyState
            action={(
              <Button
                leadingIcon={<RefreshCw className="size-4" />}
                onClick={() => {
                  setStatus("pending");
                  setRetryVersion((value) => value + 1);
                }}
                variant="outline"
              >
                إعادة المحاولة
              </Button>
            )}
            icon={<ShieldAlert className="size-6" />}
            title="تعذر تحميل سجلات الحذف"
            description="تحقق من الاتصال أو من جاهزية قاعدة بيانات Staging ثم أعد المحاولة."
          />
        ) : result.items.length === 0 ? (
          <EmptyState
            icon={<FileClock className="size-6" />}
            title="لا توجد سجلات حذف"
            description={hasActiveFilters
              ? "لا توجد نتائج مطابقة للفلاتر المحددة."
              : "لا توجد سجلات حذف حتى الآن."}
          />
        ) : (
          <Card className="overflow-hidden">
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full min-w-[1040px] border-collapse text-right text-sm">
                <thead className="bg-slate-50 text-xs font-bold text-slate-600">
                  <tr>
                    <th className="border-b border-slate-200 px-4 py-3.5">العنصر</th>
                    <th className="border-b border-slate-200 px-4 py-3.5">العنوان المحفوظ</th>
                    <th className="border-b border-slate-200 px-4 py-3.5">القسم</th>
                    <th className="border-b border-slate-200 px-4 py-3.5">المنفّذ</th>
                    <th className="border-b border-slate-200 px-4 py-3.5">الحالة / الاعتماد</th>
                    <th className="border-b border-slate-200 px-4 py-3.5">وقت الحذف</th>
                    <th className="border-b border-slate-200 px-4 py-3.5">السبب</th>
                    <th className="border-b border-slate-200 px-4 py-3.5">التفاصيل</th>
                  </tr>
                </thead>
                <tbody>
                  {result.items.map((item) => (
                    <tr className="transition-colors hover:bg-slate-50/80" key={item.id}>
                      <td className="border-b border-slate-100 px-4 py-3.5"><AuditBadges item={item} /></td>
                      <td className="max-w-64 border-b border-slate-100 px-4 py-3.5 font-bold text-[#123F5D]">
                        <span className="line-clamp-2">{item.entityTitleSnapshot}</span>
                      </td>
                      <td className="border-b border-slate-100 px-4 py-3.5 text-slate-600">{item.departmentNameSnapshot}</td>
                      <td className="border-b border-slate-100 px-4 py-3.5">
                        <p className="font-semibold text-slate-700">{item.deletedByNameSnapshot}</p>
                        <p className="mt-1 text-[11px] text-slate-400">{getDeletionAuditRoleLabel(item.deletedByRole)}</p>
                      </td>
                      <td className="border-b border-slate-100 px-4 py-3.5 text-slate-600">{statusLabel(item)}</td>
                      <td className="whitespace-nowrap border-b border-slate-100 px-4 py-3.5 text-slate-600">{formatAuditDate(item.deletedAt)}</td>
                      <td className="border-b border-slate-100 px-4 py-3.5 text-slate-600">{DELETION_AUDIT_REASON_LABELS[item.deleteReasonCode]}</td>
                      <td className="border-b border-slate-100 px-4 py-3.5">
                        <Button
                          leadingIcon={<Eye className="size-4" />}
                          onClick={() => setSelected(item)}
                          size="sm"
                          variant="outline"
                        >
                          عرض التفاصيل
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="divide-y divide-slate-100 md:hidden">
              {result.items.map((item) => (
                <article className="space-y-3 p-4" key={item.id}>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="line-clamp-2 text-sm font-black text-[#123F5D]">{item.entityTitleSnapshot}</p>
                      <p className="mt-1 text-xs text-slate-400">{item.departmentNameSnapshot}</p>
                    </div>
                    <AuditBadges item={item} />
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <p className="text-slate-500"><span className="block text-[10px] text-slate-400">المنفّذ</span>{item.deletedByNameSnapshot}</p>
                    <p className="text-slate-500"><span className="block text-[10px] text-slate-400">وقت الحذف</span>{formatAuditDate(item.deletedAt)}</p>
                    <p className="col-span-2 text-slate-500"><span className="block text-[10px] text-slate-400">الحالة / الاعتماد</span>{statusLabel(item)}</p>
                  </div>
                  <Button fullWidth onClick={() => setSelected(item)} size="sm" variant="outline">
                    عرض التفاصيل
                  </Button>
                </article>
              ))}
            </div>
          </Card>
        )}
      </div>

      {status === "ready" && result.total > 0 ? (
        <div className="flex flex-col items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-xs text-slate-500 sm:flex-row">
          <span>
            عرض {result.items.length.toLocaleString("ar-SA")} من {result.total.toLocaleString("ar-SA")} سجل — صفحة {page.toLocaleString("ar-SA")} من {pageCount.toLocaleString("ar-SA")}
          </span>
          <div className="flex items-center gap-2" dir="ltr">
            <Button
              aria-label="الصفحة السابقة"
              disabled={page <= 1}
              onClick={() => {
                setStatus("pending");
                setPage((value) => Math.max(1, value - 1));
              }}
              size="icon"
              variant="outline"
            >
              <ChevronLeft className="size-4" />
            </Button>
            <Button
              aria-label="الصفحة التالية"
              disabled={page >= pageCount}
              onClick={() => {
                setStatus("pending");
                setPage((value) => Math.min(pageCount, value + 1));
              }}
              size="icon"
              variant="outline"
            >
              <ChevronRight className="size-4" />
            </Button>
          </div>
        </div>
      ) : null}

      <Modal
        description="نسخة تاريخية ثابتة من بيانات العنصر والمنفّذ عند تنفيذ الحذف."
        onOpenChange={(open) => { if (!open) setSelected(null); }}
        open={Boolean(selected)}
        size="xl"
        title="تفاصيل سجل الحذف"
      >
        {selected ? <DeletionAuditDetails item={selected} /> : null}
      </Modal>
    </div>
  );
}
