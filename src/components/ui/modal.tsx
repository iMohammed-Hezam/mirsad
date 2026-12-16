"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";

import { modalTabTarget } from "./modal-focus";
import { cn } from "./utils";

export type ModalSize = "sm" | "md" | "lg" | "xl" | "full";

export interface ModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: React.ReactNode;
  description?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
  size?: ModalSize;
  placement?: "center" | "bottom";
  closeOnBackdrop?: boolean;
  showCloseButton?: boolean;
  className?: string;
}

const sizeClasses: Record<ModalSize, string> = {
  sm: "max-w-md",
  md: "max-w-xl",
  lg: "max-w-2xl",
  xl: "max-w-4xl",
  full: "max-w-[calc(100vw-2rem)]",
};

const subscribeToNothing = () => () => undefined;

const stack: { dialog: HTMLElement; opener: HTMLElement | null }[] = [];
let originalOverflow = "";

function manageModalFocus(dialog: HTMLElement, close: () => void) {
  const previous = stack.at(-1);
  const entry = { dialog, opener: document.activeElement as HTMLElement | null };
  if (!previous) originalOverflow = document.body.style.overflow;
  stack.push(entry);
  document.body.style.overflow = "hidden";
  const focusInitial = () => {
    const preferred = dialog.querySelector<HTMLElement>("[data-modal-autofocus]:not(:disabled)");
    (preferred ?? dialog).focus();
  };
  focusInitial();
  if (previous) previous.dialog.inert = true;

  function onFocus(event: FocusEvent) {
    if (stack.at(-1) === entry && !dialog.contains(event.target as Node)) focusInitial();
  }

  function onKey(event: KeyboardEvent) {
    if (stack.at(-1) !== entry || event.defaultPrevented) return;
    if (event.key === "Escape") {
      event.preventDefault();
      close();
      return;
    }
    if (event.key !== "Tab") return;
    const controls = Array.from(dialog.querySelectorAll<HTMLElement>(
      'a[href], button, input, textarea, select, summary, [tabindex], [contenteditable="true"]',
    )).filter(el => el.tabIndex >= 0 && !el.matches(":disabled") && !el.closest("[inert]") &&
      el.getClientRects().length > 0 && getComputedStyle(el).visibility === "visible");
    const target = modalTabTarget(controls, document.activeElement as HTMLElement | null, event.shiftKey, dialog);
    if (target) {
      event.preventDefault();
      target.focus();
    }
  }

  document.addEventListener("focusin", onFocus);
  document.addEventListener("keydown", onKey);
  return () => {
    document.removeEventListener("focusin", onFocus);
    document.removeEventListener("keydown", onKey);
    const index = stack.indexOf(entry);
    const child = stack[index + 1];
    stack.splice(index, 1);
    dialog.inert = false;
    if (child) {
      // Both layers can close together, e.g. confirming discard.
      if (dialog.contains(child.opener)) child.opener = entry.opener;
      return;
    }
    const parent = stack.at(-1);
    if (parent) parent.dialog.inert = false;
    else document.body.style.overflow = originalOverflow;
    if (entry.opener?.isConnected && (!parent || parent.dialog.contains(entry.opener))) entry.opener.focus();
    else parent?.dialog.focus();
  };
}

export function Modal({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  size = "md",
  placement = "center",
  closeOnBackdrop = true,
  showCloseButton = true,
  className,
}: ModalProps) {
  const titleId = React.useId();
  const descriptionId = React.useId();
  const dialogRef = React.useRef<HTMLDivElement>(null);
  const onOpenChangeRef = React.useRef(onOpenChange);
  const mounted = React.useSyncExternalStore(subscribeToNothing, () => true, () => false);

  React.useEffect(() => {
    onOpenChangeRef.current = onOpenChange;
  }, [onOpenChange]);

  React.useEffect(() => {
    if (!open || !mounted || !dialogRef.current) return;
    return manageModalFocus(dialogRef.current, () => onOpenChangeRef.current(false));
  }, [mounted, open]);

  if (!open || !mounted) return null;

  return createPortal(
    <div
      className={cn(
        "fixed inset-0 z-50 flex items-end justify-center overflow-y-auto bg-slate-950/45 p-0 backdrop-blur-[2px]",
        placement === "center" && "sm:items-center sm:p-4",
      )}
      onMouseDown={(event) => {
        if (closeOnBackdrop && event.target === event.currentTarget) {
          onOpenChange(false);
        }
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
        tabIndex={-1}
        dir="rtl"
        className={cn(
          "flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-2xl bg-white shadow-2xl outline-none sm:rounded-2xl",
          sizeClasses[size],
          placement === "bottom" && "sm:rounded-b-none",
          className,
        )}
      >
        <header className="flex items-start justify-between gap-4 border-b border-slate-100 px-5 py-4 sm:px-6">
          <div className="min-w-0">
            <h2 id={titleId} className="text-lg font-bold text-[#123F5D]">
              {title}
            </h2>
            {description ? (
              <p id={descriptionId} className="mt-1 text-sm leading-6 text-slate-500">
                {description}
              </p>
            ) : null}
          </div>
          {showCloseButton ? (
            <button
              type="button"
              onClick={() => onOpenChange(false)}
              className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl text-slate-500 transition hover:bg-slate-100 hover:text-slate-800 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-slate-200"
              data-modal-autofocus={placement === "bottom" ? true : undefined}
              aria-label="إغلاق النافذة"
            >
              <X className="size-5" aria-hidden="true" />
            </button>
          ) : null}
        </header>
        <div className="overflow-y-auto px-5 py-5 sm:px-6">{children}</div>
        {footer ? (
          <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-100 bg-slate-50/60 px-5 py-4 sm:px-6">
            {footer}
          </footer>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}
