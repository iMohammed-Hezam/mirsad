"use client";

import { AlertTriangle, Database, RefreshCcw, ShieldCheck, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { getSupabaseBrowserClient } from "@/data/supabase/client";
import { isStagingEnvironment } from "@/lib/app-environment";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Input,
  Modal,
} from "@/components/ui";

type DemoDataAction = "reset" | "clear";

const actionCopy = {
  reset: {
    title: "إعادة ضبط وتعبئة بيانات Demo",
    description:
      "يمسح النشاط التشغيلي الحالي ثم ينشئ أهدافًا ومهامًا عربية مرتبة لكل قسم.",
    confirmation: "إعادة تعبئة",
    button: "إعادة الضبط والتعبئة",
  },
  clear: {
    title: "مسح نشاط Demo",
    description:
      "يمسح الأهداف والمهام والإسنادات والمؤقتات والسجل، ويترك النسخة فارغة للتجربة.",
    confirmation: "مسح النشاط",
    button: "مسح النشاط",
  },
} as const;

export function StagingDemoDataControls({ dataMode }: { dataMode: "mock" | "supabase" }) {
  const [action, setAction] = useState<DemoDataAction | null>(null);
  const [confirmation, setConfirmation] = useState("");
  const [loading, setLoading] = useState(false);

  if (dataMode !== "supabase" || !isStagingEnvironment()) return null;

  const currentCopy = action ? actionCopy[action] : null;

  async function executeAction() {
    if (!action || !currentCopy || confirmation !== currentCopy.confirmation) return;
    const client = getSupabaseBrowserClient();
    if (!client) {
      toast.error("اتصال Staging غير متاح.");
      return;
    }

    try {
      setLoading(true);
      const { data } = await client.auth.getSession();
      if (!data.session) throw new Error("انتهت الجلسة. سجّل الدخول مجددًا.");

      const response = await fetch("/api/admin/demo-data", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${data.session.access_token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ action, confirmation }),
      });
      const payload = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(payload.error || "تعذر إدارة بيانات Demo.");

      toast.success(
        action === "reset"
          ? "أعيدت تعبئة بيانات Demo بنجاح"
          : "تم مسح نشاط Demo مع الاحتفاظ بالمستخدمين",
      );
      setAction(null);
      setConfirmation("");
      window.setTimeout(() => window.location.reload(), 600);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر إدارة بيانات Demo.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      <Card className="mt-5 border-amber-200 bg-amber-50/35">
        <CardHeader className="flex-row items-start justify-between gap-4">
          <div>
            <CardTitle>إدارة بيانات النسخة التجريبية</CardTitle>
            <p className="mt-1 text-xs leading-6 text-slate-500">
              أدوات Staging فقط. تؤثر على جميع المجربين المتصلين بالنسخة، ولا تحذف أي مستخدم أو قسم.
            </p>
          </div>
          <Badge variant="amber" dot>Staging فقط</Badge>
        </CardHeader>
        <CardContent className="grid gap-4 lg:grid-cols-2">
          <div className="rounded-2xl border border-blue-100 bg-white p-5">
            <span className="grid size-11 place-items-center rounded-xl bg-blue-50 text-[#2F80ED]">
              <RefreshCcw className="size-5" />
            </span>
            <h3 className="mt-4 text-sm font-black text-[#123F5D]">{actionCopy.reset.title}</h3>
            <p className="mt-2 text-xs leading-6 text-slate-500">{actionCopy.reset.description}</p>
            <Button
              className="mt-5"
              leadingIcon={<Database className="size-4" />}
              onClick={() => {
                setConfirmation("");
                setAction("reset");
              }}
            >
              {actionCopy.reset.button}
            </Button>
          </div>
          <div className="rounded-2xl border border-red-100 bg-white p-5">
            <span className="grid size-11 place-items-center rounded-xl bg-red-50 text-[#D64545]">
              <Trash2 className="size-5" />
            </span>
            <h3 className="mt-4 text-sm font-black text-[#123F5D]">{actionCopy.clear.title}</h3>
            <p className="mt-2 text-xs leading-6 text-slate-500">{actionCopy.clear.description}</p>
            <Button
              className="mt-5"
              variant="danger"
              leadingIcon={<Trash2 className="size-4" />}
              onClick={() => {
                setConfirmation("");
                setAction("clear");
              }}
            >
              {actionCopy.clear.button}
            </Button>
          </div>
          <div className="flex items-start gap-3 rounded-2xl border border-emerald-100 bg-emerald-50 p-4 lg:col-span-2">
            <ShieldCheck className="mt-0.5 size-5 shrink-0 text-[#2E8B57]" />
            <p className="text-xs leading-6 text-emerald-800">
              يبقى مدير النظام والإدارة والمشرفون والموظفون والأقسام وكلمات المرور والإعدادات كما هي.
            </p>
          </div>
        </CardContent>
      </Card>

      <Modal
        open={Boolean(action && currentCopy)}
        onOpenChange={(open) => {
          if (!open && !loading) {
            setAction(null);
            setConfirmation("");
          }
        }}
        title={currentCopy?.title}
        description="هذا الإجراء سيؤثر فورًا على جميع مستخدمي نسخة Demo الحالية."
        size="sm"
        closeOnBackdrop={!loading}
        showCloseButton={!loading}
        footer={
          <>
            <Button
              variant="outline"
              disabled={loading}
              onClick={() => {
                setAction(null);
                setConfirmation("");
              }}
            >
              إلغاء
            </Button>
            <Button
              variant={action === "clear" ? "danger" : "primary"}
              disabled={!currentCopy || confirmation !== currentCopy.confirmation}
              loading={loading}
              loadingText="جارٍ التنفيذ..."
              onClick={() => void executeAction()}
            >
              تأكيد التنفيذ
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4">
            <AlertTriangle className="mt-0.5 size-5 shrink-0 text-amber-600" />
            <p className="text-xs leading-6 text-amber-900">
              لن تُحذف الحسابات أو الأقسام. لا تغلق الصفحة أثناء تنفيذ العملية.
            </p>
          </div>
          <label className="block">
            <span className="text-xs font-bold text-slate-600">
              اكتب <strong className="text-[#123F5D]">{currentCopy?.confirmation}</strong> للتأكيد
            </span>
            <Input
              className="mt-2"
              autoComplete="off"
              disabled={loading}
              value={confirmation}
              onChange={(event) => setConfirmation(event.target.value)}
            />
          </label>
        </div>
      </Modal>
    </>
  );
}
