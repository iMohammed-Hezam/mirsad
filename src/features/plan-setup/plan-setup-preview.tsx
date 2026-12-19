"use client";

import { toast } from "sonner";
import { AppShell } from "@/components/layout/app-shell";
import { Button, Card, CardContent } from "@/components/ui";
import { useData } from "@/data/providers/data-provider";
import { WeeklyRegister } from "./weekly-register";

export function PlanSetupPreview() {
  const { currentUser, isHydrated, loginAsDemo } = useData();
  const role = currentUser?.role;
  const management = role === "management";
  const switchView = (next: "management" | "department_supervisor") =>
    loginAsDemo(next).catch(() => toast.error("تعذر فتح الحساب التجريبي"));

  if (!isHydrated) return null;
  if (!management && role !== "department_supervisor") {
    return <main className="mx-auto mt-16 max-w-md px-4">
      <Card><CardContent className="space-y-4">
        <h1 className="text-2xl font-black text-navy">وضع الخطة</h1>
        <p className="text-sm text-slate-600">اختر صفة العرض للمعاينة المحلية.</p>
        <div className="flex gap-2">
          <Button onClick={() => switchView("department_supervisor")}>مشرف القسم</Button>
          <Button variant="outline" onClick={() => switchView("management")}>الإدارة</Button>
        </div>
      </CardContent></Card>
    </main>;
  }
  return <AppShell title={management ? "خطط الأقسام" : "وضع الخطة"}>
    <WeeklyRegister key={role} management={management}
      onSwitch={() => switchView(management ? "department_supervisor" : "management")} />
  </AppShell>;
}
