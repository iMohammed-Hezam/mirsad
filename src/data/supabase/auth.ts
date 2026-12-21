"use client";

import type {
  Session,
  SupabaseClient,
} from "@supabase/supabase-js";
import { useCallback, useEffect, useRef, useState } from "react";
import type { VerificationStatus } from "../providers/types";
import type { SupportAccessSession, User, UserRole } from "@/types";
import {
  getDataMode,
  getSupabaseBrowserClient,
} from "./client";
import { shouldRefreshSessionInBackground, supabaseSessionKey } from "@/lib/auth-session";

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

interface ValidatedIdentityHandoff {
  userId: string;
  accessToken: string;
  user: User;
}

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
  validatedIdentityHandoffs.delete(client);
}

export type SupabaseAuthErrorCode =
  | "NOT_CONFIGURED"
  | "EMAIL_NOT_CONFIRMED"
  | "INVALID_CREDENTIALS"
  | "RATE_LIMITED"
  /** Historical consumer compatibility. A filtered read never proves absence. */
  | "PROFILE_NOT_FOUND"
  | "NO_VISIBLE_ACTIVE_PROFILE"
  | "VERIFICATION_NETWORK"
  | "VERIFICATION_TIMEOUT"
  | "VERIFICATION_ERROR"
  | "SESSION_INVALID"
  | "ACCESS_DENIED"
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

type VerifiedProfile = User & { verifiedSupport?: { id: string; expiresAt: string } };

export interface SupabaseAuthState {
  verification: VerificationStatus;
  isEnabled: boolean;
  isLoading: boolean;
  session: Session | null;
  user: VerifiedProfile | null;
  error: string | null;
}

