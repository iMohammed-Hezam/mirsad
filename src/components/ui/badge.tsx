import * as React from "react";

import { cn } from "./utils";

export type BadgeVariant =
  | "neutral"
  | "blue"
  | "navy"
  | "green"
  | "red"
  | "amber"
  | "purple"
  | "outline";

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  variant?: BadgeVariant;
  dot?: boolean;
}

const variantClasses: Record<BadgeVariant, string> = {
  neutral: "bg-slate-100 text-slate-700 ring-slate-200",
  blue: "bg-blue-50 text-[#246fc8] ring-blue-200",
  navy: "bg-[#123F5D]/8 text-[#123F5D] ring-[#123F5D]/15",
  green: "bg-emerald-50 text-[#267648] ring-emerald-200",
  red: "bg-red-50 text-[#bd3838] ring-red-200",
  amber: "bg-amber-50 text-[#a96f0d] ring-amber-200",
  purple: "bg-violet-50 text-violet-700 ring-violet-200",
  outline: "bg-white text-slate-600 ring-slate-300",
};

const dotClasses: Record<BadgeVariant, string> = {
  neutral: "bg-slate-500",
  blue: "bg-[#2F80ED]",
  navy: "bg-[#123F5D]",
  green: "bg-[#2E8B57]",
  red: "bg-[#D64545]",
  amber: "bg-[#D99A1E]",
  purple: "bg-violet-500",
  outline: "bg-slate-400",
};

export function Badge({
  variant = "neutral",
  dot = false,
  className,
  children,
  ...props
}: BadgeProps) {
  return (
    <span
      className={cn(
        "inline-flex w-fit items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold leading-none ring-1 ring-inset",
        variantClasses[variant],
        className,
      )}
      {...props}
    >
      {dot ? (
        <span
          className={cn("size-1.5 shrink-0 rounded-full", dotClasses[variant])}
          aria-hidden="true"
        />
      ) : null}
      {children}
    </span>
  );
}

/** يحول حالات النظام العربية الشائعة إلى لون دلالي متسق. */
export function statusBadgeVariant(status: string): BadgeVariant {
  const normalized = status.trim().toLowerCase();

  if (["مكتملة", "محقق", "نشط", "فعال"].includes(normalized)) return "green";
  if (["متأخرة", "لم تُنجز", "غير محقق", "معطل", "ملغي", "ملغاة"].includes(normalized)) {
    return "red";
  }
  if (["قيد التنفيذ", "لم تبدأ"].includes(normalized)) return "blue";
  if (["معلقة", "عالية"].includes(normalized)) return "amber";
  if (["مؤرشف"].includes(normalized)) return "purple";
  return "neutral";
}

export interface StatusBadgeProps extends Omit<BadgeProps, "variant"> {
  status: string;
}

export function StatusBadge({ status, children, ...props }: StatusBadgeProps) {
  return (
    <Badge variant={statusBadgeVariant(status)} dot {...props}>
      {children ?? status}
    </Badge>
  );
}
