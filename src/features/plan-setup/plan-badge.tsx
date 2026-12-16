import { Badge } from "@/components/ui";
import { statusLabels, type PlanStatus } from "./weekly-plan";

export const planBadgeColors = { draft: "neutral", pending: "amber", approved: "green", returned: "red" } as const;

export function PlanBadge({ status }: { status: PlanStatus }) {
  return <Badge dot variant={planBadgeColors[status]} className="whitespace-nowrap">{statusLabels[status]}</Badge>;
}
