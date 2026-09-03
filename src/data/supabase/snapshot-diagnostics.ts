export const SNAPSHOT_OPERATIONS = {
  currentProfile: "load-current-profile",
  departments: "load-departments",
  profiles: "load-profiles",
  profileDepartments: "load-profile-departments",
  goals: "load-goals",
  goalApprovalEvents: "load-goal-approval-events",
  goalApprovers: "load-goal-approvers",
  notifications: "load-notifications",
  tasks: "load-tasks",
  taskAssignees: "load-task-assignees",
  taskTimeEntries: "load-task-time-entries",
  taskTimePauses: "load-task-time-pauses",
  taskNonCompletionReports: "load-task-non-completion-reports",
  taskApprovalEvents: "load-task-approval-events",
  taskRoutingEvents: "load-task-routing-events",
  taskMessages: "load-task-messages",
  taskMessageMentions: "load-task-message-mentions",
  taskThreadReads: "load-task-thread-reads",
  supportAccessSessions: "load-support-access-sessions",
  hrPerformanceSummary: "load-hr-performance-summary",
  settings: "load-settings",
  applicationDate: "load-application-date",
} as const;

export type SnapshotOperation =
  (typeof SNAPSHOT_OPERATIONS)[keyof typeof SNAPSHOT_OPERATIONS];

export type SnapshotTrigger =
  | "initial"
  | "core-background"
  | "focus"
  | "poll"
  | "mutation"
  | "manual-retry";

interface ErrorMetadata {
  name?: unknown;
  operation?: unknown;
  code?: unknown;
  cause?: unknown;
}

export interface SnapshotDiagnosticEvent {
  attemptId: string;
  trigger: SnapshotTrigger;
  operation: string;
  errorClass: string;
  errorCode: string | null;
  loadSequence: number;
  superseded: boolean;
}

export interface SnapshotDiagnosticSink {
  error: (message: string) => void;
}

const SNAPSHOT_DIAGNOSTIC_LABEL = "[munjaz:snapshot]";
const SNAPSHOT_OPERATION_SET = new Set<string>(Object.values(SNAPSHOT_OPERATIONS));

export class SnapshotOperationError extends Error {
  readonly operation: SnapshotOperation;
  readonly cause: unknown;

  constructor(operation: SnapshotOperation, cause: unknown) {
    super(cause instanceof Error ? cause.message : "Snapshot operation failed");
    this.name = "SnapshotOperationError";
    this.operation = operation;
    this.cause = cause;
  }
}

function errorMetadata(error: unknown): ErrorMetadata | null {
  return typeof error === "object" && error !== null
    ? (error as ErrorMetadata)
    : null;
}

function safeErrorClass(value: unknown): string | null {
  return typeof value === "string" && /^[A-Za-z][A-Za-z0-9_$.-]{0,63}$/.test(value)
    ? value
    : null;
}

function safeErrorCode(value: unknown): string | null {
  const candidate = typeof value === "number" && Number.isFinite(value)
    ? String(value)
    : value;
  return typeof candidate === "string" && /^[A-Za-z0-9_-]{1,32}$/.test(candidate)
    ? candidate
    : null;
}

function safeOperation(value: unknown): string | null {
  return typeof value === "string" && SNAPSHOT_OPERATION_SET.has(value)
    ? value
    : null;
}

function diagnosticError(error: unknown): {
  operation: string;
  errorClass: string;
  errorCode: string | null;
} {
  const metadata = errorMetadata(error);
  const causeMetadata = errorMetadata(metadata?.cause);
  const operation = safeOperation(metadata?.operation) ?? "full-snapshot";
  const outerClass = safeErrorClass(metadata?.name);
  const causeClass = safeErrorClass(causeMetadata?.name);
  const errorClass = outerClass === "SnapshotOperationError" && causeClass
    ? causeClass
    : outerClass ?? causeClass ?? "UnknownError";
  const errorCode = safeErrorCode(metadata?.code) ?? safeErrorCode(causeMetadata?.code);

  return { operation, errorClass, errorCode };
}

export function createSnapshotAttemptId(loadSequence: number): string {
  return `snapshot-${loadSequence}`;
}

export function getInitialSnapshotTrigger(
  navigationType?: PerformanceNavigationTiming["type"],
): SnapshotTrigger {
  return navigationType === "reload" ? "manual-retry" : "initial";
}

export async function withSnapshotOperation<T>(
  operation: SnapshotOperation,
  request: PromiseLike<T>,
): Promise<T> {
  try {
    return await request;
  } catch (error) {
    if (safeOperation(errorMetadata(error)?.operation)) throw error;
    throw new SnapshotOperationError(operation, error);
  }
}

export function createSnapshotDiagnosticEvent(input: {
  attemptId: string;
  trigger: SnapshotTrigger;
  loadSequence: number;
  superseded: boolean;
  error: unknown;
}): SnapshotDiagnosticEvent {
  const metadata = diagnosticError(input.error);
  return {
    attemptId: input.attemptId,
    trigger: input.trigger,
    operation: metadata.operation,
    errorClass: metadata.errorClass,
    errorCode: metadata.errorCode,
    loadSequence: input.loadSequence,
    superseded: input.superseded,
  };
}

export function serializeSnapshotDiagnostic(event: SnapshotDiagnosticEvent): string {
  const payload = {
    attemptId: event.attemptId,
    trigger: event.trigger,
    operation: event.operation,
    errorClass: event.errorClass,
    errorCode: event.errorCode,
    loadSequence: event.loadSequence,
    superseded: event.superseded,
  };

  return `${SNAPSHOT_DIAGNOSTIC_LABEL} ${JSON.stringify(payload)}`;
}

export function emitSnapshotDiagnostic(
  event: SnapshotDiagnosticEvent,
  sink: SnapshotDiagnosticSink = console,
): void {
  sink.error(serializeSnapshotDiagnostic(event));
}
