"use client";

import type { SeasonsDataSource, SeasonsScope } from "./data-source";
import { todayInRiyadh } from "./model";
import { SeasonsCarousel } from "./carousel";
import { SeasonsResource } from "./seasons-resource";

export function DashboardSeasons({ scope, source, today }: {
  scope: SeasonsScope | null; source: Pick<SeasonsDataSource, "readDashboard">; today?: string;
}) {
  if (!scope?.access.view) return null;
  const hideWhenEmpty = scope.role === "department_supervisor" || scope.role === "employee";
  return <SeasonsResource scope={scope} read={source.readDashboard} hideLoading={hideWhenEmpty}>
    {data => <SeasonsCarousel {...data} hideWhenEmpty={hideWhenEmpty} today={today ?? todayInRiyadh()}/>}
  </SeasonsResource>;
}
