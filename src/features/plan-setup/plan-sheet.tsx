import { useEffect, useState } from "react";
import { Check, Pencil, Save } from "lucide-react";
import { Button, ConfirmDialog, Modal } from "@/components/ui";
import { ReviewActions } from "./management-review";
import { ObjectiveGroup, PlanSummary, PlanTaskTable } from "./plan-details";
import { PlanEditor } from "./plan-editor";
import { PlanSection } from "./plan-section";
import { planDates, planCounts, weeklyPlanValidation, type PlanStatus, type WeeklyPlan } from "./weekly-plan";

export function PlanSheet({ plan, departmentName, members, management, unsavedCopy, onClose, onSave }: {
  plan: WeeklyPlan; departmentName: string; members: string[]; management: boolean; unsavedCopy: boolean; onClose: () => void; onSave: (plan: WeeklyPlan) => void;
}) {
  const [draft, setDraft] = useState(plan);
  const [editing, setEditing] = useState(!management && !plan.objectives.length && plan.status === "draft");
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [confirmation, setConfirmation] = useState<{
    title: string; description: string; action: "delete" | "discard"; confirm: () => void;
  } | null>(null);
  const editable = !management && (plan.status === "draft" || plan.status === "returned");
  const reviewable = management && plan.status === "pending";
  const counts = planCounts(draft);
  const dates = planDates(draft.start);

  const submissionIssue = editable ? weeklyPlanValidation(draft, true) : "";
  const dirty = unsavedCopy || JSON.stringify(draft) !== JSON.stringify(plan) || reason !== "";

  useEffect(() => {
    if (!dirty) return;
    const warnOnLeave = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warnOnLeave);
    return () => window.removeEventListener("beforeunload", warnOnLeave);
  }, [dirty]);

  function requestClose() {
    if (!dirty) return onClose();
    setConfirmation({
      title: "تغييرات غير محفوظة", description: "هل تريد إغلاق الخطة وتجاهل التغييرات؟",
      action: "discard", confirm: onClose,
    });
  }

  function save(status: PlanStatus) {
    const issue = editable ? weeklyPlanValidation(draft, status === "pending") : "";
    if (issue) {
      setError(issue);
      return;
    }
    if (reviewable && status === "returned" && !reason.trim()) {
      setError("اكتب سبب إعادة الخطة إلى المشرف.");
      return;
    }
    onSave({ ...draft, status, reviewNote: reviewable ? reason.trim() : draft.reviewNote });
  }

  return <>
    <Modal open placement="bottom" size="xl" title={reviewable ? "مراجعة الخطة الأسبوعية" : editing ? "إعداد الخطة الأسبوعية" : "تفاصيل الخطة الأسبوعية"}
      description={`إعداد ${plan.author} · قسم ${departmentName}`} onOpenChange={requestClose}
      footer={<div className="w-full space-y-2">
        {error ? <p role="alert" className="text-xs font-semibold text-danger">{error}</p> :
          submissionIssue && <p id="plan-submit-hint" className="text-xs text-slate-600">{submissionIssue}</p>}
        {reviewable ? <ReviewActions counts={counts} reason={reason} onReasonChange={value => { setReason(value); setError(""); }}
          onApprove={() => save("approved")} onReturn={() => save("returned")} onClose={requestClose} /> :
        <div className="flex flex-wrap items-center gap-2">
          {editable && <>
            <Button size="sm" variant="primary" disabled={!!submissionIssue} aria-describedby={submissionIssue && !error ? "plan-submit-hint" : undefined} leadingIcon={<Check size={15} />} onClick={() => save("pending")}>رفع الخطة للاعتماد</Button>
            <Button size="sm" variant="outline" leadingIcon={<Save size={15} />} onClick={() => save(plan.status)}>حفظ المسودة</Button>
          </>}
          <Button size="sm" variant="ghost" onClick={requestClose}>إغلاق</Button>
        </div>}
      </div>}>
      <div className="space-y-3">
        <PlanSummary start={draft.start} status={draft.status} counts={counts} />
        {draft.reviewNote && <p className="rounded-xl bg-[var(--amber-soft)] p-3 text-sm"><b>{draft.status === "returned" ? "سبب الإعادة للتعديل" : "ملاحظة الإدارة"} · </b>{draft.reviewNote}</p>}
        {editing ? <PlanEditor plan={draft} members={members} onChange={value => { setDraft(value); setError(""); }}
          confirmDelete={(title, description, confirm) => setConfirmation({ title, description, action: "delete", confirm })} /> : <>
          <PlanSection kind="objectives" empty={!draft.objectives.length} action={editable &&
            <Button variant="ghost" size="sm" leadingIcon={<Pencil size={14} />} onClick={() => setEditing(true)}>تعديل الخطة</Button>}>
            {draft.objectives.map(goal => <ObjectiveGroup key={goal.id} objective={goal} dates={dates} />)}
          </PlanSection>
          <PlanSection kind="routines" empty={!draft.routines.length}>
            <div className="overflow-hidden rounded-xl border border-slate-200">
              <PlanTaskTable tasks={draft.routines} dates={dates} routines label="المهام الروتينية" />
            </div>
          </PlanSection>
        </>}
      </div>
    </Modal>
    {confirmation && <ConfirmDialog open title={confirmation.title} description={confirmation.description}
      cancelLabel="إلغاء" confirmLabel={confirmation.action === "delete" ? "تأكيد الحذف" : "تجاهل التغييرات"}
      confirmVariant={confirmation.action === "delete" ? "danger" : "outline"}
      onOpenChange={() => setConfirmation(null)} onConfirm={confirmation.confirm} />}
  </>;
}
