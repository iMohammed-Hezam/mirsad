"use client";

import { useEffect, useState } from "react";
import { BadgeCheck, BarChart3, CalendarRange, CheckCheck, CircleAlert, CircleDashed, ClipboardList, Goal, Hourglass, Target } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/stat-card";
import { Button, Card, Checkbox, Select } from "@/components/ui";
import { canManageSeasons, type SeasonsScope } from "./data-source";
import { createFakeSeasonsSource, departments, employees, previewScope } from "./fake-source";
import { DashboardSeasons } from "./dashboard-seasons";
import { ManagementWorkspace } from "./management-seasons";
import { roles, todayInRiyadh, type Role } from "./model";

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

export function SeasonsPreview() {
  const [role, setRole] = useState<Role>("management");
  const [support, setSupport] = useState<SeasonsScope["supportSession"]>(null);
  const [today, setToday] = useState(todayInRiyadh);
  const [{ source, removeFromPreview }] = useState(() => createFakeSeasonsSource(today));
  const [management, setManagement] = useState(false);
  useEffect(() => {
    const timer = window.setInterval(() => setToday(todayInRiyadh()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    if (!support) return;
    const timer = window.setTimeout(() => { setSupport(null); setManagement(false); }, support.expiresAt - Date.now());
    return () => window.clearTimeout(timer);
  }, [support]);
  const scope = previewScope(role, support);
  const manage = canManageSeasons(scope);
  const pageTitle = role === "employee" ? "مساحتي" : role === "department_supervisor" ? "لوحة قسم التسويق" : "لوحة الإدارة العامة";

  return <main className="mx-auto max-w-[1440px] px-4 pb-12 sm:px-8 xl:px-12">
    <div className="mb-6 flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] py-3">
      <span className="flex items-center gap-2 text-sm font-bold text-navy"><CalendarRange size={20}/>مُنجز <span className="text-slate-400">/</span> معاينة المواسم</span>
      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
        {role === "super_admin" && <Checkbox label="جلسة دعم نشطة" checked={Boolean(support)} onChange={e => { setSupport(e.target.checked ? { id: crypto.randomUUID(), expiresAt: Date.now() + 3_600_000 } : null); setManagement(false); }}/>}
        {role === "employee" && <span>{employees[0].name}</span>}
        {role === "department_supervisor" && <span>قسم {departments[0].name}</span>}
        <label htmlFor="preview-role">دور المعاينة</label>
        <Select id="preview-role" value={role} onChange={e => { setRole(e.target.value as Role); setSupport(null); setManagement(false); }}>
          {Object.entries(roles).map(([v,l]) => <option key={v} value={v}>{l}</option>)}
        </Select>
      </div>
    </div>
    {manage && management ? <ManagementWorkspace scope={scope} source={source} today={today}
      removeFromPreview={removeFromPreview} back={() => setManagement(false)} /> : <>
      <PageHeader title={pageTitle} icon={BarChart3} actions={manage && <Button variant="outline" leadingIcon={<CalendarRange size={16}/>} onClick={() => setManagement(true)}>إدارة المواسم</Button>}/>
      {role === "super_admin" && !manage ? <Card className="p-6 text-sm">فعّل جلسة الدعم في المعاينة لعرض مواسم مساحة العمل.</Card> : <>
        <DashboardSeasons scope={scope} source={source} today={today}/>
        <PreviewStatistics role={role}/>
      </>}
    </>}
  </main>;
}
