"use client";

import type {
  AuthChangeEvent,
  Session,
  SupabaseClient,
} from "@supabase/supabase-js";
import { useCallback, useEffect, useRef, useState } from "react";
import type { User, UserRole } from "@/types";
import {
  getDataMode,
  getSupabaseBrowserClient,
} from "./client";
import { shouldRefreshSessionInBackground } from "@/lib/auth-session";
import {
  classifyAuthRestoreError,
  createAuthRestoreAttemptId,
  emitAuthRestoreDiagnostic,
  getAuthRestoreEventName,
} from "@/lib/auth-restore-diagnostics";

const PROFILE_COLUMNS =
  "id, full_name, email, username, role, department_id, job_title, avatar_url, task_timer_enabled, cross_department_routing_override, direct_routing_department_ids, is_active, last_login_at, created_at, updated_at";

const USER_ROLES = new Set<UserRole>([
  "super_admin",
  "admin",
  "hr",
  "management",
  "department_supervisor",
  "employee",
]);

interface SupabaseProfileRow {
  id: string;
  full_name: string;
  email: string;
  username: string;
  role: UserRole;
  department_id: string | null;
  job_title: string | null;
  avatar_url: string | null;
  task_timer_enabled: boolean;
  cross_department_routing_override?: "inherit" | "management_approval" | "direct_all" | "direct_selected";
  direct_routing_department_ids?: string[];
  is_active: boolean;
  last_login_at: string | null;
  created_at: string;
  updated_at: string;
}

interface SupabaseProfileDepartmentRow {
  department_id: string;
}

interface PendingProfileValidation {
  userId: string;
  accessToken: string;
  promise: Promise<User>;
}

interface ValidatedIdentityHandoff {
  userId: string;
  accessToken: string;
  user: User;
}

interface AuthRestoreDiagnosticContext {
  attemptId: string;
  sequence: number;
}

const pendingProfileValidations = new WeakMap<SupabaseClient, PendingProfileValidation>();
const validatedIdentityHandoffs = new WeakMap<SupabaseClient, ValidatedIdentityHandoff>();

function sessionMatches(
  session: Session | null,
  candidate: Pick<ValidatedIdentityHandoff, "userId" | "accessToken">,
): boolean {
  return Boolean(
    session &&
    session.user.id === candidate.userId &&
    session.access_token === candidate.accessToken,
  );
}

function rememberPendingProfileValidation(
  client: SupabaseClient,
  session: Session,
  promise: Promise<User>,
): void {
  pendingProfileValidations.set(client, {
    userId: session.user.id,
    accessToken: session.access_token,
    promise,
  });
}

function takePendingProfileValidation(
  client: SupabaseClient,
  session: Session,
): Promise<User> | null {
  const pending = pendingProfileValidations.get(client);
  if (!pending) return null;
  pendingProfileValidations.delete(client);
  return sessionMatches(session, pending) ? pending.promise : null;
}

function clearPendingProfileValidation(
  client: SupabaseClient,
  promise: Promise<User>,
): void {
  if (pendingProfileValidations.get(client)?.promise === promise) {
    pendingProfileValidations.delete(client);
  }
}

export function rememberValidatedSupabaseIdentity(
  client: SupabaseClient,
  session: Session,
  user: User,
): void {
  if (user.id !== session.user.id) {
    validatedIdentityHandoffs.delete(client);
    return;
  }
  validatedIdentityHandoffs.set(client, {
    userId: session.user.id,
    accessToken: session.access_token,
    user,
  });
}

export function consumeValidatedSupabaseIdentity(
  client: SupabaseClient,
  session: Session | null,
): User | null {
  const handoff = validatedIdentityHandoffs.get(client);
  if (!handoff) return null;
  validatedIdentityHandoffs.delete(client);
  return sessionMatches(session, handoff) ? handoff.user : null;
}

export function clearSupabaseIdentityHandoffs(client: SupabaseClient): void {
  pendingProfileValidations.delete(client);
  validatedIdentityHandoffs.delete(client);
}

export type SupabaseAuthErrorCode =
  | "NOT_CONFIGURED"
  | "INVALID_CREDENTIALS"
  | "PROFILE_NOT_FOUND"
  | "ACCOUNT_DISABLED"
  | "INVALID_PROFILE"
  | "SESSION_ERROR"
  | "SIGN_OUT_ERROR";

