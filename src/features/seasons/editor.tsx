"use client";

import { useState, type FormEvent } from "react";
import { Plus, X } from "lucide-react";
import { Button, Checkbox, FormField, Input, Modal, Select, Textarea } from "@/components/ui";
import { patterns, statuses, type Choice, validateSeason, type Season } from "./model";

type AudienceKey = "store_ids" | "supervisor_department_ids" | "employee_ids";
function Choices({ title, options, values, onChange }: {
  title: string; options: { id: string; name: string }[]; values: string[]; onChange: (ids: string[]) => void;
}) {
  return <fieldset><legend className="mb-2 text-sm font-bold text-navy">{title}</legend>
    <div className="flex flex-wrap gap-x-5 gap-y-2">{options.map(o =>
      <Checkbox key={o.id} label={o.name} checked={values.includes(o.id)} onChange={e =>
        onChange(e.target.checked ? [...values, o.id] : values.filter(id => id !== o.id))}/>)}</div>
  </fieldset>;
}

export function SeasonEditor({ initial, today, save, cancel, stores, departments, employees, busy, saveError }: {
  stores: Choice[]; departments: Choice[]; employees: Choice[]; busy: boolean; saveError: string;
  initial: Season; today: string; save: (row: Season) => void; cancel: () => void;
}) {
  const [draft, setDraft] = useState(initial);
  const [error, setError] = useState("");
  function update<K extends keyof Season>(key: K, value: Season[K]) {
    setDraft(prev => ({ ...prev, [key]: value }));
    setError("");
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    const manual = draft.recurrence === "hijri_manual";
    const row = { ...draft, title: draft.title.trim(), starts_on: manual ? null : draft.starts_on,
      ends_on: manual ? null : draft.ends_on, hijri_dates: manual ? draft.hijri_dates : [] };
    const message = validateSeason(row);
    if (message) { setError(message); return; }
    save(row);
  }
  function audience(key: AudienceKey, title: string, options: typeof stores) {
    return <Choices title={title} options={options} values={draft[key]} onChange={ids => update(key, ids)}/>;
  }
  function updateHijri(index: number, fields: Partial<Season["hijri_dates"][number]>) {
    update("hijri_dates", draft.hijri_dates.map((d,i) => i === index ? { ...d, ...fields } : d));
  }
  function updateRule(index: number, fields: Partial<Season["notification_rules"][number]>) {
    update("notification_rules", draft.notification_rules.map((r,i) => i === index ? { ...r, ...fields } : r));
  }
  return <Modal open onOpenChange={cancel} title={initial.version ? "تعديل الموسم" : "إضافة موسم"} size="md"
    footer={<div className="w-full">{(error || saveError) && <p className="mb-2 text-sm text-danger" role="alert">{error || saveError}</p>}
      <div className="flex gap-2"><Button type="submit" disabled={busy} form="season-form">حفظ الموسم</Button><Button variant="outline" onClick={cancel}>إلغاء</Button></div></div>}>
    <form id="season-form" onSubmit={submit} className="space-y-5">
      <FormField label="اسم الموسم" htmlFor="season-name" required><Input id="season-name" data-modal-autofocus required value={draft.title} onChange={e => update("title", e.target.value)}/></FormField>
      <FormField label="الوصف" htmlFor="season-desc"><Textarea id="season-desc" rows={2} value={draft.description} onChange={e => update("description", e.target.value)}/></FormField>
      <div className="grid gap-3 sm:grid-cols-2">
        <FormField label="الحالة" htmlFor="season-status"><Select id="season-status" value={draft.status} onChange={e => update("status", e.target.value as Season["status"])}>{Object.entries(statuses).map(([v,l]) => <option key={v} value={v}>{l}</option>)}</Select></FormField>
        <FormField label="التكرار" htmlFor="season-pattern"><Select id="season-pattern" value={draft.recurrence} onChange={e => {
          const recurrence = e.target.value as Season["recurrence"];
          setDraft(prev => ({ ...prev, recurrence, starts_on: prev.starts_on ?? today })); setError("");
        }}>{Object.entries(patterns).map(([v,l]) => <option key={v} value={v}>{l}</option>)}</Select></FormField>
      </div>
      {draft.recurrence !== "hijri_manual" ? <div className="grid gap-3 sm:grid-cols-2">
        <FormField label="تاريخ البداية" htmlFor="season-start" required><Input required id="season-start" type="date" value={draft.starts_on ?? ""} onChange={e => update("starts_on", e.target.value)}/></FormField>
        <FormField label="تاريخ النهاية" htmlFor="season-end"><Input id="season-end" type="date" min={draft.starts_on ?? undefined} value={draft.ends_on ?? ""} onChange={e => update("ends_on", e.target.value || null)}/></FormField>
      </div> : <fieldset className="space-y-3"><legend className="text-sm font-bold text-navy">مواعيد الموسم الهجري</legend>
        {draft.hijri_dates.map((d,i) => <div key={i} className="space-y-2 rounded-xl bg-slate-50 p-3">
          <div className="flex items-end gap-3"><FormField label="السنة الهجرية" htmlFor={'year-'+i}><Input id={'year-'+i} type="number" min="1" required value={d.hijri_year || ""} onChange={e => updateHijri(i,{ hijri_year: Number(e.target.value) })}/></FormField>
            <Button variant="ghost" size="icon" aria-label={'حذف الموعد ' + (i+1)} onClick={() => update("hijri_dates", draft.hijri_dates.filter((_,j) => j !== i))}><X size={16}/></Button></div>
          <div className="grid gap-2 sm:grid-cols-2"><FormField label="البداية الميلادية" htmlFor={'h-start-'+i}><Input id={'h-start-'+i} type="date" required value={d.starts_on} onChange={e => updateHijri(i,{ starts_on: e.target.value })}/></FormField>
            <FormField label="النهاية الميلادية" htmlFor={'h-end-'+i}><Input id={'h-end-'+i} type="date" min={d.starts_on} value={d.ends_on ?? ""} onChange={e => updateHijri(i,{ ends_on: e.target.value || null })}/></FormField></div>
        </div>)}
        <Button size="sm" variant="outline" leadingIcon={<Plus size={14}/>} onClick={() => update("hijri_dates", [...draft.hijri_dates, { hijri_year: 0, starts_on: "", ends_on: null }])}>إضافة موعد</Button>
      </fieldset>}
      <div className="space-y-4 border-t border-slate-100 pt-4">
        {audience("store_ids","المتاجر",stores)}
        {audience("supervisor_department_ids","أقسام المشرفين المستهدفين",departments)}
        {audience("employee_ids","الموظفون المستهدفون",employees)}
      </div>
      <fieldset className="space-y-3 border-t border-slate-100 pt-3"><legend className="text-sm font-bold text-navy">إعدادات التذكير</legend>
        <p className="text-xs text-slate-500">داخل التطبيق بتوقيت الرياض</p>
        {draft.notification_rules.map((r,i) => <div key={i} className="space-y-3 rounded-xl bg-slate-50 p-3">
          <div className="flex items-center justify-between"><Checkbox checked={r.enabled} label="تفعيل التذكير" onChange={e => updateRule(i,{ enabled: e.target.checked })}/>
            <Button variant="ghost" size="icon" aria-label={'حذف التذكير ' + (i+1)} onClick={() => update("notification_rules", draft.notification_rules.filter((_,j) => j !== i))}><X size={16}/></Button></div>
          <div className="grid grid-cols-2 gap-3">
            <FormField label="قبل الموسم بأيام" htmlFor={'days-'+i}><Input id={'days-'+i} required min="0" max="2147483647" type="number" value={r.days_before} onChange={e => updateRule(i,{ days_before: Number(e.target.value) })}/></FormField>
            <FormField label="وقت التذكير" htmlFor={'time-'+i}><Input id={'time-'+i} required type="time" value={r.notify_at} onChange={e => updateRule(i,{ notify_at: e.target.value })}/></FormField>
          </div></div>)}
        <Button size="sm" variant="outline" leadingIcon={<Plus size={14}/>} onClick={() => update("notification_rules", [...draft.notification_rules, { days_before: 1, notify_at: "09:00", enabled: true }])}>إضافة تذكير</Button>
      </fieldset>
    </form>
  </Modal>;
}
