"use client";

import * as React from "react";
import { AlertTriangle, Trash2 } from "lucide-react";

import { Button, type ButtonVariant } from "./button";
import { Modal } from "./modal";

export interface ConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void | Promise<void>;
  title?: React.ReactNode;
  description?: React.ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  confirmVariant?: ButtonVariant;
  icon?: React.ReactNode;
  loading?: boolean;
}

export function ConfirmDialog({
  open,
  onOpenChange,
  onConfirm,
  title = "تأكيد الإجراء",
  description = "هل أنت متأكد؟ لا يمكن التراجع عن هذا الإجراء بسهولة.",
  confirmLabel = "تأكيد",
  cancelLabel = "إلغاء",
  confirmVariant = "danger",
  icon,
  loading = false,
}: ConfirmDialogProps) {
  const [internalLoading, setInternalLoading] = React.useState(false);
  const busy = loading || internalLoading;

  const handleConfirm = async () => {
    try {
      setInternalLoading(true);
      await onConfirm();
      onOpenChange(false);
    } finally {
      setInternalLoading(false);
    }
  };

  return (
    <Modal
      open={open}
      onOpenChange={(nextOpen) => {
        if (!busy) onOpenChange(nextOpen);
      }}
      title={title}
      size="sm"
      closeOnBackdrop={!busy}
      showCloseButton={!busy}
      footer={
        <>
          <Button data-modal-autofocus variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            {cancelLabel}
          </Button>
          <Button
            variant={confirmVariant}
            onClick={() => void handleConfirm()}
            loading={busy}
            loadingText="جارٍ التنفيذ..."
            leadingIcon={<Trash2 className="size-4" aria-hidden="true" />}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="flex items-start gap-4">
        <div className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-red-50 text-[#D64545] ring-1 ring-red-100">
          {icon ?? <AlertTriangle className="size-5" aria-hidden="true" />}
        </div>
        <p className="pt-1 text-sm leading-7 text-slate-600">{description}</p>
      </div>
    </Modal>
  );
}
