import { getMonthWeekPeriod, getQuarterForMonth } from "../../lib/calculations";
import { isPrimaryTask } from "../../lib/task-hierarchy";
import type { Goal, Task } from "../../types";
import type { DataFilters } from "./types";

export function applyGoalFilters(goals: readonly Goal[], filters: DataFilters = {}): Goal[] {
  return goals.filter((goal) => {
    if (!filters.includeArchived && goal.archivedAt) return false;
    if (filters.year !== undefined && goal.year !== filters.year) return false;
    if (filters.quarter !== undefined && goal.quarter !== filters.quarter) return false;
    if (filters.month !== undefined && goal.month !== filters.month) return false;
    if (filters.weekNumber !== undefined && goal.weekNumber !== filters.weekNumber) return false;
    if (filters.departmentId && goal.departmentId !== filters.departmentId) return false;
    if (filters.ownerId && goal.ownerId !== filters.ownerId) return false;
    if (filters.goalStatus && goal.status !== filters.goalStatus) return false;
    if (filters.goalType && goal.type !== filters.goalType) return false;
    return true;
  });
}

export function applyTaskFilters(tasks: readonly Task[], filters: DataFilters = {}): Task[] {
  return tasks.filter((task) => {
    if (task.approvalStatus !== "approved") return false;
    if (!filters.includeArchived && task.archivedAt) return false;
    const plannedYear = Number(task.plannedDate.slice(0, 4));
    const plannedMonth = Number(task.plannedDate.slice(5, 7));
    const weekPeriod = filters.weekNumber !== undefined
      ? getMonthWeekPeriod(task.plannedDate)
      : null;
    if (filters.year !== undefined && plannedYear !== filters.year) return false;
    if (
      filters.quarter !== undefined &&
      getQuarterForMonth(plannedMonth) !== filters.quarter
    ) {
      return false;
    }
    if (filters.month !== undefined && plannedMonth !== filters.month) return false;
    if (weekPeriod && weekPeriod.weekNumber !== filters.weekNumber) return false;
    if (filters.departmentId) {
      const related = isPrimaryTask(task)
        ? task.requestingDepartmentId === filters.departmentId ||
          task.executingDepartmentId === filters.departmentId
        : task.departmentId === filters.departmentId;
      if (!related) return false;
    }
    const responsibleId = filters.assigneeId ?? filters.ownerId;
    if (responsibleId && !task.assigneeIds.includes(responsibleId)) return false;
    if (filters.taskStatus && task.status !== filters.taskStatus) return false;
    if (filters.priority && task.priority !== filters.priority) return false;
    return true;
  });
}
