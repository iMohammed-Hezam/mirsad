import type {
  GoalDeletionRelationships,
  GoalDetailReadIdentity,
  GoalDetailReadRepository,
  GoalTaskMetricSummary,
  GoalTaskMetricsByGoalId,
} from "./contracts";

function identityKey(identity: GoalDetailReadIdentity): string {
  return [
    identity.userId,
    identity.role,
    identity.supportAccessActive ? "support" : "standard",
    identity.supportSessionId ?? "no-session",
  ].join(":");
}

export class GoalDetailSessionRequiredError extends Error {
  constructor() {
    super("يلزم تحديد هوية جلسة صالحة قبل تحميل تفاصيل الهدف.");
    this.name = "GoalDetailSessionRequiredError";
  }
}

/** Keeps identical targeted Goal reads deduplicated inside one authenticated session. */
export class SessionIsolatedGoalDetailRepository implements GoalDetailReadRepository {
  private identity: GoalDetailReadIdentity | null = null;
  private currentIdentityKey: string | null = null;
  private generation = 0;
  private readonly inFlight = new Map<string, Promise<unknown>>();

  constructor(private readonly source: GoalDetailReadRepository) {}

  setIdentity(identity: GoalDetailReadIdentity | null): void {
    const nextKey = identity ? identityKey(identity) : null;
    if (nextKey === this.currentIdentityKey) return;
    this.identity = identity;
    this.currentIdentityKey = nextKey;
    this.generation += 1;
    this.inFlight.clear();
  }

  private run<T>(key: string, operation: () => Promise<T>): Promise<T> {
    if (!this.identity || !this.currentIdentityKey) {
      return Promise.reject(new GoalDetailSessionRequiredError());
    }
    const scopedKey = `${this.currentIdentityKey}:${key}`;
    const existing = this.inFlight.get(scopedKey);
    if (existing) return existing as Promise<T>;
    const generation = this.generation;
    const request = Promise.resolve().then(operation);
    this.inFlight.set(scopedKey, request);
    const cleanup = () => {
      if (generation === this.generation && this.inFlight.get(scopedKey) === request) {
        this.inFlight.delete(scopedKey);
      }
    };
    void request.then(cleanup, cleanup);
    return request;
  }

  getGoal(goalId: string) {
    return this.run(`goal:${goalId}`, () => this.source.getGoal(goalId));
  }

  getOptionalGoal(goalId: string | null) {
    if (!goalId) return Promise.resolve(null);
    return this.run(`optional-goal:${goalId}`, () => this.source.getOptionalGoal(goalId));
  }

  getOwner(ownerId: string) {
    return this.run(`owner:${ownerId}`, () => this.source.getOwner(ownerId));
  }

  getDepartment(departmentId: string) {
    return this.run(`department:${departmentId}`, () => this.source.getDepartment(departmentId));
  }

  listApprovalEvents(goalId: string) {
    return this.run(`approval-events:${goalId}`, () => this.source.listApprovalEvents(goalId));
  }

  getDeletionRelationships(goalId: string): Promise<GoalDeletionRelationships> {
    return this.run(
      `deletion-relationships:${goalId}`,
      () => this.source.getDeletionRelationships(goalId),
    );
  }

  loadGoalTaskMetrics(goalId: string): Promise<GoalTaskMetricSummary> {
    return this.run(`task-metrics:${goalId}`, () => this.source.loadGoalTaskMetrics(goalId));
  }

  loadGoalTaskMetricsBatch(goalIds: readonly string[]): Promise<GoalTaskMetricsByGoalId> {
    const normalizedGoalIds = [...new Set(goalIds)].sort();
    if (normalizedGoalIds.length === 0) return Promise.resolve({});
    return this.run(
      `task-metrics-batch:${normalizedGoalIds.join(":")}`,
      () => this.source.loadGoalTaskMetricsBatch(normalizedGoalIds),
    );
  }
}
