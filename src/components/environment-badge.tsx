"use client";

import { FlaskConical } from "lucide-react";
import { isStagingEnvironment } from "@/lib/app-environment";

export function EnvironmentBadge() {
  if (!isStagingEnvironment()) return null;

  return (
    <div
      aria-label="هذه نسخة تجريبية وليست النظام الحقيقي"
      className="fixed left-3 top-3 z-[100] inline-flex items-center gap-1.5 rounded-full border border-amber-300 bg-amber-100 px-3 py-1.5 text-[11px] font-black text-amber-900 shadow-lg shadow-amber-900/10 sm:left-5 sm:top-5"
      data-environment-badge="staging"
      role="status"
    >
      <FlaskConical className="h-3.5 w-3.5" />
      نسخة تجريبية
    </div>
  );
}
