"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { ArrowRight, CalendarDays, Pencil, Plus, Store, Trash2 } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { Badge, Button, Card, Modal } from "@/components/ui";
import { DetailDialog } from "./carousel";
import { SeasonEditor } from "./editor";
import { canManageSeasons, scopeKey, SeasonAccessError, SeasonConflictError, type ManagementSeasons, type SeasonsDataSource, type SeasonsScope } from "./data-source";
import { emptySeason, formatDate, nextOccurrence, statuses, storeNames, type Season } from "./model";
import { SeasonsResource } from "./seasons-resource";

type Props = {
  scope: SeasonsScope; source: SeasonsDataSource; today: string; back: () => void;
  application?: boolean;
  removeFromPreview?: (scope: SeasonsScope, id: string, signal: AbortSignal) => void;
};
type Dialog = { kind: "edit" | "detail" | "delete"; row: Season };

export function ManagementWorkspace(props: Props) {
  return <SessionManagement key={scopeKey(props.scope)} {...props}/>;
}

function SessionManagement(props: Props) {
  const [message, setMessage] = useState("");
  const [denied, setDenied] = useState(false);
  if (denied) return <Card className="flex items-center gap-3 p-3 text-sm">
    <span role="alert">لم تعد صلاحية إدارة المواسم متاحة.</span>
    <Button size="sm" variant="outline" onClick={() => setDenied(false)}>إعادة التحقق</Button>
    <Button size="sm" variant="ghost" onClick={props.back}>العودة للوحة</Button>
  </Card>;
  return <SeasonsResource scope={props.scope} read={props.source.readManagement} management>
    {(data, reload) => <>
      <ManagementRows {...props} {...data} reload={reload} onDenied={() => { setMessage(""); setDenied(true); }} onSaved={text => { setMessage(text); reload(); }}/>
      <p role="status" aria-live="polite" className="mt-3 text-sm text-navy">{message}</p>
    </>}
  </SeasonsResource>;
}

function ManagementRows({ scope, source, today, back, removeFromPreview, rows, stores, departments, employees, onSaved, onDenied, reload, application }:
  Props & ManagementSeasons & { onSaved: (message: string) => void; onDenied: () => void; reload: () => void }) {
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const pending = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => pending.current?.abort(), []);
  function close() {
    pending.current?.abort();
    pending.current = null;
    setDialog(null); setBusy(false); setError(null);
    if (error instanceof SeasonConflictError) reload();
  }
  async function change(row: Season, remove = false) {
    if (pending.current || error instanceof SeasonConflictError || !canManageSeasons(scope)) return;
    const request = new AbortController();
    pending.current = request;
    setBusy(true); setError(null);
    try {
      if (remove) {
        if (!removeFromPreview) return;
        removeFromPreview(scope, row.id, request.signal);
      } else {
        await source.save(scope, row, request.signal);
      }
      if (!request.signal.aborted && canManageSeasons(scope)) {
        onSaved(remove ? "تم حذف الموسم من المعاينة." : application ? "تم حفظ الموسم." : "تم حفظ الموسم في المعاينة.");
      }
    } catch (failure) {
      if (request.signal.aborted || !canManageSeasons(scope)) return;
      if (failure instanceof SeasonAccessError) onDenied();
      else setError(failure instanceof SeasonConflictError ? failure : new Error("تعذّر حفظ التغيير. راجع البيانات وأعد المحاولة."));
    } finally {
      if (!request.signal.aborted) { pending.current = null; setBusy(false); }
    }
  }
  return <>
      <PageHeader title="إدارة المواسم" icon={CalendarDays} description="مواعيد المتاجر والجمهور المستهدف وإعدادات التذكير."
        actions={<><Button leadingIcon={<Plus size={17}/>} onClick={() => setDialog({ kind: "edit", row: { ...emptySeason(today), id: crypto.randomUUID() } })}>إضافة موسم</Button>
          <Button variant="outline" leadingIcon={<ArrowRight size={16}/>} onClick={back}>العودة للوحة</Button></>}/>
      <Card className="overflow-hidden">
        <h2 className="border-b border-slate-100 px-5 py-4 font-bold text-navy">قائمة المواسم</h2>
        {rows.length === 0 && <p className="p-5 text-sm">لا توجد مواسم. أضف الموسم الأول.</p>}
        <ul className="divide-y divide-slate-100">{rows.map(row => {
          const next = nextOccurrence(row, today);
          return <li key={row.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
            <div className="min-w-0"><div className="flex flex-wrap items-center gap-2">
              <button className="focus-ring break-words text-start font-bold text-navy hover:underline" onClick={() => setDialog({ kind: "detail", row })}>{row.title}</button>
              <Badge variant={row.status === "published" ? "green" : "neutral"} dot>{statuses[row.status]}</Badge></div>
              <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
                <span className="flex items-center gap-1"><Store size={13}/>{storeNames(row, stores)}</span>
                <span className="flex items-center gap-1"><CalendarDays size={13}/>{next ? formatDate(next.starts_on) : "لا يوجد موعد قادم"}</span>
              </div></div>
            <div className="flex items-center gap-1"><Button variant="outline" size="sm" leadingIcon={<Pencil size={13}/>} onClick={() => setDialog({ kind: "edit", row })}>تعديل</Button>
              {removeFromPreview && <Button aria-label={'حذف ' + row.title} variant="ghost" size="icon" className="text-danger" onClick={() => setDialog({ kind: "delete", row })}><Trash2 size={15}/></Button>}</div>
          </li>;
        })}</ul>
      </Card>
    {dialog?.kind === "detail" && <DetailDialog stores={stores} row={dialog.row} today={today} close={close}/>}
    {dialog?.kind === "edit" && <SeasonEditor initial={dialog.row} today={today} stores={stores} departments={departments}
      employees={employees} cancel={close} busy={busy || error instanceof SeasonConflictError} saveError={error?.message ?? ""} save={row => void change(row)}/>}
    {dialog?.kind === "delete" && removeFromPreview && <Modal open size="sm" onOpenChange={close} title="حذف الموسم"
      footer={<><Button variant="danger" disabled={busy} onClick={() => void change(dialog.row, true)}>تأكيد الحذف</Button>
        <Button variant="outline" onClick={close}>إلغاء</Button></>}>
      <p className="break-words text-sm leading-7">هل تريد حذف «{dialog.row.title}» من بيانات المعاينة؟</p>
      {error && <p role="alert">{error.message}</p>}
    </Modal>}
  </>;
}
