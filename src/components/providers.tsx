"use client";

import { DataProvider } from "@/data/providers/data-provider";
import { SupabaseDataProvider } from "@/data/providers/supabase-data-provider";
import { getDataMode } from "@/data/supabase/client";
import { Toaster } from "sonner";

export function AppProviders({ children }: { children: React.ReactNode }) {
  const Provider = getDataMode() === "supabase" ? SupabaseDataProvider : DataProvider;

  return (
    <Provider>
      {children}
      <Toaster
        closeButton
        dir="rtl"
        position="top-center"
        richColors
        toastOptions={{ className: "font-sans" }}
      />
    </Provider>
  );
}
