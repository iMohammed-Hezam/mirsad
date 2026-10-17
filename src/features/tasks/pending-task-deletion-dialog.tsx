"use client";

import { Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";

import {
  Button,
  FormField,
  Modal,
  Select,
  Textarea,
} from "@/components/ui";
import { useTaskListActions } from "@/data/providers/task-list-actions";
import type { TaskListItem } from "@/data/tasks";
import {
  getPendingTaskDeletionReasonError,
  isTaskDeletionReasonCode,
  TASK_DELETION_REASON_LABELS,
} from "@/lib/task-deletion";
import {
  TASK_DELETION_REASON_CODES,
  type Task,
} from "@/types";

interface PendingTaskDeletionDialogProps {
  task: Task | TaskListItem;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDeleted?: () => void;
}

export function PendingTaskDeletionDialog({
  task,
  open,
  onOpenChange,
  onDeleted,
}: PendingTaskDeletionDialogProps) {
  const { deletePendingTask } = useTaskListActions();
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
    const validationError = getPendingTaskDeletionReasonError({
      reasonCode,
      reasonDetails: reasonCode === "other" ? reasonDetails : undefined,
    });
    if (validationError || !isTaskDeletionReasonCode(reasonCode)) {
      setReasonError(validationError ?? "يرجى تحديد سبب حذف صحيح.");
      return;
    }

    deletingRef.current = true;
    setIsDeleting(true);
    setReasonError(null);
    try {
      await deletePendingTask(
        {
          taskId: task.id,
          reasonCode,
          ...(reasonCode === "other" ? { reasonDetails } : {}),
        },
        task,
      );
      toast.success("تم حذف المهمة وتسجيل العملية بنجاح.");
      resetForm();
      onOpenChange(false);
      onDeleted?.();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر حذف المهمة. حاول مرة أخرى.");
    } finally {
      deletingRef.current = false;
      setIsDeleting(false);
    }
  }

  return (
    <Modal
      open={open}
      onOpenChange={changeOpen}
      title="حذف المهمة؟"
      description="سيتم حذف المهمة غير المعتمدة وتسجيل عملية الحذف في السجل الإداري."
      size="sm"
      closeOnBackdrop={!isDeleting}
      showCloseButton={!isDeleting}
      footer={
        <>
          <Button
            variant="outline"
            disabled={isDeleting}
            onClick={() => changeOpen(false)}
          >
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
            حذف المهمة
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="rounded-xl border border-red-100 bg-red-50/60 px-4 py-3 text-sm font-bold text-[#8B2E2E]">
          {task.title}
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
            {TASK_DELETION_REASON_CODES.map((code) => (
              <option key={code} value={code}>
                {TASK_DELETION_REASON_LABELS[code]}
              </option>
            ))}
          </Select>
        </FormField>
        {reasonCode === "other" ? (
          <FormField
            label="تفاصيل سبب الحذف"
            required
            hint="من 5 إلى 500 حرف."
          >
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
