"use client";

import { useLayoutEffect, useMemo, useRef, useSyncExternalStore, type ReactNode } from "react";
import type { SupportAccessSession, User } from "@/types";
import { ApplicationSeasonsProvider } from "./application-provider";
import { PlatformPolicyContext, type PlatformSeasonsPolicy } from "./platform-policy";
import { changeMockPolicy, mockAccess, parseMockPolicy } from "./policy";
import { SeasonAccessError, type SeasonsDataSource, type SeasonsScope } from "./data-source";

type Props = {
  storageKey: string; user: User | null; loginId: string; support: SupportAccessSession | null;
  source: SeasonsDataSource; users: readonly User[]; currentActor: () => User | null; children: ReactNode;
};

function mockPolicyStorage(key: string) {
  const read = () => {
    try { return window.localStorage.getItem(key); } catch { return null; }
  };
  const subscribe = (notify: () => void) => {
    const changed = (event: StorageEvent) => { if (event.key === key || event.key === null) notify(); };
    window.addEventListener("storage", changed);
    window.addEventListener(key, notify);
    return () => { window.removeEventListener("storage", changed); window.removeEventListener(key, notify); };
  };
  return { read, subscribe, key };
}
const serverSnapshot = () => null;

export function MockApplicationSeasons({ storageKey, user, users, loginId, support, source, currentActor, children }: Props) {
  const storage = useMemo(() => mockPolicyStorage(storageKey + ":seasons-policy:v1"), [storageKey]);
  const raw = useSyncExternalStore(storage.subscribe, storage.read, serverSnapshot);
  const policy = useMemo(() => parseMockPolicy(raw), [raw]);
  const access = mockAccess(policy, user);
  const identity = useRef({ currentActor, loginId });
  useLayoutEffect(() => {
    identity.current = { currentActor, loginId };
  }, [currentActor, loginId]);
  const guarded = useMemo<SeasonsDataSource>(() => {
    function authorize(scope: SeasonsScope, manage: boolean) {
      const actor = identity.current.currentActor();
      const live = mockAccess(parseMockPolicy(storage.read()), actor);
      const departments = [...new Set([...(actor?.departmentIds ?? []), ...(actor?.departmentId ? [actor.departmentId] : [])])].sort();
      if (!actor || actor.id !== scope.accountId || actor.role !== scope.role || identity.current.loginId !== scope.sessionId ||
        JSON.stringify(departments) !== JSON.stringify(scope.departmentIds) || !(manage ? live.manage : live.view)) throw new SeasonAccessError();
    }
    return {
      async readDashboard(scope, signal) { authorize(scope, false); return source.readDashboard(scope, signal); },
      async readManagement(scope, signal) { authorize(scope, true); return source.readManagement(scope, signal); },
      async save(scope, draft, signal) { authorize(scope, true); return source.save(scope, draft, signal); },
    };
  }, [source, storage]);
  const controls: PlatformSeasonsPolicy | null = user?.isActive && user.role === "super_admin" ? {
    ownerKey: JSON.stringify([user.id, loginId]),
    settings: policy,
    labels: new Map(users.map(u => [u.id, u.fullName])),
    async searchUsers(query, signal) {
      signal.throwIfAborted();
      const term = query.trim().toLocaleLowerCase();
      return users.filter(u => u.isActive && u.role !== "super_admin" &&
        [u.fullName, u.username, u.email].some(s => s.toLocaleLowerCase().includes(term)))
        .slice(0, 25).map(({ id, fullName, role }) => ({ id, fullName, role }));
    },
    async change(change, signal) {
      const apply = () => {
        signal.throwIfAborted();
        const actor = currentActor();
        if (actor?.id !== user.id || identity.current.loginId !== loginId) throw new Error("تغيّرت جلسة الدخول.");
        const next = changeMockPolicy(parseMockPolicy(storage.read()), actor, change, users);
        window.localStorage.setItem(storage.key, JSON.stringify(next));
        window.dispatchEvent(new Event(storage.key));
      };
      if (navigator.locks) await navigator.locks.request(storage.key, { signal }, apply);
      else apply();
    },
  } : null;
  return <PlatformPolicyContext.Provider value={controls}>
    <ApplicationSeasonsProvider mode="mock" source={guarded} access={access} user={user} loginId={loginId} support={support}>
      {children}
    </ApplicationSeasonsProvider>
  </PlatformPolicyContext.Provider>;
}
