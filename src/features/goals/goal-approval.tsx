"use client";

import {
  CheckCircle2,
  ClipboardCheck,
  Clock3,
  Eye,
  MessageSquareWarning,
  RotateCcw,
  ShieldCheck,
  Trash2,
  XCircle,
} from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { useGoalApprovalAccess } from "@/data/providers/goal-approval-access";
import { useData } from "@/data/providers/data-provider";
import { PageHeader } from "@/components/page-header";
import {
  Badge,
  Button,
  Card,
  CardContent,
  EmptyState,
  FormField,
  Modal,
  Textarea,
} from "@/components/ui";
import { formatArabicDate } from "@/lib/date-utils";
import { canDeletePendingGoal } from "@/lib/permissions";
import { getPendingGoalDeletionRelationshipError } from "@/lib/goal-deletion";
import { PendingGoalDeletionDialog } from "@/features/goals/pending-goal-deletion-dialog";
import {
  GOAL_APPROVAL_EVENT_LABELS,
  GOAL_APPROVAL_STATUS_LABELS,
  GOAL_TYPE_LABELS,
  type Goal,
  type GoalApprovalStatus,
} from "@/types";

const approvalVariants: Record<GoalApprovalStatus, "neutral" | "amber" | "green" | "blue" | "red"> = {
  draft: "neutral",
  pending: "amber",
  approved: "green",
  changes_requested: "blue",
  rejected: "red",
};

export function GoalApprovalBadge({ status }: { status: GoalApprovalStatus }) {
  return <Badge variant={approvalVariants[status]} dot>{GOAL_APPROVAL_STATUS_LABELS[status]}</Badge>;
}

type ReviewDecision = "changes_requested" | "rejected";

