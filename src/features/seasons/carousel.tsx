"use client";

import { useEffect, useRef, useState } from "react";
import { CalendarDays, ChevronLeft, ChevronRight, Clock3, Gift, MapPin, Puzzle, Store, UsersRound } from "lucide-react";
import { Button, Card, Modal } from "@/components/ui";
import { countdown, formatDate, nextOccurrence, patterns, storeNames, type SeasonStore, type SeasonSummary } from "./model";

function appearance(row: SeasonSummary, stores: SeasonStore[]) {
  if (row.recurrence !== "once") return { Icon: MapPin, colors: "bg-[var(--green-soft)] text-[var(--green)]" };
  if (row.store_ids.length > 1) return { Icon: UsersRound, colors: "bg-[var(--amber-soft)] text-amber-800" };
  if (stores.some(store => store.slug === "khaymat-al-alab" && row.store_ids.includes(store.id))) return { Icon: Puzzle, colors: "bg-[var(--green-soft)] text-[var(--green)]" };
  return { Icon: Gift, colors: "bg-[var(--blue-soft)] text-navy" };
}

function SeasonIcon({ stores, row, large = false }: { stores: SeasonStore[]; row: SeasonSummary; large?: boolean }) {
  const { Icon, colors } = appearance(row, stores);
  return <span aria-hidden="true" className={'inline-grid shrink-0 place-items-center rounded-xl ' + colors + (large ? ' size-14' : ' size-9')}>
    <Icon className={large ? "size-7" : "size-5"} strokeWidth={1.6} />
  </span>;
}

export function DetailDialog({ stores, row, today, close, includeActive = false }: { includeActive?: boolean; stores: SeasonStore[]; row: SeasonSummary; today: string; close: () => void }) {
  const date = nextOccurrence(row, today, { includeActive });
  return <Modal open onOpenChange={close} title={row.title} size="sm" footer={<Button variant="secondary" onClick={close}>إغلاق</Button>}>
    <div className="flex items-center gap-4">
      <SeasonIcon stores={stores} row={row} large />
      <div><p className="font-bold text-navy">{storeNames(row, stores)}</p><p className="mt-1 text-sm text-slate-500">{patterns[row.recurrence]}</p></div>
    </div>
    {row.description && <p className="mt-5 whitespace-pre-wrap break-words text-sm leading-7 text-slate-700">{row.description}</p>}
    <dl className="mt-5 grid gap-3 border-t border-slate-100 pt-4 text-sm">
      <div className="flex justify-between gap-4"><dt>بداية الموسم</dt><dd className="font-bold">{date ? formatDate(date.starts_on) : "لا يوجد موعد قادم"}</dd></div>
      {date?.ends_on && <div className="flex justify-between gap-4"><dt>نهاية الموسم</dt><dd className="font-bold">{formatDate(date.ends_on)}</dd></div>}
      {date && <div className="flex justify-between gap-4"><dt>الوقت المتبقي</dt><dd className="font-bold text-navy">{countdown(date.starts_on, today)}</dd></div>}
    </dl>
  </Modal>;
}

type Upcoming = { row: SeasonSummary; start: string };

