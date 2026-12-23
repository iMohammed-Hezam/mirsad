import type { PostgrestError, SupabaseClient } from "@supabase/supabase-js";

import type {
  Goal,
  TaskApprovalEvent,
  TaskMessage,
  TaskNonCompletionReport,
  TaskPauseEntry,
  TaskRoutingEvent,
  TaskThreadRead,
  TaskTimeEntry,
} from "@/types";
import type { TaskReadIdentity } from "./contracts";
import type {
  Database,
  GoalRow,
  TaskApprovalEventRow,
  TaskMessageMentionRow,
  TaskMessageRow,
  TaskNonCompletionReportRow,
  TaskRoutingEventRow,
  TaskThreadReadRow,
} from "@/data/supabase/database";
import {
  mapGoalRow,
  mapTaskApprovalEventRow,
  mapTaskMessageRows,
  mapTaskNonCompletionReportRow,
  mapTaskRoutingEventRow,
  mapTaskThreadReadRow,
} from "@/data/supabase/mappers";
import { SupabaseAdapterError } from "@/data/supabase/adapter";
import { readTimerSummary, readVerifiedTimerHistory, type TimerSummary } from "./timer-history";
import { taskReadIdentityKey, taskReadQueryKey } from "./query-keys";

export type TaskTimerOverview = { summary: TimerSummary } | TaskExecutionDetail;

export interface TaskExecutionDetail {
  summary?: TimerSummary;
  timeEntries: TaskTimeEntry[];
  timePauses: TaskPauseEntry[];
}

export interface TaskConversationDetail {
  messages: TaskMessage[];
  threadReads: TaskThreadRead[];
}

type InitialTimerSummary = () => Promise<TimerSummary | undefined>;

export interface TaskDetailSectionsRepository {
  getGoal(goalId: string): Promise<Goal | null>;
  getExecution(taskId: string, current?: (subject: string) => boolean, initialSummary?: InitialTimerSummary): Promise<TaskExecutionDetail>;
  getExecutionOverview?(taskId: string, current: (subject: string) => boolean): Promise<TaskTimerOverview>;
  getNonCompletionReports(taskId: string): Promise<TaskNonCompletionReport[]>;
  getApprovalEvents(taskId: string): Promise<TaskApprovalEvent[]>;
  getRoutingEvents(taskId: string): Promise<TaskRoutingEvent[]>;
  getConversation(taskIds: readonly string[], currentUserId: string): Promise<TaskConversationDetail>;
}

type QueryResult<T> = { data: T | null; error: PostgrestError | null };

function readError(operation: string, error: PostgrestError): SupabaseAdapterError {
  return new SupabaseAdapterError(operation, "تعذر تحميل بيانات هذا القسم.", {
    code: error.code,
    details: error.details,
    hint: error.hint,
    cause: error,
  });
}

function rows<T>(operation: string, response: QueryResult<T[]>): T[] {
  if (response.error) throw readError(operation, response.error);
  return response.data ?? [];
}

function uniqueIds(ids: readonly string[]): string[] {
  return [...new Set(ids.filter(Boolean))];
}

export class SupabaseTaskDetailSectionsRepository implements TaskDetailSectionsRepository {
  constructor(private readonly client: SupabaseClient<Database>) {}

  async getGoal(goalId: string): Promise<Goal | null> {
    const response = await this.client
      .from("goals")
      .select("*")
      .eq("id", goalId)
      .is("deleted_at", null)
      .maybeSingle();
    if (response.error) throw readError("load-task-detail-goal", response.error);
    return response.data ? mapGoalRow(response.data as GoalRow) : null;
  }

  getExecution(taskId: string, current: (subject: string) => boolean = () => true, initialSummary?: InitialTimerSummary) {
    return readVerifiedTimerHistory(this.client, taskId, current, initialSummary);
  }

  async getExecutionOverview(taskId: string, current: (subject: string) => boolean) {
    return { summary: await readTimerSummary(this.client, taskId, current) };
  }

  async getNonCompletionReports(taskId: string): Promise<TaskNonCompletionReport[]> {
    const response = await this.client
      .from("task_non_completion_reports")
      .select("*")
      .eq("task_id", taskId)
      .order("created_at", { ascending: false });
    return rows(
      "load-task-detail-non-completion-reports",
      response as QueryResult<TaskNonCompletionReportRow[]>,
    ).map(mapTaskNonCompletionReportRow);
  }

