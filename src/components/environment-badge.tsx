"use client";

import { Code2, FlaskConical } from "lucide-react";
import { getAppEnvironment } from "@/lib/app-environment";

export function EnvironmentBadge() {
  const environment = getAppEnvironment();
  if (environment === "production") return null;

  const isStaging = environment === "staging";
  const Icon = isStaging ? FlaskConical : Code2;

  return (
    <div
      aria-label={
        isStaging
          ? "هذه نسخة تجريبية وليست النظام الحقيقي"
          : "هذه بيئة تطوير محلية ببيانات غير حقيقية"
      }
      className={`relative z-20 flex min-h-8 w-full items-center justify-center gap-1.5 border-b px-4 py-1.5 text-center text-[11px] font-black ${
        isStaging
          ? "border-amber-300 bg-amber-100 text-amber-900"
          : "border-sky-200 bg-sky-50 text-sky-900"
      }`}
      data-environment-badge={environment}
      role="status"
    >
      <Icon className="h-3.5 w-3.5" />
      {isStaging ? "نسخة تجريبية" : "تطوير محلي — بيانات غير حقيقية"}
    </div>
  );
}
