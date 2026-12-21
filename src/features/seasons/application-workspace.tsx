"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { canAccessRoute, getDefaultRouteForUser } from "@/lib/permissions";
import { useData } from "@/data/providers/context";
import { canManageSeasons } from "./data-source";
import { DashboardSeasons } from "./dashboard-seasons";
import { ManagementWorkspace } from "./management-seasons";
import { useApplicationSeasons, useSeasonsManagementDecision } from "./application-provider";
import { todayInRiyadh } from "./model";

export function ApplicationSeasonsCarousel() {
  const runtime = useApplicationSeasons();
  return runtime?.scope.access?.view ? <div className="mb-4 empty:hidden"><DashboardSeasons {...runtime}/></div> : null;
}

export function ApplicationSeasonsManagement() {
  const runtime = useApplicationSeasons();
  const { currentUser } = useData();
  const router = useRouter();
  const permitted = useSeasonsManagementDecision();
  useEffect(() => {
    if (currentUser && permitted !== null && !canAccessRoute(currentUser, "/seasons", permitted)) router.replace(getDefaultRouteForUser(currentUser));
  }, [currentUser, permitted, router]);
  if (!runtime || !canManageSeasons(runtime.scope)) return null;
  return <ManagementWorkspace {...runtime} today={todayInRiyadh()} application
    back={() => router.push(getDefaultRouteForUser(currentUser))}/>;
}
