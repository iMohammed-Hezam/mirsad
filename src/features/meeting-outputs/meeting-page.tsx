"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { ArrowRight, Building2, ChevronLeft, ClipboardList, Plus, UserRound } from "lucide-react";
import { Button, Card, CardSkeleton, EmptyState, Select } from "@/components/ui";
import { PageHeader } from "@/components/page-header";
import { createMeetingEditReader, isEditableWorkingCopy, readMeetingDetails, type Context, type Department, type MeetingCardRow, type Meeting, type MeetingRepository } from "@/data/meeting-outputs/model";
import { LinkedMeeting, type MeetingLink } from "./linked-meeting";
import { MeetingEditor } from "./editor";
import { MeetingDetails, StatusCounter } from "./meeting-details";
import { MeetingList } from "./meeting-list";

type Sheet = { type: "new" } | { type: "edit" | "details"; meeting: Meeting };
interface Data { context: Context; departments: Department[] }
interface PageProps { expectedDepartment?: string | null; linked?: MeetingLink; dismissLink?(): void; repo: MeetingRepository; refreshIndex?: number; editorTools?(id: string): ReactNode }
export function MeetingPage(props: PageProps) {
  const signal = props.repo.sessionSignal;
  const subscribe = useCallback((notify: () => void) => {
    signal?.addEventListener("abort", notify);
    return () => signal?.removeEventListener("abort", notify);
  }, [signal]);
  const expired = useSyncExternalStore(subscribe, () => signal?.aborted ?? false, () => false);
  const [binding, setBinding] = useState({ repo: props.repo, key: 0 });
  if (binding.repo !== props.repo) {
    setBinding({ repo: props.repo, key: binding.key + 1 });
    return null;
  }
  if (expired) return <EmptyState title="انتهت جلسة الاجتماعات" description="أعد فتح الصفحة بالحساب الحالي."/>;
  return <BoundMeetingPage key={binding.key} {...props}/>;
}
function BoundMeetingPage({ repo, editorTools, expectedDepartment, linked, dismissLink, refreshIndex = 0 }: PageProps) {
  const [data, setData] = useState<Data | null>(null);
  const [reload, setReload] = useState(0);
  const [failure, setFailure] = useState("");
  const [feedback, setFeedback] = useState("");
  const [dept, setDept] = useState("");
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [closedLink, setClosedLink] = useState<MeetingLink | null>(null);
  if (closedLink && (closedLink.id !== linked?.id || closedLink.submission !== linked.submission)) setClosedLink(null);
  function closeLink() {
    setClosedLink(linked ?? null);
    dismissLink?.();
  }
  const contextRef = useRef<Promise<Context> | null>(null);
  useEffect(() => {
    let active = true;
    const contextRead = contextRef.current ??= repo.context().catch(error => { contextRef.current = null; throw error; });
    Promise.resolve(contextRead).then(async context => {
      if (!active) return;
      if (expectedDepartment !== undefined && (expectedDepartment === null
        ? context.role !== "management"
        : context.role !== "supervisor" || context.primaryDepartment !== expectedDepartment)) {
        throw new Error("تغيّر نطاق الوصول إلى الاجتماعات. أعد فتح الصفحة.");
      }
      const departments = await repo.departments(context.role === "management" ? context.week : undefined);
      if (active) { setData({ context, departments }); setFailure(""); }
    }).catch(e => { if (active) setFailure(e instanceof Error ? e.message : "تعذر تحميل الاجتماعات."); });
    return () => { active = false; };
  }, [repo, reload, refreshIndex, expectedDepartment]);
  const openRequest = useRef(0);
  const editTarget = useRef<string | null>(null);
  const [listRevision, setListRevision] = useState(0);
  const readEdit = useMemo(() => createMeetingEditReader(repo, () => setListRevision(n => n + 1)), [repo]);
  function cancelOpen() {
    openRequest.current++;
    editTarget.current = null;
  }
  useEffect(() => cancelOpen, [repo]);
  function selectDepartment(id: string) {
    cancelOpen();
    setDept(id);
    setSheet(null);
    setFeedback("");
  }
  async function open(m: MeetingCardRow, edit: boolean) {
    const request = ++openRequest.current;
    editTarget.current = edit ? m.id : null;
    try {
      const meeting = edit
        ? await readEdit(m.id, () => editTarget.current === m.id)
        : await readMeetingDetails(repo, m);
      if (request !== openRequest.current) return;
      if (m.status !== meeting.status || m.canEdit !== meeting.canEdit) setListRevision(n => n + 1);
      if (edit && !isEditableWorkingCopy(meeting)) throw new Error("الاجتماع غير متاح للتعديل.");
      setFeedback("");
      setSheet({ type: edit ? "edit" : "details", meeting });
    } catch (e) { if (request === openRequest.current) setFeedback(e instanceof Error ? e.message : "تعذر فتح الاجتماع."); }
  }
  function saved(message: string) { setSheet(null); setFeedback(message); setReload(n => n + 1); }
  if (failure) return <EmptyState title="تعذر تحميل مخرجات الاجتماعات" description={failure}
    action={<Button onClick={() => { setFailure(""); setReload(n => n + 1); }}>إعادة المحاولة</Button>}/>;
  if (!data) return <div role="status" aria-label="جارٍ تحميل الاجتماعات"><CardSkeleton/></div>;
  const { context, departments } = data;
  const supervisor = context.role === "supervisor";
  const department = departments.find(d => d.id === (supervisor ? context.primaryDepartment : dept));
  return <>
    <PageHeader title="مخرجات الاجتماعات" icon={ClipboardList}
      description={department ? [department.name, department.supervisor].filter(Boolean).join(" · ") : "اجتماعات الأقسام المرسلة لمراجعة مخرجاتها واعتمادها."}
      actions={supervisor ? <Button leadingIcon={<Plus size={18}/>} onClick={() => { cancelOpen(); setSheet({ type: "new" }); }}>اجتماع جديد</Button> :
        <div className="flex flex-wrap items-center gap-2">{department && <Button size="sm" variant="ghost" leadingIcon={<ArrowRight size={16}/>} onClick={() => selectDepartment("")}>كل الأقسام</Button>}
          <Select aria-label="تصفية القسم" value={dept} onChange={e => selectDepartment(e.target.value)}>
            <option value="">كل الأقسام</option>{departments.map(d => <option value={d.id} key={d.id}>{d.name}</option>)}</Select></div>}/>
    {feedback && <p role="status" className="mb-4 rounded-xl bg-white p-3 text-sm text-navy">{feedback}</p>}
    {department ? <MeetingList key={department.id} context={context} repo={repo} departmentId={department.id} revision={reload + listRevision + refreshIndex} onOpen={(m, edit) => void open(m, edit)} onCloseArchive={cancelOpen}/> :
      <section><h2 className="mb-4 flex items-center gap-2 font-bold text-navy"><Building2 size={18}/>الأقسام</h2>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{departments.map(d => {

          return <Card key={d.id} interactive className="overflow-hidden"><button type="button" className="focus-ring block h-full w-full space-y-4 p-5 text-start" onClick={() => selectDepartment(d.id)}>
            <span className="flex items-center justify-between gap-2"><strong className="text-lg text-navy">{d.name}</strong><ChevronLeft size={18}/></span>
            {d.supervisor && <span className="flex items-center gap-2 text-sm text-slate-600"><UserRound size={15}/>{d.supervisor}</span>}
            <span className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 text-sm">المرسلة هذا الأسبوع · {d.currentWeekCount}<StatusCounter status="pending" count={d.counts?.pending ?? 0}/></span>
            <span className="flex flex-wrap gap-2">
              {(["returned", "approved"] as const).map(status => <StatusCounter key={status} status={status}
                count={d.counts?.[status] ?? 0}/>)}
            </span>
          </button></Card>;
        })}</div></section>}
    {linked && !closedLink && dismissLink && <LinkedMeeting key={JSON.stringify([linked.id, linked.submission])}
      repo={repo} context={context} departments={departments} link={linked}
      onClose={closeLink} onSaved={message => { closeLink(); saved(message); }}/>}
    {!linked && sheet && department && (sheet.type === "details" ? <MeetingDetails key={sheet.meeting.id} meeting={sheet.meeting} department={department} role={context.role} repo={repo} onClose={() => setSheet(null)} onSaved={saved}/> :
      <MeetingEditor repo={repo} context={context} department={department} meeting={sheet.type === "edit" ? sheet.meeting : undefined}
        previewTools={sheet.type === "edit" ? editorTools?.(sheet.meeting.id) : undefined} onClose={() => setSheet(null)} onSaved={saved}/>)}
  </>;
}
