import {
  addDays,
  differenceInCalendarDays,
  endOfMonth,
  format,
  getDay,
  isAfter,
  isBefore,
  isSameDay,
  parseISO,
  startOfDay,
  startOfMonth,
} from "date-fns";
import { arSA } from "date-fns/locale";
import {
  getMonthWeekNumber,
  getMonthWeekPeriod,
  type AnnualWeek,
} from "./calculations";

export const ARABIC_DAYS = [
  "السبت",
  "الأحد",
  "الاثنين",
  "الثلاثاء",
  "الأربعاء",
  "الخميس",
  "الجمعة",
] as const;

export const ARABIC_MONTHS = [
  "يناير",
  "فبراير",
  "مارس",
  "أبريل",
  "مايو",
  "يونيو",
  "يوليو",
  "أغسطس",
  "سبتمبر",
  "أكتوبر",
  "نوفمبر",
  "ديسمبر",
] as const;

export function toISODate(date: Date): string {
  return format(date, "yyyy-MM-dd");
}

export function safeDate(value: string | Date): Date {
  return typeof value === "string" ? parseISO(value) : value;
}

export function formatArabicDate(
  value: string | Date,
  pattern = "d MMMM yyyy",
): string {
  return format(safeDate(value), pattern, { locale: arSA });
}

export function getSaturday(date: Date): Date {
  const normalized = startOfDay(date);
  const day = getDay(normalized);
  const daysSinceSaturday = (day + 1) % 7;
  return addDays(normalized, -daysSinceSaturday);
}

export function getWeekDays(anchor: Date): Date[] {
  const saturday = getSaturday(anchor);
  return Array.from({ length: 7 }, (_, index) => addDays(saturday, index));
}

export function getWeekLabel(anchor: Date): string {
  return formatAnnualWeekLabel(getMonthWeekPeriod(anchor));
}

/** الصيغة الموحدة المعتمدة لعرض الأسبوع السنوي داخل الواجهة العربية. */
export function formatAnnualWeekLabel(week: AnnualWeek): string {
  return `الأسبوع ${week.weekNumber} — من ${formatArabicDate(week.startDate, "d MMMM")} إلى ${formatArabicDate(week.endDate, "d MMMM yyyy")}`;
}

export function getWeekOfYear(date: Date): number {
  return getMonthWeekNumber(date);
}

/** @deprecated استخدم getWeekOfYear. */
export const getWeekOfMonth = getWeekOfYear;

export function monthGridDays(date: Date): Date[] {
  const first = startOfMonth(date);
  const last = endOfMonth(date);
  const start = getSaturday(first);
  const lastDay = getDay(last);
  const toFriday = (5 - lastDay + 7) % 7;
  const end = addDays(last, toFriday);
  const count = differenceInCalendarDays(end, start) + 1;
  return Array.from({ length: count }, (_, index) => addDays(start, index));
}

export function isWithinDateRange(
  value: string | Date,
  start: string | Date,
  end: string | Date,
): boolean {
  const date = startOfDay(safeDate(value));
  const startDate = startOfDay(safeDate(start));
  const endDate = startOfDay(safeDate(end));
  return (
    isSameDay(date, startDate) ||
    isSameDay(date, endDate) ||
    (isAfter(date, startDate) && isBefore(date, endDate))
  );
}

export function dayNameFromDate(value: string | Date): (typeof ARABIC_DAYS)[number] {
  const day = getDay(safeDate(value));
  return ARABIC_DAYS[(day + 1) % 7];
}
