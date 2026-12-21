"use client";

import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { supabaseSessionKey } from "@/lib/auth-session";
import type { MirsadSupabaseClient } from "@/data/supabase/adapter";

export type GoalApprovalDecision = {
  status: "pending" | "allowed" | "denied" | "error";
  retry?: () => void;
};
export const GoalApprovalAccessContext = createContext<GoalApprovalDecision>({ status: "pending" });
export const useGoalApprovalDecision = () => useContext(GoalApprovalAccessContext);
export const useGoalApprovalAccess = () => useGoalApprovalDecision().status === "allowed";

export function useSupabaseGoalApprovalAccess(
  client: MirsadSupabaseClient | null, userId: string | null, sessionKey: string | null,
  scope: string | null, support: boolean,
) {
  const owner = useMemo(() => client && userId && sessionKey && scope
    ? { client, userId, sessionKey, support }
    : null, [client, userId, sessionKey, scope, support]);
  const [decision, setDecision] = useState<{
    owner: typeof owner; status: GoalApprovalDecision["status"];
  } | null>(null);
  const pending = useRef<AbortController | null>(null);
  const active = useRef<typeof owner>(null);

  const refresh = useCallback(async () => {
    if (!owner || active.current !== owner || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setDecision(current => current?.owner === owner && current.status === "allowed"
      ? current : { owner, status: "pending" });
    const matchingSession = async () => {
      const { data, error } = await owner.client.auth.getSession();
      if (error) throw error;
      return data.session?.user.id === owner.userId &&
        supabaseSessionKey(data.session.access_token) === owner.sessionKey ? data.session : null;
    };
    try {
      const session = await matchingSession();
      if (!session) throw new Error("تغيّرت جلسة التحقق");
      let allowed = false;
      if (session && !controller.signal.aborted) {
        const header = `Bearer ${session.access_token}`;
        // With no profile argument the existing RPC evaluates auth.uid().
        const result = await owner.client.rpc("is_goal_approver", {}, { get: true })
          .setHeader("Authorization", header).abortSignal(controller.signal);
        if (result.error || typeof result.data !== "boolean") throw result.error ?? new Error("تعذر التحقق من الصلاحية");
        allowed = result.data;
        if (allowed && owner.support) {
          // The RPC grants support sessions independently of the UI feature switch.
          const settings = await owner.client.from("system_settings").select("goal_approval_enabled")
            .eq("singleton", true).setHeader("Authorization", header).abortSignal(controller.signal).maybeSingle();
          if (settings.error || !settings.data) throw settings.error ?? new Error("تعذر التحقق من إعدادات الاعتماد");
          allowed = settings.data.goal_approval_enabled === true;
        }
      }
      if (!await matchingSession()) throw new Error("تغيّرت جلسة التحقق");
      if (!controller.signal.aborted && active.current === owner) setDecision({ owner, status: allowed ? "allowed" : "denied" });
    } catch {
      if (!controller.signal.aborted && active.current === owner) setDecision({ owner, status: "error" });
    } finally {
      if (pending.current === controller) pending.current = null;
    }
  }, [owner]);

  const clear = useCallback(() => {
    if (active.current !== owner) return;
    pending.current?.abort();
    pending.current = null;
    setDecision(null);
  }, [owner]);

  useLayoutEffect(() => {
    active.current = owner;
    return () => {
      active.current = null;
      pending.current?.abort();
      pending.current = null;
    };
  }, [owner]);

  useEffect(() => {
    if (!owner) return;
    queueMicrotask(() => void refresh());
    const whenVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    window.addEventListener("focus", whenVisible);
    const timer = window.setInterval(whenVisible, 30_000);
    return () => {
      window.removeEventListener("focus", whenVisible);
      window.clearInterval(timer);
    };
  }, [owner, refresh]);

  const status = owner && decision?.owner === owner ? decision.status : "pending";
  return { status, clear, refresh };
}
