"use client";

import { useEffect, useState } from "react";
import { ArrowRight, BadgeCheck, BarChart3, CalendarDays, CalendarRange, CheckCheck, CircleAlert, CircleDashed, ClipboardList, Goal, Hourglass, Pencil, Plus, Store, Target, Trash2 } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/stat-card";
import { Badge, Button, Card, Checkbox, Modal, Select } from "@/components/ui";
import { DetailDialog, SeasonsCarousel } from "./carousel";
import { SeasonEditor } from "./editor";
import { canManage, departments, employees, emptySeason, formatDate, mockSeasons, nextOccurrence, roles, statuses, storeNames, todayInRiyadh, visibleSeasons, type Role, type Season } from "./model";

function PreviewStatistics({ role }: { role: Role }) {
  const scoped = role === "employee" || role === "department_supervisor";
  return <section className="mt-6" aria-label="إحصاءات اللوحة">
    <h2 className="mb-3 flex items-center gap-2 text-sm font-black text-navy"><Target size={18} className="text-primary"/>
      {scoped ? "ملخص الأداء" : "مؤشرات الأهداف"}</h2>
    {scoped ? <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
      <StatCard label={role === "employee" ? "مهامي" : "مهام الأسبوع"} value={8} icon={ClipboardList} tone="navy"/>
      <StatCard label="مكتملة" value={5} icon={CheckCheck} tone="green"/>
      <StatCard label="قيد التنفيذ" value={3} icon={CircleDashed} tone="blue"/>
    </div> : <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-6">
      <StatCard label="إجمالي الأهداف" value={24} icon={Goal} tone="navy"/>
      <StatCard label="أهداف محققة" value={16} icon={BadgeCheck} tone="green"/>
      <StatCard label="غير محققة" value={2} icon={CircleAlert} tone="red"/>
      <StatCard label="قيد التنفيذ" value={6} icon={CircleDashed} tone="blue"/>
      <StatCard label="بانتظار الاعتماد" value={3} icon={Hourglass} tone="amber"/>
      <StatCard label="نسبة تحقيق الأهداف" value="٦٧٪" icon={Target} tone="green" trend={6}/>
    </div>}
  </section>;
}

