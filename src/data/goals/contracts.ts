import type {
  Department,
  Goal,
  GoalApprovalEvent,
  User,
} from "@/types";

export interface GoalTaskMetricSummary {
  totalTasks: number;
  completedTasks: number;
  progress: number;
}

export type GoalTaskMetricsByGoalId = Record<string, GoalTaskMetricSummary>;

export interface GoalDeletionRelationships {
  hasTasks: boolean;
  hasChildGoals: boolean;
}

export interface GoalDetailReadRepository {
  getGoal(goalId: string): Promise<Goal>;
  getOptionalGoal(goalId: string | null): Promise<Goal | null>;
  getOwner(ownerId: string): Promise<User | null>;
  getDepartment(departmentId: string): Promise<Department | null>;
  listApprovalEvents(goalId: string): Promise<GoalApprovalEvent[]>;
  getDeletionRelationships(goalId: string): Promise<GoalDeletionRelationships>;
  loadGoalTaskMetrics(goalId: string): Promise<GoalTaskMetricSummary>;
  loadGoalTaskMetricsBatch(goalIds: readonly string[]): Promise<GoalTaskMetricsByGoalId>;
}

export interface GoalDetailReadIdentity {
  userId: string;
  role: User["role"];
  supportAccessActive?: boolean;
  supportSessionId?: string | null;
}

export class GoalDetailNotFoundError extends Error {
  constructor() {
    super("الهدف غير موجود أو لا تملك صلاحية الوصول إليه.");
    this.name = "GoalDetailNotFoundError";
  }
}
