"use client";

import { Target } from "lucide-react";

import type { DashboardContentGate } from "@/data/providers/dashboard-core-state";

export type WorkspaceRestorationPhase =
  | "restoring-session"
  | "restoring-workspace"
  | "ready"
  | "restore-error";

export function getWorkspaceRestorationPhase({
  active,
  authLoading,
  isAuthenticated,
  currentUserId,
  contentGate,
}: {
  active: boolean;
  authLoading: boolean;
  isAuthenticated: boolean;
  currentUserId: string | null;
  contentGate: DashboardContentGate | null;
}): WorkspaceRestorationPhase {
  if (!active) return "ready";
  if (authLoading || !isAuthenticated || !currentUserId || !contentGate) {
    return "restoring-session";
  }
  if (contentGate.status === "error") return "restore-error";
  return contentGate.status === "ready" ? "ready" : "restoring-workspace";
}

export function WorkspaceRestorationScreen({
  failed,
  onRetry,
  systemName,
}: {
  failed: boolean;
  onRetry: () => void;
  systemName: string;
}) {
  return (
    <main
      aria-live="polite"
      className="grid min-h-screen place-items-center bg-[#F6F8FB] p-5"
      role="status"
    >
      <section className="w-full max-w-md rounded-[1.75rem] border border-slate-200 bg-white px-7 py-10 text-center shadow-[0_26px_70px_rgba(18,63,93,0.12)] sm:px-10 sm:py-12">
        <span className="mx-auto grid h-16 w-16 place-items-center rounded-2xl bg-[#123F5D] text-white shadow-lg shadow-slate-900/10">
          <Target className="h-8 w-8 text-[#70B0FF]" />
        </span>
        <p className="mt-4 text-sm font-black text-[#123F5D]">{systemName}</p>

        {failed ? (
          <>
            <h1 className="mt-7 text-2xl font-black text-[#123F5D]">
              تعذر استعادة مساحة العمل
            </h1>
            <p className="mt-3 text-sm leading-7 text-slate-500">
              ما زالت جلسة حسابك محفوظة. تحقق من الاتصال ثم أعد محاولة تحميل الصفحة الحالية.
            </p>
            <button
              className="focus-ring mt-7 inline-flex h-11 items-center justify-center rounded-xl bg-[#123F5D] px-6 text-sm font-black text-white transition hover:bg-[#0d334d]"
              onClick={onRetry}
              type="button"
            >
              إعادة المحاولة
            </button>
          </>
        ) : (
          <>
            <span
              aria-hidden="true"
              className="mx-auto mt-8 block h-9 w-9 animate-spin rounded-full border-[3px] border-[#D8E9FF] border-t-[#2F80ED]"
            />
            <h1 className="mt-6 text-2xl font-black text-[#123F5D]">
              جاري استعادة مساحة العمل
            </h1>
            <p className="mt-3 text-sm leading-7 text-slate-500">
              نعيد تحميل بيانات حسابك والصفحة الحالية.
            </p>
          </>
        )}
      </section>
    </main>
  );
}
