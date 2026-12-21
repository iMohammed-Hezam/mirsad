"use client";

import { useState } from "react";
import type { DashboardSeasons, SeasonsDataSource, SeasonsScope } from "./data-source";
import { todayInRiyadh, type SeasonSummary } from "./model";
import { DetailDialog, SeasonsCarousel } from "./carousel";
import { SeasonsResource } from "./seasons-resource";

export function DashboardSeasons({ scope, source, today }: {
  scope: SeasonsScope | null; source: Pick<SeasonsDataSource, "readDashboard">; today?: string;
}) {
  return <SeasonsResource scope={scope} read={source.readDashboard}>
    {data => <DashboardCards data={data} today={today ?? todayInRiyadh()}/>}
  </SeasonsResource>;
}

function DashboardCards({ data, today }: { data: DashboardSeasons; today: string }) {
  const [selected, setSelected] = useState<SeasonSummary | null>(null);
  return <>
    <SeasonsCarousel {...data} today={today} onSelect={setSelected}/>
    {selected && <DetailDialog row={selected} stores={data.stores} today={today} close={() => setSelected(null)}/>}
  </>;
}
