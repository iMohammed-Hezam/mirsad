import type { LucideIcon } from "lucide-react";
import { ArrowDownLeft, ArrowLeft, ArrowUpLeft, Minus } from "lucide-react";
import Link from "next/link";
import { cn } from "@/lib/utils";

interface StatCardProps {
  label: string;
  value: string | number;
  hint?: string;
  trend?: number;
  icon: LucideIcon;
  tone?: "navy" | "blue" | "green" | "red" | "amber" | "slate";
  href?: string;
}

const tones = {
  navy: "bg-[#E9F0F4] text-[#123F5D]",
  blue: "bg-[#EAF3FF] text-[#2F80ED]",
  green: "bg-[#E8F6EF] text-[#2E8B57]",
  red: "bg-[#FCECEC] text-[#D64545]",
  amber: "bg-[#FFF7E4] text-[#D99A1E]",
  slate: "bg-slate-100 text-slate-600",
};

export function StatCard({ label, value, hint, trend, icon: Icon, tone = "blue", href }: StatCardProps) {
  const TrendIcon = trend === undefined || trend === 0 ? Minus : trend > 0 ? ArrowUpLeft : ArrowDownLeft;
  const content = (
    <>
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-xs font-bold text-slate-500">{label}</p>
          <p className="mt-3 text-3xl font-black tabular-nums tracking-tight text-[#123F5D]">{value}</p>
        </div>
        <span className={cn("grid h-11 w-11 shrink-0 place-items-center rounded-xl", tones[tone])}>
          <Icon className="h-5 w-5" />
        </span>
      </div>
      <div className="mt-4 flex items-center justify-between gap-2 text-[11px] text-slate-400">
        <div className="flex items-center gap-1.5">
          {trend !== undefined ? (
            <span className={cn("inline-flex items-center gap-0.5 font-bold", trend > 0 ? "text-[#2E8B57]" : trend < 0 ? "text-[#D64545]" : "text-slate-400")}>
              <TrendIcon className="h-3.5 w-3.5" />
              {Math.abs(trend)}٪
            </span>
          ) : null}
          <span>{hint ?? "حسب الفترة المحددة"}</span>
        </div>
        {href ? (
          <span className="inline-flex shrink-0 items-center gap-1 font-bold text-[#2F80ED]">
            التفاصيل <ArrowLeft className="h-3.5 w-3.5 transition-transform group-hover:-translate-x-0.5" />
          </span>
        ) : null}
      </div>
    </>
  );

  const className = cn(
    "surface group relative min-h-36 overflow-hidden p-4 transition-all duration-200 hover:-translate-y-0.5 sm:p-5",
    href && "focus-ring block cursor-pointer hover:border-blue-200 hover:shadow-md",
  );

  if (href) {
    return <Link href={href} aria-label={`عرض تفاصيل ${label}`} className={className}>{content}</Link>;
  }

  return <article className={className}>{content}</article>;
}
