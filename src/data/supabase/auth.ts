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

const PROFILE_COLUMNS =
  "id, full_name, email, username, role, department_id, job_title, avatar_url, task_timer_enabled, is_active, last_login_at, created_at, updated_at";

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

function mapProfile(row: SupabaseProfileRow): User {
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

  return {
    id: row.id,
    fullName: row.full_name,
    email: row.email,
    username: row.username,
    role: row.role,
    departmentId: row.department_id,
    departmentIds: row.department_id ? [row.department_id] : [],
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
): Promise<User> {
  const { data, error } = await client
    .from("profiles")
    .select(PROFILE_COLUMNS)
    .eq("id", authUserId)
    .maybeSingle<SupabaseProfileRow>();

  if (error) {
    throw new SupabaseAuthError(
      "تعذر تحميل بيانات الحساب",
      "PROFILE_NOT_FOUND",
      error,
    );
  }

  if (!data) {
    // Inactive profiles are intentionally invisible through the profile RLS
    // policy, so this also covers accounts disabled by an administrator.
    throw new SupabaseAuthError(
      "الحساب غير مفعل أو لا يملك ملفًا صالحًا. تواصل مع مدير النظام",
      "ACCOUNT_DISABLED",
    );
  }

  if (!data.is_active) {
    throw new SupabaseAuthError(
      "هذا الحساب معطل. تواصل مع مدير النظام",
      "ACCOUNT_DISABLED",
    );
  }

  return mapProfile(data);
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

  try {
    const user = await fetchActiveSupabaseProfile(client, data.user.id);
    return { session: data.session, user };
  } catch (error) {
    // Do not leave a valid Auth session on the device when its application
    // profile is disabled, missing, or malformed.
    await client.auth.signOut({ scope: "local" });
    throw error;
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

  const applySession = useCallback(
    async (
      session: Session | null,
      options: { background?: boolean } = {},
    ): Promise<User | null> => {
      const sequence = ++loadSequence.current;
      if (!session) {
        validatedUserId.current = null;
        setState({
          isEnabled,
          isLoading: false,
          session: null,
          user: null,
          error: null,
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
        const user = await fetchActiveSupabaseProfile(client, session.user.id);
        if (sequence !== loadSequence.current) return user;
        validatedUserId.current = user.id;
        setState({
          isEnabled,
          isLoading: false,
          session,
          user,
          error: null,
        });
        return user;
      } catch (error) {
        if (sequence !== loadSequence.current) return null;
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
        const client = getSupabaseBrowserClient();
        if (client) await client.auth.signOut({ scope: "local" });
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
    void client.auth.getSession().then(({ data, error }) => {
      if (!active) return;
      if (error) {
        setState({
          isEnabled: true,
          isLoading: false,
          session: null,
          user: null,
          error: "تعذر استعادة جلسة تسجيل الدخول",
        });
        return;
      }
      void applySession(data.session);
    });

    const { data } = client.auth.onAuthStateChange(
      (event: AuthChangeEvent, session: Session | null) => {
        const background = shouldRefreshSessionInBackground(
          event,
          session?.user.id ?? null,
          validatedUserId.current,
        );
        // Supabase advises keeping auth callbacks synchronous. Defer profile
        // queries until the callback has returned to avoid auth-lock deadlocks.
        // Repeated focus/token events keep the current UI mounted so an open
        // form is not destroyed while the profile is revalidated.
        window.setTimeout(() => {
          if (active) void applySession(session, { background });
        }, 0);
      },
    );

    return () => {
      active = false;
      loadSequence.current += 1;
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
