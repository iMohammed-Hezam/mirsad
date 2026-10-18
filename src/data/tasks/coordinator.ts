import type {
  GoalTaskPage,
  GoalTaskPageQuery,
  TaskApprovalQueuePage,
  TaskApprovalQueueQuery,
  TaskChildrenPage,
  TaskChildrenBatchQuery,
  TaskChildrenQuery,
  TaskDetailCore,
  TaskListPage,
  TaskListQuery,
  TaskReadIdentity,
  TaskReadRepository,
  TaskRoutingQueuePage,
  TaskRoutingQueueQuery,
} from "./contracts";
import { taskReadIdentityKey, taskReadQueryKeys } from "./query-keys";

export class TaskReadSessionRequiredError extends Error {
  constructor() {
    super("يلزم تحديد هوية جلسة صالحة قبل تحميل بيانات المهام.");
    this.name = "TaskReadSessionRequiredError";
  }
}

/**
 * ينسق القراءات الموجهة المتطابقة داخل الجلسة نفسها فقط. لا يخزن نتائج
 * دائمة، ولا ينسق أو يعيد تحميل Full Snapshot.
 */
export class SessionIsolatedTaskReadRepository implements TaskReadRepository {
  private identity: TaskReadIdentity | null = null;
  private identityKey: string | null = null;
  private generation = 0;
  private readonly inFlight = new Map<string, Promise<unknown>>();

  constructor(private readonly source: TaskReadRepository) {}

  setIdentity(identity: TaskReadIdentity | null): void {
    const nextKey = identity ? taskReadIdentityKey(identity) : null;
    if (nextKey === this.identityKey) return;
    this.identity = identity;
    this.identityKey = nextKey;
    this.generation += 1;
    this.inFlight.clear();
  }

  reset(): void {
    this.setIdentity(null);
  }

  getInFlightCount(): number {
    return this.inFlight.size;
  }

  invalidateList(query: TaskListQuery): void {
    if (!this.identity) return;
    this.inFlight.delete(taskReadQueryKeys.list(this.identity, query));
  }

  private requireIdentity(): TaskReadIdentity {
    if (!this.identity) throw new TaskReadSessionRequiredError();
    return this.identity;
  }

  private run<T>(key: string, operation: () => Promise<T>): Promise<T> {
    const existing = this.inFlight.get(key);
    if (existing) return existing as Promise<T>;

    const generation = this.generation;
    const request = Promise.resolve().then(operation);
    this.inFlight.set(key, request);
    const cleanup = () => {
      if (this.generation === generation && this.inFlight.get(key) === request) {
        this.inFlight.delete(key);
      }
    };
    void request.then(cleanup, cleanup);
    return request;
  }

  listTasks(query: TaskListQuery): Promise<TaskListPage> {
    const identity = this.requireIdentity();
    return this.run(taskReadQueryKeys.list(identity, query), () => this.source.listTasks(query));
  }

  getTaskDetailCore(taskId: string): Promise<TaskDetailCore> {
    const identity = this.requireIdentity();
    return this.run(taskReadQueryKeys.detail(identity, taskId), () =>
      this.source.getTaskDetailCore(taskId),
    );
  }

  listTaskChildren(query: TaskChildrenQuery): Promise<TaskChildrenPage> {
    const identity = this.requireIdentity();
    return this.run(taskReadQueryKeys.children(identity, query), () =>
      this.source.listTaskChildren(query),
    );
  }

  listTaskChildrenBatch(query: TaskChildrenBatchQuery) {
    const identity = this.requireIdentity();
    return this.run(
      `${taskReadQueryKeys.children(identity, {
        parentTaskId: query.parentTaskIds.join(","),
        page: 1,
        pageSize: query.limit,
        statuses: query.statuses,
        sortField: query.sortField,
        sortDirection: query.sortDirection,
      })}:batch`,
      () => this.source.listTaskChildrenBatch(query),
    );
  }

  listGoalTasks(query: GoalTaskPageQuery): Promise<GoalTaskPage> {
    const identity = this.requireIdentity();
    return this.run(taskReadQueryKeys.goalTasks(identity, query), () =>
      this.source.listGoalTasks(query),
    );
  }

  listTaskApprovals(query: TaskApprovalQueueQuery): Promise<TaskApprovalQueuePage> {
    const identity = this.requireIdentity();
    return this.run(taskReadQueryKeys.approvals(identity, query), () =>
      this.source.listTaskApprovals(query),
    );
  }

  listTaskRouting(query: TaskRoutingQueueQuery): Promise<TaskRoutingQueuePage> {
    const identity = this.requireIdentity();
    return this.run(taskReadQueryKeys.routing(identity, query), () =>
      this.source.listTaskRouting(query),
    );
  }
}
