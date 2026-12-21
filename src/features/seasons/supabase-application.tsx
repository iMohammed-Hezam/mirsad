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
type State = { owner: { key: string; client: SupabaseClient | null }; access: SeasonsAccess | null; controls: PlatformSeasonsPolicy | null };
const denied = { view: false, manage: false };

export function SupabaseApplicationSeasons({ user, loginId, client, support, settingsPage, children }: Props) {
  const accountId = user?.isActive ? user.id : null;
  const platform = user?.role === "super_admin" && settingsPage;
  const key = JSON.stringify([loginId, accountId, user?.role, user?.departmentId,
    [...new Set(user?.departmentIds)].sort(), support?.id, support?.expiresAt, platform]);
  const owner = useMemo(() => ({ key, client }), [key, client]);
  const reload = useRef<(() => void) | null>(null);
  const recheck = useCallback(() => reload.current?.(), []);
  const [state, setState] = useState<State | null>(null);

  useLayoutEffect(() => {
    if (!client || !accountId || !loginId) return;
    const lifetime = new AbortController();
    const transport = createSeasonsPolicyTransport(client, () => token, lifetime.signal);
    let token = "";
    let check: AbortController | null = null;
    let timer: number | undefined;
    const channel = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel("munjaz-seasons-policy");
    function publish(access: SeasonsAccess | null, controls: PlatformSeasonsPolicy | null = null) {
      if (!lifetime.signal.aborted && client) setState({ owner, access, controls });
    }
    function invalidate() {
      check?.abort();
      publish(null);
      schedule();
    }
    function schedule() {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => { void refresh(); }, 0);
    }
    async function refresh() {
      if (!token || lifetime.signal.aborted || (check && !check.signal.aborted)) return;
      const pending = new AbortController();
      check = pending;
      try {
        const access = await transport.access(pending.signal);
        let controls: PlatformSeasonsPolicy | null = null;
        if (platform) {
          const settings = await transport.read(pending.signal);
          const labels = await transport.labels(settings.grants, pending.signal);
          controls = { ownerKey: owner.key, settings, labels, searchUsers: transport.searchUsers,
            async change(change, signal) {
              const current = await transport.read(signal);
              await transport.save(applyPolicyChange(current, change), signal);
              // Other tabs only receive a hint. Each rechecks its own authenticated permissions.
              channel?.postMessage("changed");
              invalidate();
            },
          };
        }
        if (!pending.signal.aborted) publish(access, controls);
      } catch {
        if (!pending.signal.aborted) publish(denied);
      } finally {
        if (check === pending) check = null;
      }
    }
    function visible() { if (document.visibilityState === "visible") schedule(); }
    const subscription = client.auth.onAuthStateChange((_event, session) => {
      if (lifetime.signal.aborted) return;
      if (!session || session.user.id !== accountId || supabaseLoginId(session) !== loginId) {
        token = "";
        check?.abort();
        publish(denied);
        lifetime.abort();
        return;
      }
      const initial = !token;
      token = session.access_token;
      if (initial) schedule();
    }).data.subscription;
    reload.current = schedule;
    if (channel) channel.onmessage = invalidate;
    window.addEventListener("focus", visible);
    document.addEventListener("visibilitychange", visible);
    const interval = window.setInterval(visible, 30000);
    return () => {
      reload.current = null;
      lifetime.abort(); check?.abort(); subscription.unsubscribe(); channel?.close();
      window.clearTimeout(timer); window.clearInterval(interval);
      window.removeEventListener("focus", visible);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [owner, platform, accountId, loginId, client]);

  const current = state?.owner === owner ? state : null;
  return <PlatformPolicyContext.Provider value={current?.controls ?? null}>
    <ApplicationSeasonsProvider mode="supabase" client={client} user={user} loginId={loginId} support={support} onPermissionDenied={recheck}
      access={current?.access ?? null}>{children}</ApplicationSeasonsProvider>
  </PlatformPolicyContext.Provider>;
}
