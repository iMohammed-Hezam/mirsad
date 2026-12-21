// Browser-test entry point. Loaded in memory by the test, outside the application routes.
import { useState } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { DashboardSeasons } from "../dashboard-seasons";
import { ManagementWorkspace } from "../management-seasons";
import { SeasonAccessError, SeasonConflictError, type SeasonsDataSource, type SeasonsScope, type DashboardSeasons as DashboardData } from "../data-source";
import { emptySeason } from "../model";

const today = "2026-12-21";
const requests: { kind: string; signal: AbortSignal; resolve: (title: string) => void; reject: (error?: Error) => void; resolveDashboard?: (data: DashboardData) => void }[] = [];

const source: SeasonsDataSource = {
  readDashboard: (_scope, signal) => new Promise((resolve, reject) => {
    requests.push({ kind: "dashboard", signal, reject, resolveDashboard: resolve, resolve: title => resolve({
      rows: [{ ...emptySeason(today), id: "one", title, status: "published" }], stores: [],
    }) });
  }),
  readManagement: (_scope, signal) => new Promise((resolve, reject) => {
    requests.push({ kind: "manage", signal, reject, resolve: title => resolve({
      rows: [{ ...emptySeason(today), id: "one", version: 1, title }], stores: [], departments: [], employees: [],
    }) });
  }),
  save: (_scope, _row, signal) => new Promise((resolve, reject) => {
    requests.push({ kind: "save", signal, reject, resolve: () => resolve(2) });
  }),
};

function Fixture({ scope, management }: { scope: SeasonsScope | null; management: boolean }) {
  const [count, setCount] = useState(0);
  return <>
    {management && scope ? <ManagementWorkspace scope={scope} source={source} today={today} back={() => {}}/>
      : <DashboardSeasons scope={scope} source={source} today={today}/>}
    <button onClick={() => setCount(n => n + 1)}>Dashboard {count}</button>
  </>;
}

const root = createRoot(document.getElementById("root")!);
Object.assign(window, {
  requests,
  failWrite(index: number, code: "PT409" | "42501") {
    requests[index].reject(code === "PT409" ? new SeasonConflictError() : new SeasonAccessError());
  },
  show(scope: SeasonsScope | null, management = false) {
    flushSync(() => root.render(<Fixture scope={scope} management={management}/>));
    return document.body.textContent;
  },
});
