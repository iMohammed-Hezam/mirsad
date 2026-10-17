"use client";

import { createContext, useContext, type ReactNode } from "react";

import type { TaskListItem } from "@/data/tasks";
import type { TaskReminderTarget } from "@/lib/task-reminders";
import type {
  DeletePendingTaskInput,
  Task,
  TaskActivityEvent,
} from "@/types";

type TaskListActionTarget = Task | TaskListItem;

export interface TaskListActions {
  deletePendingTask: (
    input: DeletePendingTaskInput,
    task: TaskListActionTarget,
  ) => Promise<void>;
  archiveTask: (task: TaskListItem) => Promise<Task>;
  toggleTaskCompletion: (task: TaskListItem) => Promise<Task>;
  sendTaskReminder: (
    task: TaskReminderTarget,
    message: string,
  ) => Promise<TaskActivityEvent[]>;
}

const TaskListActionsContext = createContext<TaskListActions | undefined>(undefined);

export function TaskListActionsProvider({
  value,
  children,
}: {
  value: TaskListActions;
  children: ReactNode;
}) {
  return (
    <TaskListActionsContext.Provider value={value}>
      {children}
    </TaskListActionsContext.Provider>
  );
}

/**
 * Keeps targeted list-row prechecks internal to the migrated /tasks surface.
 * The legacy DataContext contract remains unchanged for every other consumer.
 */
export function useTaskListActions(): TaskListActions {
  const targetedActions = useContext(TaskListActionsContext);
  if (targetedActions) return targetedActions;
  throw new Error("useTaskListActions must be used within TaskListActionsProvider");
}
