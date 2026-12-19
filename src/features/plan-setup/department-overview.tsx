import { Building2, CircleAlert } from "lucide-react";
import { Badge, Button, Card, EmptyState } from "@/components/ui";
import type { Department } from "@/types";
import { planBadgeColors } from "./plan-badge";
import { statusLabels, type WeeklyPlan } from "./weekly-plan";

const overviewStatuses = ["approved", "pending", "returned"] as const;
export type DepartmentFilter = "all" | (typeof overviewStatuses)[number];

export function PendingSummary({ count, onOpen }: { count: number; onOpen: () => void }) {
  return <div className="mb-4 flex flex-wrap items-center gap-3 rounded-xl bg-[var(--blue-soft)] px-4 py-3 text-navy">
    <CircleAlert size={20} />
    <strong className="text-sm">بانتظار الاعتماد في الأقسام ({count})</strong>
    <Button className="ms-auto" size="sm" variant="outline" disabled={!count} onClick={onOpen}>متابعة الخطط</Button>
  </div>;
}

export function DepartmentOverview({ departments, plans, onOpen }: {
  departments: Pick<Department, "id" | "name">[]; plans: WeeklyPlan[]; onOpen: (departmentId: string, filter: DepartmentFilter) => void;
}) {
  return <Card className="overflow-hidden">
    <h2 id="department-overview-heading" className="border-b border-slate-100 px-4 py-4 font-bold text-navy sm:px-5">خطط الأقسام</h2>
    {departments.length ? <table aria-labelledby="department-overview-heading" className="w-full table-fixed">
      <colgroup>
        <col className="w-[35%] sm:w-2/5" />
        {overviewStatuses.map(status => <col key={status} />)}
      </colgroup>
      <thead className="border-b border-slate-100 bg-slate-50 text-xs text-slate-600">
        <tr>
          <th scope="col" className="px-3 py-2.5 text-start sm:px-5">القسم</th>
          {overviewStatuses.map(status =>
            <th key={status} scope="col" className="px-1 py-2.5 text-center">{statusLabels[status]}</th>)}
        </tr>
      </thead>
      <tbody>
        {departments.map(department => {
          const own = plans.filter(plan => plan.departmentId === department.id);
          return <tr key={department.id} className="border-b border-slate-100 last:border-0 hover:bg-slate-50">
            <th scope="row" className="px-2 py-1 text-start sm:px-4">
              <button type="button" onClick={() => onOpen(department.id, "all")}
                className="focus-ring flex min-h-11 items-center gap-2 rounded-lg px-1 text-start text-sm font-bold text-navy hover:underline sm:gap-3">
                <span className="hidden size-10 shrink-0 place-items-center rounded-xl bg-[var(--blue-soft)] text-navy sm:grid"><Building2 size={19} /></span>
                {department.name}
              </button>
            </th>
            {overviewStatuses.map(status => {
              const count = own.filter(plan => plan.status === status).length;
              return <td key={status} className="px-1 py-1 text-center">
                <button type="button" onClick={() => onOpen(department.id, status)}
                  aria-label={`${department.name}، ${statusLabels[status]}، ${count}`}
                  className="focus-ring inline-grid min-h-11 min-w-11 place-items-center rounded-lg hover:bg-slate-100">
                  <Badge variant={planBadgeColors[status]} className="min-w-8 justify-center tabular-nums">{count}</Badge>
                </button>
              </td>;
            })}
          </tr>;
        })}
      </tbody>
    </table> : <EmptyState compact title="لا توجد أقسام متاحة" description="" />}
  </Card>;
}
