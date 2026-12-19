import { useEffect, useRef, useState } from "react";
import { Archive, CalendarDays, ChevronLeft, ListOrdered, Search, SlidersHorizontal } from "lucide-react";
import { Badge, Button, Card, EmptyState, FormField, Input, Modal, Select } from "@/components/ui";
import { labels, weeksFor, type Context, type MeetingCardRow, type MeetingPageResult, type MeetingRepository, type Status } from "@/data/meeting-outputs/model";
import { formatAnnualWeekLabel, formatArabicDate } from "@/lib/date-utils";
import { getMonthWeekPeriod } from "@/lib/calculations";
import { StateBadge } from "./meeting-details";

export function StatusSummary({ rows }: { rows: MeetingCardRow[] }) {
  return <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-600">{(Object.keys(labels) as Status[]).map(status => {
    const count = rows.filter(m => m.status === status).length;
    return count ? <span key={status}>{labels[status]} · {count}</span> : null;
  })}</div>;
}
function MeetingCard({ meeting, editable, open }: { meeting: MeetingCardRow; editable: boolean; open(edit: boolean): void }) {
  const count = meeting.pointCount;
  const points = count === 1 ? "نقطة واحدة" : count === 2 ? "نقطتان" : count + (count < 11 ? " نقاط" : " نقطة");
  return <Card className="overflow-hidden px-4 py-2.5">
    <h3 className="break-words font-bold leading-6 text-navy">{meeting.display_name}</h3>
    <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-slate-600">
      <span className="inline-flex items-center gap-1.5"><CalendarDays size={15}/>{formatArabicDate(meeting.date, "EEEE، d MMMM yyyy")}</span>
      <StateBadge status={meeting.status}/>
      <span className="inline-flex items-center gap-1.5"><ListOrdered size={15}/>{points}</span>
    </div>
    <div className="mt-2 flex justify-end gap-1 border-t border-slate-100 pt-1">
      <Button size="sm" className="min-h-10" variant="ghost" onClick={() => open(false)}>التفاصيل <ChevronLeft size={14}/></Button>
      {editable && <Button size="sm" className="min-h-10" variant="outline" onClick={() => open(true)}>تعديل</Button>}
    </div>
  </Card>;
}
interface ListProps {
  context: Context; repo: MeetingRepository; departmentId: string; revision: number;
  onCloseArchive(): void; onOpen(m: MeetingCardRow, edit: boolean): void;
}
export function MeetingList({ repo, departmentId, revision, context, onOpen, onCloseArchive }: ListProps) {
  const [search, setSearch] = useState("");
  const [week, setWeek] = useState("");
  const [status, setStatus] = useState("");
  const [date, setDate] = useState("");
  const [filters, setFilters] = useState(false);
  const [archive, setArchive] = useState("");
  const active = !!(week || status || date || search);
  const reset = () => { setWeek(""); setStatus(""); setDate(""); setSearch(""); };
  const [offset, setOffset] = useState(0);
  const [retry, setRetry] = useState(0);
  const query = JSON.stringify([departmentId, week, date, status, search, revision]);
  const [stored, setStored] = useState<{ query: string; page: MeetingPageResult } | null>(null);
  const [failure, setFailure] = useState("");
  const moreBusy = useRef(false);
  const [requestedQuery, setRequestedQuery] = useState(query);
  if (query !== requestedQuery) {
    setRequestedQuery(query); setOffset(0); setStored(null); setFailure("");
  }
  useEffect(() => {
    let active = true;
    const timer = setTimeout(() => {
      repo.page({ departmentId, week, date, status: status as Status || undefined, search }, offset).then(page => {
        if (!active) return;
        setStored(last => {
          const all = offset && last?.query === query ? [...last.page.rows, ...page.rows] : page.rows;
          const rows = [...new Map(all.map(row => [row.id, row])).values()];
          return { query, page: { ...page, rows } };
        });
        setFailure(""); moreBusy.current = false;
      }).catch(error => {
        if (active) { setFailure(error instanceof Error ? error.message : "تعذر تحميل الاجتماعات."); moreBusy.current = false; }
      });
    }, search && !offset ? 140 : 0);
    return () => { active = false; clearTimeout(timer); };
  }, [repo, query, departmentId, week, date, status, search, offset, retry]);
  const page = stored?.query === query ? stored.page : null;
  const filtered = page?.rows ?? [];
  const more = page?.nextOffset != null && <Button variant="outline" onClick={() => {
    if (!moreBusy.current) { moreBusy.current = true; setOffset(page.nextOffset!); }
  }}>تحميل المزيد من الاجتماعات</Button>;
  const current = filtered.filter(m => m.week === context.week);
  const previous = [...new Set(filtered.map(m => m.week).filter(w => w !== context.week))].sort().reverse();
  const card = (m: MeetingCardRow) => <MeetingCard key={m.id} meeting={m}
    editable={m.canEdit !== false && context.role === "supervisor" && (m.status === "draft" || m.status === "returned")} open={edit => onOpen(m, edit)}/>;
  return <div className="space-y-6">
    <Card className="space-y-3 p-3 sm:p-4"><div className="flex flex-wrap items-center gap-2">
      <div className="min-w-36 flex-1"><Input aria-label="بحث في الاجتماعات والنقاط" placeholder="ابحث باسم الاجتماع أو في نقاطه" value={search}
        startAdornment={<Search size={17}/>} onChange={e => setSearch(e.target.value)}/></div>
      <Button variant="outline" leadingIcon={<SlidersHorizontal size={16}/>} aria-expanded={filters} onClick={() => setFilters(!filters)}>تصفية</Button>
      {active && <Button size="sm" variant="ghost" onClick={reset}>إعادة ضبط</Button>}
    </div>{filters && <div className="grid gap-3 border-t border-slate-100 pt-3 sm:grid-cols-3">
      <FormField label="الأسبوع" htmlFor="filter-week"><Select id="filter-week" value={week} onChange={e => setWeek(e.target.value)}>
        <option value="">الأسبوع الحالي والسجل السابق</option>{weeksFor(context.today).map(w => <option key={w.startDate} value={w.startDate}>{formatAnnualWeekLabel(w)}</option>)}</Select></FormField>
      <FormField label="تاريخ الاجتماع" htmlFor="filter-date"><Input id="filter-date" type="date" value={date} onChange={e => setDate(e.target.value)}/></FormField>
      <FormField label="حالة الاعتماد" htmlFor="filter-state"><Select id="filter-state" value={status} onChange={e => setStatus(e.target.value)}>
        <option value="">كل الحالات</option>{Object.entries(labels).filter(([k]) => context.role === "supervisor" || k !== "draft").map(([k,v]) => <option key={k} value={k}>{v}</option>)}</Select></FormField>
    </div>}</Card>
    {failure ? <EmptyState title="تعذر تحميل الاجتماعات" description={failure} action={<Button onClick={() => { setFailure(""); setRetry(n => n + 1); }}>إعادة المحاولة</Button>}/> :
      !page ? <p role="status">جارٍ تحميل الاجتماعات…</p> : !filtered.length && active ? <EmptyState title="لا توجد نتائج مطابقة" description="جرّب تغيير البحث أو عوامل التصفية." action={<Button variant="outline" onClick={reset}>مسح التصفية</Button>}/> :
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_19rem]">
      {(!week || week === context.week) && <section className="min-w-0 space-y-3">
        <div className="rounded-2xl bg-navy px-5 py-3 text-white"><div className="flex items-center gap-3"><CalendarDays size={22}/><h2 className="text-lg font-bold">اجتماعات الأسبوع الحالي</h2></div>
          <p className="mt-1 text-sm text-white/80">{formatAnnualWeekLabel(getMonthWeekPeriod(context.week))}</p></div>
        {current.length ? current.map(card) : <EmptyState compact title={more ? "تابع تحميل النتائج لعرض بقية الاجتماعات" : "لا توجد اجتماعات لهذا الأسبوع"} description=""/>}
      </section>}
      {(!week || week !== context.week) && <section className="min-w-0"><Card className="p-4">
        <h2 className="mb-3 flex items-center gap-2 font-bold text-navy"><Archive size={18}/>{previous.some(w => w > context.week) ? "الأسابيع الأخرى" : "الأسابيع السابقة"}</h2>
        {previous.map(w => {
          const group = filtered.filter(m => m.week === w);
          const period = getMonthWeekPeriod(w);
          return <button key={w} type="button" className="focus-ring w-full space-y-2 rounded-xl border-t border-slate-100 p-3 text-start hover:bg-slate-50" onClick={() => setArchive(w)}>
            <span className="flex items-center justify-between gap-2 font-bold text-navy">الأسبوع {group[0].operational_week_number}<ChevronLeft size={16}/></span>
            <span className="block text-xs text-slate-600">{formatArabicDate(w,"d MMMM")} – {formatArabicDate(period.endDate)}</span>
            {more && filtered.at(-1)?.week === w ? <span>اجتماعات الأسبوع · نتائج جزئية</span> : <><Badge variant="outline">{group.length === 1 ? "اجتماع واحد" : group.length === 2 ? "اجتماعان" : group.length + (group.length < 11 ? " اجتماعات" : " اجتماع")}</Badge><StatusSummary rows={group}/></>}
          </button>;
        })}
        {!previous.length && !more && <p className="text-sm text-slate-500">لا توجد اجتماعات سابقة.</p>}
      </Card></section>}
    </div>}
    {more}
    {archive && <Modal open placement="bottom" title={formatAnnualWeekLabel(getMonthWeekPeriod(archive))} onOpenChange={() => { onCloseArchive(); setArchive(""); }}>
      <div className="space-y-3">{filtered.filter(m => m.week === archive).map(card)}{filtered.at(-1)?.week === archive && more}{failure && <button onClick={() => setRetry(n => n + 1)}>إعادة المحاولة</button>}</div>
    </Modal>}
  </div>;
}
