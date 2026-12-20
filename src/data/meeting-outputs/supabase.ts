import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseBrowserClient } from "@/data/supabase/client";
import { BeginEditConflict, EditConflict, pageSize, ReceiptUnavailable, RequestKeyConflict, ReviewConflict, TransportFailure,
  type ListFilters, type MeetingRepository } from "./model";
import { mapCard, mapContext, mapDepartment, mapDetails,
  type CardRow, type ContextRow, type DepartmentRow, type DetailRow } from "./rpc-model";
import { meetingWrites } from "./rpc-writes";

const conflicts: Record<string, string> = {
  STALE_EDIT: "تغيّرت النسخة المحفوظة. بقيت تعديلاتك في المحرر.",
  STALE_SUBMISSION: "تغيّر الإرسال الذي تراجعه. افتح النسخة المحدّثة قبل اتخاذ القرار.",
  PENDING_LOCKED: "الاجتماع قيد الاعتماد ولا يقبل التعديل.",
  FINAL_APPROVED: "اعتُمد الاجتماع نهائيًا.",
  INVALID_TRANSITION: "تغيّرت حالة الاجتماع ولا تسمح بهذا الإجراء.",
  REQUEST_KEY_REUSED: "تعارض معرّف الطلب مع عملية سابقة. أعد فتح الاجتماع.",
};
function failure(name: string, status: number, code: string, message: string): Error {
  if (status === 409 && code === "PT409" && message === "MEETING_NOTIFICATION_NO_RECIPIENT")
    return new Error("تعذر إتمام الإجراء لعدم وجود مستلم مؤهل للإشعار. راجع تعيين المشرف أو حسابات الإدارة.");
  if (message === "MEETING_NOTIFICATION_DELIVERY_FAILED" && code === "P0001")
    return new Error("تعذر إيصال إشعار الاجتماع. لم يكتمل الإجراء.");
  if (!status || status >= 500 || status === 408) return new TransportFailure();
  if (status === 409 && code === "PT409" && message in conflicts) {
    if (message === "REQUEST_KEY_REUSED") return new RequestKeyConflict(conflicts[message]);
    if (name === "begin_meeting_output_edit") return new BeginEditConflict();
    if (name === "review_meeting_output") return new ReviewConflict(conflicts[message]);
    return new EditConflict(conflicts[message]);
  }
  if (status === 403 || status === 401 || code === "42501") return new ReceiptUnavailable("لا تملك الجلسة الحالية صلاحية هذا الإجراء.");
  if (code === "PT404") return new ReceiptUnavailable("الاجتماع غير موجود أو غير متاح لهذه الجلسة.");
  if (code === "22023" || code === "22P02") return new Error("تحقق من التاريخ وعناوين النقاط وملاحظة الإعادة.");
  return new ReceiptUnavailable("تعذر إتمام طلب مخرجات الاجتماعات.");
}

// Create once per authenticated page principal. Dispose on identity, role, department or route change.
export function createSupabaseMeetingRepository(actorId: string, client: SupabaseClient | null = getSupabaseBrowserClient()) {
  if (!client || !actorId) throw new Error("يتطلب فتح الاجتماعات جلسة مستخدم نشطة.");
  const activeClient = client;
  const lifetime = new AbortController();
  const ended = () => new ReceiptUnavailable("انتهت جلسة الاجتماعات. افتح الصفحة من جديد.");
  const { data: { subscription } } = client.auth.onAuthStateChange((event, session) => {
    if (event === "SIGNED_OUT" || (session && session.user.id !== actorId)) lifetime.abort();
  });
  async function call<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
    const { data: { session }, error } = await activeClient.auth.getSession();
    if (lifetime.signal.aborted || error || !session || session.user.id !== actorId) throw ended();
    // Pin this RPC to the checked session even if the shared client changes user before fetch.
    const response = await activeClient.rpc(name, args).setHeader("Authorization", "Bearer " + session.access_token)
      .abortSignal(lifetime.signal);
    if (lifetime.signal.aborted) throw ended();
    if (response.error) throw failure(name, response.status, response.error.code, response.error.message);
    return response.data as T;
  }
  async function page(filter: ListFilters, offset: number) {
    const rows = await call<CardRow[]>("list_meeting_outputs", {
      p_department_id: filter.departmentId, p_week_start: filter.week || null, p_meeting_date: filter.date || null,
      p_state: filter.status === "draft" ? "unsubmitted" : filter.status || null, p_search: filter.search || null,
      p_limit: pageSize + 1, p_offset: offset,
    });
    return { rows: rows.slice(0, pageSize).map(mapCard), nextOffset: rows.length > pageSize ? offset + pageSize : null };
  }
  const repository = {
    ...meetingWrites(call, lifetime.signal),
    sessionSignal: lifetime.signal,
    dispose() { lifetime.abort(); subscription.unsubscribe(); },
    async context() { return mapContext(await call<ContextRow>("get_meeting_output_context")); },
    async departments(week?: string) {
      const [all, current] = await Promise.all([call<DepartmentRow[]>("list_meeting_output_departments"),
        week ? call<DepartmentRow[]>("list_meeting_output_departments", { p_week_start: week }) : []]);
      const counts = new Map(current.map(d => [d.department_id, d.meeting_count]));
      return all.map(d => mapDepartment(d, week ? counts.get(d.department_id) ?? 0 : undefined));
    },
    page,
    async get(id: string) { return mapDetails(await call<DetailRow>("get_meeting_output", { p_meeting_id: id })); },
    async approved(id: string) { return mapDetails(await call<DetailRow>("get_approved_meeting_output", { p_meeting_id: id })); },
  } satisfies MeetingRepository & { dispose(): void };
  return repository;
}