export interface UseSupabaseAuthResult extends SupabaseAuthState {
  signInWithPassword: (email: string, password: string) => Promise<SupabaseAuthResult>;
  signOut: () => Promise<void>;
  retryVerification: () => Promise<void>;
  reconcileVerifiedProfile: (expected: User, user: VerifiedProfile) => void;
  updateSupportSession: (operation: () => Promise<SupportAccessSession>) => Promise<SupportAccessSession>;
  refreshProfile: (options?: { background?: boolean }) => Promise<User | null>;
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

function getSupabaseAuthErrorCode(error: unknown): string | null {
  if (!error || typeof error !== "object" || !("code" in error)) return null;
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" ? code.toLowerCase() : null;
}

export function mapSupabaseSignInError(error: unknown): SupabaseAuthError {
  const code = getSupabaseAuthErrorCode(error);
  if (error instanceof SupabaseAuthError) return error;
  if (code === "user_banned" || code === "session_expired") return verificationError(error);
  if (code === "email_not_confirmed") {
    return new SupabaseAuthError(
      "يجب تأكيد البريد الإلكتروني قبل تسجيل الدخول.",
      "EMAIL_NOT_CONFIRMED",
      error,
    );
  }
  if (code === "invalid_credentials") {
    return new SupabaseAuthError(
      "البريد الإلكتروني أو كلمة المرور غير صحيحة.",
      "INVALID_CREDENTIALS",
      error,
    );
  }
  if (
    code === "over_request_rate_limit" ||
    code === "over_email_send_rate_limit"
  ) {
    return new SupabaseAuthError(
      "تمت محاولات كثيرة، حاول مرة أخرى بعد قليل.",
      "RATE_LIMITED",
      error,
    );
  }

  // Older Auth SDK/server combinations may omit `code`; keep a safe,
  // localized compatibility fallback without exposing provider details.
  const message = error instanceof Error ? error.message.toLowerCase() : "";
  if (message.includes("email not confirmed")) {
    return new SupabaseAuthError(
      "يجب تأكيد البريد الإلكتروني قبل تسجيل الدخول.",
      "EMAIL_NOT_CONFIRMED",
      error,
    );
  }
  if (message.includes("invalid login credentials")) {
    return new SupabaseAuthError(
      "البريد الإلكتروني أو كلمة المرور غير صحيحة.",
      "INVALID_CREDENTIALS",
      error,
    );
  }
  if (message.includes("rate limit") || message.includes("too many requests")) {
    return new SupabaseAuthError(
      "تمت محاولات كثيرة، حاول مرة أخرى بعد قليل.",
      "RATE_LIMITED",
      error,
    );
  }

  return new SupabaseAuthError(
    "تعذر تسجيل الدخول. تحقق من الاتصال وحاول مجددًا",
    "SESSION_ERROR",
    error,
  );
}

function verificationError(cause: unknown): SupabaseAuthError {
  if (cause instanceof SupabaseAuthError) return cause;
  const code = getSupabaseAuthErrorCode(cause);
  const details = cause as { name?: string; message?: string; status?: number } | null;
  const message = details?.message ?? "";
  if (details?.name === "AuthSessionMissingError" || ["session_not_found", "session_expired", "refresh_token_not_found", "bad_jwt"].includes(code ?? "") ||
      ((code === "pgrst303" || code === "pgrst301") && /jwt.*expired/i.test(message))) {
    return new SupabaseAuthError("انتهت صلاحية الجلسة", "SESSION_INVALID", cause);
  }
  if (code === "user_banned") return new SupabaseAuthError("هذا الحساب معطل", "ACCOUNT_DISABLED", cause);
  if (code === "42501") return new SupabaseAuthError("لا تملك صلاحية الوصول", "ACCESS_DENIED", cause);
  if (code === "57014" || details?.name === "TimeoutError" || details?.status === 408 ||
      /timed? ?out|timeout/i.test(message)) {
    return new SupabaseAuthError("انتهت مهلة التحقق. أعد المحاولة", "VERIFICATION_TIMEOUT", cause);
  }
  if (details?.name === "AuthRetryableFetchError" || /failed to fetch|fetch failed|networkerror|network request failed|load failed/i.test(message)) {
    return new SupabaseAuthError("تعذر الاتصال للتحقق من الحساب. أعد المحاولة", "VERIFICATION_NETWORK", cause);
  }
  return new SupabaseAuthError("تعذر التحقق من الحساب. أعد المحاولة", "VERIFICATION_ERROR", cause);
}

function failureStatus(error: SupabaseAuthError): VerificationStatus {
  switch (error.code) {
    case "SESSION_INVALID": return "unauthenticated";
    case "NO_VISIBLE_ACTIVE_PROFILE":
    case "ACCOUNT_DISABLED":
    case "ACCESS_DENIED": return "denied";
    default: return "error";
  }
}

/**
 * Reads the authenticated user's active public profile through RLS and maps
 * snake_case database fields to the application's central User type.
 */
export async function fetchActiveSupabaseProfile(
  client: SupabaseClient,
  authUserId: string,
): Promise<VerifiedProfile> {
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

  if (error) {
    throw verificationError(error);
  }

  if (data === null) {
    // This successful RLS-filtered read does not establish why no row is visible.
    throw new SupabaseAuthError(
      "لا يظهر ملف حساب نشط لهذه الجلسة. تواصل مع مدير النظام",
      "NO_VISIBLE_ACTIVE_PROFILE",
    );
  }

  if (!data || data.id !== authUserId || typeof data.is_active !== "boolean") throw verificationError(null);

  if (!data.is_active) {
    throw new SupabaseAuthError(
      "هذا الحساب معطل. تواصل مع مدير النظام",
      "ACCOUNT_DISABLED",
    );
  }

  if (membershipsResult.error) {
    throw verificationError(membershipsResult.error);
  }

  if (!Array.isArray(membershipsResult.data)) throw verificationError(null);
  const departmentIds = (
    membershipsResult.data as SupabaseProfileDepartmentRow[]
  ).map((membership) => membership.department_id);
  const user = mapProfile(data, departmentIds);
  if (user.role !== "super_admin") return user;

  const supportResult = await client
    .from("support_access_sessions")
    .select("id,expires_at")
    .eq("super_admin_id", user.id)
    .is("ended_at", null)
    .gt("expires_at", new Date().toISOString())
    .order("started_at", { ascending: false })
    .limit(1)
    .maybeSingle<{ id: string; expires_at: string }>();
  if (supportResult.error) {
    throw verificationError(supportResult.error);
  }
  const support = supportResult.data;
  const active = !!support && Date.parse(support.expires_at) > Date.now();
  return { ...user, supportAccessActive: active,
    verifiedSupport: active ? { id: support.id, expiresAt: support.expires_at } : undefined };
}

async function requestPasswordSession(client: SupabaseClient, email: string, password: string): Promise<Session> {
  const { data, error } = await client.auth.signInWithPassword({ email: email.trim().toLowerCase(), password });
  if (error || !data.session || !data.user) throw mapSupabaseSignInError(error);
  return data.session;
}

export async function signInToSupabase(email: string, password: string): Promise<SupabaseAuthResult> {
  const client = requireSupabaseClient();
  const session = await requestPasswordSession(client, email, password);
  const sameLogin = async () => {
    const current = await client.auth.getSession();
    return !current.error && sameSession(session, current.data.session);
  };
  try {
    const user = await fetchActiveSupabaseProfile(client, session.user.id);
    if (!await sameLogin()) throw new Error("تغيّرت جلسة المستخدم");
    rememberValidatedSupabaseIdentity(client, session, user);
    return { session, user };
  } catch (cause) {
    const error = verificationError(cause);
    if (failureStatus(error) !== "error" && await sameLogin()) await client.auth.signOut({ scope: "local" });
    throw error;
  }
}

export async function signOutFromSupabase(): Promise<void> {
  const client = requireSupabaseClient();
  clearSupabaseIdentityHandoffs(client);
  const { error } = await client.auth.signOut();
  if (error) throw new SupabaseAuthError("تعذر تسجيل الخروج. حاول مجددًا", "SIGN_OUT_ERROR", error);
}

type VerificationVisit = {
  session: Session;
  flight?: Promise<User>;
  terminal?: SupabaseAuthError;
  verified?: VerifiedProfile;
};

type LoginAttempt = { observed?: VerificationVisit; validation?: Promise<User> };

function sameSession(first: Session, second: Session | null): boolean {
  return !!second && first.user.id === second.user.id &&
    supabaseSessionKey(first.access_token) === supabaseSessionKey(second.access_token);
}

export function useSupabaseAuth(): UseSupabaseAuthResult {
  const isEnabled = getDataMode() === "supabase";
  const empty = { session: null, user: null, error: null, isEnabled, isLoading: false } as const;
  const [state, setState] = useState<SupabaseAuthState>({
    ...empty, isLoading: isEnabled, verification: isEnabled ? "pending" : "unauthenticated",
  });
  const clientRef = useRef<SupabaseClient | null>(null);
  const owner = useRef<VerificationVisit | null>(null);
  const generation = useRef(0);
  const loginAttempt = useRef<LoginAttempt | null>(null);
  const passwordRequest = useRef<{ attempt: LoginAttempt; result: Promise<Session> } | null>(null);
  const logoutFlight = useRef<Promise<void> | null>(null);
  const restoreFlight = useRef<Promise<void> | null>(null);
  const invalidate = useCallback(() => {
    generation.current++;
    owner.current = null;
    restoreFlight.current = null;
  }, []);
  const terminate = useCallback((operation: () => Promise<void>) => {
    if (!logoutFlight.current) {
      logoutFlight.current = operation().finally(() => { logoutFlight.current = null; });
    }
    return logoutFlight.current;
  }, []);

  const reset = useCallback((verification: VerificationStatus, error: string | null = null) => {
    invalidate();
    const client = clientRef.current;
    if (client) clearSupabaseIdentityHandoffs(client);
    setState({ isEnabled, session: null, user: null, verification, error, isLoading: verification === "pending" });
  }, [isEnabled, invalidate]);

  const bind = useCallback((session: Session) => {
    let visit = owner.current;
    if (!visit || !sameSession(session, visit.session)) {
      reset("pending");
      visit = { session };
      owner.current = visit;
    } else {
      visit.session = session;
    }
    return visit;
  }, [reset]);

  const verify = useCallback((visit: VerificationVisit, background = false): Promise<User> => {
    if (owner.current !== visit) return Promise.reject(new Error("تغيّرت جلسة المستخدم"));
    if (visit.flight) return visit.flight;
    if (visit.terminal) return Promise.reject(visit.terminal);
    const client = requireSupabaseClient();
    const session = visit.session;
    setState(current => ({
      ...current, session, verification: background && current.verification === "allowed" ? "allowed" : "pending",
      isLoading: !background, error: null,
      user: background ? current.user : null,
    }));
    const flight = (async () => {
      try {
        const user = await fetchActiveSupabaseProfile(client, session.user.id);
        if (owner.current !== visit) throw new Error("تغيّرت جلسة المستخدم");
        visit.verified = user;
        if (!background) rememberValidatedSupabaseIdentity(client, visit.session, user);
        setState({ isEnabled, session: visit.session, user, verification: "allowed", isLoading: false, error: null });
        return user;
      } catch (cause) {
        const error = verificationError(cause);
        if (owner.current !== visit) throw error;
        visit.verified = undefined;
        const verification = failureStatus(error);
        clearSupabaseIdentityHandoffs(client);
        setState({ isEnabled, session: verification === "error" ? visit.session : null, user: null,
          verification, isLoading: false, error: error.message });
        if (verification !== "error") {
          visit.terminal = error;
          const { data, error: sessionError } = await client.auth.getSession();
          if (!sessionError && owner.current === visit && sameSession(session, data.session)) {
            await terminate(async () => { await client.auth.signOut({ scope: "local" }); });
          }
        }
        throw error;
      } finally {
        visit.flight = undefined;
      }
    })();
    visit.flight = flight;
    return flight;
  }, [isEnabled, terminate]);

  const readSession = useCallback(async () => {
    const version = generation.current;
    try {
      const { data, error } = await requireSupabaseClient().auth.getSession();
      if (version !== generation.current) return;
      if (error) throw error;
      if (!data.session) { reset("unauthenticated"); return; }
      await verify(bind(data.session)).catch(() => undefined);
    } catch (cause) {
      if (version === generation.current) {
        const error = verificationError(cause);
        reset(failureStatus(error), error.message);
      }
    }
  }, [bind, reset, verify]);

  const restore = useCallback(() => {
    if (restoreFlight.current) return restoreFlight.current;
    const read = readSession().finally(() => {
      if (restoreFlight.current === read) restoreFlight.current = null;
    });
    restoreFlight.current = read;
    return read;
  }, [readSession]);

  useEffect(() => {
    if (!isEnabled) return;
    let active = true;
    const version = generation.current;
    queueMicrotask(() => {
      if (active && generation.current === version) void restore();
    });
    let client: SupabaseClient;
    try { client = requireSupabaseClient(); } catch {
      return () => { active = false; invalidate(); };
    }
    clientRef.current = client;
    // getSession reports restoration failures; INITIAL_SESSION alone may carry
    // null in that case. A subsequent auth event invalidates the initial read.
    const { data } = client.auth.onAuthStateChange((event, session) => {
      if (!active || event === "INITIAL_SESSION") return;
      generation.current++;
      if (!session) {
        if (event === "SIGNED_OUT") loginAttempt.current = null;
        const denied = owner.current?.terminal;
        reset(denied ? failureStatus(denied) : "unauthenticated", denied?.message);
        return;
      }
      if (logoutFlight.current) return;
      if (event === "SIGNED_IN" && passwordRequest.current &&
          passwordRequest.current.attempt !== loginAttempt.current) return;
      if (event === "USER_UPDATED" || event === "MFA_CHALLENGE_VERIFIED" || event === "PASSWORD_RECOVERY") {
        reset("pending");
      }
      const background = !!owner.current && sameSession(session, owner.current.session) &&
        shouldRefreshSessionInBackground(event, session.user.id, owner.current.verified?.id ?? null);
      const visit = bind(session);
      const attempt = loginAttempt.current;
      if (attempt && event === "SIGNED_IN" && (!attempt.observed || attempt.observed === visit)) {
        attempt.observed = visit;
        attempt.validation ??= Promise.resolve().then(() => verify(visit));
        void attempt.validation.catch(() => undefined);
        return;
      }
      if (attempt?.observed && attempt.observed !== visit) loginAttempt.current = null;
      // Start SDK reads after the auth callback releases the SDK lock.
      queueMicrotask(() => {
        if (active && owner.current === visit) void verify(visit, background).catch(() => undefined);
      });
    });
    return () => {
      active = false;
      invalidate();
      loginAttempt.current = null;
      data.subscription.unsubscribe();
    };
  }, [bind, invalidate, isEnabled, reset, restore, verify]);

  const signInWithPassword = useCallback(async (email: string, password: string) => {
    const attempt: LoginAttempt = {};
    const previous = passwordRequest.current;
    loginAttempt.current = attempt;
    reset("pending");
    try {
      if (logoutFlight.current) await logoutFlight.current;
      if (previous) await previous.result.catch(() => undefined);
      if (attempt !== loginAttempt.current) throw new Error("تغيّرت جلسة المستخدم");

      // Keep SDK session writes ordered, independently of slow profile reads.
      const result = Promise.resolve().then(() => requestPasswordSession(requireSupabaseClient(), email, password));
      passwordRequest.current = { attempt, result };
      const session = await result;
      if (passwordRequest.current?.attempt === attempt) passwordRequest.current = null;
      if (attempt !== loginAttempt.current || (attempt.observed && !sameSession(session, attempt.observed.session))) {
        if (attempt.observed?.terminal) throw attempt.observed.terminal;
        throw new Error("تغيّرت جلسة المستخدم");
      }
      const visit = bind(session);
      attempt.observed = visit;
      attempt.validation ??= verify(visit);
      const user = await attempt.validation;
      if (owner.current !== visit || attempt !== loginAttempt.current) throw new Error("تغيّرت جلسة المستخدم");
      return { session, user };
    } catch (error) {
      if (attempt === loginAttempt.current && !owner.current) reset("unauthenticated", mapSupabaseSignInError(error).message);
      throw error;
    } finally {
      if (loginAttempt.current === attempt) loginAttempt.current = null;
      if (passwordRequest.current?.attempt === attempt) passwordRequest.current = null;
    }
  }, [bind, reset, verify]);

  const signOut = useCallback(async () => {
    loginAttempt.current = null;
    reset("unauthenticated");
    await terminate(async () => {
      // The SDK can still write its session after the password call resolves.
      // Drain only that call. Verification is already invalidated.
      if (passwordRequest.current) await passwordRequest.current.result.catch(() => undefined);
      await signOutFromSupabase();
    });
  }, [reset, terminate]);

  const refreshProfile = useCallback(async (options?: { background?: boolean }) => {
    const visit = owner.current;
    return visit ? verify(visit, options?.background) : null;
  }, [verify]);
  const retryVerification = useCallback(async () => {
    if (owner.current) await verify(owner.current).catch(() => undefined);
    else {
      setState(current => ({ ...current, verification: "pending", isLoading: true, error: null }));
      await restore();
    }
  }, [restore, verify]);
  // Legacy already verifies the active profile. Accept a changed scope only
  // when the exact profile that started its read still owns the session.
  const publishVerifiedProfile = useCallback((expected: User, user: VerifiedProfile) => {
    const visit = owner.current;
    if (!visit || visit.verified !== expected || user.id !== visit.session.user.id) return;
    owner.current = { session: visit.session, verified: user };
    if (clientRef.current) clearSupabaseIdentityHandoffs(clientRef.current);
    setState({ isEnabled, isLoading: false, verification: "allowed", user, session: visit.session, error: null });
  }, [isEnabled]);

  // A confirmed support operation already returns its authorized session row.
  // Invalidate older profile reads without issuing a second verification request.
  const reconcileVerifiedProfile = useCallback((expected: User, user: VerifiedProfile) => {
    if (!owner.current?.flight) publishVerifiedProfile(expected, user);
  }, [publishVerifiedProfile]);

  const updateSupportSession = useCallback(async (operation: () => Promise<SupportAccessSession>) => {
    const visit = owner.current;
    const support = await operation();
    const profile = visit?.verified;
    if (!visit || owner.current !== visit || profile?.role !== "super_admin" ||
        support.superAdminId !== profile.id) return support;
    const active = !support.endedAt && Date.parse(support.expiresAt) > Date.now();
    const user = { ...profile, supportAccessActive: active,
      verifiedSupport: active ? { id: support.id, expiresAt: support.expiresAt } : undefined };
    publishVerifiedProfile(profile, user);
    return support;
  }, [publishVerifiedProfile]);

  useEffect(() => {
    const support = state.user?.verifiedSupport;
    if (!support) return;
    const timer = window.setTimeout(() => {
      const user = owner.current?.verified;
      if (user?.verifiedSupport === support) {
        publishVerifiedProfile(user, { ...user, supportAccessActive: false, verifiedSupport: undefined });
      }
    }, Math.max(0, Date.parse(support.expiresAt) - Date.now()));
    return () => window.clearTimeout(timer);
  }, [publishVerifiedProfile, state.user?.verifiedSupport]);

  const clearError = useCallback(() => setState(current => ({ ...current, error: null })), []);
  return { ...state, signInWithPassword, signOut, reconcileVerifiedProfile, updateSupportSession, refreshProfile, retryVerification, clearError };
}
