"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import {
  ArrowLeft,
  ArrowRight,
  CalendarCheck2,
  CheckCircle2,
  ClipboardCheck,
  Clock3,
  Edit3,
  Plus,
  RotateCcw,
  Send,
  Trash2,
  XCircle,
} from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";

import { PageHeader } from "@/components/page-header";
import {
  Badge,
  Breadcrumb,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Checkbox,
  EmptyState,
  FormField,
  Input,
  Modal,
  Select,
  Textarea,
} from "@/components/ui";
import { useData } from "@/data/providers/data-provider";
import { formatArabicDate, toISODate } from "@/lib/date-utils";
import {
  canDeletePendingTask,
  canEditOwnTaskSubmission,
  canReviewTaskApproval,
  getSupervisorDepartmentIds,
} from "@/lib/permissions";
import {
  filterTaskApprovalsByDepartment,
  findReviewableTaskApprovalById,
  getActiveTaskDepartments,
  getEmployeeTaskDepartmentDefault,
  isTaskDepartmentSelectionAllowed,
} from "@/lib/task-approval";
import { PendingTaskDeletionDialog } from "@/features/tasks/pending-task-deletion-dialog";
import { useTargetedNewTaskReferences } from "@/features/tasks/use-targeted-new-task-references";
import {
  TASK_APPROVAL_STATUS_LABELS,
  TASK_PRIORITY_LABELS,
  type SubmitEmployeeTaskInput,
  type Task,
  type TaskApprovalStatus,
} from "@/types";

const employeeTaskSchema = z
  .object({
    title: z.string().trim().min(3, "اسم المهمة يجب ألا يقل عن 3 أحرف").max(180),
    notes: z.string().trim().max(600, "الملاحظة طويلة جدًا").optional(),
    departmentId: z.string().min(1, "اختر قسم المهمة"),
    plannedDate: z.string().min(1, "حدد تاريخ المهمة"),
    dueDate: z.string().min(1, "حدد تاريخ الاستحقاق"),
    priority: z.enum(["low", "medium", "high"]),
  })
  .refine((values) => values.dueDate >= values.plannedDate, {
    path: ["dueDate"],
    message: "تاريخ الاستحقاق يجب ألا يسبق تاريخ المهمة",
  });

type EmployeeTaskFormValues = z.infer<typeof employeeTaskSchema>;

const reviewSchema = z
  .object({
    title: z.string().trim().min(3, "اسم المهمة يجب ألا يقل عن 3 أحرف").max(180),
    notes: z.string().trim().max(600, "الملاحظة طويلة جدًا").optional(),
    plannedDate: z.string().min(1, "حدد تاريخ المهمة"),
    dueDate: z.string().min(1, "حدد تاريخ الاستحقاق"),
    priority: z.enum(["low", "medium", "high"]),
    goalId: z.string().optional(),
    assigneeIds: z.array(z.string()),
    timerEnabled: z.boolean(),
    estimatedMinutes: z.string().optional(),
    note: z.string().trim().max(1000, "الملاحظة طويلة جدًا").optional(),
  })
  .refine((values) => values.dueDate >= values.plannedDate, {
    path: ["dueDate"],
    message: "تاريخ الاستحقاق يجب ألا يسبق تاريخ المهمة",
  })
  .refine(
    (values) =>
      !values.estimatedMinutes ||
      (Number.isInteger(Number(values.estimatedMinutes)) &&
        Number(values.estimatedMinutes) >= 1 &&
        Number(values.estimatedMinutes) <= 10080),
    { path: ["estimatedMinutes"], message: "المدة يجب أن تكون بين دقيقة و7 أيام" },
  );

type ReviewFormValues = z.infer<typeof reviewSchema>;

const approvalVariants: Record<TaskApprovalStatus, "amber" | "green" | "blue" | "red"> = {
  pending: "amber",
  approved: "green",
  changes_requested: "blue",
  rejected: "red",
};

export function TaskApprovalBadge({ status }: { status: TaskApprovalStatus }) {
  return (
    <Badge variant={approvalVariants[status]} dot>
      {TASK_APPROVAL_STATUS_LABELS[status]}
    </Badge>
  );
}

