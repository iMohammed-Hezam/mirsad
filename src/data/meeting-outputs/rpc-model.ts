import type { Context, Department, Meeting, MeetingCardRow, MeetingComparison, NameSnapshot, Point, Status } from "./model";

export interface ContextRow {
  role: "department_supervisor" | "management"; department_id: string | null; today: string; week_start: string;
}
export function mapContext(row: ContextRow): Context {
  if (row.role !== "department_supervisor" && row.role !== "management") throw new Error("دور الاجتماع غير صالح.");
  return { role: row.role === "management" ? "management" : "supervisor", primaryDepartment: row.department_id,
    today: row.today, week: row.week_start };
}
export interface DepartmentRow {
  department_id: string; department_name: string; meeting_count: number; pending_count: number; returned_count: number; approved_count: number;
}
export function mapDepartment(row: DepartmentRow, currentWeekCount?: number): Department {
  return { id: row.department_id, name: row.department_name, currentWeekCount,
    counts: { total: row.meeting_count, pending: row.pending_count, returned: row.returned_count, approved: row.approved_count } };
}
interface VisibleRow {
  meeting_id: string; department_id: string; week_start: string; review_state: Exclude<Status, "draft"> | "unsubmitted";
  kind: Meeting["kind"]; meeting_date: string; edit_version: number | null; submission_no: number;
  meeting_name: string | null; display_name: string; public_ordinal: number | null; operational_week_number: number;
}
export interface CardRow extends VisibleRow { point_count: number }
interface PointRow { point_id: string; title: string; description: string | null }
interface Diff {
  meeting_name?: { previous: NameSnapshot; current: NameSnapshot };
  meeting_date: { previous: string; current: string } | null;
  added: PointRow[]; deleted: PointRow[]; modified: { previous: PointRow; current: PointRow }[];
}
export interface DetailRow extends VisibleRow {
  points: PointRow[]; return_note: string | null; reviewed_by_name: string | null; reviewed_at: string | null;
  submitted_by_name: string | null; comparison: Diff | null;
}
function visible(row: VisibleRow) {
  return { id: row.meeting_id, departmentId: row.department_id, week: row.week_start, date: row.meeting_date,
    status: row.review_state === "unsubmitted" ? "draft" as const : row.review_state, kind: row.kind,
    canEdit: row.edit_version !== null && (row.review_state === "unsubmitted" || row.review_state === "returned"),
    operational_week_number: row.operational_week_number, display_name: row.display_name };
}
export function mapCard(row: CardRow): MeetingCardRow { return { ...visible(row), pointCount: row.point_count }; }
function point(row: PointRow): Point {
  return { id: row.point_id, point_id: row.point_id, title: row.title, description: row.description ?? "" };
}
function comparison(diff: Diff | null): MeetingComparison | null {
  if (!diff) return null;
  return { ...(diff.meeting_name && { meeting_name: diff.meeting_name }),
    date: diff.meeting_date && { before: diff.meeting_date.previous, after: diff.meeting_date.current },
    points: [...diff.added.map(p => ({ kind: "added" as const, point: point(p) })),
      ...diff.modified.map(p => ({ kind: "modified" as const, point: point(p.current), old: point(p.previous) })),
      ...diff.deleted.map(p => ({ kind: "deleted" as const, point: point(p) }))] };
}
export function mapDetails(row: DetailRow): Meeting {
  return { ...visible(row), meeting_name: row.meeting_name, public_ordinal: row.public_ordinal,
    submissionNo: row.submission_no, version: row.edit_version ?? row.submission_no, points: row.points.map(point), note: row.return_note ?? undefined,
    comparison: comparison(row.comparison), submittedBy: row.submitted_by_name ?? undefined,
    approval: row.kind === "approved" && row.reviewed_at ? { by: row.reviewed_by_name ?? "", at: row.reviewed_at } : undefined };
}
