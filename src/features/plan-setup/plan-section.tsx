import type { ReactNode } from "react";
import { Repeat2, Target } from "lucide-react";

export function PlanSection({ kind, empty, action, children }: {
  kind: "objectives" | "routines"; empty: boolean; action?: ReactNode; children: ReactNode;
}) {
  const objectives = kind === "objectives";
  const Icon = objectives ? Target : Repeat2;
  return <section className="space-y-2">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="flex items-center gap-2 font-bold text-navy">
        <Icon size={18} />{objectives ? "أهداف الأسبوع" : "المهام الروتينية"}
      </h3>
      {action}
    </div>
    {empty ? <p className="rounded-xl border border-dashed border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600">
      {objectives ? "لا توجد أهداف لهذا الأسبوع." : "لا توجد مهام روتينية لهذه الخطة."}
    </p> : children}
  </section>;
}
