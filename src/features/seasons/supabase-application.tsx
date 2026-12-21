"use client";

import { useCallback, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { SupportAccessSession, User } from "@/types";
import { supabaseLoginId } from "@/lib/supabase-login-id";
import { ApplicationSeasonsProvider } from "./application-provider";
import { PlatformPolicyContext, type PlatformSeasonsPolicy } from "./platform-policy";
import { createSeasonsPolicyTransport } from "./supabase-policy";
import { applyPolicyChange, type SeasonsAccess } from "./policy";

type Props = {
  user: User | null; loginId: string | null; client: SupabaseClient | null; settingsPage: boolean;
  support: Pick<SupportAccessSession, "id" | "superAdminId" | "endedAt" | "expiresAt"> | null;
  children: ReactNode;
};
type Owner = { key: string; client: SupabaseClient | null };
type PolicySession = {
  controller: AbortController;
  transport: ReturnType<typeof createSeasonsPolicyTransport>;
  changed: () => void;
};
type State = { owner: Owner; access: SeasonsAccess; session: PolicySession | null };
const denied = { view: false, manage: false };

export function SupabaseApplicationSeasons({ user, loginId, client, support, settingsPage, children }: Props) {
  const accountId = user?.isActive ? user.id : null;
  const platform = user?.role === "super_admin" && settingsPage;
  const key = JSON.stringify([loginId, accountId, user?.role, user?.departmentId,
    [...new Set(user?.departmentIds)].sort(), user?.supportAccessActive, support?.id, support?.superAdminId, support?.endedAt, support?.expiresAt]);
  const owner = useMemo(() => ({ key, client }), [key, client]);
  const reload = useRef<(() => void) | null>(null);
  const recheck = useCallback(() => reload.current?.(), []);
  const [state, setState] = useState<State | null>(null);

  const supportExpiry = user?.supportAccessActive && support?.superAdminId === accountId && support?.endedAt === null
    ? Date.parse(support.expiresAt) : null;

  useLayoutEffect(() => {
    if (!client || !accountId || !loginId) return;
    const lifetime = new AbortController();
    let token = "";
    let check: AbortController | null = null;
    let timer: number | undefined;
    const channel = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel("munjaz-seasons-policy");

    let recheckedDenial = false;
    function clearAccess(access: SeasonsAccess | null = null) {
      if (lifetime.signal.aborted) return;
      check?.abort();
      session.controller.abort();
      setState(access ? { owner, access, session: null } : null);
    }
    function invalidate() {
      clearAccess();
      recheckedDenial = false;
      schedule();
    }
    function onDenied() {
      clearAccess(denied);
      // A resource can remain forbidden even after a successful capability check.
      // Leave it closed after a repeated denial until the next independent revalidation.
      if (!recheckedDenial) {
        recheckedDenial = true;
        schedule();
      }
    }
    function endSession() {
      token = "";
      check?.abort();
      session.controller.abort();
      setState({ owner, access: denied, session: null });
      lifetime.abort();
    }
    const createSession = (): PolicySession => {
      const controller = new AbortController();
      return {
        controller,
        transport: createSeasonsPolicyTransport(client, () => token, controller.signal),
        changed() {
          if (controller.signal.aborted) return;
          channel?.postMessage("changed");
          invalidate();
        },
      };
    };
    let session = createSession();
    function schedule() {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => { void refresh(); }, 0);
    }
    async function refresh() {
      if (!token || lifetime.signal.aborted || (check && !check.signal.aborted)) return;
      const pending = new AbortController();
      check = pending;
      try {
        if (supportExpiry !== null && !(supportExpiry > Date.now())) { endSession(); return; }
        if (session.controller.signal.aborted) session = createSession();
        const access = await session.transport.access(pending.signal);
        if (!pending.signal.aborted) setState({ owner, access, session });
      } catch {
        if (!pending.signal.aborted) {
          session.controller.abort();
          setState({ owner, access: denied, session: null });
        }
      } finally {
        if (check === pending) check = null;
      }
    }
    function visible() {
      if (document.visibilityState === "visible") {
        recheckedDenial = false;
        schedule();
      }
    }
    const subscription = client.auth.onAuthStateChange((_event, session) => {
      if (lifetime.signal.aborted) return;
      if (!session || session.user.id !== accountId || supabaseLoginId(session) !== loginId) {
        endSession();
        return;
      }
      const initial = !token;
      token = session.access_token;
      if (initial) schedule();
    }).data.subscription;
    const expiryTimer = supportExpiry === null ? undefined : window.setTimeout(endSession, Math.max(0, supportExpiry - Date.now()));
    reload.current = onDenied;
    if (channel) channel.onmessage = invalidate;
    window.addEventListener("focus", visible);
    document.addEventListener("visibilitychange", visible);
    const interval = window.setInterval(visible, 30000);
    return () => {
      reload.current = null;
      lifetime.abort(); session.controller.abort(); check?.abort(); subscription.unsubscribe(); channel?.close();
      window.clearTimeout(expiryTimer); window.clearTimeout(timer); window.clearInterval(interval);
      window.removeEventListener("focus", visible);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [owner, accountId, loginId, client, supportExpiry]);

  const current = state?.owner === owner ? state : null;
  const session = current?.session;
  // An administrative visit owns only its settings and labels, never the dashboard access decision.
  const visit = useMemo(() => platform && session ? { session, owner } : null, [platform, session, owner]);
  const [loaded, setLoaded] = useState<{ visit: NonNullable<typeof visit>; controls: PlatformSeasonsPolicy } | null>(null);
  useLayoutEffect(() => {
    if (!visit || !current) return;
    const pending = new AbortController();
    const { transport, changed } = visit.session;
    const read = async () => {
      try {
        const settings = await transport.read(pending.signal);
        if (!settings.enabled && current.access.view) { recheck(); return; }
        const labels = await transport.labels(settings.grants, pending.signal);
        if (pending.signal.aborted) return;
        const controls: PlatformSeasonsPolicy = {
          ownerKey: owner.key, settings, labels, searchUsers: transport.searchUsers,
          async change(change, signal) {
            const latest = await transport.read(signal);
            await transport.save(applyPolicyChange(latest, change), signal);
            changed();
          },
        };
        setLoaded({ visit, controls });
      } catch {
        if (!pending.signal.aborted) setLoaded(null);
      }
    };
    void read();
    return () => pending.abort();
  }, [current, visit, owner.key, recheck]);

  return <PlatformPolicyContext.Provider value={visit && loaded?.visit === visit ? loaded.controls : null}>
    <ApplicationSeasonsProvider mode="supabase" client={client} user={user} loginId={loginId} support={support} onPermissionDenied={recheck}
      access={current?.access ?? null}>{children}</ApplicationSeasonsProvider>
  </PlatformPolicyContext.Provider>;
}
