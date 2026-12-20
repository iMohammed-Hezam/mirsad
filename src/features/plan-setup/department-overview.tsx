import { Building2, ChevronLeft, CircleAlert } from "lucide-react";
import { Badge, Button, Card, EmptyState } from "@/components/ui";
import { getMonthWeekPeriod } from "@/lib/calculations";
import type { Department } from "@/types";
import { planBadgeColors } from "./plan-badge";
import { statusLabels, type WeeklyPlan } from "./weekly-plan";

const overviewStatuses = ["pending", "returned", "approved"] as const;
export type DepartmentFilter = "all" | (typeof overviewStatuses)[number];

export function PendingSummary({ count, onOpen }: { count: number; onOpen: () => void }) {
  return <div className="mb-4 flex flex-wrap items-center gap-3 rounded-xl bg-[var(--blue-soft)] px-4 py-3 text-navy">
    <CircleAlert size={20} />
    <strong className="text-sm">بانتظار الاعتماد في الأقسام ({count})</strong>
    <Button className="ms-auto" size="sm" variant="outline" disabled={!count} onClick={onOpen}>متابعة الخطط</Button>
  </div>;
}

type VisibleStatus = (typeof overviewStatuses)[number];

export function DepartmentOverview({ departments, plans, timeZone, onOpen }: {
  departments: Pick<Department, "id" | "name">[];
  plans: WeeklyPlan[];
  timeZone: string;
  onOpen: (departmentId: string, filter: DepartmentFilter) => void;
}) {
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const weekStart = getMonthWeekPeriod(today).startDate;
  const summaries = new Map<string, { current?: VisibleStatus; counts: Record<VisibleStatus, number> }>();
  for (const plan of plans) {
    if (plan.status === "draft") continue;
    const summary = summaries.get(plan.departmentId) ?? { counts: { pending: 0, returned: 0, approved: 0 } };
    summary.counts[plan.status]++;
    if (plan.start === weekStart) summary.current = plan.status;
    summaries.set(plan.departmentId, summary);
  }

  return <section aria-labelledby="department-overview-heading">
    <h2 id="department-overview-heading" className="mb-4 flex items-center gap-2 font-bold text-navy">
      <Building2 size={18} aria-hidden="true" />الأقسام
    </h2>
    {departments.length ? <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
      {departments.map(department => {
        const summary = summaries.get(department.id);
        const current = summary?.current;
        return <Card key={department.id} interactive className="relative flex min-w-0 flex-col gap-4 p-5">
          <h3 className="text-lg font-bold text-navy">
            <button type="button" onClick={() => onOpen(department.id, "all")}
              className="focus-ring flex w-full items-center justify-between gap-2 rounded text-start after:absolute after:inset-0 after:rounded-2xl">
              <span className="break-words">{department.name}</span>
              <ChevronLeft size={18} aria-hidden="true" className="shrink-0 text-slate-500" />
            </button>
          </h3>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 text-sm text-slate-600">
            <span>خطة هذا الأسبوع</span>
            <Badge dot variant={current ? planBadgeColors[current] : "neutral"}>{current ? statusLabels[current] : "لم تُرفع بعد"}</Badge>
          </div>
          <div className="flex flex-wrap gap-2">
            {overviewStatuses.map(status => {
              const count = summary?.counts[status] ?? 0;
              return <button key={status} type="button" onClick={() => onOpen(department.id, status)}
                aria-label={`${department.name}، ${statusLabels[status]}، ${count}`}
                className="focus-ring relative z-10 inline-flex min-h-6 items-center rounded-full hover:brightness-95">
                <Badge variant={count ? planBadgeColors[status] : "neutral"}>{statusLabels[status]} · {count}</Badge>
              </button>;
            })}
          </div>
        </Card>;
      })}
    </div> : <EmptyState compact title="لا توجد أقسام متاحة" description="" />}
  </section>;
}