  async getApprovalEvents(taskId: string): Promise<TaskApprovalEvent[]> {
    const response = await this.client
      .from("task_approval_events")
      .select("*")
      .eq("task_id", taskId)
      .order("created_at", { ascending: false });
    return rows(
      "load-task-detail-approval-events",
      response as QueryResult<TaskApprovalEventRow[]>,
    ).map(mapTaskApprovalEventRow);
  }

  async getRoutingEvents(taskId: string): Promise<TaskRoutingEvent[]> {
    const response = await this.client
      .from("task_routing_events")
      .select("*")
      .eq("task_id", taskId)
      .order("created_at", { ascending: false });
    return rows(
      "load-task-detail-routing-events",
      response as QueryResult<TaskRoutingEventRow[]>,
    ).map(mapTaskRoutingEventRow);
  }

  async getConversation(
    taskIds: readonly string[],
    currentUserId: string,
  ): Promise<TaskConversationDetail> {
    const scopedTaskIds = uniqueIds(taskIds);
    if (scopedTaskIds.length === 0) return { messages: [], threadReads: [] };

    const [messagesResult, readsResult] = await Promise.all([
      this.client
        .from("task_messages")
        .select("*")
        .in("task_id", scopedTaskIds)
        .order("created_at", { ascending: true }),
      this.client
        .from("task_thread_reads")
        .select("*")
        .in("task_id", scopedTaskIds)
        .eq("profile_id", currentUserId)
        .order("last_read_at", { ascending: true }),
    ]);
    const messageRows = rows(
      "load-task-detail-messages",
      messagesResult as QueryResult<TaskMessageRow[]>,
    );
    const messageIds = messageRows.map((message) => message.id);
    const mentionRows = messageIds.length
      ? rows(
          "load-task-detail-message-mentions",
          await this.client
            .from("task_message_mentions")
            .select("*")
            .in("message_id", messageIds) as QueryResult<TaskMessageMentionRow[]>,
        )
      : [];
    return {
      messages: mapTaskMessageRows(messageRows, mentionRows),
      threadReads: rows(
        "load-task-detail-thread-reads",
        readsResult as QueryResult<TaskThreadReadRow[]>,
      ).map(mapTaskThreadReadRow),
    };
  }
}

export interface MockTaskDetailSectionsOptions {
  goals: readonly Goal[] | (() => readonly Goal[]);
  timeEntries: readonly TaskTimeEntry[] | (() => readonly TaskTimeEntry[]);
  timePauses: readonly TaskPauseEntry[] | (() => readonly TaskPauseEntry[]);
  nonCompletionReports:
    | readonly TaskNonCompletionReport[]
    | (() => readonly TaskNonCompletionReport[]);
  approvalEvents: readonly TaskApprovalEvent[] | (() => readonly TaskApprovalEvent[]);
  routingEvents: readonly TaskRoutingEvent[] | (() => readonly TaskRoutingEvent[]);
  messages: readonly TaskMessage[] | (() => readonly TaskMessage[]);
  threadReads: readonly TaskThreadRead[] | (() => readonly TaskThreadRead[]);
}

function source<T>(value: readonly T[] | (() => readonly T[])): readonly T[] {
  return typeof value === "function" ? value() : value;
}

export class MockTaskDetailSectionsRepository implements TaskDetailSectionsRepository {
  constructor(private readonly options: MockTaskDetailSectionsOptions) {}

  async getGoal(goalId: string): Promise<Goal | null> {
    return source(this.options.goals).find(
      (goal) => goal.id === goalId && goal.deletedAt === null,
    ) ?? null;
  }

  async getExecution(taskId: string): Promise<TaskExecutionDetail> {
    return {
      timeEntries: source(this.options.timeEntries).filter((entry) => entry.taskId === taskId),
      timePauses: source(this.options.timePauses).filter((pause) => pause.taskId === taskId),
    };
  }

  async getNonCompletionReports(taskId: string): Promise<TaskNonCompletionReport[]> {
    return source(this.options.nonCompletionReports)
      .filter((report) => report.taskId === taskId)
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt));
  }

  async getApprovalEvents(taskId: string): Promise<TaskApprovalEvent[]> {
    return source(this.options.approvalEvents)
      .filter((event) => event.taskId === taskId)
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt));
  }

  async getRoutingEvents(taskId: string): Promise<TaskRoutingEvent[]> {
    return source(this.options.routingEvents)
      .filter((event) => event.taskId === taskId)
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt));
  }

  async getConversation(
    taskIds: readonly string[],
    currentUserId: string,
  ): Promise<TaskConversationDetail> {
    const scopedTaskIds = new Set(taskIds);
    return {
      messages: source(this.options.messages)
        .filter((message) => scopedTaskIds.has(message.taskId))
        .sort((left, right) => left.createdAt.localeCompare(right.createdAt)),
      threadReads: source(this.options.threadReads).filter(
        (read) => read.profileId === currentUserId && scopedTaskIds.has(read.taskId),
      ),
    };
  }
}

