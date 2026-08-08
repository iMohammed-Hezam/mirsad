"use client";

import { ArrowLeft, Building2, CornerDownLeft, Route, Send } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { PageHeader } from "@/components/page-header";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  EmptyState,
  FormField,
  Modal,
  Select,
  Textarea,
} from "@/components/ui";
import { useData } from "@/data/providers/data-provider";
import { formatArabicDate } from "@/lib/date-utils";
import { canReviewTaskRouting } from "@/lib/permissions";
import { TASK_PRIORITY_LABELS, type Task } from "@/types";

function RoutingReviewModal({
  task,
  open,
  onOpenChange,
}: {
  task: Task | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { departments, users, reviewTaskRouting } = useData();
  const [decision, setDecision] = useState<"routed_external" | "returned_internal">("routed_external");
  const [supervisorId, setSupervisorId] = useState("");
  const [note, setNote] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const requestedDepartmentId = task?.requestedExecutingDepartmentId ?? "";
  const supervisors = useMemo(
    () => users.filter(
      (user) =>
        user.isActive &&
        user.role === "department_supervisor" &&
        user.departmentIds.includes(requestedDepartmentId),
    ),
    [requestedDepartmentId, users],
  );

  if (!task) return null;
  const activeTask = task;
  const requestedDepartment = departments.find((item) => item.id === requestedDepartmentId);
  const effectiveSupervisorId = supervisors.some((user) => user.id === supervisorId)
    ? supervisorId
    : supervisors.length === 1
      ? supervisors[0].id
      : "";

  async function submit() {
    if (decision === "routed_external" && !effectiveSupervisorId) {
      toast.error("اختر المشرف المستلم");
      return;
    }
    if (decision === "returned_internal" && note.trim().length < 5) {
      toast.error("اكتب سبب الإعادة بوضوح، بما لا يقل عن 5 أحرف");
      return;
    }
    setSubmitting(true);
    try {
      await reviewTaskRouting(activeTask.id, {
        decision,
        responsibleSupervisorId: decision === "routed_external" ? effectiveSupervisorId : null,
        note: note.trim(),
      });
      toast.success(
        decision === "routed_external"
          ? `وُجهت المهمة إلى ${requestedDepartment?.name ?? "القسم المطلوب"}`
          : "أُعيدت المهمة إلى القسم المنشئ مع السبب",
      );
      onOpenChange(false);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر توجيه المهمة");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title="توجيه المهمة المشتركة"
      description={task.title}
      size="lg"
    >
      <div className="space-y-5">
        <div className="grid gap-3 sm:grid-cols-2">
          <button
            className={`rounded-2xl border p-4 text-right transition ${decision === "routed_external" ? "border-[#2F80ED] bg-blue-50" : "border-slate-200"}`}
            onClick={() => setDecision("routed_external")}
            type="button"
          >
            <Send className="mb-3 h-5 w-5 text-[#2F80ED]" />
            <p className="text-sm font-black text-[#123F5D]">توجيه للقسم المطلوب</p>
            <p className="mt-1 text-xs leading-6 text-slate-500">تصل للمشرف المستلم وتبدأ دورة التنفيذ.</p>
          </button>
          <button
            className={`rounded-2xl border p-4 text-right transition ${decision === "returned_internal" ? "border-[#D99A1E] bg-amber-50" : "border-slate-200"}`}
            onClick={() => setDecision("returned_internal")}
            type="button"
          >
            <CornerDownLeft className="mb-3 h-5 w-5 text-[#D99A1E]" />
            <p className="text-sm font-black text-[#123F5D]">إعادتها للقسم المنشئ</p>
            <p className="mt-1 text-xs leading-6 text-slate-500">يجب توضيح سبب تنفيذها داخل قسمها الأصلي.</p>
          </button>
        </div>

        {decision === "routed_external" ? (
          <FormField
            label={`المشرف المستلم — ${requestedDepartment?.name ?? "القسم المطلوب"}`}
            required
            hint={supervisors.length === 1 ? "حُدد تلقائيًا لأن للقسم مشرفًا واحدًا." : "اختر أحد المشرفين الفعالين في القسم."}
          >
            <Select value={effectiveSupervisorId} onChange={(event) => setSupervisorId(event.target.value)}>
              <option value="">اختر المشرف</option>
              {supervisors.map((user) => <option key={user.id} value={user.id}>{user.fullName}</option>)}
            </Select>
          </FormField>
        ) : (
          <FormField label="سبب الإعادة" required hint="سيظهر السبب لمشرف القسم المنشئ داخل المهمة والإشعار.">
            <Textarea value={note} onChange={(event) => setNote(event.target.value)} rows={4} placeholder="مثال: تنفذ داخل قسمكم لارتباطها المباشر بالهدف الحالي..." />
          </FormField>
        )}

        <div className="flex justify-end gap-2 border-t border-slate-100 pt-4">
          <Button variant="outline" onClick={() => onOpenChange(false)}>إلغاء</Button>
          <Button loading={submitting} onClick={() => void submit()} leadingIcon={decision === "routed_external" ? <Send className="h-4 w-4" /> : <CornerDownLeft className="h-4 w-4" />}>
            {decision === "routed_external" ? "اعتماد التوجيه" : "إعادة مع السبب"}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

export function TaskRoutingPage() {
  const { currentUser, allTasks, departments, users } = useData();
  const [selected, setSelected] = useState<Task | null>(null);
  const pending = allTasks
    .filter((task) => canReviewTaskRouting(currentUser, task))
    .sort((a, b) => (b.routingSubmittedAt ?? b.createdAt).localeCompare(a.routingSubmittedAt ?? a.createdAt));

  if (!currentUser || !["admin", "management"].includes(currentUser.role)) {
    return <EmptyState title="صفحة غير متاحة" description="توجيه المهام المشتركة متاح للإدارة فقط." />;
  }

  return (
    <div>
      <PageHeader
        eyebrow="الإدارة العامة"
        title="توجيه المهام المشتركة"
        description="راجع طلبات الأقسام وحدد القسم والمشرف الذي سيستلم التنفيذ، أو أعدها للقسم المنشئ مع السبب."
        icon={Route}
        actions={<Badge variant={pending.length ? "amber" : "green"}>{pending.length} بانتظار التوجيه</Badge>}
      />

      {pending.length ? (
        <div className="space-y-4">
          {pending.map((task) => {
            const source = departments.find((item) => item.id === task.requestingDepartmentId);
            const requested = departments.find((item) => item.id === task.requestedExecutingDepartmentId);
            const creator = users.find((user) => user.id === task.createdBy);
            return (
              <Card key={task.id} className="border-amber-100">
                <CardHeader className="flex-row items-start justify-between gap-4">
                  <div>
                    <div className="mb-2 flex flex-wrap gap-2">
                      <Badge variant="amber" dot>بانتظار قرار الإدارة</Badge>
                      <Badge variant={task.priority === "high" ? "amber" : "outline"}>أولوية {TASK_PRIORITY_LABELS[task.priority]}</Badge>
                    </div>
                    <CardTitle>{task.title}</CardTitle>
                    <p className="mt-2 text-xs leading-6 text-slate-500">{task.notes || "لا توجد ملاحظات إضافية."}</p>
                  </div>
                  <Button onClick={() => setSelected(task)} leadingIcon={<Route className="h-4 w-4" />}>مراجعة وتوجيه</Button>
                </CardHeader>
                <CardContent>
                  <div className="grid gap-3 rounded-2xl bg-slate-50 p-4 text-xs sm:grid-cols-4">
                    <div><p className="text-slate-400">القسم المنشئ</p><p className="mt-1 font-black text-[#123F5D]">{source?.name ?? "—"}</p></div>
                    <div><p className="text-slate-400">القسم المطلوب</p><p className="mt-1 font-black text-[#123F5D]">{requested?.name ?? "—"}</p></div>
                    <div><p className="text-slate-400">مقدم الطلب</p><p className="mt-1 font-black text-[#123F5D]">{creator?.fullName ?? "—"}</p></div>
                    <div><p className="text-slate-400">تاريخ الإرسال</p><p className="mt-1 font-black text-[#123F5D]">{formatArabicDate(task.routingSubmittedAt ?? task.createdAt, "d MMM، HH:mm")}</p></div>
                  </div>
                  <Link href={`/tasks/${task.id}`} className="mt-4 inline-flex items-center gap-2 text-xs font-black text-[#2F80ED]">فتح التفاصيل <ArrowLeft className="h-4 w-4" /></Link>
                </CardContent>
              </Card>
            );
          })}
        </div>
      ) : (
        <EmptyState icon={<Building2 className="h-6 w-6" />} title="لا توجد مهام بانتظار التوجيه" description="ستظهر هنا أي مهمة يطلب مشرف قسم مشاركة قسم آخر في تنفيذها." />
      )}

      <RoutingReviewModal key={selected?.id ?? "none"} task={selected} open={Boolean(selected)} onOpenChange={(open) => !open && setSelected(null)} />
    </div>
  );
}
