import { useEffect, useId, useRef, useState } from "react";
import { Check } from "lucide-react";
import { Button, Textarea } from "@/components/ui";
import type { planCounts } from "./weekly-plan";

const returnStyle = "border-warning bg-white text-amber-800 hover:border-warning hover:bg-[var(--amber-soft)] hover:text-amber-900 focus-visible:ring-warning/30";

export function ReviewActions({ live = false, canApprove = true, counts, reason, onReasonChange, onApprove, onReturn, onClose }: {
  live?: boolean; canApprove?: boolean; counts: ReturnType<typeof planCounts>; reason: string; onReasonChange: (value: string) => void;
  onApprove: () => void; onReturn: () => void; onClose: () => void;
}) {
  const [mode, setMode] = useState<"review" | "approve" | "return">(reason ? "return" : "review");
  const id = useId();
  const reasonField = useRef<HTMLTextAreaElement>(null);
  const cancelApproval = useRef<HTMLButtonElement>(null);
  const approveButton = useRef<HTMLButtonElement>(null);
  const returnButton = useRef<HTMLButtonElement>(null);
  const previousMode = useRef(mode);
  useEffect(() => {
    if (mode === "return") reasonField.current?.focus();
    else if (mode === "approve") cancelApproval.current?.focus();
    else if (previousMode.current === "approve") approveButton.current?.focus();
    else if (previousMode.current === "return") returnButton.current?.focus();
    previousMode.current = mode;
  }, [mode]);

  if (mode === "approve") return <div role="group" aria-labelledby={id} className="space-y-2">
    <h3 id={id} className="text-sm font-bold text-navy">{live ? "تأكيد اعتماد الخطة ونشر المهام" : "تأكيد اعتماد الخطة في المعاينة المحلية"}</h3>
    <p className="text-xs leading-5 text-slate-600">مهام الأهداف: {counts.objectiveTasks} · مرات تنفيذ الروتين: {counts.routineExecutions} · الإجمالي المتوقع: {counts.expectedExecutions}</p>
    <p className="text-xs text-slate-600" hidden={live}>هذا اعتماد تجريبي. تُحدَّث حالة الخطة محليًا فقط، دون نشر مهام تنفيذية.</p>
    <div className="flex flex-wrap gap-2">
      <Button size="sm" variant="success" leadingIcon={<Check size={15} />} onClick={onApprove}>{live ? "تأكيد الاعتماد والنشر" : "تأكيد الاعتماد التجريبي"}</Button>
      <Button size="sm" variant="ghost" ref={cancelApproval} onClick={() => setMode("review")}>إلغاء</Button>
    </div>
  </div>;
  if (mode === "return") return <div className="space-y-2">
    <label htmlFor={id} className="text-sm font-semibold text-navy">سبب الإعادة للتعديل (مطلوب)</label>
    <Textarea id={id} ref={reasonField} rows={2} required value={reason} className="min-h-14 resize-none"
      onChange={event => onReasonChange(event.target.value)} />
    <div className="flex flex-wrap gap-2">
      <Button size="sm" variant="outline" className={returnStyle} disabled={!reason.trim()} onClick={onReturn}>تأكيد الإعادة للتعديل</Button>
      <Button size="sm" variant="ghost" onClick={() => { onReasonChange(""); setMode("review"); }}>إلغاء</Button>
    </div>
  </div>;
  return <div className="flex flex-wrap items-center gap-2">
    <Button size="sm" variant="success" disabled={!canApprove} title={canApprove ? undefined : "تتطلب هذه الخطة صلاحية اعتماد الأهداف"} ref={approveButton} leadingIcon={<Check size={15} />} onClick={() => setMode("approve")}>اعتماد الخطة</Button>
    <Button size="sm" variant="outline" className={returnStyle} ref={returnButton} onClick={() => setMode("return")}>إعادة للتعديل</Button>
    <Button size="sm" variant="ghost" onClick={onClose}>إغلاق</Button>
  </div>;
}
