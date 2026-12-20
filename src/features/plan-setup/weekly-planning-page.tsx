"use client";

import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowRight, CalendarDays, CircleAlert, Plus } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/page-header";
import { Button, Select } from "@/components/ui";
import { useData } from "@/data/providers/data-provider";
import { getSupabaseBrowserClient } from "@/data/supabase/client";
import { canAccessRoute, canApproveGoals } from "@/lib/permissions";
import type { User } from "@/types";
import { DepartmentOverview, PendingSummary, type DepartmentFilter } from "./department-overview";
import { NewWeekDialog } from "./new-week-dialog";
import { PlanRegisterList } from "./plan-register-list";
import { PlanSheet } from "./plan-sheet";
import { type WeeklyPlan } from "./weekly-plan";
import { liveValidation, WeeklyPlanStore, type Directory } from "./weekly-plan-store";

type View =
  | { kind: "overview" }
  | { kind: "queue" }
  | { kind: "department"; id: string; filter: DepartmentFilter };
type OpenPlan = Awaited<ReturnType<WeeklyPlanStore["detail"]>> & Directory;
function message(error: unknown) {
  const code = typeof error === "object" && error && "code" in error ? error.code : "";
  if (code === "PT409" && error instanceof Error && error.message === "WEEKLY_PLAN_VERSION_CONFLICT")
    return "تغيّرت نسخة الخطة. تعديلاتك ما زالت مفتوحة. راجعها قبل تحميل نسخة الخادم.";
  if (code === "42501") return "لم تعد لديك صلاحية تنفيذ العملية في هذا القسم.";
  if (code === "23505") return "هذا السجل موجود بالفعل. حدّث السجل قبل المتابعة.";
  if (error instanceof Error && error.message.includes("Responsible supervisor must be designated"))
    return "يلزم تحديد المشرف المسؤول لهذا القسم قبل إنشاء الخطة.";
  if (code === "23514")
    return "رفض الخادم العملية. تحقق من حالة الخطة والمشرف المسؤول وأهلية المنفذين وحدّ الأهداف.";
  return error instanceof Error ? error.message : "تعذر تحميل بيانات الخطة.";
}

export function WeeklyPlanningPage() {
  const { currentUser, settings } = useData();
  if (!currentUser || !canAccessRoute(currentUser, "/plan-setup")) return null;
  const client = getSupabaseBrowserClient();
  if (!client)
    return (
      <p className="text-sm text-slate-600">يتطلب سجل الخطط التشغيلي اتصالًا بقاعدة بيانات منجز.</p>
    );
  return (
    <PlanningRegister
      key={[currentUser.id, currentUser.role, ...currentUser.departmentIds].join("/")}
      user={currentUser}
      goalReviewAllowed={!settings.goalApprovalEnabled || canApproveGoals(currentUser, settings)}
      timezone={settings.timezone}
      client={client}
    />
  );
}

