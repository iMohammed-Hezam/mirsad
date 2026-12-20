"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { CardSkeleton } from "@/components/ui";
import { useData } from "@/data/providers/data-provider";
import { getSupabaseBrowserClient } from "@/data/supabase/client";
import { createSupabaseMeetingRepository } from "@/data/meeting-outputs/supabase";
import { canAccessRoute } from "@/lib/permissions";
import { MeetingPage } from "./meeting-page";

export function MeetingOutputsWorkspace() {
  const { currentUser } = useData();
  if (!currentUser || !canAccessRoute(currentUser, "/meeting-outputs")) return null;
  const { id, role, departmentId } = currentUser;
  const client = getSupabaseBrowserClient();
  if (!client) return <p>يتطلب سجل مخرجات الاجتماعات اتصالًا بقاعدة بيانات مُنجز.</p>;
  return <SessionMeetings key={JSON.stringify([id, role, departmentId])} actor={id} client={client}
    department={role === "department_supervisor" ? departmentId : null}/>;
}

function SessionMeetings({ actor, department, client }: {
  actor: string; department: string | null; client: NonNullable<ReturnType<typeof getSupabaseBrowserClient>>;
}) {
  const [repo, setRepo] = useState<ReturnType<typeof createSupabaseMeetingRepository> | null>(null);
  const query = useSearchParams();
  useEffect(() => {
    const owned = createSupabaseMeetingRepository(actor, client);
    queueMicrotask(() => { if (!owned.sessionSignal.aborted) setRepo(owned); });
    return () => owned.dispose();
  }, [actor, client]);
  if (!repo) return <CardSkeleton/>;
  const meeting = query.get("meeting");
  return <MeetingPage repo={repo} expectedDepartment={department}
    linked={meeting === null ? undefined : { id: meeting, submission: query.get("submission") }}
    dismissLink={() => {
      const url = new URL(window.location.href);
      url.searchParams.delete("meeting");
      url.searchParams.delete("submission");
      window.history.replaceState(null, "", url.pathname + url.search + url.hash);
    }}/>;
}
