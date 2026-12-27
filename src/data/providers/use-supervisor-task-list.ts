"use client";

import type { Session } from "@supabase/supabase-js";
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { supabaseSessionKey } from "../../lib/auth-session";
import type { TaskActivityEvent, User } from "../../types";
import type { MirsadSupabaseClient } from "../supabase/adapter";
import { readSupervisorTaskListDirectory, taskListDirectoryAccessMatches } from "../supabase/supervisor-task-list-directory";

type Directory = Awaited<ReturnType<typeof readSupervisorTaskListDirectory>>;

export function useSupervisorTaskList(
  client: MirsadSupabaseClient | null, key: string | null, user: User | null,
  session: Session | null, verify: () => Promise<User | null>,
) {
  const [attempt, setAttempt] = useState(0);
  const visit = useMemo(() => key ? { key, attempt } : null, [key, attempt]);
  const live = useRef<typeof visit>(null);
  const lifetime = useRef<AbortController | null>(null);
  const activeDirectory = useRef<{ visit: typeof visit; data: Directory } | null>(null);
  const inputs = useRef({ user, session, verify });
  useLayoutEffect(() => { inputs.current = { user, session, verify }; });
  const [result, setResult] = useState<{ visit: typeof visit; directory?: Directory; error?: string }>();
  const [recent, setRecent] = useState<{ visit: typeof visit; events: TaskActivityEvent[] }>();
  const check = useCallback(async (pageIds?: readonly string[], fresh?: Directory) => {
    const signal = lifetime.current?.signal;
    if (!signal || signal.aborted || !visit || live.current !== visit) throw new Error("تغيّر نطاق قائمة المهام.");
    const owner = inputs.current.user;
    const login = inputs.current.session;
    if (!client || !login || !owner) throw new Error("تغيّرت جلسة قائمة المهام.");
    // A task may cease to be RLS-visible without a change to the profile.
    const visible = pageIds?.length ? client.from("tasks").select("id").in("id", [...pageIds])
      .setHeader("Authorization", `Bearer ${login.access_token}`).abortSignal(signal) : null;
    const directory = fresh ?? (activeDirectory.current?.visit === visit ? activeDirectory.current.data : null);
    const [verified, rows, matches] = await Promise.all([
      inputs.current.verify(), visible,
      directory ? taskListDirectoryAccessMatches(client, login, directory.settings, signal) : true,
    ]);
    if (!matches && live.current === visit && !signal.aborted) {
      const error = "تغيّرت صلاحيات دليل قائمة المهام. أعد المحاولة.";
      activeDirectory.current = null;
      setResult({ visit, error });
      throw new Error(error);
    }
    signal.throwIfAborted();
    const current = await client.auth.getSession();
    const readable = new Set(rows?.data?.map(row => row.id));
    if (current.error || current.data.session?.user.id !== owner.id ||
        supabaseSessionKey(current.data.session.access_token) !== supabaseSessionKey(login.access_token) ||
        (rows && (rows.error || !rows.data || pageIds?.some(id => !readable.has(id))))) {
      throw new Error("تغيّرت صلاحية الوصول إلى قائمة المهام. أعد المحاولة.");
    }
    if (live.current !== visit || !verified?.isActive || verified.id !== owner.id ||
      verified.role !== "department_supervisor" || verified.supportAccessActive || ("verifiedSupport" in verified && verified.verifiedSupport) || verified.departmentId !== owner.departmentId ||
      JSON.stringify([...verified.departmentIds].sort()) !== JSON.stringify([...owner.departmentIds].sort())) {
      throw new Error("تغيّر نطاق قائمة المهام.");
    }
  }, [client, visit]);
  useLayoutEffect(() => {
    live.current = visit;
    const { user: actor, session: login } = inputs.current;
    if (!client || !visit || !actor || !login) return;
    const controller = new AbortController();
    lifetime.current = controller;
    void readSupervisorTaskListDirectory(client, actor, login, controller.signal)
      .then(async directory => {
        await check(undefined, directory);
        if (!controller.signal.aborted) {
          activeDirectory.current = { visit, data: directory };
          setResult({ visit, directory });
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setResult({ visit, error: "تعذّر تحميل مراجع قائمة المهام." });
      });
    return () => { live.current = null; activeDirectory.current = null; controller.abort(); };
  }, [client, visit, check]);
  const addEvents = (events: TaskActivityEvent[], replace: (event: TaskActivityEvent) => boolean) => {
    if (!visit || live.current !== visit) return;
    setRecent(current => live.current === visit ? { visit, events: [
      ...(current?.visit === visit ? current.events.filter(e => !replace(e)) : []), ...events,
    ] } : current);
  };
  const retry = useCallback(() => setAttempt(a => a + 1), []);
  return {
    key: visit ? `${visit.key}:${visit.attempt}` : null,
    directory: result?.visit === visit ? result?.directory : undefined,
    error: result?.visit === visit ? result?.error : undefined,
    check, retry, addEvents,
    events: recent?.visit === visit ? recent?.events : undefined,
  };
}
