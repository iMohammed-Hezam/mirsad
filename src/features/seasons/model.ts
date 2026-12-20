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

const uuid = (n: number) => "aa000000-0000-4000-8000-" + String(n).padStart(12, "0");
export const stores = [{ id: uuid(1), name: "الكروان" }, { id: uuid(2), name: "خيمة الألعاب" }];
export const departments = [{ id: uuid(3), name: "التسويق" }, { id: uuid(4), name: "التشغيل" }];
export const employees = [{ id: uuid(5), name: "سارة أحمد" }, { id: uuid(6), name: "محمد علي" }];

export function canManage(role: Role, support: boolean) {
  return role === "management" || role === "admin" || (role === "super_admin" && support);
}

export function visibleSeasons(rows: Season[], role: Role, support: boolean) {
  if (canManage(role, support)) return rows;
  return rows.filter(row => row.status === "published" && (
    (role === "department_supervisor" && row.supervisor_department_ids.includes(departments[0].id)) ||
    (role === "employee" && row.employee_ids.includes(employees[0].id))
  ));
}

const dayMs = 86_400_000;
export const todayInRiyadh = () => new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Riyadh", year: "numeric", month: "2-digit", day: "2-digit",
}).format(new Date());
const dateMs = (date: string) => Date.parse(date + "T00:00:00Z");
export const daysUntil = (date: string, today: string) => (dateMs(date) - dateMs(today)) / dayMs;
const shiftDays = (date: string, days: number) => new Date(dateMs(date) + days * dayMs).toISOString().slice(0, 10);
export const formatDate = (date: string) => new Intl.DateTimeFormat("ar-SA-u-ca-gregory", {
  day: "numeric", month: "long", year: "numeric", timeZone: "UTC",
}).format(dateMs(date));
export const number = (n: number) => n.toLocaleString("ar-SA-u-nu-arab");
export function countdown(date: string, today: string) {
  const days = daysUntil(date, today);
  if (!days) return "اليوم";
  if (days === 1) return "غدًا";
  if (days === 2) return "بعد يومين";
  return "بعد " + number(days) + (days <= 10 ? " أيام" : " يومًا");
}

export function nextOccurrence(row: Season, today: string): Dates | undefined {
  if (row.recurrence === "hijri_manual") {
    return row.hijri_dates.filter(d => d.starts_on >= today).sort((a,b) => a.starts_on.localeCompare(b.starts_on))[0];
  }
  const anchor = row.starts_on;
  if (!anchor) return;
  if (row.recurrence === "once") return anchor >= today ? { starts_on: anchor, ends_on: row.ends_on } : undefined;
  const firstYear = Math.max(Number(today.slice(0,4)), Number(anchor.slice(0,4)));
  for (let year = firstYear; year <= firstYear + 8; year++) {
    const start = year + anchor.slice(4);
    // Skip years without the anchor's civil date (including February 29).
    if (start < today || shiftDays(start, 0) !== start) continue;
    return { starts_on: start, ends_on: row.ends_on ? shiftDays(start, daysUntil(row.ends_on, anchor)) : null };
  }
}

export const storeNames = (row: Season) => stores.filter(s => row.store_ids.includes(s.id)).map(s => s.name).join(" و") || "دون متجر محدد";
export function emptySeason(today: string): Season {
  return {
    id: "", version: 0, title: "", description: "", status: "draft", recurrence: "once",
    timezone: "Asia/Riyadh", starts_on: today, ends_on: null, store_ids: [],
    supervisor_department_ids: [], employee_ids: [], hijri_dates: [], notification_rules: [],
  };
}

export function mockSeasons(today: string): Season[] {
  const base = emptySeason(today);
  const make = (id: number, title: string, description: string, offset: number, store: number, extra: Partial<Season> = {}): Season => ({
    ...base, id: uuid(id), version: 1, title, description, status: "published",
    starts_on: shiftDays(today, offset), store_ids: [stores[store].id],
    supervisor_department_ids: [departments[0].id], ...extra,
  });
  return [
    make(11, "مهرجان الألعاب", "أيام مخصّصة لألعاب العائلة والمجموعات الجديدة في متجر خيمة الألعاب.", 12, 1,
      { ends_on: shiftDays(today, 16), employee_ids: [employees[0].id] }),
    make(12, "أسبوع الهدايا", "تشكيلة موسمية من الهدايا والتغليف الخاص في متجر الكروان.", 3, 0,
      { employee_ids: [employees[0].id], ends_on: shiftDays(today, 9), notification_rules: [{ days_before: 2, notify_at: "09:00", enabled: true }] }),
    make(13, "أيام العائلة", "فعاليات وعروض عائلية مشتركة بين المتجرين.", 24, 0,
      { store_ids: stores.map(s => s.id), supervisor_department_ids: [departments[1].id] }),
    make(14, "يوم التأسيس", "مناسبة سنوية للاحتفاء بيوم التأسيس السعودي.", 0, 0,
      { recurrence: "gregorian_annual", starts_on: "2022-02-22" }),
    make(15, "موسم الاكتشاف", "إطلاق مجموعة الألعاب التعليمية.", 40, 1, { status: "draft" }),
    make(16, "معرض الهوايات", "تشكيلة مختارة لأصحاب الهوايات.", 32, 1,
      { employee_ids: [employees[1].id], supervisor_department_ids: [departments[1].id] }),
  ];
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