export function EmployeeTaskRequestFormPage({
  taskId,
  targetedTask,
}: {
  taskId?: string;
  targetedTask?: Task;
}) {
  const router = useRouter();
  const {
    currentUser,
    departments: workspaceDepartments,
    submitEmployeeTask,
    resubmitEmployeeTask,
  } = useData();
  const existing = taskId ? targetedTask : undefined;
  const targetedNewTask = !taskId;
  const editable = existing ? canEditOwnTaskSubmission(currentUser, existing) : true;
  const targetedTaskForm = targetedNewTask || Boolean(existing && editable);
  const targetedReferences = useTargetedNewTaskReferences({
    enabled: targetedTaskForm,
    departmentId: currentUser?.departmentId ?? "",
    includeWorkspaceReferences: false,
  });
  const departments = targetedReferences.departments.data ?? workspaceDepartments;
  const today = toISODate(new Date());
  const availableDepartments = getActiveTaskDepartments(
    currentUser?.departmentIds ?? [],
    departments,
  );
  const fixedDepartment = existing
    ? departments.find((department) => department.id === existing.departmentId)
    : availableDepartments.length === 1
      ? availableDepartments[0]
      : undefined;
  const form = useForm<EmployeeTaskFormValues>({
    resolver: zodResolver(employeeTaskSchema),
    defaultValues: {
      title: existing?.title ?? "",
      notes: existing?.notes ?? "",
      departmentId: existing?.departmentId ?? (
        currentUser?.departmentIds.length === 1
          ? currentUser.departmentIds[0]
          : getEmployeeTaskDepartmentDefault(availableDepartments)
      ),
      plannedDate: existing?.plannedDate ?? today,
      dueDate: existing?.dueDate ?? today,
      priority: existing?.priority ?? "medium",
    },
  });

  if (currentUser?.role !== "employee") {
    return <EmptyState title="هذه الصفحة مخصصة للموظف" description="استخدم صفحة إضافة المهام المعتادة من مساحة القسم." />;
  }
  if (taskId && (!existing || !editable)) {
    return <EmptyState title="لا يمكن تعديل المهمة" description="يمكن تعديل المهمة فقط عندما يعيدها المشرف إليك مع ملاحظاته." />;
  }
  if (targetedTaskForm && targetedReferences.departments.status !== "loaded") {
    if (targetedReferences.departments.status === "error") {
      return (
        <Card>
          <CardContent className="space-y-4 py-16 text-center text-sm text-slate-500">
            <p>{targetedReferences.departments.error}</p>
            <Button type="button" onClick={targetedReferences.departments.reload}>
              إعادة تحميل أقسام النموذج
            </Button>
          </CardContent>
        </Card>
      );
    }
    return (
      <Card>
        <CardContent className="py-16 text-center text-sm text-slate-500">
          جارٍ تجهيز أقسام نموذج المهمة...
        </CardContent>
      </Card>
    );
  }

  async function submit(values: EmployeeTaskFormValues) {
    const departmentAllowed = existing
      ? values.departmentId === existing.departmentId
      : isTaskDepartmentSelectionAllowed(values.departmentId, availableDepartments);
    if (!departmentAllowed) {
      form.setError("departmentId", { message: "اختر قسم المهمة" });
      return;
    }
    const payload: SubmitEmployeeTaskInput = {
      ...values,
      notes: values.notes ?? "",
    };
    try {
      if (existing) {
        await resubmitEmployeeTask(existing.id, payload, existing);
        toast.success("تم تحديث المهمة وإعادة إرسالها للمشرف");
      } else {
        await submitEmployeeTask(payload);
        toast.success("تم إرسال المهمة لاعتماد المشرف");
      }
      router.push("/my-tasks");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر إرسال المهمة");
    }
  }

  return (
    <div>
      <Breadcrumb
        className="mb-4"
        homeHref="/employee"
        items={[{ label: "مهامي", href: "/my-tasks" }, { label: existing ? "تعديل المهمة" : "إضافة مهمة" }]}
      />
      <PageHeader
        eyebrow="مساحة الموظف"
        title={existing ? "تعديل المهمة وإعادة إرسالها" : "إضافة مهمة جديدة"}
        description="أدخل بيانات المهمة، وستصل إلى مشرف القسم لمراجعتها واعتمادها قبل بدء التنفيذ."
        icon={existing ? Edit3 : Plus}
        actions={
          <Button variant="outline" leadingIcon={<ArrowRight className="h-4 w-4" />} onClick={() => router.back()}>
            رجوع
          </Button>
        }
      />

      {existing?.approvalNote ? (
        <div className="mb-5 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm leading-7 text-amber-900">
          <p className="font-black">ملاحظة المشرف</p>
          <p>{existing.approvalNote}</p>
        </div>
      ) : null}

      <form onSubmit={form.handleSubmit(submit)} noValidate>
        <Card className="mx-auto max-w-4xl">
          <CardHeader>
            <CardTitle>بيانات المهمة</CardTitle>
            <p className="mt-1 text-xs text-slate-500">سيحدد المشرف الهدف المرتبط والمؤقت قبل الاعتماد.</p>
          </CardHeader>
          <CardContent className="grid gap-5 md:grid-cols-2">
            <FormField className="md:col-span-2" label="اسم المهمة" required error={form.formState.errors.title?.message}>
              <Input {...form.register("title")} invalid={Boolean(form.formState.errors.title)} placeholder="مثال: إعداد ملخص نتائج التواصل مع العملاء" />
            </FormField>
            <FormField className="md:col-span-2" label="وصف مختصر" error={form.formState.errors.notes?.message}>
              <Textarea {...form.register("notes")} rows={4} placeholder="ما العمل المطلوب وما النتيجة المتوقعة؟" />
            </FormField>
            <FormField label="قسم المهمة" required error={form.formState.errors.departmentId?.message} hint={existing ? "لا يمكن تغيير القسم بعد إعادة المهمة." : availableDepartments.length === 1 ? "حُدد تلقائيًا لأن حسابك مرتبط بقسم واحد." : "تظهر الأقسام المرتبطة بحسابك فقط."}>
              {fixedDepartment ? (
                <>
                  <input type="hidden" {...form.register("departmentId")} />
                  <div className="flex h-11 items-center rounded-xl border border-slate-200 bg-slate-50 px-3">
                    <Badge variant="outline">{fixedDepartment.name}</Badge>
                  </div>
                </>
              ) : (
                <Select {...form.register("departmentId")} invalid={Boolean(form.formState.errors.departmentId)}>
                  <option value="">اختر القسم</option>
                  {availableDepartments.map((department) => <option key={department.id} value={department.id}>{department.name}</option>)}
                </Select>
              )}
            </FormField>
            <FormField label="الأولوية" required error={form.formState.errors.priority?.message}>
              <Select {...form.register("priority")}>
                <option value="low">منخفضة</option>
                <option value="medium">متوسطة</option>
                <option value="high">عالية</option>
              </Select>
            </FormField>
            <FormField label="تاريخ المهمة" required error={form.formState.errors.plannedDate?.message}>
              <Input type="date" {...form.register("plannedDate")} />
            </FormField>
            <FormField label="تاريخ الاستحقاق" required error={form.formState.errors.dueDate?.message}>
              <Input type="date" {...form.register("dueDate")} />
            </FormField>
            <div className="md:col-span-2 flex flex-wrap justify-end gap-3 border-t border-slate-100 pt-5">
              <Button type="button" variant="outline" onClick={() => router.back()}>إلغاء</Button>
              <Button type="submit" loading={form.formState.isSubmitting} loadingText="جارٍ الإرسال..." leadingIcon={<Send className="h-4 w-4" />}>
                {existing ? "إعادة الإرسال للمشرف" : "إرسال للمشرف"}
              </Button>
            </div>
          </CardContent>
        </Card>
      </form>
    </div>
  );
}