function PlanningRegister({
  user,
  timezone,
  goalReviewAllowed,
  client,
}: {
  user: User;
  timezone: string;
  goalReviewAllowed: boolean;
  client: NonNullable<ReturnType<typeof getSupabaseBrowserClient>>;
}) {
  const management = user.role === "management";
  const [store] = useState(() => new WeeklyPlanStore(client, user.id, management));
  const [scope] = useState(() => [
    ...new Set([...user.departmentIds, ...(user.departmentId ? [user.departmentId] : [])]),
  ]);
  const [departments, setDepartments] = useState<Awaited<ReturnType<WeeklyPlanStore["departments"]>>>([]);
  const [view, setView] = useState<View>(
    management
      ? { kind: "overview" }
      : { kind: "department", id: user.departmentId ?? scope[0], filter: "all" },
  );
  const [plans, setPlans] = useState<WeeklyPlan[]>([]);
  const [selected, setSelected] = useState<OpenPlan | null>(null);
  const [sheetGeneration, setSheetGeneration] = useState(0);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const [opening, setOpening] = useState(false);
  const active = useRef(false);
  const operation = useRef(false);
  const writing = useRef(false);
  const department = view.kind === "department" ? view.id : undefined;
  const registerScope = management ? undefined : department;
  const visible = plans.filter((p) => departments.some((d) => d.id === p.departmentId));
  const register = visible.filter((p) =>
    view.kind === "queue" ? p.status === "pending" : p.departmentId === department,
  );
  const pending = visible.filter((p) => p.status === "pending");
  const needsAction = register.filter((p) => p.status === "draft" || p.status === "returned");
  const names = new Map(departments.map((d) => [d.id, d.name]));
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  useEffect(() => {
    let ignore = false;
    async function load() {
      try {
        const ds = await store.departments(scope);
        if (ignore) return;
        const ids = ds.map((d) => d.id).filter((id) => !registerScope || id === registerScope);
        const batches = [];
        for (let i = 0; i < ids.length; i += 50) batches.push(store.register(ids.slice(i, i + 50)));
        const rows = (await Promise.all(batches)).flat();
        if (!ignore) {
          setDepartments(ds);
          setPlans(rows);
          setError("");
        }
      } catch (e) {
        if (!ignore) setError(message(e));
      } finally {
        if (!ignore) setLoading(false);
      }
    }
    void load();
    return () => {
      ignore = true;
    };
  }, [store, scope, registerScope, attempt]);

  const openData = useCallback(
    async (plan: WeeklyPlan, current = () => active.current) => {
      const editable = !management && (plan.status === "draft" || plan.status === "returned");
      const [detail, directory, recovered] = await Promise.all([
        store.detail(plan),
        editable ? store.directory(plan.departmentId) : { owners: [], members: [] },
        store.recoverApproval(plan),
      ]);
      if (!current()) return;
      if (recovered)
        toast.success(`تأكد نشر ${recovered.goal_count} هدف و${recovered.task_count} مهمة.`);
      const members = management ? [] : [{ id: user.id, name: user.fullName }, ...directory.members];
      setSheetGeneration((value) => value + 1);
      setSelected({ ...detail, ...directory, members });
    },
    [management, store, user.id, user.fullName],
  );
  const linkedRevision = useSearchParams().get("revision");
  useEffect(() => {
    if (!linkedRevision) return;
    let current = true;
    const openLinked = async () => {
      try {
        const head = await store.notificationTarget(linkedRevision);
        if (!current) return;
        await openData(head, () => current);
        if (!current) return;
        setView({ kind: "department", id: head.departmentId, filter: "all" });
        setPlans((previous) => [
          ...previous.filter((p) => p.departmentId !== head.departmentId || p.start !== head.start),
          head,
        ]);
        setError("");
      } catch (e) {
        if (current) setError(message(e));
      } finally {
        if (current) {
          const url = new URL(window.location.href);
          url.searchParams.delete("revision");
          window.history.replaceState(null, "", url.pathname + url.search + url.hash);
        }
      }
    };
    void openLinked();
    return () => {
      current = false;
    };
  }, [linkedRevision, openData, store]);
  async function interactive(action: () => Promise<void>) {
    if (operation.current) return;
    operation.current = true;
    setOpening(true);
    try {
      await action();
    } catch (e) {
      if (active.current) setError(message(e));
    } finally {
      operation.current = false;
      if (active.current) setOpening(false);
    }
  }
  function show(plan: WeeklyPlan) {
    void interactive(async () => {
      setError("");
      await openData(plan);
    });
  }
  async function refresh(dept: string, start: string) {
    const rows = await store.register([dept], start);
    if (active.current)
      setPlans((previous) => [
        ...previous.filter((p) => p.departmentId !== dept || p.start !== start),
        ...rows,
      ]);
    return rows;
  }
  async function save(edited: WeeklyPlan) {
    if (!selected || writing.current) return;
    writing.current = true;
    setError("");
    let base: WeeklyPlan = selected.plan;
    try {
      let notice = "";
      if (management) {
        if (edited.status === "approved") {
          const receipt = await store.approve(base);
          notice = `اعتُمدت الخطة ونُشر ${receipt.goal_count} هدف و${receipt.task_count} مهمة.`;
        } else {
          await store.change(base, "return", edited);
          notice = "أُعيدت الخطة إلى المشرف.";
        }
      } else {
        if (
          JSON.stringify(base.objectives) !== JSON.stringify(edited.objectives) ||
          JSON.stringify(base.routines) !== JSON.stringify(edited.routines)
        ) {
          base = await store.change(base, "save", edited);
          if (edited.status === "pending") {
            // If submission fails, retry from the saved IDs and version.
            await openData(base);
          }
        }
        if (edited.status === "pending") {
          await store.change(base, "submit");
          notice = "رُفعت الخطة للاعتماد.";
        } else notice = "حُفظت المسودة.";
      }
      if (!active.current) return;
      setSelected(null);
      toast.success(notice);
      try {
        await refresh(base.departmentId, base.start);
      } catch (e) {
        if (active.current) setError(message(e));
      }
    } catch (e) {
      if (active.current) {
        setError(message(e));
        throw new Error(message(e));
      }
    } finally {
      writing.current = false;
    }
  }
  const title =
    view.kind === "queue"
      ? "الخطط بانتظار الاعتماد"
      : "سجل الخطط الأسبوعية" + (management ? " · " + (names.get(department ?? "") ?? "") : "");
  return (
    <>
      <PageHeader
        title={management ? "خطط الأقسام" : "وضع الخطة"}
        icon={CalendarDays}
        description={
          management
            ? "مراجعة الخطط الأسبوعية للأقسام ومتابعة اعتمادها."
            : "إعداد أهداف القسم ومهامه الأسبوعية ومتابعة اعتمادها."
        }
        actions={
          <>
            {management && view.kind !== "overview" && (
              <Button
                size="sm"
                variant="outline"
                leadingIcon={<ArrowRight size={15} />}
                onClick={() => setView({ kind: "overview" })}
              >
                العودة إلى الأقسام
              </Button>
            )}
            {!management && departments.length > 1 && (
              <Select
                aria-label="القسم"
                value={department}
                disabled={opening}
                onChange={(e) => {
                  setLoading(true);
                  setPlans([]);
                  setView({ kind: "department", id: e.target.value, filter: "all" });
                }}
              >
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </Select>
            )}
            {!management && (
              <Button
                size="sm"
                leadingIcon={<Plus size={16} />}
                disabled={loading || opening || !names.has(department ?? "")}
                onClick={() => setCreating(true)}
              >
                خطة جديدة
              </Button>
            )}
          </>
        }
      />
      <div className="mb-4 border-b border-slate-200">
        <span className="inline-flex items-center gap-2 border-b-2 border-primary px-4 pb-2 text-sm font-bold text-navy">
          <CalendarDays size={16} />
          الأسبوعية
        </span>
      </div>
      {error && (
        <div role="alert" className="mb-3 text-sm text-danger">
          {error}{" "}
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setLoading(true);
              setAttempt((n) => n + 1);
            }}
          >
            تحديث السجل
          </Button>
        </div>
      )}
      {loading ? (
        <p role="status">جارٍ تحميل سجل الخطط…</p>
      ) : (
        <>
          {management && view.kind !== "queue" && (
            <PendingSummary count={pending.length} onOpen={() => setView({ kind: "queue" })} />
          )}
          {!management && needsAction.length > 0 && (
            <div className="mb-4 flex items-center gap-3 rounded-xl bg-[var(--blue-soft)] px-4 py-3 text-navy">
              <CircleAlert size={20} />
              <strong className="text-sm">خطط تحتاج إلى إجراء ({needsAction.length})</strong>
              <Button
                size="sm"
                variant="outline"
                className="ms-auto"
                onClick={() => show(needsAction.find((p) => p.status === "returned") ?? needsAction[0])}
              >
                متابعة الخطة
              </Button>
            </div>
          )}
          {view.kind === "overview" ? (
            <DepartmentOverview
              timeZone={timezone}
              departments={departments}
              plans={visible}
              onOpen={(id, filter) => setView({ kind: "department", id, filter })}
            />
          ) : (
            <PlanRegisterList
              key={view.kind + department}
              plans={register}
              title={title}
              supervisorName={management && view.kind === "department"
                ? departments.find(d => d.id === view.id)?.supervisorName : undefined}
              initialFilter={view.kind === "department" ? view.filter : "pending"}
              management={management}
              queue={view.kind === "queue"}
              departmentNames={names}
              onOpen={show}
            />
          )}
        </>
      )}
      {creating && department && (
        <NewWeekDialog
          departmentId={department}
          departmentPlans={register}
          timeZone={timezone}
          onClose={() => {
            if (!operation.current) setCreating(false);
          }}
          onCreate={(start, source) =>
            void interactive(async () => {
              setCreating(false);
              setError("");
              const draft = await store.create(department, start, !!source, user.fullName);
              await refresh(department, start);
              await openData(draft);
            })
          }
        />
      )}
      {selected && (
        <PlanSheet
          key={sheetGeneration}
          plan={selected.plan}
          departmentName={names.get(selected.plan.departmentId) ?? ""}
          members={selected.members}
          management={management}
          unsavedCopy={false}
          onSave={save}
          onClose={() => setSelected(null)}
          live={{
            canApprove: !selected.plan.objectives.length || goalReviewAllowed,
            canEdit: selected.plan.revision?.authorId === user.id,
            owners: selected.owners,
            names: selected.names,
            validate: liveValidation,
            revise: async () => {
              try {
                const draft = await store.change(selected.plan, "revise");
                await refresh(draft.departmentId, draft.start);
                await openData(draft);
              } catch (e) {
                throw new Error(message(e));
              }
            },
            reload: async () => {
              const rows = await refresh(selected.plan.departmentId, selected.plan.start);
              const head = rows.find((p) => p.start === selected.plan.start);
              if (head) await openData(head);
              else setSelected(null);
            },
          }}
        />
      )}
    </>
  );
}
