import { ReceiptUnavailable, TransportFailure, type Copy, type EditReceipt, type Review, type WriteReceipt } from "./model";

export type RpcCall = <T>(name: string, args: Record<string, unknown>) => Promise<T>;
interface Step { ambiguous: boolean; name: string; args: Record<string, unknown>; fingerprint: string }
interface Operation {
  signal?: AbortSignal;
  pending?: Step;
  uncertainInput?: string;
  running?: { fingerprint: string; promise: Promise<WriteReceipt> };
  created?: EditReceipt;
  saved?: EditReceipt;
  savedInput?: string;
  result?: WriteReceipt;
  completedInput?: string;
  target?: string;
  ids: Map<string, string>;
}
export function meetingWrites(call: RpcCall, session: AbortSignal) {
  const operations = new WeakMap<object, Operation>();
  const pointIds = new Map<string, Map<string, string>>();
  const begins = new Map<string, object>();
  async function run<T extends WriteReceipt>(intent: object, target: string, input: unknown, perform: (op: Operation) => Promise<T>): Promise<T> {
    session.throwIfAborted();
    const op: Operation = operations.get(intent) ?? { ids: new Map() };
    operations.set(intent, op);
    if ("signal" in intent && intent.signal instanceof AbortSignal) op.signal = intent.signal;
    if (op.target && op.target !== target) throw new Error("استكمل العملية الأصلية قبل بدء إجراء آخر.");
    op.target = target;
    const fingerprint = JSON.stringify(input);
    if (op.uncertainInput && op.uncertainInput !== fingerprint) throw new TransportFailure();
    if (op.running || op.result) {
      if (fingerprint !== (op.running?.fingerprint ?? op.completedInput)) throw new Error("بدأ إجراء آخر بهذه النسخة.");
      return (op.running?.promise ?? Promise.resolve(op.result)) as Promise<T>;
    }
    const promise = perform(op).then(result => {
      session.throwIfAborted();
      op.uncertainInput = undefined;
      op.result = result;
      op.completedInput = fingerprint;
      return result;
    }).catch(error => {
      op.uncertainInput = error instanceof TransportFailure ? fingerprint : undefined;
      if (error instanceof TransportFailure) error.retry = () => run(intent, target, input, perform);
      if (op.created && error instanceof Error) Object.assign(error, { meetingId: op.created.meeting_id });
      throw error;
    }).finally(() => { op.running = undefined; });
    op.running = { fingerprint, promise };
    return promise;
  }
  async function step<T extends WriteReceipt>(op: Operation, name: string, args: Record<string, unknown>): Promise<T> {
    op.signal?.throwIfAborted();
    const fingerprint = JSON.stringify(args);
    if (op.pending && (op.pending.name !== name || op.pending.fingerprint !== fingerprint))
      throw new TransportFailure();
    const pending = op.pending ?? { ambiguous: false, name, fingerprint, args: { ...structuredClone(args), p_request_id: crypto.randomUUID() } };
    op.pending = pending;
    try {
      let receipt: T;
      try { receipt = await call<T>(name, pending.args); }
      catch (error) {
        if (!(error instanceof TransportFailure)) throw error;
        pending.ambiguous = true;
        op.signal?.throwIfAborted();
        receipt = await call<T>(name, pending.args);
      }
      op.pending = undefined;
      return receipt;
    } catch (error) {
      if (pending.ambiguous && error instanceof ReceiptUnavailable) {
        throw new TransportFailure(error.message + " بقيت نتيجة العملية الأصلية غير مؤكدة.");
      }
      if (!(error instanceof TransportFailure)) op.pending = undefined;
      throw error;
    }
  }
  function persist(id: string | null, version: number, week: string | null, copy: Copy, submit: boolean, intent: object) {
    // Snapshot the full ordered collection before the first asynchronous step.
    const input = structuredClone(copy);
    return run(intent, id ?? "create:" + week, [version, input, submit], async op => {
      if (id === null && !op.created) op.created = await step<EditReceipt>(op, "create_meeting_output_with_name",
        { p_week_start: week, p_meeting_date: input.date, p_meeting_name: input.meeting_name ?? null });
      const meetingId = id ?? op.created!.meeting_id;
      const signature = JSON.stringify(input);
      if (!op.saved || op.savedInput !== signature) {
        const points = input.points.map(p => {
          const existing = op.ids.get(p.id) ?? (id === null ? undefined : p.point_id ?? pointIds.get(id)?.get(p.id));
          return { ...(existing ? { point_id: existing } : { client_id: p.id }), title: p.title, description: p.description };
        });
        // Legacy callers omitting a name explicitly request the preserving save signature.
        const named = input.meeting_name !== undefined;
        const receipt = await step<EditReceipt>(op, named ? "save_meeting_output_working_with_name" : "save_meeting_output_working", {
          p_meeting_id: meetingId, p_expected_edit_version: op.saved?.edit_version ?? op.created?.edit_version ?? version,
          p_meeting_date: input.date, p_points: points, ...(named && { p_meeting_name: input.meeting_name }),
        });
        for (const [clientId, pointId] of Object.entries(receipt.added_points ?? {})) op.ids.set(clientId, pointId);
        const active = new Map<string, string>();
        for (const p of input.points) {
          const mapped = op.ids.get(p.id) ?? pointIds.get(meetingId)?.get(p.id);
          if (mapped) active.set(p.id, mapped);
        }
        pointIds.set(meetingId, active);
        op.saved = receipt;
        op.savedInput = signature;
      }
      if (!submit) return op.saved;
      const result = await step<EditReceipt>(op, "submit_meeting_output",
        { p_meeting_id: meetingId, p_expected_edit_version: op.saved.edit_version });
      pointIds.delete(meetingId);
      return { ...result, added_points: Object.fromEntries(op.ids) };
    });
  }
  return {
    create: (week: string, copy: Copy, submit: boolean, intent = {}) => persist(null, 0, week, copy, submit, intent),
    save: (id: string, version: number, copy: Copy, intent = {}) => persist(id, version, null, copy, false, intent),
    submit: (id: string, version: number, copy: Copy, intent = {}) => persist(id, version, null, copy, true, intent),
    async beginEdit(id: string, version?: number) {
      const key = id + "/" + version;
      const intent = begins.get(key) ?? {};
      begins.set(key, intent);
      try {
        const result = await run(intent, id, [], op => step<EditReceipt>(op, "begin_meeting_output_edit", { p_meeting_id: id }));
        begins.delete(key);
        return result;
      } catch (error) { if (!(error instanceof TransportFailure)) begins.delete(key); throw error; }
    },
    review(id: string, version: number, decision: Review, intent = {}) {
      return run(intent, id, [version, decision], op => step<WriteReceipt>(op, "review_meeting_output", {
        p_meeting_id: id, p_expected_submission_no: version, p_decision: decision.decision === "approved" ? "approve" : "return",
        p_return_note: decision.decision === "returned" ? decision.note : null,
      }));
    },
  };
}
