import { headers } from "next/headers";
import { notFound } from "next/navigation";

export default async function PlanSetupPreviewPage() {
  if (
    process.env.NODE_ENV !== "development" ||
    process.env.NEXT_PUBLIC_APP_ENV !== "development" ||
    process.env.NEXT_PUBLIC_DATA_MODE !== "mock"
  ) notFound();

  const host = (await headers()).get("host") ?? "";
  if (!/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host)) notFound();

  const { PlanSetupPreview } = await import("@/features/plan-setup/plan-setup-preview");
  return <PlanSetupPreview />;
}
