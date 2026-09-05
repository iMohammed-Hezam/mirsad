import { isStagingEnvironment } from "@/lib/app-environment";

export const AUTH_RESTORE_DIAGNOSTIC_CHANNEL = "[auth-restore-diagnostic]";

export const AUTH_RESTORE_DIAGNOSTIC_KEYS = [
  "attemptId",
  "event",
  "sessionPresent",
  "profileValidation",
  "errorClass",
  "errorCategory",
  "loadingState",
  "redirectReason",
  "routeCategory",
  "authLoadingSettled",
  "isAuthenticated",
  "currentUserPresent",
  "restoreContext",
  "sequence",
  "superseded",
] as const;

type AuthRestoreDiagnosticKey = (typeof AUTH_RESTORE_DIAGNOSTIC_KEYS)[number];
type DiagnosticPrimitive = string | number | boolean;
export type AuthRestoreDiagnosticPayload = Partial<
  Record<AuthRestoreDiagnosticKey, DiagnosticPrimitive>
> & {
  attemptId: string;
  event: AuthRestoreDiagnosticEvent;
};

export type AuthRestoreDiagnosticEvent =
  | "get-session-start"
  | "get-session-success"
  | "get-session-empty"
  | "get-session-error"
  | "initial-session-event"
  | "signed-in-event"
  | "signed-out-event"
  | "token-refreshed-event"
  | "user-updated-event"
  | "password-recovery-event"
  | "auth-state-event"
  | "apply-session-start"
  | "apply-session-empty"
  | "apply-session-superseded"
  | "profile-validation-success"
  | "profile-validation-error"
  | "memberships-validation-success"
  | "memberships-validation-error"
  | "auth-state-cleared"
  | "local-signout-triggered"
  | "auth-loading-settled"
  | "login-redirect-triggered";

const EVENTS = new Set<AuthRestoreDiagnosticEvent>([
  "get-session-start",
  "get-session-success",
  "get-session-empty",
  "get-session-error",
  "initial-session-event",
  "signed-in-event",
  "signed-out-event",
  "token-refreshed-event",
  "user-updated-event",
  "password-recovery-event",
  "auth-state-event",
  "apply-session-start",
  "apply-session-empty",
  "apply-session-superseded",
  "profile-validation-success",
  "profile-validation-error",
  "memberships-validation-success",
  "memberships-validation-error",
  "auth-state-cleared",
  "local-signout-triggered",
  "auth-loading-settled",
  "login-redirect-triggered",
]);

const VALUE_ALLOWLISTS: Partial<Record<AuthRestoreDiagnosticKey, ReadonlySet<string>>> = {
  profileValidation: new Set(["pending", "success", "error", "not-started", "unknown"]),
  errorClass: new Set(["none", "auth-api", "postgrest", "supabase-auth", "unknown"]),
  errorCategory: new Set([
    "none",
    "network",
    "timeout",
    "not-found",
    "inactive-profile",
    "authorization",
    "postgrest",
    "unknown",
  ]),
  loadingState: new Set(["loading", "settled"]),
  redirectReason: new Set([
    "none",
    "missing-authenticated-user",
    "explicit-signout",
    "session-empty",
    "session-error",
    "profile-validation-error",
  ]),
  routeCategory: new Set(["landing", "direct-task", "legacy", "other"]),
  restoreContext: new Set(["active", "inactive"]),
};

let attemptSequence = 0;
let latestAttemptId: string | null = null;

export function createAuthRestoreAttemptId(): string {
  attemptSequence += 1;
  const attemptId = `auth-restore-${Date.now().toString(36)}-${attemptSequence.toString(36)}`;
  latestAttemptId = attemptId;
  return attemptId;
}

export function getLatestAuthRestoreAttemptId(): string | null {
  return latestAttemptId;
}

