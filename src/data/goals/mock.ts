import type { Department, Goal, GoalApprovalEvent, Task, User } from "@/types";
import { calculateGoalTaskProgressSummary } from "@/lib/calculations";

import {
  GoalDetailNotFoundError,
  type GoalDeletionRelationships,
  type GoalDetailReadRepository,
  type GoalTaskMetricSummary,
  type GoalTaskMetricsByGoalId,
} from "./contracts";

export interface MockGoalDetailRepositoryOptions {
  goals: readonly Goal[] | (() => readonly Goal[]);
  tasks: readonly Task[] | (() => readonly Task[]);
  users: readonly User[] | (() => readonly User[]);
  departments: readonly Department[] | (() => readonly Department[]);
  approvalEvents: readonly GoalApprovalEvent[] | (() => readonly GoalApprovalEvent[]);
}

function values<T>(source: readonly T[] | (() => readonly T[])): readonly T[] {
  return typeof source === "function" ? source() : source;
}

export class MockGoalDetailRepository implements GoalDetailReadRepository {
  constructor(private readonly options: MockGoalDetailRepositoryOptions) {}

  async getGoal(goalId: string): Promise<Goal> {
    const goal = values(this.options.goals).find(
      (item) => item.id === goalId && item.deletedAt === null,
    );
    if (!goal) throw new GoalDetailNotFoundError();
    return { ...goal };
  }

  async getOptionalGoal(goalId: string | null): Promise<Goal | null> {
    if (!goalId) return null;
    const goal = values(this.options.goals).find(
      (item) => item.id === goalId && item.deletedAt === null,
    );
    return goal ? { ...goal } : null;
  }

  async getOwner(ownerId: string): Promise<User | null> {
    const owner = values(this.options.users).find((item) => item.id === ownerId);
    return owner ? { ...owner, departmentIds: [...owner.departmentIds] } : null;
  }

  async getDepartment(departmentId: string): Promise<Department | null> {
    const department = values(this.options.departments).find((item) => item.id === departmentId);
    return department ? { ...department } : null;
  }

  async listApprovalEvents(goalId: string): Promise<GoalApprovalEvent[]> {
    return values(this.options.approvalEvents)
      .filter((event) => event.goalId === goalId)
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
      .map((event) => ({ ...event }));
  }

  async getDeletionRelationships(goalId: string): Promise<GoalDeletionRelationships> {
    return {
      hasTasks: values(this.options.tasks).some(
        (task) => task.goalId === goalId && task.deletedAt === null,
      ),
      hasChildGoals: values(this.options.goals).some(
        (goal) => goal.parentGoalId === goalId && goal.deletedAt === null,
      ),
    };
  }

  async loadGoalTaskMetrics(goalId: string): Promise<GoalTaskMetricSummary> {
    const metrics = await this.loadGoalTaskMetricsBatch([goalId]);
    return metrics[goalId] ?? { totalTasks: 0, completedTasks: 0, progress: 0 };
  }

  async loadGoalTaskMetricsBatch(
    goalIds: readonly string[],
  ): Promise<GoalTaskMetricsByGoalId> {
    const normalizedGoalIds = [...new Set(goalIds)];
    const goalIdSet = new Set(normalizedGoalIds);
    const tasksByGoal = new Map<string, Task[]>();
    for (const task of values(this.options.tasks)) {
      if (!task.goalId || !goalIdSet.has(task.goalId)) continue;
      const goalTasks = tasksByGoal.get(task.goalId) ?? [];
      goalTasks.push(task);
      tasksByGoal.set(task.goalId, goalTasks);
    }
    return Object.fromEntries(
      normalizedGoalIds.map((goalId) => [
        goalId,
        calculateGoalTaskProgressSummary(tasksByGoal.get(goalId) ?? []),
      ]),
    );
  }
}

export function createMockGoalDetailRepository(options: MockGoalDetailRepositoryOptions) {
  return new MockGoalDetailRepository(options);
}
