import * as React from "react";
import { LoaderCircle } from "lucide-react";

import { cn } from "./utils";

export type ButtonVariant =
  | "primary"
  | "secondary"
  | "outline"
  | "ghost"
  | "danger"
  | "success"
  | "warning";

export type ButtonSize = "sm" | "md" | "lg" | "icon";

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  loadingText?: string;
  leadingIcon?: React.ReactNode;
  trailingIcon?: React.ReactNode;
  fullWidth?: boolean;
}

const variantClasses: Record<ButtonVariant, string> = {
  primary:
    "bg-[#2F80ED] text-white shadow-sm hover:bg-[#246fce] focus-visible:ring-[#2F80ED]/30",
  secondary:
    "bg-[#123F5D] text-white shadow-sm hover:bg-[#0d324a] focus-visible:ring-[#123F5D]/30",
  outline:
    "border border-slate-300 bg-white text-slate-700 hover:border-[#2F80ED]/45 hover:bg-blue-50/60 hover:text-[#1d68bd] focus-visible:ring-[#2F80ED]/20",
  ghost:
    "bg-transparent text-slate-700 hover:bg-slate-100 focus-visible:ring-slate-300/40",
  danger:
    "bg-[#D64545] text-white shadow-sm hover:bg-[#bd3838] focus-visible:ring-[#D64545]/30",
  success:
    "bg-[#2E8B57] text-white shadow-sm hover:bg-[#247247] focus-visible:ring-[#2E8B57]/30",
  warning:
    "bg-[#D99A1E] text-white shadow-sm hover:bg-[#bd8316] focus-visible:ring-[#D99A1E]/30",
};

const sizeClasses: Record<ButtonSize, string> = {
  sm: "h-8 gap-1.5 rounded-lg px-3 text-xs",
  md: "h-10 gap-2 rounded-xl px-4 text-sm",
  lg: "h-12 gap-2 rounded-xl px-5 text-base",
  icon: "size-10 rounded-xl p-0",
};

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  function Button(
    {
      className,
      variant = "primary",
      size = "md",
      type = "button",
      loading = false,
      loadingText,
      leadingIcon,
      trailingIcon,
      fullWidth = false,
      disabled,
      children,
      ...props
    },
    ref,
  ) {
    return (
      <button
        ref={ref}
        type={type}
        className={cn(
          "inline-flex shrink-0 items-center justify-center font-semibold transition-colors",
          "focus-visible:outline-none focus-visible:ring-4 disabled:pointer-events-none disabled:opacity-55",
          variantClasses[variant],
          sizeClasses[size],
          fullWidth && "w-full",
          className,
        )}
        disabled={disabled || loading}
        aria-busy={loading || undefined}
        {...props}
      >
        {loading ? (
          <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
        ) : (
          leadingIcon
        )}
        {size !== "icon" && (loading && loadingText ? loadingText : children)}
        {size === "icon" && !loading ? children : null}
        {!loading && trailingIcon}
      </button>
    );
  },
);
