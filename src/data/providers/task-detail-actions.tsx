"use client";

import { createContext, useContext, type ReactNode } from "react";

import type { TaskListItem } from "@/data/tasks";
import type {
  CreateTaskInput,
  DeletePendingTaskInput,
  Task,
  TaskActivityEvent,
  TaskMessage,
  TaskStatus,
  TaskThreadRead,
  TaskTimeEntry,
} from "@/types";

export interface TaskDetailActions {
  archiveTask: (task: Task | TaskListItem) => Promise<Task>;
  createDetailTask: (parent: Task, input: CreateTaskInput) => Promise<Task>;
  createTaskMessage: (
    taskId: string,
    body: string,
    mentionedUserIds?: string[],
  ) => Promise<TaskMessage>;
  deletePendingTask: (input: DeletePendingTaskInput, task: Task) => Promise<void>;
  markTaskNotCompleted: (task: Task, reason: string) => Promise<Task>;
  markTaskThreadRead: (taskId: string) => Promise<TaskThreadRead>;
  pauseTaskTimer: (task: Task) => Promise<TaskTimeEntry>;
  recordTaskFirstView: (task: Task) => Promise<TaskActivityEvent>;
  setTaskStatus: (task: Task, status: TaskStatus) => Promise<Task>;
  startTaskTimer: (task: Task) => Promise<TaskTimeEntry>;
  toggleTaskCompletion: (task: Task | TaskListItem) => Promise<Task>;
}

const TaskDetailActionsContext = createContext<TaskDetailActions | undefined>(undefined);

export function TaskDetailActionsProvider({
  value,
  children,
}: {
  value: TaskDetailActions;
  children: ReactNode;
}) {
  return (
    <TaskDetailActionsContext.Provider value={value}>
      {children}
    </TaskDetailActionsContext.Provider>
  );
}

export function useTaskDetailActions(): TaskDetailActions {
  const actions = useContext(TaskDetailActionsContext);
  if (!actions) {
    throw new Error("useTaskDetailActions must be used within TaskDetailActionsProvider");
  }
  return actions;
}