function CardTrack({ stores, items, today, onSelect }: { stores: SeasonStore[]; items: Upcoming[]; today: string; onSelect: (s: SeasonSummary) => void }) {
  const track = useRef<HTMLDivElement>(null);
  const [limits, setLimits] = useState({ previous: false, next: false });

  useEffect(() => {
    const el = track.current;
    if (!el) return;
    function measure() {
      if (!el) return;
      const offset = Math.abs(el.scrollLeft);
      setLimits({ previous: offset > 1, next: offset + el.clientWidth < el.scrollWidth - 1 });
    }
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    el.addEventListener("scroll", measure, { passive: true });
    measure();
    return () => { observer.disconnect(); el.removeEventListener("scroll", measure); };
  }, [items.length]);

  function step(direction: number) {
    const el = track.current;
    const first = el?.firstElementChild;
    if (!el || !first) return;
    const width = first.getBoundingClientRect().width + parseFloat(getComputedStyle(el).columnGap);
    el.scrollBy({ left: -direction * width, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
  }

  if (!items.length) return <p className="rounded-xl bg-slate-50 px-3 py-3 text-center text-sm text-slate-600">لا توجد مواسم قادمة لهذا الاختيار.</p>;
  return (
    <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-1.5 sm:gap-2">
      <Button size="icon" variant="outline" className="size-8 rounded-lg" aria-label="الموسم السابق"
        disabled={!limits.previous} onClick={() => step(-1)}>
        <ChevronRight size={16} />
      </Button>
      <div ref={track} aria-label="بطاقات المواسم"
        className="hide-scrollbar grid grid-flow-col auto-cols-[100%] snap-x snap-mandatory gap-2 overflow-x-auto sm:auto-cols-[calc((100%-0.5rem)/2)] lg:auto-cols-[calc((100%-1.5rem)/4)]">
        {items.map(({ row, start }) => (
          <button key={row.id} type="button" onClick={() => onSelect(row)}
            className="min-w-0 snap-start rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-start hover:border-slate-400 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary">
            <div className="flex items-center gap-2">
              <SeasonIcon stores={stores} row={row} />
              <div className="min-w-0">
                <h3 className="truncate text-sm font-black leading-5 text-navy">{row.title}</h3>
                <p className="flex items-center gap-1 text-xs leading-5 text-slate-600">
                  <Store size={12} className="shrink-0" /><span className="truncate">{storeNames(row, stores)}</span>
                </p>
              </div>
            </div>
            <div className="mt-2 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 border-t border-slate-100 pt-1.5 text-xs">
              <time dateTime={start} className="inline-flex items-center gap-1 font-semibold text-slate-600">
                <CalendarDays size={13} />{formatDate(start)}
              </time>
              <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 font-bold text-navy">
                <Clock3 size={12} />{countdown(start, today)}
              </span>
            </div>
          </button>
        ))}
      </div>
      <Button size="icon" variant="outline" className="size-8 rounded-lg" aria-label="الموسم التالي"
        disabled={!limits.next} onClick={() => step(1)}>
        <ChevronLeft size={16} />
      </Button>
    </div>
  );
}

export function SeasonsCarousel({ stores, rows, today, hideWhenEmpty }: { hideWhenEmpty: boolean; stores: SeasonStore[]; rows: SeasonSummary[]; today: string }) {
  const [store, setStore] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const options = [{ id: "", name: "الكل" }, ...stores];
  const eligible = rows.flatMap(row => {
    if (row.status !== "published") return [];
    const date = nextOccurrence(row, today, { includeActive: true });
    return date ? [{ row, start: date.starts_on }] : [];
  });
  if (hideWhenEmpty && !eligible.length) return null;
  const items = eligible.filter(({ row }) => !store || row.store_ids.includes(store)).sort((a,b) => a.start.localeCompare(b.start) || a.row.title.localeCompare(b.row.title, "ar") || a.row.id.localeCompare(b.row.id));
  const selected = eligible.find(({ row }) => row.id === selectedId);
  return <section aria-labelledby="upcoming-title">
    <Card className="p-3">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
        <h2 id="upcoming-title" className="flex items-center gap-2 text-lg font-black text-navy"><CalendarDays size={20} className="text-primary"/>المواسم القادمة</h2>
        <div className="flex rounded-xl bg-slate-100 p-1" role="group" aria-label="تصفية المتجر">
          {options.map(s => <Button size="sm" variant={store === s.id ? "secondary" : "ghost"} aria-pressed={store === s.id}
            key={s.id} onClick={() => setStore(s.id)}>{s.name}</Button>)}
        </div>
      </div>
      <CardTrack stores={stores} key={store} items={items} today={today} onSelect={row => setSelectedId(row.id)}/>
    </Card>
    {selected && <DetailDialog includeActive row={selected.row} today={today} stores={stores} close={() => setSelectedId(null)}/>}
  </section>;
}
