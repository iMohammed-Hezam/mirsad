"use client";

import { useEffect, useState } from "react";
import { Button, CardSkeleton, Modal } from "@/components/ui";
import type { Context, Department, Meeting, MeetingRepository } from "@/data/meeting-outputs/model";
import { MeetingDetails } from "./meeting-details";

export interface MeetingLink { id: string; submission: string | null }
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const unavailable = "تعذر فتح الإرسال المطلوب. يمكنك الرجوع إلى سجل الاجتماعات.";

export function LinkedMeeting({ repo, context, departments, link, onClose, onSaved }: {
  repo: MeetingRepository; context: Context; departments: Department[]; link: MeetingLink;
  onClose(): void; onSaved(message: string): void;
}) {
  const [result, setResult] = useState<{ meeting: Meeting; department: Department } | string | null>(null);
  const { id, submission } = link;
  useEffect(() => {
    let active = true;
    async function load() {
      if (!active) return;
      if (!uuid.test(id) || !submission || !/^[1-9]\d*$/.test(submission) || !Number.isSafeInteger(Number(submission))) {
        setResult(unavailable);
        return;
      }
      try {
        const latest = await repo.get(id);
        if (!active) return;
        const department = departments.find(item => item.id === latest.departmentId);
        if (!department || (context.role === "supervisor" && department.id !== context.primaryDepartment)
          || latest.public_ordinal === null || latest.submissionNo !== Number(submission)) {
          setResult(unavailable);
          return;
        }
        const meeting = latest.status === "approved" ? await repo.approved(id) : latest;
        if (active) setResult({ meeting, department });
      } catch {
        if (active) setResult(unavailable);
      }
    }
    queueMicrotask(() => { void load(); });
    return () => { active = false; };
  }, [repo, context, departments, id, submission]);

  if (result && typeof result !== "string") return <MeetingDetails {...result} role={context.role}
    repo={repo} onClose={onClose} onSaved={onSaved}/>;
  return <Modal open placement="bottom" title="تفاصيل الاجتماع" onOpenChange={onClose}>
    {result ? <><p role="alert">{result}</p><Button onClick={onClose}>الرجوع إلى السجل</Button></> : <CardSkeleton/>}
  </Modal>;
}
