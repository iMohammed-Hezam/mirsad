import { weeksFor, type Copy, type Department, type Meeting } from "./model";

export const departments: Department[] = [
  { id: "print", name: "الطباعة", supervisor: "نورة العتيبي" },
  { id: "service", name: "خدمة العملاء", supervisor: "خالد الحربي" },
  { id: "marketing", name: "التسويق", supervisor: "سارة القحطاني" },
  { id: "warehouse", name: "المستودعات", supervisor: "عبدالله الدوسري" },
  { id: "hr", name: "الموارد البشرية", supervisor: "ريم السالم" },
  { id: "store", name: "المتجر الإلكتروني", supervisor: "فهد المطيري" },
];
export interface StoredMeeting {
  id: string; departmentId: string; week: string; status: Meeting["status"];
  public_ordinal: number | null;
  editVersion: number; submission: number;
  working?: Copy; submitted?: Copy; baseline?: Copy;
  note?: string; approval?: Meeting["approval"];
}
// Only a successful first submission consumes a number within its department/week.
export function nextOrdinal(rows: StoredMeeting[], departmentId: string, week: string) {
  return rows.reduce((max, row) => row.departmentId === departmentId && row.week === week
    ? Math.max(max, row.public_ordinal ?? 0) : max, 0) + 1;
}
export function seed(today: string): StoredMeeting[] {
  const [now, last, older] = weeksFor(today);
  const rows: StoredMeeting[] = [];
  function add(id: string, departmentId: string, status: Meeting["status"], titles: string[][], week = now, name?: string) {
    const content: Copy = { meeting_name: name ?? null, date: week.startDate, points: titles.map(([title, description = ""], i) => ({ id: id + "-" + i, title, description })) };
    const row: StoredMeeting = { id, departmentId, week: week.startDate, status,
      public_ordinal: status === "draft" ? null : nextOrdinal(rows, departmentId, week.startDate),
      editVersion: 1, submission: status === "draft" ? 0 : 1 };
    if (status !== "draft") row.submitted = content;
    if (status === "draft") row.working = structuredClone(content);
    if (status === "approved") row.approval = { by: "هند المنصور", at: week.startDate };
    rows.push(row);
    return row;
  }
  add("proofs", "print", "draft", [["تجربة ورق التغليف", "مراجعة ملمس العينة قبل اعتماد الدفعة."]], now, "مراجعة خامات التغليف");
  const returned = add("colors", "print", "returned", [["توحيد مرجع الألوان", "تثبيت عينة لونية لكل إصدار."], ["مراجعة البروفة النهائية"]]);
  returned.note = "يرجى توضيح طريقة مطابقة الألوان قبل الطباعة.";
  const revised = add("stock", "print", "pending", [["فحص عينات الورق", "مطابقة السماكة مع سجل الاستلام."], ["ترقيم دفعات الطباعة"], ["حفظ نسخة من البروفة"]], now, "اجتماع تحسين جودة الطباعة");
  revised.submission = 2;
  revised.baseline = { meeting_name: "مراجعة عينات الطباعة", date: last.endDate, points: [
    { ...revised.submitted!.points[0], description: "مطابقة السماكة." },
    revised.submitted!.points[1], { id: "removed", title: "إعادة فرز العينات", description: "" },
  ] };
  add("finish", "print", "approved", [["مراجعة جودة القص", "فحص الحواف ومحاذاة علامات القص قبل التغليف."]], last);
  add("ink", "print", "approved", [["مقارنة أحبار الطباعة"]], older);
  add("responses", "service", "pending", [["مراجعة الردود المتكررة", "جمع الأسئلة المتكررة حول مواعيد الشحن."]]);
  add("campaign", "marketing", "approved", [["مراجعة محتوى الحملة", "اعتماد الصياغة الموحدة لرسائل الموسم."]]);
  add("racks", "warehouse", "pending", [["ترقيم مواقع التخزين"]]);
  add("induction", "hr", "approved", [["مراجعة دليل التهيئة"]], last);
  add("catalog", "store", "draft", [["مراجعة صور الكتالوج"]]);
  return rows;
}
