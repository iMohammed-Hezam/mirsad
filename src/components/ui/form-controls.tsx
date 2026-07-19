import * as React from "react";
import { AlertCircle, ChevronDown } from "lucide-react";

import { cn } from "./utils";

export interface FormFieldProps extends React.HTMLAttributes<HTMLDivElement> {
  label?: React.ReactNode;
  htmlFor?: string;
  hint?: React.ReactNode;
  error?: React.ReactNode;
  required?: boolean;
}

export function FormField({
  label,
  htmlFor,
  hint,
  error,
  required,
  className,
  children,
  ...props
}: FormFieldProps) {
  return (
    <div className={cn("space-y-1.5", className)} {...props}>
      {label ? (
        <label htmlFor={htmlFor} className="block text-sm font-semibold text-slate-700">
          {label}
          {required ? (
            <span className="me-1 text-[#D64545]" aria-hidden="true">
              *
            </span>
          ) : null}
        </label>
      ) : null}
      {children}
      {error ? (
        <p className="flex items-center gap-1.5 text-xs font-medium text-[#D64545]" role="alert">
          <AlertCircle className="size-3.5 shrink-0" aria-hidden="true" />
          {error}
        </p>
      ) : hint ? (
        <p className="text-xs leading-5 text-slate-500">{hint}</p>
      ) : null}
    </div>
  );
}

const controlClasses =
  "w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-800 shadow-sm outline-none transition placeholder:text-slate-400 focus:border-[#2F80ED] focus:ring-4 focus:ring-[#2F80ED]/10 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500";

export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  invalid?: boolean;
  startAdornment?: React.ReactNode;
  endAdornment?: React.ReactNode;
}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(function Input(
  { className, invalid, startAdornment, endAdornment, ...props },
  ref,
) {
  if (!startAdornment && !endAdornment) {
    return (
      <input
        ref={ref}
        className={cn(
          controlClasses,
          "h-10",
          invalid && "border-[#D64545] focus:border-[#D64545] focus:ring-[#D64545]/10",
          className,
        )}
        aria-invalid={invalid || undefined}
        {...props}
      />
    );
  }

  return (
    <div className="relative" dir={props.dir}>
      {startAdornment ? (
        <span className="pointer-events-none absolute inset-y-0 start-3.5 flex items-center text-slate-400">
          {startAdornment}
        </span>
      ) : null}
      <input
        ref={ref}
        className={cn(
          controlClasses,
          "h-10",
          startAdornment && "ps-10",
          endAdornment && "pe-10",
          invalid && "border-[#D64545] focus:border-[#D64545] focus:ring-[#D64545]/10",
          className,
        )}
        aria-invalid={invalid || undefined}
        {...props}
      />
      {endAdornment ? (
        <span className="absolute inset-y-0 end-3.5 flex items-center text-slate-400">
          {endAdornment}
        </span>
      ) : null}
    </div>
  );
});

export interface TextareaProps
  extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  invalid?: boolean;
}

export const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(
  function Textarea({ className, invalid, rows = 4, ...props }, ref) {
    return (
      <textarea
        ref={ref}
        rows={rows}
        className={cn(
          controlClasses,
          "min-h-24 resize-y py-2.5 leading-6",
          invalid && "border-[#D64545] focus:border-[#D64545] focus:ring-[#D64545]/10",
          className,
        )}
        aria-invalid={invalid || undefined}
        {...props}
      />
    );
  },
);

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface SelectProps extends React.SelectHTMLAttributes<HTMLSelectElement> {
  options?: readonly SelectOption[];
  placeholder?: string;
  invalid?: boolean;
}

export const Select = React.forwardRef<HTMLSelectElement, SelectProps>(
  function Select(
    { className, options, placeholder, invalid, children, ...props },
    ref,
  ) {
    return (
      <div className="relative">
        <select
          ref={ref}
          className={cn(
            controlClasses,
            "h-10 appearance-none pe-10",
            invalid && "border-[#D64545] focus:border-[#D64545] focus:ring-[#D64545]/10",
            className,
          )}
          aria-invalid={invalid || undefined}
          {...props}
        >
          {placeholder ? <option value="">{placeholder}</option> : null}
          {options?.map((option) => (
            <option key={option.value} value={option.value} disabled={option.disabled}>
              {option.label}
            </option>
          ))}
          {children}
        </select>
        <ChevronDown
          className="pointer-events-none absolute end-3.5 top-1/2 size-4 -translate-y-1/2 text-slate-400"
          aria-hidden="true"
        />
      </div>
    );
  },
);

export interface CheckboxProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, "type"> {
  label?: React.ReactNode;
  description?: React.ReactNode;
}

export const Checkbox = React.forwardRef<HTMLInputElement, CheckboxProps>(
  function Checkbox({ className, label, description, id, ...props }, ref) {
    const generatedId = React.useId();
    const inputId = id ?? generatedId;

    return (
      <label
        htmlFor={inputId}
        className={cn(
          "flex cursor-pointer items-start gap-3 rounded-xl text-sm text-slate-700",
          props.disabled && "cursor-not-allowed opacity-60",
          className,
        )}
      >
        <input
          ref={ref}
          id={inputId}
          type="checkbox"
          className="mt-0.5 size-4 shrink-0 rounded border-slate-300 accent-[#2F80ED] focus:ring-[#2F80ED]/20"
          {...props}
        />
        <span>
          {label ? <span className="block font-semibold">{label}</span> : null}
          {description ? (
            <span className="mt-0.5 block text-xs leading-5 text-slate-500">
              {description}
            </span>
          ) : null}
        </span>
      </label>
    );
  },
);
