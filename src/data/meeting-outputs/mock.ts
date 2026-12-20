import { getMonthWeekPeriod } from "@/lib/calculations";
import { departments, nextOrdinal, seed, type StoredMeeting } from "./fixtures";
import { BeginEditConflict, compare, EditConflict, matchesSearch, pageSize, type MeetingComparison, type NameSnapshot, type Context, type Copy, type Meeting, type MeetingRepository, type Role } from "./model";

const ordinalWords = ["الأول", "الثاني", "الثالث", "الرابع", "الخامس", "السادس", "السابع", "الثامن", "التاسع", "العاشر"];
// PostgreSQL meeting_name_normalize trims the Unicode White_Space set at both ends.
function normalizeName(value?: string | null) {
  return value?.replace(/^\p{White_Space}+|\p{White_Space}+$/gu, "") || null;
}
function nameSnapshot(copy: Copy, ordinal: number | null, week: number): NameSnapshot {
  const meeting_name = normalizeName(copy.meeting_name);
  const title = ordinal === null ? "مسودة اجتماع" : "مخرجات الاجتماع " + (ordinalWords[ordinal - 1] ?? `رقم ${ordinal}`);
  return { meeting_name, display_name: meeting_name ?? `${title} – الأسبوع ${week}` };
}
function submittedComparison(row: StoredMeeting, week: number): MeetingComparison | null {
  if (!row.baseline || !row.submitted || row.status !== "pending") return null;
  const previous = nameSnapshot(row.baseline, row.public_ordinal, week);
  const current = nameSnapshot(row.submitted, row.public_ordinal, week);
  return {
    ...(previous.meeting_name !== current.meeting_name && { meeting_name: { previous, current } }),
    date: row.baseline.date === row.submitted.date ? null : { before: row.baseline.date, after: row.submitted.date },
    points: compare(row.baseline, row.submitted).flatMap(({ kind, point, old }) =>
      kind === "unchanged" ? [] : [{ kind, point, old }]),
  };
}

