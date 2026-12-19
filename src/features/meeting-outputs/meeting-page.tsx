"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowRight, Building2, ChevronLeft, ClipboardList, Plus, UserRound } from "lucide-react";
import { Button, Card, CardSkeleton, EmptyState, Select } from "@/components/ui";
import { PageHeader } from "@/components/page-header";
import { createMeetingEditReader, isEditableWorkingCopy, readMeetingDetails, type Context, type Department, type Meeting, type MeetingRepository } from "@/data/meeting-outputs/model";
import { MeetingEditor } from "./editor";
import { MeetingDetails, StatusCounter } from "./meeting-details";
import { MeetingList } from "./meeting-list";

type Sheet = { type: "new" } | { type: "edit" | "details"; meeting: Meeting };
interface Data { context: Context; departments: Department[]; rows: Meeting[] }
export function MeetingPage({ repo, editorTools, refreshIndex = 0 }: { repo: MeetingRepository; refreshIndex?: number; editorTools?(id: string): ReactNode }) {
  const [data, setData] = useState<Data | null>(null);
  const [reload, setReload] = useState(0);
  const [failure, setFailure] = useState("");
  const [feedback, setFeedback] = useState("");
  const [dept, setDept] = useState("");
  const [sheet, setSheet] = useState<Sheet | null>(null);
  useEffect(() => {
    let active = true;
    Promise.all([repo.context(), repo.departments(), repo.list()]).then(([context, departments, rows]) => {
      if (active) { setData({ context, departments, rows }); setFailure(""); }
    }).catch(e => { if (active) setFailure(e instanceof Error ? e.message : "تعذر تحميل الاجتماعات."); });
    return () => { active = false; };
  }, [repo, reload, refreshIndex]);
  const openRequest = useRef(0);
  const editTarget = useRef<string | null>(null);
  const readEdit = useMemo(() => createMeetingEditReader(repo, () => setReload(n => n + 1)), [repo]);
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
  async function open(m: Meeting, edit: boolean) {
    const request = ++openRequest.current;
    editTarget.current = edit ? m.id : null;
    try {
      const meeting = edit
        ? await readEdit(m.id, () => editTarget.current === m.id)
        : await readMeetingDetails(repo, m);
      if (request !== openRequest.current) return;
      setData(current => current && { ...current, rows: current.rows.map(row => row.id === m.id ? meeting : row) });
      if (edit && !isEditableWorkingCopy(meeting)) throw new Error("الاجتماع غير متاح للتعديل.");
      setFeedback("");
      setSheet({ type: edit ? "edit" : "details", meeting });
    } catch (e) { if (request === openRequest.current) setFeedback(e instanceof Error ? e.message : "تعذر فتح الاجتماع."); }
  }
  function saved(message: string) { setSheet(null); setFeedback(message); setReload(n => n + 1); }
  if (failure) return <EmptyState title="تعذر تحميل مخرجات الاجتماعات" description={failure}
    action={<Button onClick={() => { setFailure(""); setReload(n => n + 1); }}>إعادة المحاولة</Button>}/>;
  if (!data) return <div role="status" aria-label="جارٍ تحميل الاجتماعات"><CardSkeleton/></div>;
  const { context, departments, rows } = data;
  const supervisor = context.role === "supervisor";
  const department = departments.find(d => d.id === (supervisor ? context.primaryDepartment : dept));
  return <>
    <PageHeader title="مخرجات الاجتماعات" icon={ClipboardList}
      description={department ? department.name + " · " + department.supervisor : "اجتماعات الأقسام المرسلة لمراجعة مخرجاتها واعتمادها."}
      actions={supervisor ? <Button leadingIcon={<Plus size={18}/>} onClick={() => { cancelOpen(); setSheet({ type: "new" }); }}>اجتماع جديد</Button> :
        <div className="flex flex-wrap items-center gap-2">{department && <Button size="sm" variant="ghost" leadingIcon={<ArrowRight size={16}/>} onClick={() => selectDepartment("")}>كل الأقسام</Button>}
          <Select aria-label="تصفية القسم" value={dept} onChange={e => selectDepartment(e.target.value)}>
            <option value="">كل الأقسام</option>{departments.map(d => <option value={d.id} key={d.id}>{d.name}</option>)}</Select></div>}/>
    {feedback && <p role="status" className="mb-4 rounded-xl bg-white p-3 text-sm text-navy">{feedback}</p>}
    {department ? <MeetingList key={department.id} context={context} rows={rows.filter(m => m.departmentId === department.id)} onOpen={(m, edit) => void open(m, edit)} onCloseArchive={cancelOpen}/> :
      <section><h2 className="mb-4 flex items-center gap-2 font-bold text-navy"><Building2 size={18}/>الأقسام</h2>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{departments.map(d => {
          const departmentRows = rows.filter(m => m.departmentId === d.id);
          const submitted = departmentRows.filter(m => m.week === context.week);
          const pending = departmentRows.filter(m => m.status === "pending").length;
          return <Card key={d.id} interactive className="overflow-hidden"><button type="button" className="focus-ring block h-full w-full space-y-4 p-5 text-start" onClick={() => selectDepartment(d.id)}>
            <span className="flex items-center justify-between gap-2"><strong className="text-lg text-navy">{d.name}</strong><ChevronLeft size={18}/></span>
            <span className="flex items-center gap-2 text-sm text-slate-600"><UserRound size={15}/>{d.supervisor}</span>
            <span className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 text-sm">المرسلة هذا الأسبوع · {submitted.length}<StatusCounter status="pending" count={pending}/></span>
            <span className="flex flex-wrap gap-2">
              {(["returned", "approved"] as const).map(status => <StatusCounter key={status} status={status}
                count={departmentRows.filter(m => m.status === status).length}/>)}
            </span>
          </button></Card>;
        })}</div></section>}
    {sheet && department && (sheet.type === "details" ? <MeetingDetails key={sheet.meeting.id} meeting={sheet.meeting} department={department} role={context.role} repo={repo} onClose={() => setSheet(null)} onSaved={saved}/> :
      <MeetingEditor repo={repo} context={context} department={department} meeting={sheet.type === "edit" ? sheet.meeting : undefined}
        previewTools={sheet.type === "edit" ? editorTools?.(sheet.meeting.id) : undefined} onClose={() => setSheet(null)} onSaved={saved}/>)}
  </>;
}
