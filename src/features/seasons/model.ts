export type Role = "management" | "admin" | "super_admin" | "department_supervisor" | "employee";
export const roles: Record<Role, string> = {
  management: "الإدارة", admin: "مدير النظام", super_admin: "المدير الأعلى",
  department_supervisor: "مشرف القسم", employee: "الموظف",
};
export const statuses = { published: "منشور", draft: "مسودة", archived: "مؤرشف" };
export const patterns = { once: "مرة واحدة", gregorian_annual: "سنوي ميلادي", hijri_manual: "هجري بتواريخ محددة" };
type Dates = { starts_on: string; ends_on: string | null };
export type Season = {
  id: string; version: number; title: string; description: string;
  status: keyof typeof statuses; recurrence: keyof typeof patterns;
  timezone: "Asia/Riyadh"; starts_on: string | null; ends_on: string | null;
  store_ids: string[]; supervisor_department_ids: string[]; employee_ids: string[];
  hijri_dates: (Dates & { hijri_year: number })[];
  notification_rules: { days_before: number; notify_at: string; enabled: boolean }[];
};

export type SeasonSummary = Omit<Season, "employee_ids" | "supervisor_department_ids" | "notification_rules">;
export type Choice = { id: string; name: string };
export type SeasonStore = Choice & { slug: string };

const dayMs = 86_400_000;
export const todayInRiyadh = () => new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Riyadh", year: "numeric", month: "2-digit", day: "2-digit",
}).format(new Date());
const dateMs = (date: string) => Date.parse(date + "T00:00:00Z");
export const daysUntil = (date: string, today: string) => (dateMs(date) - dateMs(today)) / dayMs;
export const shiftDays = (date: string, days: number) => new Date(dateMs(date) + days * dayMs).toISOString().slice(0, 10);
export const formatDate = (date: string) => new Intl.DateTimeFormat("ar-SA-u-ca-gregory", {
  day: "numeric", month: "long", year: "numeric", timeZone: "UTC",
}).format(dateMs(date));
export const number = (n: number) => n.toLocaleString("ar-SA-u-nu-arab");
export function countdown(date: string, today: string) {
  const days = daysUntil(date, today);
  if (days < 0) return "جارٍ الآن";
  if (!days) return "اليوم";
  if (days === 1) return "غدًا";
  if (days === 2) return "بعد يومين";
  return "بعد " + number(days) + (days <= 10 ? " أيام" : " يومًا");
}

export function nextOccurrence(row: SeasonSummary, today: string, { includeActive = false } = {}): Dates | undefined {
  const eligible = (start: string, end: string | null) => (includeActive ? end ?? start : start) >= today;
  if (row.recurrence === "hijri_manual") {
    return row.hijri_dates.filter(d => eligible(d.starts_on, d.ends_on)).sort((a,b) => a.starts_on.localeCompare(b.starts_on))[0];
  }
  const anchor = row.starts_on;
  if (!anchor) return;
  if (row.recurrence === "once") return eligible(anchor, row.ends_on) ? { starts_on: anchor, ends_on: row.ends_on } : undefined;
  const duration = row.ends_on ? daysUntil(row.ends_on, anchor) : 0;
  const earliestStart = includeActive ? shiftDays(today, -duration) : today;
  const firstYear = Math.max(Number(earliestStart.slice(0,4)), Number(anchor.slice(0,4)));
  for (let year = firstYear; year <= firstYear + 8; year++) {
    const start = year + anchor.slice(4);
    // Skip years without the anchor's civil date (including February 29).
    if (start < earliestStart || shiftDays(start, 0) !== start) continue;
    return { starts_on: start, ends_on: row.ends_on ? shiftDays(start, duration) : null };
  }
}

export const storeNames = (row: SeasonSummary, stores: SeasonStore[]) => stores.filter(s => row.store_ids.includes(s.id)).map(s => s.name).join(" و") || "دون متجر محدد";
export function emptySeason(today: string): Season {
  return {
    id: "", version: 0, title: "", description: "", status: "draft", recurrence: "once",
    timezone: "Asia/Riyadh", starts_on: today, ends_on: null, store_ids: [],
    supervisor_department_ids: [], employee_ids: [], hijri_dates: [], notification_rules: [],
  };
}

export function validateSeason(s: Season) {
  if (!s.title.trim()) return "أدخل اسم الموسم.";
  if (s.recurrence === "hijri_manual") {
    if (s.status === "published" && !s.hijri_dates.length) return "أضف تاريخًا واحدًا على الأقل لنشر موسم هجري.";
    if (new Set(s.hijri_dates.map(d => d.hijri_year)).size !== s.hijri_dates.length ||
        new Set(s.hijri_dates.map(d => d.starts_on)).size !== s.hijri_dates.length) return "تأكد من عدم تكرار السنة الهجرية أو تاريخ البداية.";
  } else if (s.recurrence === "gregorian_annual" && s.starts_on && s.ends_on) {
    const year = Number(s.starts_on.slice(0,4)) + 1;
    const anniversary = year + s.starts_on.slice(4);
    const limit = shiftDays(anniversary, 0) === anniversary ? anniversary : shiftDays(anniversary, -1);
    if (s.ends_on >= limit) return "يجب أن تكون مدة الموسم السنوي أقل من سنة.";
  }
  const dates = s.recurrence === "hijri_manual" ? s.hijri_dates : [s];
  if (dates.some(d => !d.starts_on || (d.ends_on && d.ends_on < d.starts_on))) return "راجع تاريخ بداية الموسم ونهايته.";
  if (new Set(s.notification_rules.map(r => r.days_before + "/" + r.notify_at)).size !== s.notification_rules.length)
    return "يوجد تذكيران في اليوم والوقت نفسيهما.";
}
