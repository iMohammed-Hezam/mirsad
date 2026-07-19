import * as React from "react";

import { cn } from "./utils";

export interface ProgressProps extends React.HTMLAttributes<HTMLDivElement> {
  value: number;
  max?: number;
  label?: React.ReactNode;
  showValue?: boolean;
  valueLabel?: React.ReactNode;
  color?: "blue" | "green" | "red" | "amber" | "navy";
  size?: "sm" | "md" | "lg";
}

const colorClasses: Record<NonNullable<ProgressProps["color"]>, string> = {
  blue: "bg-[#2F80ED]",
  green: "bg-[#2E8B57]",
  red: "bg-[#D64545]",
  amber: "bg-[#D99A1E]",
  navy: "bg-[#123F5D]",
};

const sizeClasses: Record<NonNullable<ProgressProps["size"]>, string> = {
  sm: "h-1.5",
  md: "h-2.5",
  lg: "h-3.5",
};

export function Progress({
  value,
  max = 100,
  label,
  showValue = false,
  valueLabel,
  color = "blue",
  size = "md",
  className,
  ...props
}: ProgressProps) {
  const safeMax = max > 0 ? max : 100;
  const clampedValue = Math.min(Math.max(value, 0), safeMax);
  const percentage = Math.round((clampedValue / safeMax) * 100);

  return (
    <div className={cn("w-full", className)} {...props}>
      {label || showValue || valueLabel ? (
        <div className="mb-1.5 flex items-center justify-between gap-3 text-xs">
          <span className="min-w-0 truncate font-medium text-slate-600">{label}</span>
          <span className="shrink-0 font-bold tabular-nums text-slate-700">
            {valueLabel ?? `${percentage}%`}
          </span>
        </div>
      ) : null}
      <div
        className={cn("w-full overflow-hidden rounded-full bg-slate-100", sizeClasses[size])}
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={safeMax}
        aria-valuenow={clampedValue}
        aria-label={typeof label === "string" ? label : "نسبة الإنجاز"}
      >
        <div
          className={cn(
            "h-full rounded-full transition-[width] duration-500 ease-out",
            colorClasses[color],
          )}
          style={{ width: `${percentage}%` }}
        />
      </div>
    </div>
  );
}
