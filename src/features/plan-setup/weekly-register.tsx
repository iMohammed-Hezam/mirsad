"use client";

import { useState } from "react";
import { ArrowRight, CalendarDays, CircleAlert, Plus, Users } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui";
import { getSupervisorDepartmentIds } from "@/lib/permissions";
import { NewWeekDialog } from "./new-week-dialog";
import { useData } from "@/data/providers/data-provider";
import { DepartmentOverview, PendingSummary, type DepartmentFilter } from "./department-overview";
import { PlanRegisterList } from "./plan-register-list";
import { PlanSheet } from "./plan-sheet";
import { copyWeekRoutines, emptyPlan, managementPlans, planningPeriods, replaceWeeklyPlan, restorePreviewPlans, type WeeklyPlan } from "./weekly-plan";

const storageKey = "munjaz.plan-setup.preview.weekly.v2";
type ManagementView = { kind: "overview" } | { kind: "department"; id: string; initialFilter: DepartmentFilter } | { kind: "pending" };

function loadPlans() {
  try {
    return restorePreviewPlans(sessionStorage.getItem(storageKey), sessionStorage.getItem("munjaz.plan-setup.preview.weekly.v1"));
  } catch {
    return restorePreviewPlans(null, null);
  }
}

export function WeeklyRegister({ management, onSwitch }: { management: boolean; onSwitch: () => void }) {
  const { currentUser, departments, users, settings } = useData();
  const [plans, setPlans] = useState(loadPlans);
  const [view, setView] = useState<ManagementView>({ kind: "overview" });
  const [selected, setSelected] = useState<WeeklyPlan | null>(null);
  const [creating, setCreating] = useState(false);

  const departmentNames = new Map(departments.map(department => [department.id, department.name]));
  const departmentId = management && view.kind === "department" ? view.id : currentUser?.departmentId;
  const available = management ? managementPlans(plans, departments) : plans.filter(plan => plan.departmentId === departmentId);
  const pending = available.filter(plan => plan.status === "pending");
  const queue = management && view.kind === "pending";
  const overview = management && (view.kind === "overview" || (view.kind === "department" && !departmentNames.has(view.id)));
  const registerPlans = queue ? pending : available.filter(plan => plan.departmentId === departmentId);
  const supervisors = management && view.kind === "department"
    ? users.filter(user => getSupervisorDepartmentIds(user).includes(view.id)) : [];
  const registerTitle = queue ? "الخطط بانتظار الاعتماد" : management
    ? "سجل الخطط الأسبوعية · " + departmentNames.get(departmentId ?? "") : "سجل الخطط الأسبوعية";
  const actionable = registerPlans.filter(plan => plan.status === "draft" || plan.status === "returned")
    .sort((a, b) => b.start.localeCompare(a.start));
  const members = [...new Set([...(currentUser ? [currentUser.fullName] : []),
    ...users.filter(user => user.isActive && user.departmentIds.includes(departmentId ?? "")).map(user => user.fullName)])];

  const selectedDepartment = selected ? departmentNames.get(selected.departmentId) : undefined;
  const inScope = selected && (management ? available.includes(selected) : selected.departmentId === departmentId);

  function save(plan: WeeklyPlan) {
    const next = replaceWeeklyPlan(plans, plan);
    try {
      sessionStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      toast.error("تعذر حفظ التغيير في جلسة المعاينة");
      return;
    }
    setPlans(next);
    setSelected(null);
    toast.success(plan.status === "pending" ? "أُرسلت الخطة للاعتماد في المعاينة" : "حُفظت الخطة في جلسة المعاينة");
  }

  return <>
    <PageHeader title={management ? "خطط الأقسام" : "وضع الخطة"} icon={CalendarDays} description={management ? "مراجعة الخطط الأسبوعية للأقسام ومتابعة اعتمادها." : "إعداد أهداف القسم ومهامه الأسبوعية ومتابعة اعتمادها."}
      actions={<>
        {management && !overview && <Button size="sm" variant="outline" leadingIcon={<ArrowRight size={15} />}
          onClick={() => setView({ kind: "overview" })}>العودة إلى الأقسام</Button>}
        <Button size="sm" variant="ghost" leadingIcon={<Users size={16} />} onClick={onSwitch}>
          {management ? "عرض المشرف" : "عرض الإدارة"}
        </Button>
        {!management && <Button size="sm" leadingIcon={<Plus size={16} />} onClick={() => setCreating(true)}>خطة جديدة</Button>}
      </>} />
    <div className="mb-4 border-b border-slate-200"><span className="inline-flex items-center gap-2 border-b-2 border-primary px-4 pb-2 text-sm font-bold text-navy">
      <CalendarDays size={16} />{planningPeriods.weekly.label}
    </span></div>
    {management && !queue && <PendingSummary count={pending.length} onOpen={() => setView({ kind: "pending" })} />}
    {!management && actionable.length > 0 && <div className="mb-4 flex flex-wrap items-center gap-3 rounded-xl bg-[var(--blue-soft)] px-4 py-3 text-navy">
      <CircleAlert size={20} /><strong className="text-sm">خطط تحتاج إلى إجراء ({actionable.length})</strong>
      <Button className="ms-auto" size="sm" variant="outline" onClick={() => setSelected(actionable.find(plan => plan.status === "returned") ?? actionable[0])}>متابعة الخطة</Button>
    </div>}
    {overview
      ? <DepartmentOverview timeZone={settings.timezone} departments={departments} plans={available} onOpen={(id, initialFilter) => setView({ kind: "department", id, initialFilter })} />
      : <PlanRegisterList key={queue ? "queue" : departmentId} plans={registerPlans} title={registerTitle}
          supervisorName={supervisors.length === 1 ? supervisors[0].fullName : undefined}
          initialFilter={view.kind === "department" ? view.initialFilter : "all"}
          management={management} queue={queue} departmentNames={departmentNames} onOpen={setSelected} />}
    {creating && currentUser && departmentId && <NewWeekDialog departmentId={departmentId} departmentPlans={registerPlans} timeZone={settings.timezone} onClose={() => setCreating(false)} onCreate={(start, source) => {
      setCreating(false);
      const draft = emptyPlan(start, departmentId, currentUser.fullName);
      if (source) draft.routines = copyWeekRoutines(source, start);
      setSelected(draft);
    }} />}
    {selected && selectedDepartment && inScope &&
      <PlanSheet key={selected.departmentId + "/" + selected.start} plan={selected} departmentName={selectedDepartment}
        unsavedCopy={!plans.includes(selected) && selected.routines.length > 0} members={members} management={management} onClose={() => setSelected(null)} onSave={save} />}
  </>;
}
