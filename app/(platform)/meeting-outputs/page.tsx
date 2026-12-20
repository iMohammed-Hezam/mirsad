import { Suspense } from "react";
import { MeetingOutputsWorkspace } from "@/features/meeting-outputs/workspace";

export default function MeetingOutputsRoute() {
  return <div data-meeting-outputs-workspace><Suspense><MeetingOutputsWorkspace/></Suspense></div>;
}