export class SessionIsolatedTaskDetailSectionsRepository
implements TaskDetailSectionsRepository {
  private identity: TaskReadIdentity | null = null;
  private identityKey: string | null = null;
  private generation = 0;
  private executionRevision = 0;
  private readonly inFlight = new Map<string, Promise<unknown>>();

  constructor(private readonly source: TaskDetailSectionsRepository) {}

  setIdentity(identity: TaskReadIdentity | null): void {
    const nextKey = identity ? taskReadIdentityKey(identity) : null;
    if (nextKey === this.identityKey) return;
    this.identity = identity;
    this.identityKey = nextKey;
    this.generation += 1;
    this.inFlight.clear();
  }

  private run<T>(kind: Parameters<typeof taskReadQueryKey>[1], input: unknown, load: () => Promise<T>): Promise<T> {
    if (!this.identity) return Promise.reject(new Error("يلزم تسجيل الدخول للمتابعة."));
    const key = taskReadQueryKey(this.identity, kind, input);
    const existing = this.inFlight.get(key);
    if (existing) return existing as Promise<T>;
    const generation = this.generation;
    const request = Promise.resolve().then(load);
    this.inFlight.set(key, request);
    const cleanup = () => {
      if (this.generation === generation && this.inFlight.get(key) === request) {
        this.inFlight.delete(key);
      }
    };
    void request.then(cleanup, cleanup);
    return request;
  }

  getGoal(goalId: string): Promise<Goal | null> {
    return this.run("task-detail-goal", { goalId }, () => this.source.getGoal(goalId));
  }

  invalidateExecution() {
    this.executionRevision++;
  }

  private executionContext() {
    const generation = this.generation;
    const revision = this.executionRevision;
    return {
      revision,
      current: (subject: string) => generation === this.generation &&
        revision === this.executionRevision && subject === this.identity?.userId,
    };
  }

  getExecution(taskId: string): Promise<TaskExecutionDetail> {
    const { revision, current } = this.executionContext();
    const initialSummary = this.source.getExecutionOverview
      ? async () => (await this.getExecutionOverview(taskId)).summary
      : undefined;
    return this.run("task-detail-execution", { taskId, revision }, () =>
      this.source.getExecution(taskId, current, initialSummary));
  }

  getExecutionOverview(taskId: string): Promise<TaskTimerOverview> {
    const { revision, current } = this.executionContext();
    return this.run("task-detail-execution", { taskId, revision, overview: true }, () =>
      this.source.getExecutionOverview?.(taskId, current) ?? this.source.getExecution(taskId, current));
  }

  getNonCompletionReports(taskId: string): Promise<TaskNonCompletionReport[]> {
    return this.run(
      "task-detail-reports",
      { taskId },
      () => this.source.getNonCompletionReports(taskId),
    );
  }

  getApprovalEvents(taskId: string): Promise<TaskApprovalEvent[]> {
    return this.run("task-detail-approval", { taskId }, () => this.source.getApprovalEvents(taskId));
  }

  getRoutingEvents(taskId: string): Promise<TaskRoutingEvent[]> {
    return this.run("task-detail-routing", { taskId }, () => this.source.getRoutingEvents(taskId));
  }

  getConversation(taskIds: readonly string[], currentUserId: string): Promise<TaskConversationDetail> {
    const scopedTaskIds = uniqueIds(taskIds).sort();
    return this.run(
      "task-detail-conversation",
      { taskIds: scopedTaskIds, currentUserId },
      () => this.source.getConversation(scopedTaskIds, currentUserId),
    );
  }
}

export function createSupabaseTaskDetailSectionsRepository(
  client: SupabaseClient<Database>,
): SupabaseTaskDetailSectionsRepository {
  return new SupabaseTaskDetailSectionsRepository(client);
}

export function createMockTaskDetailSectionsRepository(
  options: MockTaskDetailSectionsOptions,
): MockTaskDetailSectionsRepository {
  return new MockTaskDetailSectionsRepository(options);
}
