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
  taskActivityEvents: "load-task-activity-events",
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
  | "focus"
  | "poll"
  | "mutation"
  | "manual-retry";

export type SnapshotDiagnosticStatus = "start" | "success" | "failure";
export type SnapshotErrorClassification =
  | "transient"
  | "authorization"
  | "data"
  | "unknown";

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
  errorClass: string | null;
  errorCode: string | null;
  errorClassification: SnapshotErrorClassification | null;
  loadSequence: number;
  status: SnapshotDiagnosticStatus;
  superseded: boolean;
}

export interface SnapshotDiagnosticSink {
  debug: (message: string) => void;
  error: (message: string) => void;
}

const SNAPSHOT_DIAGNOSTIC_LABEL = "[munjaz:snapshot]";
const TRANSIENT_ERROR_CODES = new Set([
  "408",
  "429",
  "500",
  "502",
  "503",
  "504",
  "57014",
  "ECONNRESET",
  "ETIMEDOUT",
  "FETCH_ERROR",
  "PGRST000",
  "PGRST001",
  "PGRST002",
]);
const AUTHORIZATION_ERROR_CODES = new Set(["401", "403", "42501", "PGRST301"]);

export class SnapshotOperationError extends Error {
  readonly operation: string;
  readonly cause: unknown;

  constructor(operation: string, cause: unknown) {
    super(cause instanceof Error ? cause.message : "حدث خطأ غير متوقع");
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

function safeString(value: unknown): string | null {
  if (typeof value === "string" && value.length > 0) return value;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return null;
}

function diagnosticError(error: unknown): {
  operation: string | null;
  errorClass: string;
  errorCode: string | null;
  errorClassification: SnapshotErrorClassification;
} {
  const metadata = errorMetadata(error);
  const causeMetadata = errorMetadata(metadata?.cause);
  const operation = safeString(metadata?.operation);
  const outerErrorClass = safeString(metadata?.name);
  const causeErrorClass = safeString(causeMetadata?.name);
  const errorClass =
    outerErrorClass === "SnapshotOperationError" && causeErrorClass
      ? causeErrorClass
      : outerErrorClass ?? causeErrorClass ??
        (error instanceof Error ? error.constructor.name : "UnknownError");
  const errorCode = safeString(metadata?.code) ?? safeString(causeMetadata?.code);

  if (
    AUTHORIZATION_ERROR_CODES.has(errorCode ?? "") ||
    /Authentication|Authorization/i.test(errorClass)
  ) {
    return { operation, errorClass, errorCode, errorClassification: "authorization" };
  }
  if (
    TRANSIENT_ERROR_CODES.has(errorCode ?? "") ||
    /Abort|Network|Timeout|TypeError/i.test(errorClass)
  ) {
    return { operation, errorClass, errorCode, errorClassification: "transient" };
  }
  if (errorClass === "SupabaseAdapterError" || Boolean(errorCode)) {
    return { operation, errorClass, errorCode, errorClassification: "data" };
  }
  return { operation, errorClass, errorCode, errorClassification: "unknown" };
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
    if (safeString(errorMetadata(error)?.operation)) throw error;
    throw new SnapshotOperationError(operation, error);
  }
}

export function createSnapshotDiagnosticEvent(input: {
  attemptId: string;
  trigger: SnapshotTrigger;
  loadSequence: number;
  status: SnapshotDiagnosticStatus;
  superseded: boolean;
  error?: unknown;
}): SnapshotDiagnosticEvent {
  if (input.status !== "failure") {
    return {
      attemptId: input.attemptId,
      trigger: input.trigger,
      operation: "full-snapshot",
      errorClass: null,
      errorCode: null,
      errorClassification: null,
      loadSequence: input.loadSequence,
      status: input.status,
      superseded: input.superseded,
    };
  }

  const metadata = diagnosticError(input.error);
  return {
    attemptId: input.attemptId,
    trigger: input.trigger,
    operation: metadata.operation ?? "full-snapshot",
    errorClass: metadata.errorClass,
    errorCode: metadata.errorCode,
    errorClassification: metadata.errorClassification,
    loadSequence: input.loadSequence,
    status: input.status,
    superseded: input.superseded,
  };
}

export function emitSnapshotDiagnostic(
  event: SnapshotDiagnosticEvent,
  sink: SnapshotDiagnosticSink = console,
): void {
  const serialized = serializeSnapshotDiagnostic(event);
  if (event.status === "failure") {
    sink.error(serialized);
    return;
  }
  sink.debug(serialized);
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