export class SupabaseAuthError extends Error {
  readonly code: SupabaseAuthErrorCode;
  readonly cause?: unknown;

  constructor(
    message: string,
    code: SupabaseAuthErrorCode,
    cause?: unknown,
  ) {
    super(message);
    this.name = "SupabaseAuthError";
    this.code = code;
    this.cause = cause;
  }
}

export interface SupabaseAuthResult {
  session: Session;
  user: User;
}

export interface SupabaseAuthState {
  isEnabled: boolean;
  isLoading: boolean;
  session: Session | null;
  user: User | null;
  error: string | null;
}

export interface UseSupabaseAuthResult extends SupabaseAuthState {
  signInWithPassword: (email: string, password: string) => Promise<SupabaseAuthResult>;
  signOut: () => Promise<void>;
  refreshProfile: () => Promise<User | null>;
  clearError: () => void;
}

function isUserRole(value: unknown): value is UserRole {
  return typeof value === "string" && USER_ROLES.has(value as UserRole);
}

function requireSupabaseClient(): SupabaseClient {
  const client = getSupabaseBrowserClient();
  if (!client) {
    throw new SupabaseAuthError(
      "تسجيل الدخول عبر Supabase غير مفعل في الوضع التجريبي",
      "NOT_CONFIGURED",
    );
  }
  return client;
}

