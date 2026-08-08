import type { Task, TaskStatus } from "@/types";

export function isPrimaryTask(task: Pick<Task, "parentTaskId">): boolean {
  return task.parentTaskId === null;
}

export function isSharedTask(
  task: Pick<Task, "requestingDepartmentId" | "executingDepartmentId">,
): boolean {
  return task.requestingDepartmentId !== task.executingDepartmentId;
}

export function getTaskChildren(tasks: readonly Task[], parentTaskId: string): Task[] {
  return tasks.filter(
    (task) =>
      task.parentTaskId === parentTaskId &&
      task.deletedAt === null &&
      !task.archivedAt,
  );
}

function deriveParentStatus(parent: Task, children: readonly Task[]): TaskStatus {
  const active = children.filter((task) => task.status !== "cancelled");
  if (active.length === 0) return parent.status;
  if (active.every((task) => task.status === "completed")) return "completed";

  const allClosed = active.every((task) =>
    ["completed", "not_completed"].includes(task.status),
  );
  if (allClosed && active.some((task) => task.status === "not_completed")) {
    // تبقى الرئيسية قيد التنفيذ حتى يعالج المشرف التفصيل غير المنجز؛
    // سبب عدم الإنجاز محفوظ على المهمة التفصيلية نفسها.
    return "in_progress";
  }
  if (active.some((task) => task.status === "overdue")) return "overdue";
  if (active.every((task) => ["completed", "on_hold"].includes(task.status))) {
    return "on_hold";
  }
  if (active.some((task) => task.status !== "not_started")) return "in_progress";
  return "not_started";
}

/**
 * يعيد اشتقاق تقدم المهام الرئيسية من تفاصيلها. الملغى لا يدخل في المقام،
 * والمهام التفصيلية لا ترتبط بالأهداف حتى لا تتضاعف مؤشرات الشركة.
 */
export function recalculateTaskHierarchy(
  tasks: readonly Task[],
  nowIso = new Date().toISOString(),
): Task[] {
  const childrenByParent = new Map<string, Task[]>();
  for (const task of tasks) {
    if (!task.parentTaskId) continue;
    const list = childrenByParent.get(task.parentTaskId) ?? [];
    list.push(task);
    childrenByParent.set(task.parentTaskId, list);
  }

  return tasks.map((task) => {
    if (task.parentTaskId) {
      return {
        ...task,
        progress: task.status === "completed" ? 100 : 0,
        detailTaskCount: 0,
        completedDetailTaskCount: 0,
        goalId: null,
      };
    }

    const children = (childrenByParent.get(task.id) ?? []).filter(
      (child) => child.deletedAt === null && !child.archivedAt,
    );
    const active = children.filter((child) => child.status !== "cancelled");
    if (active.length === 0) {
      return {
        ...task,
        progress: task.status === "completed" ? 100 : 0,
        detailTaskCount: 0,
        completedDetailTaskCount: 0,
      };
    }

    const completed = active.filter((child) => child.status === "completed").length;
    const status = deriveParentStatus(task, children);
    return {
      ...task,
      status,
      progress: Math.round((completed / active.length) * 100),
      detailTaskCount: active.length,
      completedDetailTaskCount: completed,
      completedAt:
        status === "completed"
          ? task.completedAt ??
            active
              .map((child) => child.completedAt)
              .filter((value): value is string => Boolean(value))
              .sort()
              .at(-1) ??
            nowIso
          : null,
      timerEnabled: false,
    };
  });
}

export interface SharedTaskMetrics {
  totalUnique: number;
  completedUnique: number;
  internalCompleted: number;
  sharedTotal: number;
  sharedCompleted: number;
  requestedTotal: number;
  requestedCompleted: number;
  executedTotal: number;
  executedCompleted: number;
  inboundTotal: number;
  outboundTotal: number;
}

/** يحسب إسهام القسم من المهام الرئيسية فقط، مع إبقاء الإجمالي العام فريدًا. */
export function calculateSharedTaskMetrics(
  tasks: readonly Task[],
  departmentId?: string,
): SharedTaskMetrics {
  const primary = tasks.filter(
    (task) =>
      isPrimaryTask(task) &&
      task.deletedAt === null &&
      !task.archivedAt &&
      task.status !== "cancelled" &&
      task.approvalStatus === "approved" &&
      ["not_required", "routed_external"].includes(task.routingStatus),
  );
  const completed = (items: readonly Task[]) =>
    items.filter((task) => task.status === "completed").length;
  const shared = primary.filter(isSharedTask);

  if (!departmentId) {
    return {
      totalUnique: primary.length,
      completedUnique: completed(primary),
      internalCompleted: completed(primary.filter((task) => !isSharedTask(task))),
      sharedTotal: shared.length,
      sharedCompleted: completed(shared),
      requestedTotal: primary.length,
      requestedCompleted: completed(primary),
      executedTotal: primary.length,
      executedCompleted: completed(primary),
      inboundTotal: shared.length,
      outboundTotal: shared.length,
    };
  }

  const requested = primary.filter((task) => task.requestingDepartmentId === departmentId);
  const executed = primary.filter((task) => task.executingDepartmentId === departmentId);
  const relatedShared = shared.filter(
    (task) =>
      task.requestingDepartmentId === departmentId ||
      task.executingDepartmentId === departmentId,
  );
  return {
    totalUnique: new Set([...requested, ...executed].map((task) => task.id)).size,
    completedUnique: new Set(
      [...requested, ...executed]
        .filter((task) => task.status === "completed")
        .map((task) => task.id),
    ).size,
    internalCompleted: completed(
      primary.filter(
        (task) =>
          task.requestingDepartmentId === departmentId &&
          task.executingDepartmentId === departmentId,
      ),
    ),
    sharedTotal: relatedShared.length,
    sharedCompleted: completed(relatedShared),
    requestedTotal: requested.length,
    requestedCompleted: completed(requested),
    executedTotal: executed.length,
    executedCompleted: completed(executed),
    inboundTotal: shared.filter((task) => task.executingDepartmentId === departmentId).length,
    outboundTotal: shared.filter((task) => task.requestingDepartmentId === departmentId).length,
  };
}
