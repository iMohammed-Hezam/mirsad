"use client";

import { Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";

import { Button, FormField, Modal, Select, Textarea } from "@/components/ui";
import { useData } from "@/data/providers/data-provider";
import {
  getPendingGoalDeletionReasonError,
  GOAL_DELETION_REASON_LABELS,
  isGoalDeletionReasonCode,
} from "@/lib/goal-deletion";
import { DELETION_REASON_CODES, type Goal } from "@/types";

interface PendingGoalDeletionDialogProps {
  goal: Goal;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDeleted?: () => void;
}

export function PendingGoalDeletionDialog({
  goal,
  open,
  onOpenChange,
  onDeleted,
}: PendingGoalDeletionDialogProps) {
  const { deletePendingGoal } = useData();
  const [reasonCode, setReasonCode] = useState("");
  const [reasonDetails, setReasonDetails] = useState("");
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const deletingRef = useRef(false);

  function resetForm() {
    setReasonCode("");
    setReasonDetails("");
    setReasonError(null);
  }

  function changeOpen(nextOpen: boolean) {
    if (isDeleting) return;
    if (!nextOpen) resetForm();
    onOpenChange(nextOpen);
  }

  async function confirmDeletion() {
    if (deletingRef.current) return;
    const validationError = getPendingGoalDeletionReasonError({
      reasonCode,
      reasonDetails: reasonCode === "other" ? reasonDetails : undefined,
    });
    if (validationError || !isGoalDeletionReasonCode(reasonCode)) {
      setReasonError(validationError ?? "يرجى تحديد سبب حذف صحيح.");
      return;
    }

    deletingRef.current = true;
    setIsDeleting(true);
    setReasonError(null);
    try {
      await deletePendingGoal({
        goalId: goal.id,
        reasonCode,
        ...(reasonCode === "other" ? { reasonDetails } : {}),
      });
      toast.success("تم حذف الهدف وتسجيل العملية بنجاح.");
      resetForm();
      onOpenChange(false);
      onDeleted?.();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر حذف الهدف. حاول مرة أخرى.");
    } finally {
      deletingRef.current = false;
      setIsDeleting(false);
    }
  }

  return (
    <Modal
      open={open}
      onOpenChange={changeOpen}
      title="حذف الهدف؟"
      description="سيتم حذف الهدف غير المعتمد وتسجيل عملية الحذف في السجل الإداري."
      size="sm"
      closeOnBackdrop={!isDeleting}
      showCloseButton={!isDeleting}
      footer={
        <>
          <Button variant="outline" disabled={isDeleting} onClick={() => changeOpen(false)}>
            إلغاء
          </Button>
          <Button
            variant="danger"
            disabled={isDeleting}
            loading={isDeleting}
            loadingText="جارٍ الحذف..."
            leadingIcon={<Trash2 className="h-4 w-4" />}
            onClick={() => void confirmDeletion()}
          >
            حذف الهدف
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="rounded-xl border border-red-100 bg-red-50/60 px-4 py-3 text-sm font-bold text-[#8B2E2E]">
          {goal.title}
        </div>
        <FormField label="سبب الحذف" required error={reasonError ?? undefined}>
          <Select
            value={reasonCode}
            invalid={Boolean(reasonError)}
            onChange={(event) => {
              setReasonCode(event.target.value);
              setReasonError(null);
            }}
            disabled={isDeleting}
          >
            <option value="">اختر سبب الحذف</option>
            {DELETION_REASON_CODES.map((code) => (
              <option key={code} value={code}>
                {GOAL_DELETION_REASON_LABELS[code]}
              </option>
            ))}
          </Select>
        </FormField>
        {reasonCode === "other" ? (
          <FormField label="تفاصيل سبب الحذف" required hint="من 5 إلى 500 حرف.">
            <Textarea
              value={reasonDetails}
              rows={4}
              maxLength={500}
              disabled={isDeleting}
              onChange={(event) => {
                setReasonDetails(event.target.value);
                setReasonError(null);
              }}
              placeholder="وضح سبب الحذف"
            />
          </FormField>
        ) : null}
      </div>
    </Modal>
  );
}
