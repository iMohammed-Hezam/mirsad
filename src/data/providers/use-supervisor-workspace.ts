"use client";

import type { Session } from "@supabase/supabase-js";
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { User } from "../../types";
import type { SupabaseDataAdapter, SupabaseDataSnapshot } from "../supabase/adapter";
import { acquireSupervisorWorkspace, SupervisorIneligible, WorkspaceReadUnavailable, WorkspaceUnavailable, type SupervisorBinding } from "../supabase/supervisor-workspace";

type Owner = { session: string; scope: string };
type Options = {
  owner: Owner | null;
  landing: boolean;
  session: Session | null;
  adapter: SupabaseDataAdapter | null;
  revision: { current: number };
  matches: (user: User) => boolean;
  recheck: () => Promise<User | null>;
  publish: (snapshot: SupabaseDataSnapshot) => void;
  clear: () => void;
  discardCore: () => void;
  refreshInbox: () => void;
};

export function useSupervisorWorkspace(options: Options) {
  const { owner, landing, session } = options;
  const token = session?.access_token;
  const visit = useMemo(() => owner && landing && token ? { owner, token } : null, [owner, landing, token]);
  const [result, setResult] = useState<{ visit: typeof visit; status: "ready" | "error" | "pending" } | null>(null);
  const [navigationVisit, setNavigationVisit] = useState<typeof visit>(null);
  const retained = useRef<{ owner: Owner; revision: number; binding: SupervisorBinding; base: SupabaseDataSnapshot } | null>(null);
  const current = useRef(options);
  const active = useRef<(() => Promise<SupabaseDataSnapshot>) | null>(null);
  useLayoutEffect(() => { current.current = options; });
  useLayoutEffect(() => {
    if (retained.current?.owner !== owner) retained.current = null;
    if (!visit) return;
    // Another route's Core is older than this verification. Withdrawing it
    // before paint also protects a navigation away while the RPC is pending.
    current.current.discardCore();
    const lifetime = new AbortController();
    let flight: Promise<SupabaseDataSnapshot> | null = null;
    const discard = () => {
      if (lifetime.signal.aborted) return;
      retained.current = null;
      setNavigationVisit(null);
      current.current.discardCore();
      current.current.clear();
    };
    async function read() {
      const { adapter, session: captured, revision } = current.current;
      if (!adapter || !captured) throw new Error("تعذّر التحقق من جلسة المشرف.");
      for (let n = 0; n < 2; n++) {
        const startRevision = revision.current;
        const previous = retained.current?.revision === startRevision ? retained.current : null;
        let snapshot: SupabaseDataSnapshot;
        let binding: SupervisorBinding | null = null;
        try {
          const acquisition = await acquireSupervisorWorkspace(captured, previous?.binding ?? null, lifetime.signal, discard, async () => {
            // An authoritative profile change creates a new visit. Let that
            // visit initialize once instead of fetching a full obsolete scope.
            const profile = await current.current.recheck();
            if (!profile || !current.current.matches(profile)) throw new Error("تغيّر نطاق مساحة القسم.");
          });
          lifetime.signal.throwIfAborted();
          if (!current.current.matches(acquisition.user)) throw new SupervisorIneligible();
          if (revision.current !== startRevision) continue;
          binding = acquisition.binding;
          const start = performance.now();
          snapshot = previous && binding.rows === previous.binding.rows ? previous.base :
            adapter.mapSupervisorWorkspace(binding.rows, acquisition.user, binding.reference.context.date);
          performance.measure("munjaz:supervisor-workspace-install", { start, end: performance.now() });
          performance.clearMeasures("munjaz:supervisor-workspace-install");
        } catch (error) {
          lifetime.signal.throwIfAborted();
          if (error instanceof SupervisorIneligible) {
            discard();
            await current.current.recheck();
            throw error;
          }
          if (!(error instanceof WorkspaceUnavailable)) throw error;
          discard();
          const profile = await current.current.recheck();
          lifetime.signal.throwIfAborted();
          if (!profile || !current.current.matches(profile)) throw new SupervisorIneligible();
          snapshot = await adapter.loadSnapshot({ completeSupervisor: true });
          lifetime.signal.throwIfAborted();
          const fresh = await current.current.recheck();
          if (!fresh || !current.current.matches(fresh) || !snapshot.departments.some(d => d.id === fresh.departmentId)) throw new SupervisorIneligible();
        }
        lifetime.signal.throwIfAborted();
        if (current.current.session?.access_token !== captured.access_token ||
            current.current.owner !== owner || !owner || !current.current.matches(snapshot.currentUser)) throw new SupervisorIneligible();
        if (revision.current !== startRevision) continue;
        retained.current = binding ? { owner, revision: startRevision, binding, base: snapshot } : null;
        current.current.publish(snapshot);
        setNavigationVisit(visit);
        setResult({ visit, status: "ready" });
        return snapshot;
      }
      throw new Error("تغيّرت مساحة القسم أثناء التحقق. أعد المحاولة.");
    }
    function refresh() {
      if (!flight) {
        setResult({ visit, status: "pending" });
        current.current.clear();
        current.current.refreshInbox();
        flight = read().catch(error => {
          if (!lifetime.signal.aborted) {
            // A failed server read cannot publish rows. Its last complete
            // reference can still be checked by the server on an explicit retry.
            if (error instanceof WorkspaceReadUnavailable) {
              setNavigationVisit(visit);
              current.current.discardCore();
              current.current.clear();
            } else {
              discard();
            }
            setResult({ visit, status: "error" });
          }
          throw error;
        }).finally(() => { flight = null; });
      }
      return flight;
    }
    active.current = refresh;
    const initial = window.setTimeout(() => { void refresh().catch(() => undefined); }, 0);
    return () => {
      lifetime.abort();
      window.clearTimeout(initial);
      active.current = null;
      current.current.clear();
    };
  }, [visit, owner]);
  const refresh = useCallback(() => active.current?.() ?? Promise.reject(new Error("انتهت زيارة اللوحة.")), []);
  const canKeepNavigation = !!visit && navigationVisit?.owner === visit.owner && navigationVisit.token === visit.token;
  return { canKeepNavigation, status: visit && result?.visit === visit ? result.status : "pending", refresh };
}
