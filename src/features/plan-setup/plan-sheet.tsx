import { useEffect, useRef, useState } from "react";
import { Check, Pencil, Save } from "lucide-react";
import { Button, ConfirmDialog, Modal } from "@/components/ui";
import { ReviewActions } from "./management-review";
import { ObjectiveGroup, PlanSummary, PlanTaskTable } from "./plan-details";
import { PlanEditor } from "./plan-editor";
import { PlanSection } from "./plan-section";
import { planDates, planCounts, weeklyPlanValidation, type PlanPerson, type PlanStatus, type WeeklyPlan } from "./weekly-plan";

export function PlanSheet({ plan, departmentName, members, management, live, unsavedCopy, onClose, onSave }: {
  plan: WeeklyPlan; departmentName: string; members: (string | PlanPerson)[]; live?: {
    canApprove: boolean; canEdit: boolean; owners: PlanPerson[]; names: Record<string,string>; validate: typeof weeklyPlanValidation;
    revise: () => Promise<void>; reload: () => Promise<void>;
  }; management: boolean; unsavedCopy: boolean; onClose: () => void; onSave: (plan: WeeklyPlan) => void | Promise<void>;
}) {
  const [draft, setDraft] = useState(plan);
  const [editing, setEditing] = useState(!management && (!live || live.canEdit) && !plan.objectives.length && plan.status === "draft");
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [confirmation, setConfirmation] = useState<{
    title: string; description: string; action: "delete" | "discard"; confirm: () => void;
  } | null>(null);
  const running = useRef(false);
  const [busy,setBusy] = useState(false);
  const validate = live?.validate ?? weeklyPlanValidation;
  const editable = !management && (!live || live.canEdit) && (plan.status === "draft" || (!live && plan.status === "returned"));
  const reviewable = management && plan.status === "pending";
  const counts = planCounts(draft);
  const dates = planDates(draft.start);

  const submissionIssue = editable ? validate(draft, true) : "";
  const dirty = unsavedCopy || JSON.stringify(draft) !== JSON.stringify(plan) || reason !== "";

  useEffect(() => {
    if (!dirty) return;
    const warnOnLeave = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warnOnLeave);
    return () => window.removeEventListener("beforeunload", warnOnLeave);
  }, [dirty]);

  function requestClose() {
    if (running.current) return;
    if (!dirty) return onClose();
    setConfirmation({
      title: "تغييرات غير محفوظة", description: "هل تريد إغلاق الخطة وتجاهل التغييرات؟",
      action: "discard", confirm: onClose,
    });
  }

  async function perform(operation: () => void | Promise<void>) {
    if (running.current) return;
    running.current = true;
    setBusy(true); setError("");
    try { await operation(); }
    catch (e) { setError(e instanceof Error ? e.message : "تعذر إتمام الطلب."); }
    finally { running.current = false; setBusy(false); }
  }

  function save(status: PlanStatus) {
    const issue = editable ? validate(draft, status === "pending") : "";
    if (issue) {
      setError(issue);
      return;
    }
    if (reviewable && status === "returned" && !reason.trim()) {
      setError("اكتب سبب إعادة الخطة إلى المشرف.");
      return;
    }
    void perform(() => onSave({ ...draft, status, reviewNote: reviewable ? reason.trim() : draft.reviewNote }));
  }

  return <>
    <Modal open placement="bottom" size="xl" title={reviewable ? "مراجعة الخطة الأسبوعية" : editing ? "إعداد الخطة الأسبوعية" : "تفاصيل الخطة الأسبوعية"}
      description={`إعداد ${plan.author} · قسم ${departmentName}`} onOpenChange={requestClose}
      footer={<fieldset disabled={busy} aria-busy={busy} className="w-full space-y-2">
        {error ? <p role="alert" className="text-xs font-semibold text-danger">{error}</p> :
          submissionIssue && <p id="plan-submit-hint" className="text-xs text-slate-600">{submissionIssue}</p>}
        {error && live && <Button size="sm" variant="outline" onClick={() => setConfirmation({
          title: "تحميل النسخة الحالية", description: "ستُستبدل التعديلات المفتوحة بنسخة الخادم. يمكنك الرجوع للاحتفاظ بها.",
          action: "discard", confirm: () => { void perform(live.reload); },
        })}>تحميل نسخة الخادم</Button>}
        {reviewable ? <ReviewActions canApprove={live?.canApprove} live={!!live} counts={counts} reason={reason} onReasonChange={value => { setReason(value); setError(""); }}
          onApprove={() => save("approved")} onReturn={() => save("returned")} onClose={requestClose} /> :
        <div className="flex flex-wrap items-center gap-2">
          {live && !management && plan.status === "returned" &&
            <Button size="sm" onClick={() => void perform(live.revise)}>تعديل الخطة المعادة</Button>}
          {editable && <>
            <Button size="sm" variant="primary" disabled={!!submissionIssue} aria-describedby={submissionIssue && !error ? "plan-submit-hint" : undefined} leadingIcon={<Check size={15} />} onClick={() => save("pending")}>رفع الخطة للاعتماد</Button>
            <Button size="sm" variant="outline" leadingIcon={<Save size={15} />} onClick={() => save(plan.status)}>حفظ المسودة</Button>
          </>}
          <Button size="sm" variant="ghost" onClick={requestClose}>إغلاق</Button>
        </div>}
      </fieldset>}>
      <div className="space-y-3">
        <PlanSummary start={draft.start} status={draft.status} counts={counts} />
        {draft.reviewNote && <p className="rounded-xl bg-[var(--amber-soft)] p-3 text-sm"><b>{draft.status === "returned" ? "سبب الإعادة للتعديل" : "ملاحظة الإدارة"} · </b>{draft.reviewNote}</p>}
        {plan.progress && <p className="text-sm text-navy">المهام المنجزة {plan.progress.completed} من {plan.progress.total}</p>}
        {editing ? <fieldset disabled={busy}><PlanEditor owners={live?.owners} plan={draft} members={members} onChange={value => { setDraft(value); setError(""); }}
          confirmDelete={(title, description, confirm) => setConfirmation({ title, description, action: "delete", confirm })} /></fieldset> : <>
          <PlanSection kind="objectives" empty={!draft.objectives.length} action={editable &&
            <Button variant="ghost" size="sm" leadingIcon={<Pencil size={14} />} onClick={() => setEditing(true)}>تعديل الخطة</Button>}>
            {draft.objectives.map(goal => <ObjectiveGroup key={goal.id} objective={goal} dates={dates} names={live?.names} />)}
          </PlanSection>
          <PlanSection kind="routines" empty={!draft.routines.length}>
            <div className="overflow-hidden rounded-xl border border-slate-200">
              <PlanTaskTable tasks={draft.routines} dates={dates} names={live?.names} routines label="المهام الروتينية" />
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