function editReceipt(row: StoredMeeting) {
  return { meeting_id: row.id, edit_version: row.editVersion, submission_no: row.submission };
}
const denied = () => new Error("الاجتماع غير متاح لهذا الإجراء.");
function validate(copy: Copy, submit: boolean, existingName?: string | null): Copy {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(copy.date) ||
      new Date(copy.date + "T12:00:00Z").toJSON()?.slice(0, 10) !== copy.date) throw new Error("اختر تاريخ اجتماع صالحًا.");
  if (submit && !copy.points.length) throw new Error("أضف نقطة واحدة على الأقل قبل الإرسال.");
  const ids = new Set<string>();
  const points = copy.points.map(({ id, title, description }) => {
    if (!title.trim()) throw new Error("عنوان كل نقطة مطلوب.");
    if (!id || ids.has(id)) throw new Error("تكرر معرّف إحدى النقاط.");
    ids.add(id);
    return { id, title: title.trim(), description: description.trim() };
  });
  const meeting_name = normalizeName(copy.meeting_name === undefined ? existingName : copy.meeting_name);
  return { meeting_name, date: copy.date, points };
}
export function createMockWorkspace(today = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Riyadh", year: "numeric", month: "2-digit", day: "2-digit",
}).format(new Date())) {
  const week = getMonthWeekPeriod(today).startDate;
  let rows = seed(today);
  let fail = false;
  function forRole(role: Role): MeetingRepository & { list(): Promise<Meeting[]> } {
    const primaryDepartment = role === "supervisor" ? "print" : null;
    const allowed = departments.filter(d => role === "management" || d.id === primaryDepartment);
    const visible = (row: StoredMeeting) => allowed.some(d => d.id === row.departmentId) &&
      (role === "supervisor" || !!row.submitted);
    function find(id: string) {
      const row = rows.find(row => row.id === id && visible(row));
      if (!row) throw denied();
      return row;
    }
    function view(row: StoredMeeting): Meeting {
      const working = role === "supervisor" ? row.working : undefined;
      const copy = working ?? row.submitted;
      const kind = working ? "working" : row.status === "approved" ? "approved" : "submitted";
      if (!copy) throw denied();
      const weekNumber = getMonthWeekPeriod(row.week).weekNumber;
      return structuredClone({ ...copy, ...nameSnapshot(copy, row.public_ordinal, weekNumber), kind, id: row.id, departmentId: row.departmentId, week: row.week,
        public_ordinal: row.public_ordinal, operational_week_number: weekNumber, status: row.status, submissionNo: row.submission, version: role === "supervisor" ? row.editVersion : row.submission,
        note: row.note, comparison: submittedComparison(row, weekNumber), approval: row.approval });
    }
    function editable(id: string) {
      const row = find(id);
      if (role !== "supervisor" || !["draft", "returned"].includes(row.status)) throw denied();
      return row;
    }
    function write(id: string, version: number, copy: Copy, submit: boolean) {
      const row = editable(id);
      if (row.editVersion !== version) throw new EditConflict();
      if (!row.working) throw denied();
      const content = validate(copy, submit, row.working.meeting_name);
      if (submit) {
        row.baseline = row.status === "returned" ? row.submitted : undefined;
        row.public_ordinal ??= nextOrdinal(rows, row.departmentId, row.week);
        row.working = undefined;
        row.submitted = content;
        row.note = undefined;
        row.status = "pending";
        row.submission++;
      } else row.working = content;
      row.editVersion++;
      return editReceipt(row);
    }
    return {
      async context(): Promise<Context> { return { role, primaryDepartment, today, week }; },
      async departments(currentWeek) {
        if (fail) { fail = false; throw new Error("تعذر تحميل الاجتماعات التجريبية."); }
        return allowed.map(d => {
          const group = rows.filter(row => visible(row) && row.departmentId === d.id);
          return { ...d, currentWeekCount: group.filter(row => row.week === currentWeek).length,
            counts: { total: group.length, pending: group.filter(r => r.status === "pending").length,
              approved: group.filter(r => r.status === "approved").length, returned: group.filter(r => r.status === "returned").length } };
        });
      },
      async page(filter, offset) {
        const all = rows.filter(visible).map(view).filter(m => m.departmentId === filter.departmentId &&
          (!filter.week || m.week === filter.week) && (!filter.date || m.date === filter.date) &&
          (!filter.status || m.status === filter.status) && matchesSearch(m, filter.search ?? ""))
          .sort((a, b) => b.week.localeCompare(a.week));
        return { rows: all.slice(offset, offset + pageSize).map(m => ({ ...m, pointCount: m.points.length })),
          nextOffset: all.length > offset + pageSize ? offset + pageSize : null };
      },
      async list() {
        if (fail) { fail = false; throw new Error("تعذر تحميل الاجتماعات التجريبية."); }
        return rows.filter(visible).map(view);
      },
      async get(id) { return view(find(id)); },
      async beginEdit(id) {
        const row = find(id);
        if (role !== "supervisor") throw denied();
        if (row.status !== "returned" || row.working || !row.submitted) throw new BeginEditConflict();
        row.working = structuredClone(row.submitted);
        row.editVersion++;
        return editReceipt(row);
      },
      async create(targetWeek, copy, submit) {
        if (!primaryDepartment) throw denied();
        if (getMonthWeekPeriod(targetWeek).startDate !== targetWeek || targetWeek > week) throw new Error("الأسبوع غير صالح.");
        const content = validate(copy, submit);
        const row: StoredMeeting = { id: crypto.randomUUID(), departmentId: primaryDepartment, week: targetWeek,
          public_ordinal: submit ? nextOrdinal(rows, primaryDepartment, targetWeek) : null,
          status: submit ? "pending" : "draft", editVersion: 1, submission: submit ? 1 : 0,
          ...(submit ? { submitted: content } : { working: content }) };
        rows.unshift(row);
        return editReceipt(row);
      },
      async save(id, version, copy) { return write(id, version, copy, false); },
      async submit(id, version, copy) { return write(id, version, copy, true); },
      async review(id, version, action) {
        const row = find(id);
        if (role !== "management" || row.status !== "pending" || !row.submitted) throw denied();
        if (row.submission !== version) throw new Error("تغيّرت النسخة المرسلة. افتح الاجتماع مجددًا.");
        if (action.decision === "returned") {
          if (!action.note.trim()) throw new Error("اكتب ملاحظة الإعادة.");
          row.note = action.note.trim();
          row.working = undefined;
        } else {
          row.approval = { by: "هند المنصور", at: today };
          row.baseline = undefined;
        }
        row.status = action.decision;
        row.editVersion++;
        return { meeting_id: id, submission_no: row.submission };
      },
      async approved(id) {
        const row = find(id);
        if (row.status !== "approved") throw denied();
        return view(row);
      },
    };
  }
  return { forRole, reset() { rows = seed(today); fail = false; },
    failNextRead() { fail = true; },
    simulateConcurrentSave(id: string) {
      const row = rows.find(row => row.id === id && row.departmentId === "print" && row.working);
      if (row?.working) {
        row.working = { ...row.working, points: [...row.working.points, { id: crypto.randomUUID(), title: "نقطة من الجلسة الأخرى", description: "" }] };
        row.editVersion++;
      }
    },
  };
}
