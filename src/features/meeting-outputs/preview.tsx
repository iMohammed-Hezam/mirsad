"use client";

import { useMemo, useState } from "react";
import { FlaskConical, RotateCcw, Target } from "lucide-react";
import { Button, ConfirmDialog, Select } from "@/components/ui";
import { createMockWorkspace } from "@/data/meeting-outputs/mock";
import type { Role } from "@/data/meeting-outputs/model";
import { MeetingPage } from "./meeting-page";

export function MeetingPreview() {
  const [workspace] = useState(createMockWorkspace);
  const [role, setRole] = useState<Role>("supervisor");
  const [generation, setGeneration] = useState(0);
  const [refreshIndex, setRefreshIndex] = useState(0);
  const [reset, setReset] = useState(false);
  const repo = useMemo(() => workspace.forRole(role), [workspace, role]);
  return <>
    <header className="border-b border-slate-200 bg-white"><div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-8">
      <div className="flex items-center gap-2"><span className="grid size-9 place-items-center rounded-xl bg-navy text-white"><Target size={21}/></span><strong className="text-xl font-black text-navy">مُنجز</strong></div>
      <div className="flex flex-wrap items-center gap-2"><Select aria-label="دور المعاينة" value={role} onChange={e => setRole(e.target.value as Role)}>
        <option value="supervisor">منظور المشرف</option><option value="management">منظور الإدارة</option></Select>
        <details className="relative"><summary aria-label="أدوات المعاينة" className="focus-ring grid size-10 cursor-pointer list-none place-items-center rounded-xl bg-slate-100 text-navy"><FlaskConical size={18}/></summary>
        <div className="absolute end-0 z-20 mt-2 grid w-48 gap-1 rounded-xl border border-slate-200 bg-white p-2 shadow-lg">
          <Button size="sm" variant="ghost" onClick={() => setReset(true)} leadingIcon={<RotateCcw size={14}/>}>إعادة ضبط البيانات</Button>
          <Button size="sm" variant="ghost" onClick={() => { workspace.failNextRead(); setRefreshIndex(v => v + 1); }}>محاكاة خطأ تحميل</Button>
        </div></details></div>
    </div></header>
    <main data-meeting-outputs-preview className="mx-auto max-w-6xl px-4 py-7 sm:px-8 sm:py-10"><MeetingPage key={role + generation} repo={repo} refreshIndex={refreshIndex} editorTools={id =>
      <details className="text-xs text-slate-500"><summary className="cursor-pointer">أدوات المعاينة</summary>
        <Button size="sm" variant="ghost" onClick={e => { workspace.simulateConcurrentSave(id); e.currentTarget.disabled = true; }}>محاكاة حفظ من جلسة أخرى</Button></details>}/></main>
    <ConfirmDialog open={reset} onOpenChange={setReset} title="إعادة ضبط بيانات المعاينة؟" description="ستعود الاجتماعات التجريبية إلى حالتها الأولى." confirmLabel="إعادة الضبط"
      onConfirm={() => { workspace.reset(); setGeneration(v => v + 1); }}/>
  </>;
}
