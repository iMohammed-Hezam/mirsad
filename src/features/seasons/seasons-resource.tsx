"use client";

import { useEffect, useLayoutEffect, useState, type ReactNode } from "react";
import { Button, Card } from "@/components/ui";
import { canManageSeasons, canReadSeasons, scopeKey, SeasonAccessError, type SeasonsRead, type SeasonsScope } from "./data-source";

type Props<T> = {
  scope: SeasonsScope | null;
  management?: boolean;
  hideLoading?: boolean;
  read: SeasonsRead<T>;
  children: (data: T, reload: () => void) => ReactNode;
};

export function SeasonsResource<T>(props: Props<T>) {
  const { scope } = props;
  if (!scope || !(props.management ? canManageSeasons(scope) : canReadSeasons(scope))) return null;
  // Remount before rendering any rows, filters, dialog or draft from a previous scope.
  return <ScopedResource {...props} key={scopeKey(scope)} scope={scope} />;
}

function ScopedResource<T>({ read, scope, children, hideLoading }: Props<T> & { scope: SeasonsScope }) {
  const [owner] = useState(() => structuredClone(scope));
  const [expired, setExpired] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (owner.role !== "super_admin" || !owner.supportSession) return;
    const until = owner.supportSession.expiresAt;
    let timer: ReturnType<typeof setTimeout>;
    function schedule() {
      const remaining = until - Date.now();
      if (remaining <= 0) setExpired(true);
      else timer = setTimeout(schedule, Math.min(remaining, 2_147_483_647));
    }
    schedule();
    return () => clearTimeout(timer);
  }, [owner]);
  if (expired || !canReadSeasons(owner)) return null;
  return <ReadAttempt key={attempt} hideLoading={hideLoading} read={read} scope={owner} reload={() => setAttempt(n => n + 1)}>{children}</ReadAttempt>;
}

type Result<T> = { read: SeasonsRead<T> } & ({ status: "ready"; data: T } | { status: "error"; message: string });

function ReadAttempt<T>({ scope, read, reload, children, hideLoading }: Props<T> & { scope: SeasonsScope; reload: () => void }) {
  const [result, setResult] = useState<Result<T> | null>(null);
  useLayoutEffect(() => {
    const request = new AbortController();
    async function load() {
      try {
        const data = await read(scope, request.signal);
        if (!request.signal.aborted && canReadSeasons(scope)) setResult({ read, status: "ready", data });
      } catch (error) {
        if (!request.signal.aborted && canReadSeasons(scope)) setResult({ read, status: "error",
          message: error instanceof SeasonAccessError ? error.message : "تعذّر تحميل المواسم." });
      }
    }
    // Release the current render; the host dashboard never awaits this request.
    queueMicrotask(() => { if (!request.signal.aborted) void load(); });
    return () => request.abort();
  }, [read, scope]);
  if (!result || result.read !== read) return hideLoading ? null : <Card role="status" className="p-3 text-sm">جارٍ تحميل المواسم…</Card>;
  if (result.status === "error") return <Card className="flex items-center gap-3 p-3 text-sm">
    <span role="alert">{result.message}</span><Button variant="outline" size="sm" onClick={reload}>إعادة المحاولة</Button>
  </Card>;
  return children(result.data, reload);
}
