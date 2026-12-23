import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { Database } from "../supabase/database";
import { mapTaskPauseEntryRow, mapTaskTimeEntryRow } from "../supabase/mappers";
import { supabaseSessionKey } from "../../lib/auth-session";

const id = z.string().regex(/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/);
const time = z.iso.datetime({ offset: true });
const integer = z.int().nonnegative();
const PAGE_SIZE = 1000;
const interval = z.object({ id, started_at: time });
const totals = z.object({ entry_count: integer, pause_count: integer, work_seconds: integer, pause_seconds: integer });
const owner = totals.extend({
  profile_id: id,
  first_entry_at: time.nullable(),
  last_interval_at: time,
  active_entries: z.array(interval),
  active_pauses: z.array(interval),
});
const summary = totals.extend({ task_id: id, subject_id: id, as_of: time, owners: z.array(owner) });
const digest = z.string().regex(/^[0-9a-f]{64}$/);
const row = interval.extend({ task_id: id, profile_id: id, duration_seconds: integer, created_at: time });
const entry = row.extend({ stopped_at: time.nullable() });
const pause = row.extend({ ended_at: time.nullable() });
const page = z.object({ task_id: id, subject_id: id, proof: digest }).and(z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("entries"), rows: z.array(entry) }),
  z.object({ kind: z.literal("pauses"), rows: z.array(pause) }),
]));
const verifier = z.object({ summary, entries: z.array(digest), pauses: z.array(digest) });
export type TimerSummary = z.infer<typeof summary>;
type Client = SupabaseClient<Database>;
class RetryableHistoryError extends Error {}
const changed = () => new RetryableHistoryError("تغيّر سجل المؤقت. أعد المحاولة.");
const denied = () => new Error("تغيّرت جلسة المستخدم أو صلاحية قراءة المؤقت.");
function checkSummary(s: TimerSummary, task: string, user: string) {
  if (s.task_id !== task || s.subject_id !== user) throw denied();
  if (new Set(s.owners.map(o => o.profile_id)).size !== s.owners.length ||
      s.owners.some(o => o.active_entries.length > o.entry_count || o.active_pauses.length > o.pause_count)) throw changed();
  for (const key of ["entry_count", "pause_count", "work_seconds", "pause_seconds"] as const) {
    if (s[key] !== s.owners.reduce((n, o) => n + o[key], 0)) throw changed();
  }
  return s;
}
async function bind(client: Client, current: (subject: string) => boolean) {
  const session = async () => {
    const result = await client.auth.getSession();
    if (result.error || !result.data.session || !current(result.data.session.user.id)) throw denied();
    return result.data.session;
  };
  const initial = await session();
  const key = supabaseSessionKey(initial.access_token);
  async function check() {
    const active = await session();
    if (active.user.id !== initial.user.id || supabaseSessionKey(active.access_token) !== key) throw denied();
  }
  return { user: initial.user.id, check, bearer: `Bearer ${initial.access_token}` };
}
type Owner = Awaited<ReturnType<typeof bind>>;
function response(r: { data: unknown; status: number; error: { message: string; code: string } | null }) {
  if (r.error) {
    if ([401, 403].includes(r.status) || r.error.code === "42501") throw denied();
    if (!r.status || r.status >= 500 || r.status === 429) {
      throw new RetryableHistoryError("تعذّر تحميل سجل المؤقت. أعد المحاولة.");
    }
    throw new Error("تعذّرت قراءة بيانات المؤقت.");
  }
  return r.data;
}
function parseResponse<T>(schema: z.ZodType<T>, data: unknown): T {
  const parsed = schema.safeParse(data);
  if (!parsed.success) throw new Error("تعذّر التحقق من بيانات المؤقت. أعد المحاولة.");
  return parsed.data;
}

async function readSummary(client: Client, task: string, auth: Owner) {
  const result = await client.rpc("read_task_timer_summary", { p_task_id: task })
    .setHeader("Authorization", auth.bearer)
    .retry(false);
  await auth.check();
  return checkSummary(parseResponse(summary, response(result)), task, auth.user);
}
export async function readTimerSummary(client: Client, task: string, current: (subject: string) => boolean) {
  return readSummary(client, task, await bind(client, current));
}

export async function readVerifiedTimerHistory(
  client: Client,
  task: string,
  current: (subject: string) => boolean,
  initialSummary?: () => Promise<TimerSummary | undefined>,
) {
  const auth = await bind(client, current);
  // Each attempt owns its buffers. Only the final statement can release these rows.
  async function attempt(sharedSummary?: () => Promise<TimerSummary | undefined>) {
    await auth.check();
    const first = (await sharedSummary?.()) ?? await readSummary(client, task, auth);
    await auth.check();
    checkSummary(first, task, auth.user);
    const timeEntries = [];
    const timePauses = [];
    const proofs: Record<"entries" | "pauses", string[]> = { entries: [], pauses: [] };
    for (const kind of ["entries", "pauses"] as const) {
      const count = kind === "entries" ? first.entry_count : first.pause_count;
      let after: string | undefined;
      for (let n = 0; n < count; n += PAGE_SIZE) {
        await auth.check();
        const result = await client.rpc("read_task_timer_history", { p_task_id: task, p_kind: kind, p_after_id: after })
          .setHeader("Authorization", auth.bearer).retry(false);
        await auth.check();
        const data = response(result);
        if (data && typeof data === "object" && "proof" in data && data.proof === null) throw changed();
        const p = parseResponse(page, data);
        if (p.task_id !== task || p.subject_id !== auth.user || p.kind !== kind) throw denied();
        if (p.rows.length !== Math.min(PAGE_SIZE, count - n)) throw changed();
        for (const item of p.rows) {
          if (item.task_id !== task || (after && item.id <= after)) throw changed();
          after = item.id;
          if ("stopped_at" in item) timeEntries.push(mapTaskTimeEntryRow(item));
          else timePauses.push(mapTaskPauseEntryRow(item));
        }
        proofs[kind].push(p.proof);
      }
    }
    const result = await client.rpc("read_task_timer_history", { p_task_id: task, p_kind: "verify" })
      .setHeader("Authorization", auth.bearer)
      .retry(false);
    await auth.check();
    const final = parseResponse(verifier, response(result));
    const verified = checkSummary(final.summary, task, auth.user);
    if (verified.entry_count !== timeEntries.length || verified.pause_count !== timePauses.length) throw changed();
    for (const kind of ["entries", "pauses"] as const) {
      const received = proofs[kind];
      const expected = final[kind];
      if (expected.length !== received.length || expected.some((proof, i) => proof !== received[i])) {
        throw changed();
      }
    }
    return { summary: verified, timeEntries, timePauses };
  }

  try {
    return await attempt(initialSummary);
  } catch (error) {
    if (!(error instanceof RetryableHistoryError)) throw error;
    await new Promise(resolve => setTimeout(resolve, 50 + Math.random() * 100));
    return attempt();
  }
}
