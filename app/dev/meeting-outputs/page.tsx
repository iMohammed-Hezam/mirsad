import { headers } from "next/headers";
import { notFound } from "next/navigation";

export default async function MeetingOutputsPreviewPage() {
  if (process.env.NODE_ENV !== "development" || process.env.NEXT_PUBLIC_APP_ENV !== "development" ||
      process.env.NEXT_PUBLIC_DATA_MODE !== "mock") notFound();
  if (!/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test((await headers()).get("host") ?? "")) notFound();
  const { MeetingPreview } = await import("@/features/meeting-outputs/preview");
  return <MeetingPreview />;
}