function mapProfile(
  row: SupabaseProfileRow,
  departmentIds: readonly string[] = [],
): User {
  if (!isUserRole(row.role)) {
    throw new SupabaseAuthError(
      "دور المستخدم غير صالح. تواصل مع مدير النظام",
      "INVALID_PROFILE",
    );
  }

  if (
    (row.role === "department_supervisor" || row.role === "employee") &&
    !row.department_id
  ) {
    throw new SupabaseAuthError(
      "حساب المستخدم غير مرتبط بقسم أساسي. تواصل مع مدير النظام",
      "INVALID_PROFILE",
    );
  }

  const memberships = new Set(departmentIds);
  if (row.department_id) memberships.add(row.department_id);

  return {
    id: row.id,
    fullName: row.full_name,
    email: row.email,
    username: row.username,
    role: row.role,
    departmentId: row.department_id,
    departmentIds: [...memberships],
    jobTitle: row.job_title ?? undefined,
    avatarUrl: row.avatar_url,
    taskTimerEnabled: row.task_timer_enabled,
    crossDepartmentRoutingOverride: row.cross_department_routing_override ?? "inherit",
    directRoutingDepartmentIds: row.direct_routing_department_ids ?? [],
    isActive: row.is_active,
    lastLoginAt: row.last_login_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toArabicSignInError(error: unknown): SupabaseAuthError {
  const message = error instanceof Error ? error.message.toLowerCase() : "";
  if (
    message.includes("invalid login credentials") ||
    message.includes("email not confirmed")
  ) {
    return new SupabaseAuthError(
      message.includes("email not confirmed")
        ? "يجب تأكيد البريد الإلكتروني قبل تسجيل الدخول"
        : "البريد الإلكتروني أو كلمة المرور غير صحيحة",
      "INVALID_CREDENTIALS",
      error,
    );
  }

  return new SupabaseAuthError(
    "تعذر تسجيل الدخول. تحقق من الاتصال وحاول مجددًا",
    "SESSION_ERROR",
    error,
  );
}

/**
 * Reads the authenticated user's active public profile through RLS and maps
 * snake_case database fields to the application's central User type.
 */
export async function fetchActiveSupabaseProfile(
  client: SupabaseClient,
  authUserId: string,
  diagnostic?: AuthRestoreDiagnosticContext,
): Promise<User> {
  const [profileResult, membershipsResult] = await Promise.all([
    client
      .from("profiles")
      .select(PROFILE_COLUMNS)
      .eq("id", authUserId)
      .maybeSingle<SupabaseProfileRow>(),
    client
      .from("profile_departments")
      .select("department_id")
      .eq("profile_id", authUserId),
  ]);

  const { data, error } = profileResult;

  if (diagnostic) {
    if (membershipsResult.error) {
      emitAuthRestoreDiagnostic({
        ...diagnostic,
        event: "memberships-validation-error",
        sessionPresent: true,
        profileValidation: "pending",
        ...classifyAuthRestoreError(membershipsResult.error),
        loadingState: "loading",
        superseded: false,
      });
    } else {
      emitAuthRestoreDiagnostic({
        ...diagnostic,
        event: "memberships-validation-success",
        sessionPresent: true,
        profileValidation: "pending",
        errorClass: "none",
        errorCategory: "none",
        loadingState: "loading",
        superseded: false,
      });
    }
  }

  if (error) {
    if (diagnostic) {
      emitAuthRestoreDiagnostic({
        ...diagnostic,
        event: "profile-validation-error",
        sessionPresent: true,
        profileValidation: "error",
        ...classifyAuthRestoreError(error),
        loadingState: "loading",
        superseded: false,
      });
    }
    throw new SupabaseAuthError(
      "تعذر تحميل بيانات الحساب",
      "PROFILE_NOT_FOUND",
      error,
    );
  }

  if (!data) {
    if (diagnostic) {
      emitAuthRestoreDiagnostic({
        ...diagnostic,
        event: "profile-validation-error",
        sessionPresent: true,
        profileValidation: "error",
        errorClass: "supabase-auth",
        errorCategory: "inactive-profile",
        loadingState: "loading",
        superseded: false,
      });
    }
    // Inactive profiles are intentionally invisible through the profile RLS
    // policy, so this also covers accounts disabled by an administrator.
    throw new SupabaseAuthError(
      "الحساب غير مفعل أو لا يملك ملفًا صالحًا. تواصل مع مدير النظام",
      "ACCOUNT_DISABLED",
    );
  }

  if (!data.is_active) {
    if (diagnostic) {
      emitAuthRestoreDiagnostic({
        ...diagnostic,
        event: "profile-validation-error",
        sessionPresent: true,
        profileValidation: "error",
        errorClass: "supabase-auth",
        errorCategory: "inactive-profile",
        loadingState: "loading",
        superseded: false,
      });
    }
    throw new SupabaseAuthError(
      "هذا الحساب معطل. تواصل مع مدير النظام",
      "ACCOUNT_DISABLED",
    );
  }

  if (membershipsResult.error) {
    throw new SupabaseAuthError(
      "تعذر تحميل عضويات الحساب",
      "PROFILE_NOT_FOUND",
      membershipsResult.error,
    );
  }

  const departmentIds = (
    (membershipsResult.data ?? []) as SupabaseProfileDepartmentRow[]
  ).map((membership) => membership.department_id);
  let user: User;
  try {
    user = mapProfile(data, departmentIds);
  } catch (error) {
    if (diagnostic) {
      emitAuthRestoreDiagnostic({
        ...diagnostic,
        event: "profile-validation-error",
        sessionPresent: true,
        profileValidation: "error",
        ...classifyAuthRestoreError(error),
        loadingState: "loading",
        superseded: false,
      });
    }
    throw error;
  }
  if (user.role !== "super_admin") {
    if (diagnostic) {
      emitAuthRestoreDiagnostic({
        ...diagnostic,
        event: "profile-validation-success",
        sessionPresent: true,
        profileValidation: "success",
        errorClass: "none",
        errorCategory: "none",
        loadingState: "loading",
        superseded: false,
      });
    }
    return user;
  }

  const supportResult = await client
    .from("support_access_sessions")
    .select("id")
    .eq("super_admin_id", user.id)
    .is("ended_at", null)
    .gt("expires_at", new Date().toISOString())
    .order("started_at", { ascending: false })
    .limit(1)
    .maybeSingle<{ id: string }>();
  if (supportResult.error) {
    if (diagnostic) {
      emitAuthRestoreDiagnostic({
        ...diagnostic,
        event: "profile-validation-error",
        sessionPresent: true,
        profileValidation: "error",
        ...classifyAuthRestoreError(supportResult.error),
        loadingState: "loading",
        superseded: false,
      });
    }
    throw new SupabaseAuthError(
      "تعذر التحقق من جلسة الدعم",
      "PROFILE_NOT_FOUND",
      supportResult.error,
    );
  }
  if (diagnostic) {
    emitAuthRestoreDiagnostic({
      ...diagnostic,
      event: "profile-validation-success",
      sessionPresent: true,
      profileValidation: "success",
      errorClass: "none",
      errorCategory: "none",
      loadingState: "loading",
      superseded: false,
    });
  }
  return { ...user, supportAccessActive: Boolean(supportResult.data) };
}

export async function signInToSupabase(
  email: string,
  password: string,
): Promise<SupabaseAuthResult> {
  const client = requireSupabaseClient();
  const { data, error } = await client.auth.signInWithPassword({
    email: email.trim().toLowerCase(),
    password,
  });

  if (error || !data.session || !data.user) {
    throw toArabicSignInError(error);
  }

  const profilePromise = fetchActiveSupabaseProfile(client, data.user.id);
  rememberPendingProfileValidation(client, data.session, profilePromise);
  try {
    const user = await profilePromise;
    rememberValidatedSupabaseIdentity(client, data.session, user);
    return { session: data.session, user };
  } catch (error) {
    // Do not leave a valid Auth session on the device when its application
    // profile is disabled, missing, or malformed.
    clearSupabaseIdentityHandoffs(client);
    await client.auth.signOut({ scope: "local" });
    throw error;
  } finally {
    // SIGNED_IN is deferred with setTimeout below. Remove an unconsumed
    // in-flight handoff on the next turn so it can never become a stale cache.
    globalThis.setTimeout(() => clearPendingProfileValidation(client, profilePromise), 0);
  }
}

export async function signOutFromSupabase(): Promise<void> {
  const client = requireSupabaseClient();
  const { error } = await client.auth.signOut();
  if (error) {
    throw new SupabaseAuthError(
      "تعذر تسجيل الخروج. حاول مجددًا",
      "SIGN_OUT_ERROR",
      error,
    );
  }
  clearSupabaseIdentityHandoffs(client);
}

/**
 * Supabase session state for client components. The hook validates every
 * restored or changed Auth session against the active public profile, so a
 * disabled user cannot keep using a previously persisted browser session.
 */
export function useSupabaseAuth(): UseSupabaseAuthResult {
  const isEnabled = getDataMode() === "supabase";
  const [state, setState] = useState<SupabaseAuthState>({
    isEnabled,
    isLoading: isEnabled,
    session: null,
    user: null,
    error: null,
  });
  const loadSequence = useRef(0);
  const validatedUserId = useRef<string | null>(null);
  const activeProfileValidation = useRef<PendingProfileValidation | null>(null);

  const applySession = useCallback(
    async (
      session: Session | null,
      options: { background?: boolean; attemptId?: string } = {},
    ): Promise<User | null> => {
      const sequence = ++loadSequence.current;
      const attemptId = options.attemptId ?? createAuthRestoreAttemptId();
      emitAuthRestoreDiagnostic({
        attemptId,
        event: "apply-session-start",
        sessionPresent: Boolean(session),
        profileValidation: session ? "pending" : "not-started",
        errorClass: "none",
        errorCategory: "none",
        loadingState: options.background ? "settled" : "loading",
        sequence,
        superseded: false,
      });
      if (!session) {
        const client = getSupabaseBrowserClient();
        if (client) clearSupabaseIdentityHandoffs(client);
        activeProfileValidation.current = null;
        validatedUserId.current = null;
        setState({
          isEnabled,
          isLoading: false,
          session: null,
          user: null,
          error: null,
        });
        emitAuthRestoreDiagnostic({
          attemptId,
          event: "apply-session-empty",
          sessionPresent: false,
          profileValidation: "not-started",
          errorClass: "none",
          errorCategory: "none",
          loadingState: "settled",
          redirectReason: "session-empty",
          sequence,
          superseded: false,
        });
        emitAuthRestoreDiagnostic({
          attemptId,
          event: "auth-state-cleared",
          sessionPresent: false,
          profileValidation: "not-started",
          errorClass: "none",
          errorCategory: "none",
          loadingState: "settled",
          redirectReason: "session-empty",
          sequence,
          superseded: false,
        });
        emitAuthRestoreDiagnostic({
          attemptId,
          event: "auth-loading-settled",
          sessionPresent: false,
          profileValidation: "not-started",
          errorClass: "none",
          errorCategory: "none",
          loadingState: "settled",
          sequence,
          superseded: false,
        });
        return null;
      }

      setState((current) =>
        options.background
          ? {
              ...current,
              session,
              error: null,
            }
          : {
              ...current,
              isLoading: true,
              session,
              error: null,
            },
      );

      try {
        const client = requireSupabaseClient();
        const pendingProfile = takePendingProfileValidation(client, session);
        let validation = activeProfileValidation.current;
        if (!validation || !sessionMatches(session, validation)) {
          validation = {
            userId: session.user.id,
            accessToken: session.access_token,
            promise:
              pendingProfile ?? fetchActiveSupabaseProfile(client, session.user.id, {
                attemptId,
                sequence,
              }),
          };
          activeProfileValidation.current = validation;
        }
        const user = await validation.promise;
        if (activeProfileValidation.current === validation) {
          activeProfileValidation.current = null;
        }
        if (sequence !== loadSequence.current) {
          emitAuthRestoreDiagnostic({
            attemptId,
            event: "apply-session-superseded",
            sessionPresent: true,
            profileValidation: "success",
            errorClass: "none",
            errorCategory: "none",
            loadingState: options.background ? "settled" : "loading",
            sequence,
            superseded: true,
          });
          return user;
        }
        if (!options.background) {
          rememberValidatedSupabaseIdentity(client, session, user);
        }
        validatedUserId.current = user.id;
        setState({
          isEnabled,
          isLoading: false,
          session,
          user,
          error: null,
        });
        emitAuthRestoreDiagnostic({
          attemptId,
          event: "auth-loading-settled",
          sessionPresent: true,
          profileValidation: "success",
          errorClass: "none",
          errorCategory: "none",
          loadingState: "settled",
          sequence,
          superseded: false,
        });
        return user;
      } catch (error) {
        const classification = classifyAuthRestoreError(error);
        if (sequence !== loadSequence.current) {
          emitAuthRestoreDiagnostic({
            attemptId,
            event: "apply-session-superseded",
            sessionPresent: true,
            profileValidation: "error",
            ...classification,
            loadingState: options.background ? "settled" : "loading",
            sequence,
            superseded: true,
          });
          return null;
        }
        const client = getSupabaseBrowserClient();
        if (client) clearSupabaseIdentityHandoffs(client);
        activeProfileValidation.current = null;
        validatedUserId.current = null;
        const message =
          error instanceof Error ? error.message : "تعذر التحقق من جلسة المستخدم";
        setState({
          isEnabled,
          isLoading: false,
          session: null,
          user: null,
          error: message,
        });
        emitAuthRestoreDiagnostic({
          attemptId,
          event: "auth-state-cleared",
          sessionPresent: false,
          profileValidation: "error",
          ...classification,
          loadingState: "settled",
          redirectReason: "profile-validation-error",
          sequence,
          superseded: false,
        });
        emitAuthRestoreDiagnostic({
          attemptId,
          event: "local-signout-triggered",
          sessionPresent: true,
          profileValidation: "error",
          ...classification,
          loadingState: "settled",
          redirectReason: "profile-validation-error",
          sequence,
          superseded: false,
        });
        if (client) await client.auth.signOut({ scope: "local" });
        emitAuthRestoreDiagnostic({
          attemptId,
          event: "auth-loading-settled",
          sessionPresent: false,
          profileValidation: "error",
          ...classification,
          loadingState: "settled",
          redirectReason: "profile-validation-error",
          sequence,
          superseded: false,
        });
        return null;
      }
    },
    [isEnabled],
  );

  useEffect(() => {
    if (!isEnabled) {
      return;
    }

    let client: SupabaseClient;
    try {
      client = requireSupabaseClient();
    } catch (error) {
      queueMicrotask(() => {
        setState({
          isEnabled: true,
          isLoading: false,
          session: null,
          user: null,
          error: error instanceof Error ? error.message : "إعداد Supabase غير مكتمل",
        });
      });
      return;
    }

    let active = true;
    const getSessionAttemptId = createAuthRestoreAttemptId();
    emitAuthRestoreDiagnostic({
      attemptId: getSessionAttemptId,
      event: "get-session-start",
      profileValidation: "not-started",
      errorClass: "none",
      errorCategory: "none",
      loadingState: "loading",
      superseded: false,
    });
    void client.auth.getSession().then(({ data, error }) => {
      if (!active) return;
      if (error) {
        emitAuthRestoreDiagnostic({
          attemptId: getSessionAttemptId,
          event: "get-session-error",
          sessionPresent: false,
          profileValidation: "not-started",
          ...classifyAuthRestoreError(error),
          loadingState: "settled",
          redirectReason: "session-error",
          superseded: false,
        });
        setState({
          isEnabled: true,
          isLoading: false,
          session: null,
          user: null,
          error: "تعذر استعادة جلسة تسجيل الدخول",
        });
        emitAuthRestoreDiagnostic({
          attemptId: getSessionAttemptId,
          event: "auth-loading-settled",
          sessionPresent: false,
          profileValidation: "not-started",
          ...classifyAuthRestoreError(error),
          loadingState: "settled",
          redirectReason: "session-error",
          superseded: false,
        });
        return;
      }
      emitAuthRestoreDiagnostic({
        attemptId: getSessionAttemptId,
        event: data.session ? "get-session-success" : "get-session-empty",
        sessionPresent: Boolean(data.session),
        profileValidation: data.session ? "pending" : "not-started",
        errorClass: "none",
        errorCategory: "none",
        loadingState: data.session ? "loading" : "settled",
        redirectReason: data.session ? "none" : "session-empty",
        superseded: false,
      });
      void applySession(data.session, { attemptId: getSessionAttemptId });
    });

    const { data } = client.auth.onAuthStateChange(
      (event: AuthChangeEvent, session: Session | null) => {
        const eventAttemptId = createAuthRestoreAttemptId();
        const background = shouldRefreshSessionInBackground(
          event,
          session?.user.id ?? null,
          validatedUserId.current,
        );
        emitAuthRestoreDiagnostic({
          attemptId: eventAttemptId,
          event: getAuthRestoreEventName(event),
          sessionPresent: Boolean(session),
          profileValidation: session ? "pending" : "not-started",
          errorClass: "none",
          errorCategory: "none",
          loadingState: background ? "settled" : "loading",
          redirectReason: session ? "none" : "session-empty",
          superseded: false,
        });
        // Supabase advises keeping auth callbacks synchronous. Defer profile
        // queries until the callback has returned to avoid auth-lock deadlocks.
        // Repeated focus/token events keep the current UI mounted so an open
        // form is not destroyed while the profile is revalidated.
        window.setTimeout(() => {
          if (active) void applySession(session, { background, attemptId: eventAttemptId });
        }, 0);
      },
    );

    return () => {
      active = false;
      loadSequence.current += 1;
      activeProfileValidation.current = null;
      data.subscription.unsubscribe();
    };
  }, [applySession, isEnabled]);

  const signInWithPassword = useCallback(
    async (email: string, password: string): Promise<SupabaseAuthResult> => {
      setState((current) => ({ ...current, isLoading: true, error: null }));
      try {
        const result = await signInToSupabase(email, password);
        validatedUserId.current = result.user.id;
        setState({
          isEnabled: true,
          isLoading: false,
          session: result.session,
          user: result.user,
          error: null,
        });
        return result;
      } catch (error) {
        validatedUserId.current = null;
        const message = error instanceof Error ? error.message : "تعذر تسجيل الدخول";
        setState((current) => ({
          ...current,
          isLoading: false,
          session: null,
          user: null,
          error: message,
        }));
        throw error;
      }
    },
    [],
  );

  const signOut = useCallback(async (): Promise<void> => {
    await signOutFromSupabase();
    loadSequence.current += 1;
    activeProfileValidation.current = null;
    validatedUserId.current = null;
    setState({
      isEnabled,
      isLoading: false,
      session: null,
      user: null,
      error: null,
    });
  }, [isEnabled]);

  const refreshProfile = useCallback(async (): Promise<User | null> => {
    if (!state.session) return null;
    return applySession(state.session);
  }, [applySession, state.session]);

  const clearError = useCallback(() => {
    setState((current) => ({ ...current, error: null }));
  }, []);

  return {
    ...state,
    signInWithPassword,
    signOut,
    refreshProfile,
    clearError,
  };
}