type Dialog = { kind: "edit" | "detail" | "delete"; row: Season };
export function SeasonsPreview() {
  const [role, setRole] = useState<Role>("management");
  const [support, setSupport] = useState(false);
  const [today, setToday] = useState(todayInRiyadh);
  const [rows, setRows] = useState(() => mockSeasons(today));
  const [management, setManagement] = useState(false);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [message, setMessage] = useState("");
  useEffect(() => {
    const timer = window.setInterval(() => setToday(todayInRiyadh()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  const manage = canManage(role, support);
  const visible = visibleSeasons(rows, role, support);
  const pageTitle = role === "employee" ? "مساحتي" : role === "department_supervisor" ? "لوحة قسم التسويق" : "لوحة الإدارة العامة";

  function resetView() { setManagement(false); setDialog(null); setMessage(""); }
  function save(row: Season) {
    if (!manage) return;
    const saved = { ...row, id: row.id || crypto.randomUUID(), version: row.version + 1 };
    setRows(prev => row.version ? prev.map(s => s.id === row.id ? saved : s) : [...prev, saved]);
    setDialog(null); setMessage("تم حفظ الموسم في المعاينة.");
  }

  return <main className="mx-auto max-w-[1440px] px-4 pb-12 sm:px-8 xl:px-12">
    <div className="mb-6 flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] py-3">
      <span className="flex items-center gap-2 text-sm font-bold text-navy"><CalendarRange size={20}/>مُنجز <span className="text-slate-400">/</span> معاينة المواسم</span>
      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
        {role === "super_admin" && <Checkbox label="جلسة دعم نشطة" checked={support} onChange={e => { setSupport(e.target.checked); resetView(); }}/>}
        {role === "employee" && <span>{employees[0].name}</span>}
        {role === "department_supervisor" && <span>قسم {departments[0].name}</span>}
        <label htmlFor="preview-role">دور المعاينة</label>
        <Select id="preview-role" value={role} onChange={e => { setRole(e.target.value as Role); setSupport(false); resetView(); }}>
          {Object.entries(roles).map(([v,l]) => <option key={v} value={v}>{l}</option>)}
        </Select>
      </div>
    </div>
    {manage && management ? <>
      <PageHeader title="إدارة المواسم" icon={CalendarDays} description="مواعيد المتاجر والجمهور المستهدف وإعدادات التذكير."
        actions={<><Button leadingIcon={<Plus size={17}/>} onClick={() => setDialog({ kind: "edit", row: emptySeason(today) })}>إضافة موسم</Button>
          <Button variant="outline" leadingIcon={<ArrowRight size={16}/>} onClick={resetView}>العودة للوحة</Button></>}/>
      <Card className="overflow-hidden">
        <h2 className="border-b border-slate-100 px-5 py-4 font-bold text-navy">قائمة المواسم</h2>
        {rows.length === 0 && <p className="p-5 text-sm">لا توجد مواسم. أضف الموسم الأول.</p>}
        <ul className="divide-y divide-slate-100">{rows.map(row => {
          const next = nextOccurrence(row, today);
          return <li key={row.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
            <div className="min-w-0"><div className="flex flex-wrap items-center gap-2">
              <button className="focus-ring break-words text-start font-bold text-navy hover:underline" onClick={() => setDialog({ kind: "detail", row })}>{row.title}</button>
              <Badge variant={row.status === "published" ? "green" : "neutral"} dot>{statuses[row.status]}</Badge></div>
              <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
                <span className="flex items-center gap-1"><Store size={13}/>{storeNames(row)}</span>
                <span className="flex items-center gap-1"><CalendarDays size={13}/>{next ? formatDate(next.starts_on) : "لا يوجد موعد قادم"}</span>
              </div></div>
            <div className="flex items-center gap-1"><Button variant="outline" size="sm" leadingIcon={<Pencil size={13}/>} onClick={() => setDialog({ kind: "edit", row })}>تعديل</Button>
              <Button aria-label={'حذف ' + row.title} variant="ghost" size="icon" className="text-danger" onClick={() => setDialog({ kind: "delete", row })}><Trash2 size={15}/></Button></div>
          </li>;
        })}</ul>
      </Card>
    </> : <>
      <PageHeader title={pageTitle} icon={BarChart3} actions={manage && <Button variant="outline" leadingIcon={<CalendarRange size={16}/>} onClick={() => setManagement(true)}>إدارة المواسم</Button>}/>
      {role === "super_admin" && !support ? <Card className="p-6 text-sm">فعّل جلسة الدعم في المعاينة لعرض مواسم مساحة العمل.</Card> : <>
        <SeasonsCarousel key={role} rows={visible} today={today} onSelect={row => setDialog({ kind: "detail", row })}/>
        <PreviewStatistics role={role}/>
      </>}
    </>}
    <p role="status" aria-live="polite" className="mt-3 text-sm text-navy">{message}</p>
    {dialog?.kind === "detail" && <DetailDialog row={dialog.row} today={today} close={() => setDialog(null)}/>}
    {manage && dialog?.kind === "edit" && <SeasonEditor initial={dialog.row} today={today} cancel={() => setDialog(null)} save={save}/>}
    {manage && dialog?.kind === "delete" && <Modal open size="sm" onOpenChange={() => setDialog(null)} title="حذف الموسم"
      footer={<><Button variant="danger" onClick={() => { setRows(prev => prev.filter(s => s.id !== dialog.row.id)); setDialog(null); setMessage("تم حذف الموسم من المعاينة."); }}>تأكيد الحذف</Button>
        <Button variant="outline" onClick={() => setDialog(null)}>إلغاء</Button></>}>
      <p className="break-words text-sm leading-7">هل تريد حذف «{dialog.row.title}» من بيانات المعاينة؟</p>
    </Modal>}
  </main>;
}
