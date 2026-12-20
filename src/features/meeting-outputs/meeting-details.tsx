import "./report.css";
import { flushSync } from "react-dom";
import { useId, useRef, useState } from "react";
import { BadgeCheck, Check, ChevronDown, ChevronUp, CirclePlus, CircleMinus, Download, Pencil, Printer, Undo2 } from "lucide-react";
import { Badge, Button, FormField, Modal, Textarea, type BadgeVariant } from "@/components/ui";
import { labels, readMeetingDetails, RequestKeyConflict, ReviewConflict, TransportFailure, type Department, type Meeting, type MeetingRepository, type Point, type Role, type Status } from "@/data/meeting-outputs/model";
import { getMonthWeekPeriod } from "@/lib/calculations";
import { formatAnnualWeekLabel, formatArabicDate } from "@/lib/date-utils";
import { exportElementToPdf, printElement } from "@/features/reports/export";

const variants: Record<Status, BadgeVariant> = { draft: "neutral", pending: "blue", returned: "amber", approved: "green" };
export function StatusCounter({ status, count }: { status: Status; count: number }) {
  return <Badge variant={count ? variants[status] : "neutral"}>{labels[status]} · {count}</Badge>;
}
export function StateBadge({ status }: { status: Status }) {
  return <Badge variant={variants[status]} dot>{labels[status]}</Badge>;
}
export function PointList({ points }: { points: Point[] }) {
  return <ol className="divide-y divide-slate-100">{points.map((point, i) => <li key={point.id} data-pdf-keep-together
    className="flex break-inside-avoid items-start gap-3 py-3">
    <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-slate-100 text-sm font-bold text-navy">{i + 1}</span>
    <div className="min-w-0 space-y-1 break-words"><strong className="text-sm text-navy">{point.title}</strong>
      {point.description && <p className="whitespace-pre-wrap text-sm leading-7 text-slate-600">{point.description}</p>}</div></li>)}</ol>;
}
const changeStyles = {
  added: { label: "مضافة", color: "green", icon: CirclePlus },
  modified: { label: "معدلة", color: "amber", icon: Pencil },
  deleted: { label: "محذوفة", color: "red", icon: CircleMinus },
} as const;
function ChangedField({ label, before, after }: { label: string; before: string; after: string }) {
  return <div className="space-y-1 text-sm"><strong className="text-navy">{label}</strong>
    <p className="whitespace-pre-wrap break-words text-slate-600">السابق · {before || "بلا وصف"}</p>
    <p className="whitespace-pre-wrap break-words">الحالي · {after || "بلا وصف"}</p></div>;
}
function Comparison({ meeting }: { meeting: Meeting }) {
  const [expanded, setExpanded] = useState(false);
  const panelId = useId();
  const changes = meeting.comparison;
  if (!changes || meeting.status !== "pending") return null;
  const name = changes.meeting_name;
  const count = changes.points.length + Number(!!changes.date) + Number(!!name);
  // A user can intentionally choose a custom name identical to the generated label.
  const sameLabel = !!name && name.previous.display_name === name.current.display_name;
  return <section className="rounded-xl border border-slate-200">
    <Button variant="ghost" className="w-full justify-between" aria-expanded={expanded} aria-controls={panelId}
      onClick={() => setExpanded(!expanded)} trailingIcon={expanded ? <ChevronUp size={16}/> : <ChevronDown size={16}/>}>
      {expanded ? "إخفاء التغييرات" : count ? `عرض التغييرات (${count})` : "عرض التغييرات"}
    </Button>
    <div id={panelId} hidden={!expanded} className="space-y-3 border-t border-slate-100 p-3">
      {!count && <p className="text-sm text-slate-600">أُعيد الإرسال دون تغييرات.</p>}
      {name && <ChangedField label="اسم الاجتماع"
        before={name.previous.display_name + (sameLabel && name.previous.meeting_name === null ? " (تلقائي)" : "")}
        after={name.current.display_name + (sameLabel && name.current.meeting_name === null ? " (تلقائي)" : "")}/>}
      {changes.date && <ChangedField label="تاريخ الاجتماع" before={formatArabicDate(changes.date.before)} after={formatArabicDate(changes.date.after)}/>}
      {changes.points.map(({ kind, point, old }) => {
        const { label, color, icon: Icon } = changeStyles[kind];
        return <div key={point.id} className="space-y-2 break-words border-t border-slate-100 pt-3 text-sm">
          <Badge variant={color}><Icon size={13}/>{label}</Badge>
          {kind === "modified" && old ? <>
            {old.title !== point.title ? <ChangedField label="عنوان النقطة" before={old.title} after={point.title}/> : <strong className="block">{point.title}</strong>}
            {old.description !== point.description && <ChangedField label="وصف النقطة" before={old.description} after={point.description}/>}
          </> : <><strong className="block">{point.title}</strong>{point.description && <p className="whitespace-pre-wrap text-slate-600">{point.description}</p>}</>}
        </div>;
      })}
    </div>
  </section>;
}
export function MeetingDetails({ meeting: initial, department, role, repo, onClose, onSaved }: {
  meeting: Meeting; department: Department; role: Role; repo: MeetingRepository; onClose(): void; onSaved(message: string): void;
}) {
  const [meeting, setMeeting] = useState(initial);
  const lock = useRef(false);
  const intent = useRef({});
  const [uncertain, setUncertain] = useState(false);
  const [needsRead, setNeedsRead] = useState(false);
  const [decision, setDecision] = useState<"approved" | "returned" | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const report = useRef<HTMLDivElement>(null);
  const weekLabel = formatAnnualWeekLabel({ ...getMonthWeekPeriod(meeting.week), weekNumber: meeting.operational_week_number });
  const name = meeting.display_name;
  const approved = meeting.status === "approved";
  async function reread() {
    setNeedsRead(true);
    try {
      const latest = await readMeetingDetails(repo, meeting);
      if (!report.current) return;
      setMeeting(latest); setDecision(null); setNeedsRead(false); intent.current = {};
    } catch { setError("تعذر تحديث تفاصيل الاجتماع. أعد تحميل النسخة قبل المراجعة."); }
  }
  async function review() {
    if (!decision || lock.current || needsRead) return;
    if (decision === "returned" && !note.trim()) { setError("اكتب ملاحظة الإعادة."); return; }
    lock.current = true;
    setBusy(true); setError("");
    try {
      await repo.review(meeting.id, meeting.version, decision === "returned" ? { decision, note } : { decision }, intent.current);
      if (!report.current) return;
      onSaved(decision === "approved" ? "اعتُمد الاجتماع نهائيًا." : "أُعيد الاجتماع إلى المشرف.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "تعذرت المراجعة.");
      setUncertain(e instanceof TransportFailure);
      if (e instanceof ReviewConflict || e instanceof RequestKeyConflict) await reread();
    }
    finally { lock.current = false; setBusy(false); }
  }
  async function output(pdf: boolean) {
    if (!report.current || lock.current) return;
    lock.current = true;
    setBusy(true); setError("");
    try {
      const doc = await repo.approved(meeting.id);
      if (!report.current || doc.kind !== "approved" || doc.status !== "approved") return;
      flushSync(() => setMeeting(doc));
      const title = "مُنجز - " + doc.display_name + " - " + doc.date;
      if (pdf) await exportElementToPdf(report.current, { fileName: title, orientation: "portrait" });
      else await printElement(report.current, { title, extraCss: "@page {size:A4 portrait} body {font-family:" + getComputedStyle(report.current).fontFamily + "}" });
    } catch (e) { setError(e instanceof Error ? e.message : "تعذر إخراج المستند."); }
    finally { lock.current = false; setBusy(false); }
  }
  return <Modal open placement="bottom" size="lg" title="تفاصيل الاجتماع" onOpenChange={() => { if (!busy && !uncertain) onClose(); }}
    footer={approved ? <>
      <Button variant="outline" disabled={busy} onClick={() => void output(false)} leadingIcon={<Printer size={16}/>}>طباعة</Button>
      <Button disabled={busy} onClick={() => void output(true)} leadingIcon={<Download size={16}/>}>تصدير PDF</Button>
    </> : role === "management" && meeting.status === "pending" ? decision ? <>
      <Button variant="ghost" disabled={busy || uncertain} onClick={() => { setDecision(null); setError(""); }}>إلغاء</Button>
      <Button disabled={busy || needsRead} variant={decision === "approved" ? "success" : "warning"} onClick={() => void review()}>
        {decision === "approved" ? "تأكيد الاعتماد النهائي" : "تأكيد الإعادة"}</Button>
    </> : <>
      <Button variant="outline" leadingIcon={<Undo2 size={16}/>} onClick={() => setDecision("returned")}>إعادة للتعديل</Button>
      <Button variant="success" leadingIcon={<Check size={16}/>} onClick={() => setDecision("approved")}>اعتماد الاجتماع</Button>
    </> : undefined}>
    <div className="space-y-4">
      <div ref={report} data-approved-meeting={approved || undefined} dir="rtl" className="meeting-output-report space-y-3 bg-white p-2">
        {approved && <div className="border-b border-slate-200 pb-3 font-bold text-navy">مُنجز <span className="mx-2 text-slate-300">/</span> مخرجات الاجتماعات</div>}
        <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="min-w-0 flex-1 break-words text-lg font-bold text-navy">{name}</h3><StateBadge status={meeting.status}/></div>
        <div className="grid gap-x-4 gap-y-1 rounded-xl bg-slate-50 px-3 py-2 text-sm leading-6 text-slate-600 sm:grid-cols-2">
          <p>القسم · {department.name}</p>{(meeting.submittedBy || department.supervisor) && <p>المشرف · {meeting.submittedBy || department.supervisor}</p>}
          <p>{weekLabel}</p><p>تاريخ الاجتماع · {formatArabicDate(meeting.date)}</p>
        </div>
        {meeting.note && <p className="whitespace-pre-wrap break-words rounded-xl bg-amber-50 p-3 text-sm text-amber-900"><strong>ملاحظة الإدارة · </strong>{meeting.note}</p>}
        <PointList points={meeting.points}/>
        {meeting.approval && <p className="flex flex-wrap items-center gap-2 border-t pt-3 text-sm text-success"><BadgeCheck size={18}/>اعتمدته {meeting.approval.by} · {formatArabicDate(meeting.approval.at)}</p>}
      </div>
      <Comparison meeting={meeting}/>
      {decision === "approved" && <p role="status" className="rounded-xl bg-emerald-50 p-4 text-sm text-emerald-900">الاعتماد نهائي. سيُغلق هذا الاجتماع للتعديل والإعادة.</p>}
      {decision === "returned" && <FormField label="ملاحظة الإعادة" htmlFor="return-note" required>
        <Textarea disabled={busy || uncertain} autoFocus id="return-note" value={note} onChange={e => setNote(e.target.value)}/></FormField>}
      {needsRead && <Button onClick={() => void reread()}>تحديث حالة الاجتماع</Button>}
      {error && <p role="alert" className="text-danger">{error}</p>}
    </div>
  </Modal>;
}
