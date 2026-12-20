import { getMonthWeekPeriod, getYearWeeks } from "@/lib/calculations";

export type Role = "supervisor" | "management";
export type Status = "draft" | "pending" | "returned" | "approved";
export const labels: Record<Status, string> = {
  draft: "مسودة", pending: "بانتظار الاعتماد", returned: "معاد للتعديل", approved: "معتمد",
};
export interface Department { id: string; name: string; supervisor?: string; counts?: { total: number; pending: number; returned: number; approved: number }; currentWeekCount?: number }
export interface Point { id: string; point_id?: string; title: string; description: string }
export interface Copy { meeting_name?: string | null; date: string; points: Point[] }
export interface Meeting extends Copy {
  id: string;
  departmentId: string;
  kind: "working" | "submitted" | "approved";
  week: string;
  meeting_name: string | null;
  display_name: string;
  public_ordinal: number | null;
  operational_week_number: number;
  status: Status;
  version: number;
  canEdit?: boolean;
  submittedBy?: string;
  submissionNo?: number;
  note?: string;
  comparison: MeetingComparison | null;
  approval?: { by: string; at: string };
}
export type MeetingCardRow = Pick<Meeting, "id" | "departmentId" | "status" | "kind" | "week" | "date" | "display_name" | "operational_week_number" | "canEdit"> & { pointCount: number };
export interface ListFilters { departmentId: string; week?: string; date?: string; status?: Status; search?: string }
export const pageSize = 25;
export interface MeetingPageResult { rows: MeetingCardRow[]; nextOffset: number | null }
export interface Context {
  role: Role;
  primaryDepartment: string | null;
  today: string;
  week: string;
}
export type Review = { decision: "approved" } | { decision: "returned"; note: string };

export interface WriteReceipt {
  meeting_id: string;
  submission_no: number;
}
export interface EditReceipt extends WriteReceipt {
  edit_version: number;
  added_points?: Record<string, string>;
}
// The UI adapter orchestrates writes. Read methods return visible snapshots.
export interface MeetingRepository {
  readonly sessionSignal?: AbortSignal;
  context(): Promise<Context>;
  departments(week?: string): Promise<Department[]>;
  page(filters: ListFilters, offset: number): Promise<MeetingPageResult>;
  get(id: string): Promise<Meeting>;
  beginEdit(id: string, version?: number): Promise<EditReceipt>;
  create(week: string, copy: Copy, submit: boolean, intent?: object): Promise<EditReceipt>;
  save(id: string, version: number, copy: Copy, intent?: object): Promise<EditReceipt>;
  submit(id: string, version: number, copy: Copy, intent?: object): Promise<EditReceipt>;
  review(id: string, version: number, decision: Review, intent?: object): Promise<WriteReceipt>;
  approved(id: string): Promise<Meeting>;
}
export class EditConflict extends Error {
  meetingId?: string;
  constructor(message = "تغيّرت النسخة المحفوظة. بقيت تعديلاتك هنا ويمكنك حفظها كمسودة اجتماع مستقل.") { super(message); }
}
// The adapter maps review_state "unsubmitted" to status "draft".
export function isEditableWorkingCopy(meeting: Meeting) {
  return meeting.canEdit !== false && meeting.kind === "working" && (meeting.status === "draft" || meeting.status === "returned");
}
export class BeginEditConflict extends Error {
  constructor() { super("الاجتماع غير متاح لبدء نسخة تعديل جديدة."); }
}

export async function readMeetingDetails(repo: MeetingRepository, listed: Pick<Meeting, "id" | "status">) {
  if (listed.status === "approved") return repo.approved(listed.id);
  const latest = await repo.get(listed.id);
  return latest.status === "approved" ? repo.approved(listed.id) : latest;
}

// Scope in-flight reads and writes to one authorized repository instance.
export function createMeetingEditReader(repo: MeetingRepository, invalidateList: () => void) {
  const opening = new Map<string, Promise<Meeting>>();
  async function read(id: string, stillRequested: () => boolean) {
    const latest = await repo.get(id);
    if (latest.status !== "returned" || latest.kind !== "submitted" || latest.canEdit === false || !stillRequested()) return latest;
    try {
      await repo.beginEdit(id, latest.version);
    } catch (error) {
      if (!(error instanceof BeginEditConflict)) throw error;
      invalidateList();
      const current = await repo.get(id);
      if (current.status === "returned" && current.kind === "submitted") throw error;
      return current;
    }
    invalidateList();
    return repo.get(id);
  }
  return (id: string, stillRequested: () => boolean) => {
    const pending = opening.get(id);
    if (pending) return pending;
    const request = read(id, stillRequested).finally(() => opening.delete(id));
    opening.set(id, request);
    return request;
  };
}
export function weeksFor(today: string) {
  const { year } = getMonthWeekPeriod(today);
  return [...(year > 2020 ? getYearWeeks(year - 1) : []), ...getYearWeeks(year)]
    .filter(week => week.startDate <= today).reverse();
}
export function compare(previous: Copy, current: Copy) {
  const before = new Map(previous.points.map(point => [point.id, point]));
  const after = new Set(current.points.map(point => point.id));
  const changes = current.points.map(point => {
    const old = before.get(point.id);
    const kind = !old ? "added" : old.title !== point.title || old.description !== point.description ? "modified" : "unchanged";
    return { kind, point, old } as const;
  });
  return [...changes, ...previous.points.filter(point => !after.has(point.id))
    .map(point => ({ kind: "deleted", point, old: point } as const))];
}

export function matchesSearch(meeting: Meeting, search: string) {
  const query = search.replace(/^ +| +$/g, "").toLowerCase();
  return !query || !!meeting.meeting_name?.toLowerCase().includes(query) ||
    meeting.points.some(point => point.title.toLowerCase().includes(query) || point.description.toLowerCase().includes(query));
}

export type NameSnapshot = Pick<Meeting, "meeting_name" | "display_name">;
export interface MeetingComparison {
  meeting_name?: { previous: NameSnapshot; current: NameSnapshot };
  date: { before: string; after: string } | null;
  points: { kind: "added" | "modified" | "deleted"; point: Point; old?: Point }[];
}

export class TransportFailure extends Error {
  retry?: () => Promise<WriteReceipt>;
  constructor(message = "تعذّر تأكيد وصول الطلب. أعد المحاولة لاستكمال العملية نفسها.") { super(message); }
}
export class ReviewConflict extends Error {}
// Denial or gateway failure can precede the database receipt lookup.
export class ReceiptUnavailable extends Error {}
export class RequestKeyConflict extends Error {}
