"use client";

import { useRouter } from "next/navigation";
import { getDefaultRouteForUser } from "@/lib/permissions";
import { useData } from "@/data/providers/context";
import { canManageSeasons } from "./data-source";
import { DashboardSeasons } from "./dashboard-seasons";
import { ManagementWorkspace } from "./management-seasons";
import { useApplicationSeasons } from "./application-provider";
import { todayInRiyadh } from "./model";

export function ApplicationSeasonsCarousel() {
  const runtime = useApplicationSeasons();
  return runtime ? <div className="mb-4"><DashboardSeasons {...runtime} today={todayInRiyadh()}/></div> : null;
}

export function ApplicationSeasonsManagement() {
  const runtime = useApplicationSeasons();
  const { currentUser } = useData();
  const router = useRouter();
  if (!runtime || !canManageSeasons(runtime.scope)) return null;
  return <ManagementWorkspace {...runtime} today={todayInRiyadh()} application
    back={() => router.push(getDefaultRouteForUser(currentUser))}/>;
}
