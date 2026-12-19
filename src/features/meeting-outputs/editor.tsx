import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronUp, Pencil, Plus, Save, Send, Trash2 } from "lucide-react";
import { Button, ConfirmDialog, FormField, Input, Modal, Select, Textarea } from "@/components/ui";
import { EditConflict, RequestKeyConflict, TransportFailure, weeksFor, type Context, type Department, type Meeting, type MeetingRepository, type Point } from "@/data/meeting-outputs/model";
import { formatArabicDate } from "@/lib/date-utils";
import { getMonthWeekPeriod } from "@/lib/calculations";

interface Props {
  repo: MeetingRepository; context: Context; department: Department; meeting?: Meeting;
  onClose(): void; onSaved(message: string): void; previewTools?: ReactNode;
}
export function MeetingEditor({ repo, context, department, meeting, onClose, onSaved, previewTools }: Props) {
  const [week, setWeek] = useState(meeting?.week ?? context.week);
  const [name, setName] = useState(meeting?.meeting_name ?? "");
  const titleInput = useRef<HTMLInputElement>(null);
  const [validateTitles, setValidateTitles] = useState(false);
  const period = getMonthWeekPeriod(week);
  const [date, setDate] = useState(meeting?.date ?? context.today);
  const [points, setPoints] = useState<Point[]>(meeting?.points ?? []);
  const [editing, setEditing] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const intent = useRef<{ signal?: AbortSignal }>({});
  const lifetime = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller; intent.current = { signal: controller.signal };
    return () => controller.abort();
  }, []);
  const [unknown, setUnknown] = useState<boolean | null>(null);
  const [refreshId, setRefreshId] = useState("");
  const [keyBlocked, setKeyBlocked] = useState(false);
  const [lockedWeek, setLockedWeek] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [discard, setDiscard] = useState(false);
  const requestClose = () => { if (!busy && unknown === null) { if (dirty) setDiscard(true); else onClose(); } };
  function update(id: string, fields: Partial<Point>) {
    setDirty(true);
    setPoints(points.map(point => point.id === id ? { ...point, ...fields } : point));
  }
  function addPoint() {
    const point = { id: crypto.randomUUID(), title: "", description: "" };
    setDirty(true);
    setPoints([...points, point]);
    setEditing(point.id);
  }
  async function persist(submit: boolean) {
    if (lock.current || (unknown !== null && submit !== unknown)) return;
    if (submit && !points.length) { setError("أضف نقطة واحدة على الأقل قبل الإرسال."); return; }
    const invalid = points.find(point => !point.title.trim());
    if (invalid) {
      setValidateTitles(true);
      setEditing(invalid.id);
      requestAnimationFrame(() => titleInput.current?.focus());
      return;
    }
    lock.current = true; setError(""); setBusy(true);
    try {
      const copy = { meeting_name: name || null, date, points };
      if (!meeting || conflict) await repo.create(week, copy, submit, intent.current);
      else if (submit) await repo.submit(meeting.id, meeting.version, copy, intent.current);
      else await repo.save(meeting.id, meeting.version, copy, intent.current);
      if (lifetime.current?.signal.aborted) return;
      onSaved(submit ? "أُرسل الاجتماع للاعتماد." : "حُفظت المسودة الخاصة.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "تعذر الحفظ.");
      setUnknown(e instanceof TransportFailure ? submit : null);
      if (e instanceof EditConflict || e instanceof RequestKeyConflict) {
        const id = ("meetingId" in e && typeof e.meetingId === "string" ? e.meetingId : meeting?.id);
        if (id) await refreshConflict(id);
        else setKeyBlocked(true);
      }
      if (!meeting && (e instanceof TransportFailure || (e instanceof Error && "meetingId" in e))) setLockedWeek(true);
    } finally { lock.current = false; setBusy(false); }
  }
  async function refreshConflict(id: string) {
    try {
      await repo.get(id);
      if (lifetime.current?.signal.aborted) return;
      setConflict(true); setRefreshId("");
      intent.current = { signal: lifetime.current!.signal };
    } catch {
      setRefreshId(id); setError("تعذر تحديث الاجتماع بعد التعارض. بقيت مدخلاتك محفوظة في المحرر.");
    }
  }
  return <>
    <Modal open placement="bottom" size="lg" title={meeting ? "تعديل مخرجات الاجتماع" : "اجتماع جديد"}
      description={`قسم ${department.name}`} onOpenChange={requestClose} footer={<>
        <Button variant="outline" disabled={busy || keyBlocked || !!refreshId || unknown === true} leadingIcon={<Save size={16}/>} onClick={() => void persist(false)}>
          {conflict ? "حفظ كمسودة مستقلة" : "حفظ المسودة"}</Button>
        {!conflict && <Button disabled={busy || keyBlocked || !!refreshId || unknown === false} leadingIcon={<Send size={16}/>} onClick={() => void persist(true)}>
          {meeting?.status === "returned" ? "إعادة الإرسال للاعتماد" : "إرسال للاعتماد"}</Button>}
      </>}>
      {refreshId && <Button onClick={() => void refreshConflict(refreshId)}>تحديث حالة الاجتماع</Button>}
      <fieldset disabled={busy || unknown !== null} className="min-w-0 space-y-5">
        {meeting?.note && <div className="rounded-xl bg-amber-50 p-4 text-sm text-amber-900"><strong>ملاحظة الإدارة</strong><p>{meeting.note}</p></div>}
        <FormField label="اسم الاجتماع (اختياري)" htmlFor="meeting-name">
          <Input id="meeting-name" value={name} onChange={e => { setName(e.target.value); setDirty(true); }}
            placeholder={meeting?.public_ordinal ? (meeting.meeting_name ? "يظهر الاسم التلقائي بعد الحفظ" : meeting.display_name) : `مسودة اجتماع – الأسبوع ${period.weekNumber}`}/>
        </FormField>
        <div className="grid gap-3 sm:grid-cols-2">
          <FormField label="الأسبوع التشغيلي" htmlFor="meeting-week"><Select id="meeting-week" aria-describedby="meeting-range" value={week} disabled={!!meeting || lockedWeek}
            onChange={e => { setWeek(e.target.value); setDirty(true); }} options={(meeting ? [period] : weeksFor(context.today)).map(w => ({ value: w.startDate, label: `الأسبوع ${w.weekNumber} · ${w.year}` }))}/>
            <p id="meeting-range" className="text-xs leading-5 text-slate-600">من {formatArabicDate(week)} إلى {formatArabicDate(period.endDate)}</p>
          </FormField>
          <FormField label="تاريخ الاجتماع" htmlFor="meeting-date"><Input id="meeting-date" type="date" value={date}
            onChange={e => { setDate(e.target.value); setDirty(true); }}/></FormField>
        </div>
        <div className="flex items-center justify-between"><h3 className="font-bold text-navy">نقاط الاجتماع</h3>
          <Button size="sm" variant="outline" onClick={addPoint} leadingIcon={<Plus size={15}/>}>إضافة نقطة</Button></div>
        {!points.length && <p className="rounded-xl border border-dashed border-slate-300 p-5 text-center text-sm text-slate-500">أضف أول نقطة لهذا الاجتماع.</p>}
        <ol className="space-y-2">{points.map((point, i) => <li key={point.id} className="space-y-2 rounded-xl border border-slate-200 p-3">
          <div className="flex items-center gap-2"><span className="min-w-7 rounded-lg bg-slate-100 p-1 text-center text-xs font-bold text-navy">{i + 1}</span>
            <strong className="min-w-0 flex-1 break-words text-sm">{point.title || "نقطة جديدة"}</strong>
            {validateTitles && !point.title.trim() && <span className="text-xs font-bold text-danger">العنوان مطلوب</span>}
            <Button size="icon" variant="ghost" aria-expanded={editing === point.id} aria-controls={`fields-${point.id}`}
              aria-label={`${editing === point.id ? "طي" : "تعديل"} النقطة ${i + 1}`}
              onClick={() => setEditing(editing === point.id ? null : point.id)}>{editing === point.id ? <ChevronUp size={16}/> : <Pencil size={15}/>}</Button>
            <Button size="icon" variant="ghost" aria-label={`حذف النقطة ${i + 1}`} onClick={() => setDeleting(point.id)}><Trash2 size={15} className="text-danger"/></Button></div>
          <div id={`fields-${point.id}`} hidden={editing !== point.id}>{editing === point.id && <div className="space-y-2">
            <FormField label="عنوان النقطة" htmlFor="point-title" required><Input ref={titleInput} autoFocus required invalid={validateTitles && !point.title.trim()} id="point-title" value={point.title} onChange={e => update(point.id, { title: e.target.value })}/></FormField>
            <FormField label="الوصف (اختياري)" htmlFor="point-description"><Textarea id="point-description" value={point.description} onChange={e => update(point.id, { description: e.target.value })}/></FormField>
          </div>}</div>
        </li>)}</ol>
        {previewTools}
        {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-danger">{error}</p>}
      </fieldset>
    </Modal>
    <ConfirmDialog open={!!deleting} onOpenChange={() => setDeleting(null)} title="حذف النقطة؟" description="ستُحذف هذه النقطة من نسخة العمل." confirmLabel="حذف النقطة"
      onConfirm={() => { setPoints(points.filter(p => p.id !== deleting)); setDirty(true); }}/>
    <ConfirmDialog open={discard} onOpenChange={() => setDiscard(false)} title="مغادرة التعديل؟" description="لديك تغييرات لم تُحفظ." confirmLabel="تجاهل التغييرات" onConfirm={onClose}/>
  </>;
}
