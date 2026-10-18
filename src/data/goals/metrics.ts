import { deriveGoalStatus } from "@/lib/calculations";
import type { Goal } from "@/types";

import type { GoalTaskMetricSummary } from "./contracts";

export function applyGoalTaskMetrics(
  goal: Goal,
  metrics: GoalTaskMetricSummary,
): Goal {
  return {
    ...goal,
    taskCount: metrics.totalTasks,
    completedTaskCount: metrics.completedTasks,
    progress: metrics.progress,
    status: deriveGoalStatus(goal, metrics.progress),
  };
}