function TaskRequestCard({ task }: { task: Task }) {
  const { departments } = useData();
  const department = departments.find((item) => item.id === task.departmentId);
  return (
    <Card>
      <CardContent className="p-4 sm:p-5">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
          <div className="min-w-0">
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <TaskApprovalBadge status={task.approvalStatus} />
              {department ? <Badge variant="outline">{department.name}</Badge> : null}
              <Badge variant={task.priority === "high" ? "amber" : "neutral"}>أولوية {TASK_PRIORITY_LABELS[task.priority]}</Badge>
            </div>
            <Link href={`/tasks/${task.id}`} className="font-black text-[#123F5D] hover:text-[#2F80ED]">{task.title}</Link>
            {task.approvalNote ? <p className="mt-2 text-xs leading-6 text-amber-700">ملاحظة المشرف: {task.approvalNote}</p> : null}
            <p className="mt-2 text-[10px] text-slate-400">أُرسلت {formatArabicDate(task.submittedAt ?? task.createdAt, "d MMMM، HH:mm")}</p>
          </div>
          <div className="flex shrink-0 gap-2">
            {task.approvalStatus === "changes_requested" ? (
              <Link href={`/tasks/${task.id}/edit`} className="focus-ring inline-flex h-9 items-center gap-2 rounded-xl bg-[#2F80ED] px-3 text-xs font-bold text-white">
                <Edit3 className="h-4 w-4" /> تعديل
              </Link>
            ) : null}
            <Link href={`/tasks/${task.id}`} className="focus-ring inline-flex h-9 items-center gap-2 rounded-xl border border-slate-200 px-3 text-xs font-bold text-[#2F80ED]">
              التفاصيل <ArrowLeft className="h-4 w-4" />
            </Link>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

export function EmployeeTaskRequestsPanel({ tasks }: { tasks: Task[] }) {
  if (!tasks.length) return null;
  return (
    <Card className="mb-5 border-amber-100 bg-amber-50/20">
      <CardHeader className="flex-row items-center justify-between">
        <div>
          <CardTitle>مهام بانتظار الاعتماد</CardTitle>
          <p className="mt-1 text-xs text-slate-500">لا تدخل هذه المهام في التنفيذ أو المؤشرات حتى يعتمدها المشرف.</p>
        </div>
        <Badge variant="amber">{tasks.length} مهمة</Badge>
      </CardHeader>
      <CardContent className="space-y-3">
        {tasks.map((task) => <TaskRequestCard key={task.id} task={task} />)}
      </CardContent>
    </Card>
  );
}

function TaskReviewModal({
  task,
  open,
  onOpenChange,
  onTaskDeleted,
}: {
  task: Task | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onTaskDeleted: () => void;
}) {
  const { currentUser, users, allGoals, settings, reviewTaskApproval } = useData();
  const [decision, setDecision] = useState<"approved" | "changes_requested" | "rejected" | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const form = useForm<ReviewFormValues>({
    resolver: zodResolver(reviewSchema),
    defaultValues: {
      title: "",
      notes: "",
      plannedDate: "",
      dueDate: "",
      priority: "medium",
      goalId: "",
      assigneeIds: [],
      timerEnabled: false,
      estimatedMinutes: "",
      note: "",
    },
  });

  useEffect(() => {
    if (!task) return;
    form.reset({
      title: task.title,
      notes: task.notes,
      plannedDate: task.plannedDate,
      dueDate: task.dueDate,
      priority: task.priority,
      goalId: task.goalId ?? "",
      assigneeIds: task.assigneeIds.length ? task.assigneeIds : [task.createdBy],
      timerEnabled: task.timerEnabled,
      estimatedMinutes: task.estimatedMinutes?.toString() ?? "",
      note: "",
    });
    setDecision(null);
  }, [form, task]);

  if (!task) return null;
  const activeTaskId = task.id;
  const team = users.filter(
    (user) => user.isActive && ["employee", "department_supervisor"].includes(user.role) && user.departmentIds.includes(task.departmentId),
  );
  const goals = allGoals.filter(
    (goal) => goal.departmentId === task.departmentId && goal.approvalStatus === "approved" && !goal.deletedAt && !goal.archivedAt && goal.status !== "cancelled",
  );
  const selectedAssignees = form.watch("assigneeIds");
  const timerEnabled = form.watch("timerEnabled");
  const deletable = canDeletePendingTask(currentUser, task);

  function toggleAssignee(id: string, checked: boolean) {
    form.setValue(
      "assigneeIds",
      checked ? [...new Set([...selectedAssignees, id])] : selectedAssignees.filter((value) => value !== id),
      { shouldDirty: true, shouldValidate: true },
    );
  }

  async function decide(nextDecision: "approved" | "changes_requested" | "rejected") {
    setDecision(nextDecision);
    const valid = await form.trigger();
    const values = form.getValues();
    if (!valid) {
      setDecision(null);
      return;
    }
    if (nextDecision === "approved" && values.assigneeIds.length === 0) {
      form.setError("assigneeIds", { message: "اختر منفذًا واحدًا على الأقل" });
      setDecision(null);
      return;
    }
    if (nextDecision !== "approved" && (values.note?.trim().length ?? 0) < 5) {
      form.setError("note", { message: "اكتب سببًا واضحًا لا يقل عن 5 أحرف" });
      setDecision(null);
      return;
    }
    try {
      await reviewTaskApproval(activeTaskId, {
        decision: nextDecision,
        note: values.note,
        updates: nextDecision === "approved" ? {
          title: values.title,
          notes: values.notes ?? "",
          plannedDate: values.plannedDate,
          dueDate: values.dueDate,
          priority: values.priority,
          goalId: values.goalId || null,
          assigneeIds: values.assigneeIds,
          timerEnabled: values.timerEnabled && settings.taskTimerEnabled,
          estimatedMinutes: values.timerEnabled && values.estimatedMinutes ? Number(values.estimatedMinutes) : null,
        } : undefined,
      });
      toast.success(
        nextDecision === "approved" ? "تم اعتماد المهمة وإدخالها في التنفيذ" : nextDecision === "changes_requested" ? "أُعيدت المهمة للموظف مع الملاحظة" : "تم رفض المهمة وإشعار الموظف",
      );
      onOpenChange(false);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر حفظ قرار الاعتماد");
    } finally {
      setDecision(null);
    }
  }

  return (
    <>
      <Modal
      open={open}
      onOpenChange={onOpenChange}
      title="مراجعة واعتماد المهمة"
      description="يمكنك تعديل بيانات التنفيذ وربط المهمة بهدف معتمد قبل اتخاذ القرار."
      size="lg"
      footer={
        <div className="flex w-full flex-wrap justify-between gap-2">
          <div className="flex gap-2">
            {deletable ? (
              <Button
                variant="outline"
                className="border-red-200 text-[#D64545] hover:bg-red-50"
                disabled={decision !== null || deleteOpen}
                leadingIcon={<Trash2 className="h-4 w-4" />}
                onClick={() => setDeleteOpen(true)}
              >
                حذف المهمة
              </Button>
            ) : null}
            <Button variant="danger" loading={decision === "rejected"} disabled={decision !== null || deleteOpen} leadingIcon={<XCircle className="h-4 w-4" />} onClick={() => void decide("rejected")}>رفض</Button>
            <Button variant="warning" loading={decision === "changes_requested"} disabled={decision !== null || deleteOpen} leadingIcon={<RotateCcw className="h-4 w-4" />} onClick={() => void decide("changes_requested")}>إعادة للتعديل</Button>
          </div>
          <Button variant="success" loading={decision === "approved"} disabled={decision !== null || deleteOpen} leadingIcon={<CheckCircle2 className="h-4 w-4" />} onClick={() => void decide("approved")}>اعتماد المهمة</Button>
        </div>
      }
    >
      <div className="grid gap-4 md:grid-cols-2">
        <FormField className="md:col-span-2" label="اسم المهمة" required error={form.formState.errors.title?.message}>
          <Input {...form.register("title")} />
        </FormField>
        <FormField className="md:col-span-2" label="الوصف" error={form.formState.errors.notes?.message}>
          <Textarea {...form.register("notes")} rows={3} />
        </FormField>
        <FormField label="تاريخ المهمة" required error={form.formState.errors.plannedDate?.message}>
          <Input type="date" {...form.register("plannedDate")} />
        </FormField>
        <FormField label="تاريخ الاستحقاق" required error={form.formState.errors.dueDate?.message}>
          <Input type="date" {...form.register("dueDate")} />
        </FormField>
        <FormField label="الأولوية" required>
          <Select {...form.register("priority")}><option value="low">منخفضة</option><option value="medium">متوسطة</option><option value="high">عالية</option></Select>
        </FormField>
        <FormField label="الارتباط بالهدف" hint="اتركه مستقلًا أو اختر هدفًا معتمدًا.">
          <Select {...form.register("goalId")}><option value="">مهمة مستقلة</option>{goals.map((goal) => <option key={goal.id} value={goal.id}>{goal.title}</option>)}</Select>
        </FormField>
        <FormField className="md:col-span-2" label="المنفذون" required error={form.formState.errors.assigneeIds?.message}>
          <div className="grid gap-2 sm:grid-cols-2">
            {team.map((user) => (
              <label key={user.id} className={`flex cursor-pointer items-center gap-3 rounded-xl border p-3 ${selectedAssignees.includes(user.id) ? "border-blue-300 bg-blue-50" : "border-slate-200"}`}>
                <input type="checkbox" className="h-4 w-4 accent-[#2F80ED]" checked={selectedAssignees.includes(user.id)} onChange={(event) => toggleAssignee(user.id, event.target.checked)} />
                <span><span className="block text-xs font-black text-[#123F5D]">{user.fullName}</span><span className="text-[9px] text-slate-400">{user.role === "employee" ? "موظف" : "مشرف القسم"}</span></span>
              </label>
            ))}
          </div>
        </FormField>
        <div className="md:col-span-2 rounded-xl border border-slate-200 p-4">
          <Checkbox {...form.register("timerEnabled")} disabled={!settings.taskTimerEnabled} label="تفعيل مؤقت المهمة" description={settings.taskTimerEnabled ? "يبدأ عندما يضغط المنفذ بدء المهمة." : "المؤقت معطل من إعدادات النظام."} />
          {timerEnabled ? <FormField className="mt-4" label="المدة المتوقعة بالدقائق" error={form.formState.errors.estimatedMinutes?.message}><Input type="number" min={1} max={10080} {...form.register("estimatedMinutes")} /></FormField> : null}
        </div>
        <FormField className="md:col-span-2" label="ملاحظة القرار" required={decision === "changes_requested" || decision === "rejected"} error={form.formState.errors.note?.message} hint="السبب إلزامي عند الإعادة للتعديل أو الرفض.">
          <Textarea {...form.register("note")} rows={3} placeholder="اكتب ما يحتاجه الموظف بوضوح..." />
        </FormField>
      </div>
      </Modal>
      <PendingTaskDeletionDialog
        task={task}
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        onDeleted={onTaskDeleted}
      />
    </>
  );
}

export function TaskApprovalsPage() {
  const { currentUser, allTasks, departments, users, isHydrated } = useData();
  const router = useRouter();
  const searchParams = useSearchParams();
  const requestedTaskId = searchParams.get("taskId");
  const [selected, setSelected] = useState<Task | null>(null);
  const [selectedDepartmentFilter, setSelectedDepartmentFilter] = useState("all");
  const [dismissedDeepLinkTaskId, setDismissedDeepLinkTaskId] = useState<string | null>(null);
  const supervisorDepartmentIds = useMemo(
    () => getSupervisorDepartmentIds(currentUser),
    [currentUser],
  );
  const supervisedDepartments = useMemo(
    () => getActiveTaskDepartments(supervisorDepartmentIds, departments),
    [departments, supervisorDepartmentIds],
  );
  const accessiblePending = useMemo(
    () => allTasks
      .filter((task) => task.approvalStatus === "pending" && canReviewTaskApproval(currentUser, task))
      .sort((a, b) => (b.submittedAt ?? b.createdAt).localeCompare(a.submittedAt ?? a.createdAt)),
    [allTasks, currentUser],
  );
  const selectedDepartment = selectedDepartmentFilter === "all" || supervisedDepartments.some(
    (department) => department.id === selectedDepartmentFilter,
  )
    ? selectedDepartmentFilter
    : "all";
  const deepLinkTask = useMemo(
    () => findReviewableTaskApprovalById(currentUser, accessiblePending, requestedTaskId),
    [accessiblePending, currentUser, requestedTaskId],
  );
  const activeDeepLinkTask = dismissedDeepLinkTaskId === requestedTaskId
    ? null
    : deepLinkTask;
  const departmentFilter = activeDeepLinkTask && supervisedDepartments.length > 1
    ? activeDeepLinkTask.departmentId
    : selectedDepartment;
  const pending = useMemo(
    () => filterTaskApprovalsByDepartment(accessiblePending, departmentFilter),
    [accessiblePending, departmentFilter],
  );
  const selectedTask = selected
    ? accessiblePending.find((task) => task.id === selected.id) ?? null
    : activeDeepLinkTask;
  const deepLinkUnavailable = Boolean(requestedTaskId && isHydrated && !deepLinkTask);
  const selectedDepartmentName = supervisedDepartments.find(
    (department) => department.id === departmentFilter,
  )?.name;

  if (!currentUser || !["admin", "department_supervisor"].includes(currentUser.role)) {
    return <EmptyState title="لا توجد صلاحية لاعتماد المهام" description="اعتماد مهام الموظفين متاح لمشرف القسم ومدير النظام فقط." icon={<ClipboardCheck className="h-6 w-6" />} />;
  }

  return (
    <div>
      <PageHeader
        eyebrow="دورة اعتماد مهام الموظفين"
        title="طلبات اعتماد المهام"
        description="راجع مهام الموظفين، وعدّل بيانات التنفيذ، ثم اعتمدها أو أعدها للتعديل."
        icon={ClipboardCheck}
      />
      {deepLinkUnavailable ? (
        <div className="mb-5 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-bold text-amber-800" role="status">
          لم تعد هذه المهمة بانتظار الاعتماد، أو لا تملك صلاحية مراجعتها.
        </div>
      ) : null}
      <div className="mb-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <Card><CardContent className="flex items-center gap-4 p-5"><span className="grid h-11 w-11 place-items-center rounded-xl bg-amber-50 text-amber-600"><Clock3 className="h-5 w-5" /></span><div><p className="text-[10px] text-slate-400">بانتظار المراجعة{selectedDepartmentName ? ` — ${selectedDepartmentName}` : " — كل الأقسام"}</p><p className="mt-1 text-2xl font-black text-[#123F5D]">{pending.length}</p></div></CardContent></Card>
        {supervisedDepartments.length > 1 ? (
          <Card>
            <CardContent className="p-5">
              <label className="mb-2 block text-[10px] font-bold text-slate-500" htmlFor="task-approval-department-filter">قسم المهمة</label>
              <Select id="task-approval-department-filter" aria-label="قسم المهمة" value={departmentFilter} onChange={(event) => setSelectedDepartmentFilter(event.target.value)}>
                <option value="all">كل الأقسام</option>
                {supervisedDepartments.map((department) => <option key={department.id} value={department.id}>{department.name}</option>)}
              </Select>
            </CardContent>
          </Card>
        ) : null}
      </div>
      <Card>
        <CardHeader><CardTitle>المهام الواردة</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          {pending.length ? pending.map((task) => {
            const department = departments.find((item) => item.id === task.departmentId);
            const employee = users.find((user) => user.id === task.createdBy);
            return (
              <div key={task.id} className="flex flex-col justify-between gap-4 rounded-2xl border border-slate-100 p-4 sm:flex-row sm:items-center">
                <div className="min-w-0">
                  <div className="mb-2 flex flex-wrap items-center gap-2"><TaskApprovalBadge status={task.approvalStatus} /><Badge variant="outline">{department?.name ?? "قسم غير معروف"}</Badge></div>
                  <p className="font-black text-[#123F5D]">{task.title}</p>
                  <p className="mt-1 text-xs text-slate-500">أرسلها {employee?.fullName ?? "موظف القسم"} • {formatArabicDate(task.submittedAt ?? task.createdAt, "d MMMM، HH:mm")}</p>
                  <p className="mt-2 inline-flex items-center gap-1.5 text-[10px] text-slate-400"><CalendarCheck2 className="h-3.5 w-3.5" /> الاستحقاق {formatArabicDate(task.dueDate, "d MMMM yyyy")}</p>
                </div>
                <Button className="shrink-0" leadingIcon={<ClipboardCheck className="h-4 w-4" />} onClick={() => setSelected(task)}>مراجعة واعتماد</Button>
              </div>
            );
          }) : <EmptyState title="لا توجد مهام بانتظار الاعتماد" description="ستظهر هنا المهام التي يرسلها موظفو القسم." icon={<CheckCircle2 className="h-6 w-6" />} />}
        </CardContent>
      </Card>
      <TaskReviewModal
        task={selectedTask}
        open={Boolean(selectedTask)}
        onOpenChange={(open) => {
          if (open) return;
          setSelected(null);
          if (requestedTaskId) setDismissedDeepLinkTaskId(requestedTaskId);
        }}
        onTaskDeleted={() => {
          setSelected(null);
          if (requestedTaskId) {
            setDismissedDeepLinkTaskId(requestedTaskId);
            router.replace("/task-approvals");
          }
        }}
      />
    </div>
  );
}