export function getAuthRestoreRouteCategory(pathname: string): string {
  if (
    pathname === "/dashboard" ||
    pathname === "/department" ||
    pathname === "/employee" ||
    pathname === "/platform" ||
    pathname === "/hr" ||
    pathname === "/admin/users"
  ) {
    return "landing";
  }
  if (/^\/tasks\/[^/]+$/.test(pathname)) return "direct-task";
  if (
    pathname === "/tasks" ||
    pathname.startsWith("/tasks/") ||
    pathname.startsWith("/goals/") ||
    pathname === "/goals" ||
    pathname === "/weekly" ||
    pathname === "/calendar" ||
    pathname.startsWith("/reports") ||
    pathname === "/archive" ||
    pathname === "/my-tasks"
  ) {
    return "legacy";
  }
  return "other";
}

export function getAuthRestoreEventName(event: string): AuthRestoreDiagnosticEvent {
  if (event === "INITIAL_SESSION") return "initial-session-event";
  if (event === "SIGNED_IN") return "signed-in-event";
  if (event === "SIGNED_OUT") return "signed-out-event";
  if (event === "TOKEN_REFRESHED") return "token-refreshed-event";
  if (event === "USER_UPDATED") return "user-updated-event";
  if (event === "PASSWORD_RECOVERY") return "password-recovery-event";
  return "auth-state-event";
}

export function classifyAuthRestoreError(error: unknown): {
  errorClass: "auth-api" | "postgrest" | "supabase-auth" | "unknown";
  errorCategory:
    | "network"
    | "timeout"
    | "not-found"
    | "inactive-profile"
    | "authorization"
    | "postgrest"
    | "unknown";
} {
  if (!error || typeof error !== "object") {
    return { errorClass: "unknown", errorCategory: "unknown" };
  }

  const candidate = error as { name?: unknown; code?: unknown; status?: unknown };
  const name = typeof candidate.name === "string" ? candidate.name : "";
  const code = typeof candidate.code === "string" ? candidate.code : "";
  const status = typeof candidate.status === "number" ? candidate.status : null;
  const errorClass = name === "SupabaseAuthError"
    ? "supabase-auth"
    : name.includes("Auth")
      ? "auth-api"
      : code || status
        ? "postgrest"
        : "unknown";

  if (name === "AbortError" || code === "57014") {
    return { errorClass, errorCategory: "timeout" };
  }
  if (name === "TypeError") {
    return { errorClass, errorCategory: "network" };
  }
  if (code === "PGRST116") {
    return { errorClass, errorCategory: "not-found" };
  }
  if (code === "42501" || status === 401 || status === 403) {
    return { errorClass, errorCategory: "authorization" };
  }
  if (errorClass === "postgrest") {
    return { errorClass, errorCategory: "postgrest" };
  }
  return { errorClass, errorCategory: "unknown" };
}

export function sanitizeAuthRestoreDiagnostic(
  input: Readonly<Record<string, unknown>>,
): AuthRestoreDiagnosticPayload {
  const attemptId = typeof input.attemptId === "string" && /^auth-restore-[a-z0-9-]+$/.test(input.attemptId)
    ? input.attemptId
    : "auth-restore-invalid";
  const event = typeof input.event === "string" && EVENTS.has(input.event as AuthRestoreDiagnosticEvent)
    ? input.event as AuthRestoreDiagnosticEvent
    : "auth-state-event";
  const payload: AuthRestoreDiagnosticPayload = { attemptId, event };

  for (const key of AUTH_RESTORE_DIAGNOSTIC_KEYS) {
    if (key === "attemptId" || key === "event") continue;
    const value = input[key];
    if (typeof value === "boolean") {
      payload[key] = value;
      continue;
    }
    if (key === "sequence" && typeof value === "number" && Number.isSafeInteger(value)) {
      payload.sequence = value;
      continue;
    }
    if (typeof value === "string" && VALUE_ALLOWLISTS[key]?.has(value)) {
      payload[key] = value;
    }
  }

  return Object.freeze(payload);
}

export function emitAuthRestoreDiagnostic(
  input: Readonly<Record<string, unknown>>,
  sink: (channel: string, payload: AuthRestoreDiagnosticPayload) => void = console.info,
): AuthRestoreDiagnosticPayload {
  const payload = sanitizeAuthRestoreDiagnostic(input);
  if (isStagingEnvironment()) sink(AUTH_RESTORE_DIAGNOSTIC_CHANNEL, payload);
  return payload;
}