export function GoalApprovalsPage() {
  const {
    currentUser,
    goals,
    allGoals,
    allTasks,
    departments,
    users,
    goalApprovalEvents,
    reviewGoalApproval,
  } = useData();
  const [reviewTarget, setReviewTarget] = useState<{ goal: Goal; decision: ReviewDecision } | null>(null);
  const [deletionTarget, setDeletionTarget] = useState<Goal | null>(null);
  const [note, setNote] = useState("");
  const [workingId, setWorkingId] = useState<string | null>(null);
  const allowed = useGoalApprovalAccess();
  const pendingGoals = useMemo(
    () => goals
      .filter((goal) => !goal.deletedAt && !goal.archivedAt && goal.approvalStatus === "pending")
      .sort((a, b) => (b.submittedAt ?? b.updatedAt).localeCompare(a.submittedAt ?? a.updatedAt)),
    [goals],
  );
  const recentEvents = useMemo(
    () => [...goalApprovalEvents].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 12),
    [goalApprovalEvents],
  );

  async function approve(goal: Goal) {
    try {
      setWorkingId(goal.id);
      await reviewGoalApproval(goal.id, "approved");
      toast.success("تم اعتماد الهدف وأصبح متاحًا لبدء العمل وربط المهام");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر اعتماد الهدف");
    } finally {
      setWorkingId(null);
    }
  }

  async function submitReview() {
    if (!reviewTarget) return;
    if (note.trim().length < 3) {
      toast.error("اكتب سببًا واضحًا من 3 أحرف على الأقل");
      return;
    }
    try {
      setWorkingId(reviewTarget.goal.id);
      await reviewGoalApproval(reviewTarget.goal.id, reviewTarget.decision, note);
      toast.success(reviewTarget.decision === "rejected" ? "تم رفض الهدف مع حفظ السبب" : "أعيد الهدف للمشرف لإجراء التعديلات");
      setReviewTarget(null);
      setNote("");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر حفظ قرار الاعتماد");
    } finally {
      setWorkingId(null);
    }
  }

  if (!allowed) {
    return (
      <Card>
        <CardContent className="py-20 text-center">
          <ShieldCheck className="mx-auto h-11 w-11 text-slate-300" />
          <h1 className="mt-4 text-lg font-black text-[#123F5D]">لا تملك صلاحية اعتماد الأهداف</h1>
          <p className="mt-2 text-sm text-slate-500">يحدد مدير النظام جهة الاعتماد من إعدادات النظام.</p>
        </CardContent>
      </Card>
    );
  }

  return (
    <div>
      <PageHeader
        eyebrow="الحوكمة والمتابعة"
        title="طلبات اعتماد الأهداف"
        description="راجع أهداف الأقسام قبل أن تبدأ، ثم اعتمدها أو أعدها للتعديل أو ارفضها مع توضيح السبب."
        icon={ClipboardCheck}
        actions={<Badge variant={pendingGoals.length ? "amber" : "green"} dot>{pendingGoals.length} بانتظار القرار</Badge>}
      />

      <div className="grid gap-5 xl:grid-cols-[1fr_360px]">
        <div className="space-y-3">
          {pendingGoals.length ? pendingGoals.map((goal) => {
            const department = departments.find((item) => item.id === goal.departmentId);
            const owner = users.find((item) => item.id === goal.ownerId);
            const creator = users.find((item) => item.id === goal.createdBy);
            const selfSubmitted = currentUser?.role !== "super_admin" && currentUser?.id === goal.createdBy;
            const deletable = canDeletePendingGoal(currentUser, goal);
            const deletionBlockReason = deletable
              ? getPendingGoalDeletionRelationshipError(goal.id, allGoals, allTasks)
              : null;
            return (
              <Card key={goal.id} className="border-amber-100">
                <CardContent className="p-5">
                  <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-start">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <GoalApprovalBadge status={goal.approvalStatus} />
                        <Badge variant="navy">{GOAL_TYPE_LABELS[goal.type]}</Badge>
                        <Badge variant="outline">{department?.name ?? "—"}</Badge>
                      </div>
                      <Link href={`/goals/${goal.id}`} className="mt-3 block text-base font-black text-[#123F5D] hover:text-[#2F80ED]">{goal.title}</Link>
                      <p className="mt-2 line-clamp-2 text-xs leading-6 text-slate-500">{goal.description}</p>
                      <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-[10px] text-slate-400">
                        <span>المنشئ: {creator?.fullName ?? "—"}</span>
                        <span>المسؤول: {owner?.fullName ?? "—"}</span>
                        <span>أُرسل: {formatArabicDate(goal.submittedAt ?? goal.updatedAt, "d MMM yyyy، HH:mm")}</span>
                      </div>
                    </div>
                    <div className="flex shrink-0 flex-wrap items-center gap-2">
                      <Link className="focus-ring inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-xs font-bold text-slate-600" href={`/goals/${goal.id}`}><Eye className="h-3.5 w-3.5" /> التفاصيل</Link>
                      <Button size="sm" variant="success" disabled={selfSubmitted} loading={workingId === goal.id} leadingIcon={<CheckCircle2 className="h-3.5 w-3.5" />} onClick={() => approve(goal)}>اعتماد</Button>
                      <Button size="sm" variant="outline" disabled={selfSubmitted} leadingIcon={<RotateCcw className="h-3.5 w-3.5" />} onClick={() => { setReviewTarget({ goal, decision: "changes_requested" }); setNote(""); }}>إعادة للتعديل</Button>
                      <Button size="sm" variant="danger" disabled={selfSubmitted} leadingIcon={<XCircle className="h-3.5 w-3.5" />} onClick={() => { setReviewTarget({ goal, decision: "rejected" }); setNote(""); }}>رفض</Button>
                      {deletable ? (
                        <Button
                          size="sm"
                          variant="danger"
                          disabled={Boolean(deletionBlockReason)}
                          title={deletionBlockReason ?? "حذف الهدف"}
                          leadingIcon={<Trash2 className="h-3.5 w-3.5" />}
                          onClick={() => setDeletionTarget(goal)}
                        >
                          حذف الهدف
                        </Button>
                      ) : null}
                    </div>
                  </div>
                  {selfSubmitted ? <p className="mt-3 rounded-xl bg-amber-50 px-3 py-2 text-[10px] font-bold text-amber-700">لا يمكن للمفوّض اعتماد هدف أنشأه بنفسه. يستطيع مدير النظام اتخاذ القرار.</p> : null}
                </CardContent>
              </Card>
            );
          }) : (
            <EmptyState icon={<CheckCircle2 className="h-6 w-6" />} title="لا توجد أهداف بانتظار الاعتماد" description="كل طلبات الاعتماد الحالية تمت معالجتها." />
          )}
        </div>

        <Card className="h-fit">
          <CardContent className="p-5">
            <div className="flex items-center gap-2"><Clock3 className="h-4 w-4 text-[#2F80ED]" /><h2 className="text-sm font-black text-[#123F5D]">أحدث قرارات الاعتماد</h2></div>
            <div className="mt-4 space-y-3">
              {recentEvents.length ? recentEvents.map((event) => {
                const eventGoal = goals.find((goal) => goal.id === event.goalId);
                const actor = users.find((user) => user.id === event.actorId);
                return (
                  <div key={event.id} className="border-r-2 border-blue-100 pr-3">
                    <p className="text-xs font-black text-[#123F5D]">{GOAL_APPROVAL_EVENT_LABELS[event.eventType]}</p>
                    <p className="mt-1 line-clamp-1 text-[10px] text-slate-500">{eventGoal?.title ?? "هدف"}</p>
                    <p className="mt-1 text-[9px] text-slate-400">{actor?.fullName ?? "النظام"} • {formatArabicDate(event.createdAt, "d MMM، HH:mm")}</p>
                  </div>
                );
              }) : <p className="py-8 text-center text-xs text-slate-400">لا يوجد سجل بعد.</p>}
            </div>
          </CardContent>
        </Card>
      </div>

      <Modal
        open={Boolean(reviewTarget)}
        onOpenChange={(open) => { if (!open) { setReviewTarget(null); setNote(""); } }}
        title={reviewTarget?.decision === "rejected" ? "رفض الهدف" : "إعادة الهدف للتعديل"}
        description={reviewTarget?.goal.title}
        size="sm"
        footer={<><Button variant="outline" onClick={() => setReviewTarget(null)}>إلغاء</Button><Button variant={reviewTarget?.decision === "rejected" ? "danger" : "warning"} loading={Boolean(workingId)} leadingIcon={<MessageSquareWarning className="h-4 w-4" />} onClick={submitReview}>حفظ القرار</Button></>}
      >
        <FormField label="سبب القرار" required hint="سيظهر هذا النص لمشرف القسم داخل تفاصيل الهدف.">
          <Textarea data-modal-autofocus value={note} onChange={(event) => setNote(event.target.value)} placeholder="اكتب ملاحظة واضحة تساعد المشرف على معرفة المطلوب..." />
        </FormField>
      </Modal>
      {deletionTarget ? (
        <PendingGoalDeletionDialog
          goal={deletionTarget}
          open={Boolean(deletionTarget)}
          onOpenChange={(open) => { if (!open) setDeletionTarget(null); }}
        />
      ) : null}
    </div>
  );
}
