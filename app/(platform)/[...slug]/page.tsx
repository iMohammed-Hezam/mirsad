import { PlatformRouter } from "@/features/platform-router";

export default async function PlatformPage({
  params,
}: {
  params: Promise<{ slug: string[] }>;
}) {
  const { slug } = await params;
  return <PlatformRouter segments={slug} />;
}
