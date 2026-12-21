"use client";

import { createContext, useContext, useLayoutEffect, useMemo, useState, type ReactNode } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { SupportAccessSession, User } from "@/types";
import { supabaseLoginId } from "@/lib/supabase-login-id";
import type { SeasonsAccess } from "./policy";
import { applicationScope } from "./application-session";
import { canReadSeasons, type SeasonsDataSource, type SeasonsScope } from "./data-source";
import { createSupabaseSeasonsSource, type SeasonsUserSession } from "./supabase-source";

type Runtime = { source: SeasonsDataSource; scope: SeasonsScope };
const ManageDecision = createContext<boolean | null>(null);
export const useSeasonsManagementDecision = () => useContext(ManageDecision);
const Context = createContext<Runtime | null>(null);
export const useApplicationSeasons = () => useContext(Context);

type Props = {
  access: SeasonsAccess | null;
  onPermissionDenied?: () => void;
  user: User | null;
  loginId: string | null;
  support: Pick<SupportAccessSession, "id" | "superAdminId" | "endedAt" | "expiresAt"> | null;
  children: ReactNode;
} & ({ mode: "mock"; source: SeasonsDataSource }
  | { mode: "supabase"; client: SupabaseClient | null });

export function ApplicationSeasonsProvider(props: Props) {
  const onPermissionDenied = props.onPermissionDenied;
  const client = props.mode === "supabase" ? props.client : null;
  const mock = props.mode === "mock" ? props.source : null;
  // Fresh profile objects with identical authorization must keep drafts and reads alive.
  const encoded = JSON.stringify(props.access && applicationScope(props.user, props.loginId, props.support, props.access));
  const scope = useMemo<SeasonsScope | null>(() => JSON.parse(encoded), [encoded]);
  const [binding, setBinding] = useState<Runtime | null>(null);

  useLayoutEffect(() => {
    if (!scope) return;
    const controller = new AbortController();
    const expire = () => { controller.abort(); setBinding(null); };
    const expiry = scope.supportSession?.expiresAt;
    const timer = expiry && expiry > Date.now() ? window.setTimeout(expire, Math.max(0, expiry - Date.now())) : undefined;
    let unsubscribe: (() => void) | undefined;
    if (mock) {
      queueMicrotask(() => { if (!controller.signal.aborted) setBinding({ scope, source: mock }); });
    } else if (client) {
      let live: SeasonsUserSession | null = null;
      const source = createSupabaseSeasonsSource(client, () => live, onPermissionDenied);
      const runtime = { scope, source };
      const { data } = client.auth.onAuthStateChange((_event, session) => {
        if (controller.signal.aborted) return;
        if (!session || session.user.id !== scope.accountId || supabaseLoginId(session) !== scope.sessionId || !canReadSeasons(scope)) {
          live = null;
          expire();
          return;
        }
        live = { scope, accessToken: session.access_token, lifetime: controller.signal };
        setBinding(runtime);
      });
      unsubscribe = () => data.subscription.unsubscribe();
    }
    return () => {
      controller.abort();
      clearTimeout(timer);
      unsubscribe?.();
    };
  }, [scope, client, mock, onPermissionDenied]);

  return <ManageDecision.Provider value={!props.access || !props.user || !props.loginId ? null : Boolean(scope && props.access.manage)}>
    <Context.Provider value={scope && binding?.scope === scope ? binding : null}>{props.children}</Context.Provider>
  </ManageDecision.Provider>;
}
