"use client";

import { BellRing, Send } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { Badge, Button, Modal, Textarea } from "@/components/ui";
import { useData } from "@/data/providers/data-provider";
import { useTaskListActions } from "@/data/providers/task-list-actions";
import { formatArabicDate } from "@/lib/date-utils";
import {
  TASK_REMINDER_PRESETS,
  canSendTaskReminder,
  getLatestTaskReminder,
  getTaskReminderCooldownRemainingMs,
  getTaskReminderRecipients,
  type TaskReminderTarget,
} from "@/lib/task-reminders";

function cooldownLabel(milliseconds: number): string {
  const minutes = Math.max(1, Math.ceil(milliseconds / 60_000));
  if (minutes >= 60) {
    const hours = Math.floor(minutes / 60);
    const remainder = minutes % 60;
    return remainder ? `${hours} س و${remainder} د` : `${hours} س`;
  }
  return `${minutes} د`;
}

export function TaskReminderButton({
  task,
  compact = false,
  users: targetedUsers,
}: {
  task: TaskReminderTarget;
  compact?: boolean;
  users?: ReturnType<typeof useData>["users"];
}) {
  const {
    currentUser,
    users: workspaceUsers,
    taskActivityEvents,
    loadRecentTaskReminderEvents,
  } = useData();
  const users = targetedUsers ?? workspaceUsers;
  const { sendTaskReminder } = useTaskListActions();
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState<string>(TASK_REMINDER_PRESETS[0]);
  const [sending, setSending] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [activityLoadResult, setActivityLoadResult] = useState<{
    taskId: string;
    status: "loaded" | "error";
  } | null>(null);
  const [now, setNow] = useState(() => new Date());
  const reminderLoaderRef = useRef(loadRecentTaskReminderEvents);
  const recipients = useMemo(
    () => getTaskReminderRecipients(task, users),
    [task, users],
  );
  const visible = canSendTaskReminder(currentUser, task, users);
  const activityState = !visible
    ? "loaded"
    : activityLoadResult?.taskId === task.id
      ? activityLoadResult.status
      : compact
        ? "loaded"
        : "loading";
  const latestReminder = getLatestTaskReminder(task.id, taskActivityEvents);
  const cooldownRemaining = getTaskReminderCooldownRemainingMs(
    task.id,
    taskActivityEvents,
    now,
  );

  useEffect(() => {
    reminderLoaderRef.current = loadRecentTaskReminderEvents;
  }, [loadRecentTaskReminderEvents]);

  useEffect(() => {
    if (!visible || compact) return;
    let active = true;
    void Promise.resolve(reminderLoaderRef.current([task.id]))
      .then(() => {
        if (active) setActivityLoadResult({ taskId: task.id, status: "loaded" });
      })
      .catch(() => {
        if (active) setActivityLoadResult({ taskId: task.id, status: "error" });
      });
    return () => {
      active = false;
    };
  }, [compact, task.id, visible]);

  useEffect(() => {
    if (!cooldownRemaining) return;
    const interval = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(interval);
  }, [cooldownRemaining]);

  if (!visible) return null;

  async function prepareAndOpen() {
    if (!compact) {
      setOpen(true);
      return;
    }
    setPreparing(true);
    try {
      const events = await Promise.resolve(reminderLoaderRef.current([task.id]));
      setActivityLoadResult({ taskId: task.id, status: "loaded" });
      if (getTaskReminderCooldownRemainingMs(task.id, events, new Date()) > 0) {
        setNow(new Date());
        return;
      }
    } catch {
      // The reminder RPC remains authoritative for cooldown and permission.
      // A local history-read failure must not block an otherwise-valid action.
      setActivityLoadResult({ taskId: task.id, status: "error" });
    } finally {
      setPreparing(false);
    }
    setOpen(true);
  }

  async function submit() {
    setSending(true);
    try {
      await sendTaskReminder(task, message);
      setActivityLoadResult({ taskId: task.id, status: "loaded" });
      toast.success(
        recipients.length === 1
          ? `أُرسل التنبيه إلى ${recipients[0].fullName}`
          : `أُرسل التنبيه إلى ${recipients.length} موظفين`,
      );
      setOpen(false);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر إرسال التنبيه");
    } finally {
      setSending(false);
    }
  }

  const buttonTitle = activityState === "loading"
    ? "جارٍ التحقق من آخر تنبيه..."
    : activityState === "error"
      ? "تعذر تحميل آخر تنبيه؛ ستتحقق قاعدة البيانات عند الإرسال."
      : cooldownRemaining
        ? `يمكن إرسال تنبيه جديد بعد ${cooldownLabel(cooldownRemaining)}`
        : "تنبيه الموظف لمتابعة المهمة";

  return (
    <>
      {compact ? (
        <button
          aria-label={preparing ? "جارٍ التحقق من آخر تنبيه..." : buttonTitle}
          className={`focus-ring rounded-lg p-2 hover:bg-amber-50 disabled:cursor-not-allowed disabled:opacity-45 ${
            activityState === "error" ? "text-[#D64545]" : "text-[#D99A1E]"
          }`}
          disabled={preparing || cooldownRemaining > 0}
          onClick={() => void prepareAndOpen()}
          title={preparing ? "جارٍ التحقق من آخر تنبيه..." : buttonTitle}
          type="button"
        >
          <BellRing className="h-4 w-4" />
        </button>
      ) : (
        <Button
          variant="warning"
          leadingIcon={<BellRing className="h-4 w-4" />}
          disabled={activityState === "loading" || cooldownRemaining > 0}
          onClick={() => setOpen(true)}
          title={buttonTitle}
        >
          {activityState === "loading"
            ? "جارٍ التحقق..."
            : cooldownRemaining
              ? `تنبيه بعد ${cooldownLabel(cooldownRemaining)}`
              : "تنبيه الموظف"}
        </Button>
      )}

      <Modal
        open={open}
        onOpenChange={(nextOpen) => {
          if (!sending) setOpen(nextOpen);
        }}
        title="تنبيه الموظف لمتابعة المهمة"
        description={`سيصل إشعار مرتبط بمهمة «${task.title}» ويُحفظ التنبيه في الخط الزمني.`}
        size="sm"
        closeOnBackdrop={!sending}
        showCloseButton={!sending}
        footer={
          <>
            <Button variant="outline" disabled={sending} onClick={() => setOpen(false)}>
              إلغاء
            </Button>
            <Button
              variant="warning"
              leadingIcon={<Send className="h-4 w-4" />}
              loading={sending}
              loadingText="جارٍ الإرسال..."
              disabled={message.trim().length < 3}
              onClick={() => void submit()}
            >
              إرسال التنبيه
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="rounded-xl border border-amber-100 bg-amber-50/60 p-3">
            <p className="text-[10px] font-bold text-amber-800">سيصل التنبيه إلى</p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {recipients.map((recipient) => (
                <Badge key={recipient.id} variant="amber">{recipient.fullName}</Badge>
              ))}
            </div>
          </div>

          <div>
            <p className="mb-2 text-xs font-black text-[#123F5D]">رسائل سريعة</p>
            <div className="grid gap-2">
              {TASK_REMINDER_PRESETS.map((preset) => (
                <button
                  key={preset}
                  className={`focus-ring rounded-xl border px-3 py-2.5 text-right text-xs transition ${
                    message === preset
                      ? "border-amber-300 bg-amber-50 font-bold text-amber-900"
                      : "border-slate-200 text-slate-600 hover:bg-slate-50"
                  }`}
                  onClick={() => setMessage(preset)}
                  type="button"
                >
                  {preset}
                </button>
              ))}
            </div>
          </div>

          <label className="block text-xs font-black text-[#123F5D]" htmlFor={`task-reminder-${task.id}`}>
            نص التنبيه
          </label>
          <Textarea
            id={`task-reminder-${task.id}`}
            maxLength={500}
            rows={4}
            value={message}
            onChange={(event) => setMessage(event.target.value)}
          />
          <div className="flex items-center justify-between text-[10px] text-slate-400">
            <span>{message.trim().length}/500</span>
            <span>لا يمكن تكرار التنبيه قبل مرور ساعتين.</span>
          </div>

          {latestReminder ? (
            <p className="rounded-xl bg-slate-50 px-3 py-2 text-[10px] leading-5 text-slate-500">
              آخر تنبيه: {formatArabicDate(latestReminder.occurredAt, "d MMMM yyyy، HH:mm")}
            </p>
          ) : null}
        </div>
      </Modal>
    </>
  );
}
