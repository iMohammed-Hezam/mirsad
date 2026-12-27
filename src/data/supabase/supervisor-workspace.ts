import type { Session } from "@supabase/supabase-js";
import { z } from "zod";
import { supabaseLoginId } from "../../lib/supabase-login-id";
import { mapProfileRow } from "./mappers";
import type { WorkspaceRows } from "./snapshot";
import { workspaceRowSchemas } from "./supervisor-workspace-schema";

const keys = Object.keys(workspaceRowSchemas) as (keyof WorkspaceRows)[];
const uuid = z.string().regex(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i);
const referenceSchema = z.strictObject({
  context: z.strictObject({
    version: z.literal(1), scope: z.literal("supervisor_legacy"),
    subject: uuid, session: uuid, department: uuid, memberships: z.array(uuid), date: z.iso.date(),
  }),
  collections: z.record(z.enum(keys), z.string().regex(/^[a-f0-9]{64}$/)),
});
type Reference = z.infer<typeof referenceSchema>;
export interface SupervisorBinding {
  reference: Reference;
  rows: WorkspaceRows;
}

export class SupervisorIneligible extends Error {}
export class WorkspaceReadUnavailable extends Error {}
export class WorkspaceUnavailable extends Error {}
const invalid = () => new Error("تعذّر التحقق من اكتمال بيانات مساحة القسم.");
const envelope = z.strictObject({
  status: z.enum(["full", "verified"]), reference: referenceSchema, data: z.record(z.string(), z.unknown()),
});
const terminal = z.strictObject({ status: z.enum(["reset_required", "ineligible"]) });

function sameIds(a: string[], b: string[]) {
  return a.length === b.length && a.every((id, i) => id === b[i]);
}

export function bindWorkspace(value: unknown, prior: SupervisorBinding | null, subject: string, session: string) {
  const validated = envelope.safeParse(value);
  if (!validated.success) throw invalid();
  const { status, reference, data } = validated.data;
  const context = reference.context;
  if (context.subject !== subject || context.session !== session || status !== (prior ? "verified" : "full") ||
      !context.memberships.every((id, i, ids) => !i || ids[i - 1] < id)) throw invalid();
  if (prior) {
    const old = prior.reference.context;
    if (old.department !== context.department || old.date !== context.date ||
        !sameIds(old.memberships, context.memberships)) throw invalid();
  }
  const changed = keys.filter(k => !prior || reference.collections[k] !== prior.reference.collections[k]);
  if (changed.length !== Object.keys(data).length || !changed.every(k => Object.hasOwn(data, k))) throw invalid();
  const rows = changed.length ? { ...prior?.rows } : prior?.rows;
  if (!rows) throw invalid();
  for (const key of changed) {
    const collection = data[key];
    if (!Array.isArray(collection)) throw invalid();
    const seen = new Set<string>();
    for (const row of collection) {
      if (!workspaceRowSchemas[key].safeParse(row).success) throw invalid();
      const id = key === "task_message_mentions" ? row.message_id + "/" + row.profile_id :
        key === "task_thread_reads" ? row.task_id + "/" + row.profile_id : row.id;
      if (seen.has(id)) throw invalid();
      seen.add(id);
    }
    Object.assign(rows, { [key]: collection });
  }
  // Each key was validated above or came from the same previously validated binding.
  const complete = rows as WorkspaceRows;
  const profile = complete.profiles.find(row => row.id === subject);
  const memberships = complete.profile_departments.filter(row => row.profile_id === subject)
    .map(row => row.department_id).sort();
  if (!profile?.is_active || profile.role !== "department_supervisor" || profile.department_id !== context.department ||
      !complete.departments.some(row => row.id === context.department) || !sameIds(context.memberships, memberships) ||
      complete.system_settings.length !== 1 || !complete.system_settings[0].singleton) throw invalid();
  return { binding: { reference, rows: complete }, user: mapProfileRow(profile, memberships) };
}

export async function acquireSupervisorWorkspace(
  session: Session, retained: SupervisorBinding | null, signal: AbortSignal, discard: () => void, confirmResetOwner: () => Promise<void>,
) {
  const sessionId = supabaseLoginId(session);
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/+$/, "");
  const apikey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!sessionId || !url || !apikey) throw invalid();
  const headers = { apikey, Authorization: `Bearer ${session.access_token}`, "Content-Type": "application/json" };
  const options = { headers, signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]), cache: "no-store" as const, redirect: "error" as const };
  let prior = retained;
  for (let attempt = 0; attempt < 2; attempt++) {
    const [auth, rpc] = await Promise.all([
      fetch(url + "/auth/v1/user", options),
      fetch(url + "/rest/v1/rpc/read_supervisor_workspace", {
        ...options, method: "POST", body: JSON.stringify(prior ? { p_reference: prior.reference } : {}),
      }),
    ]);
    if (!auth.ok || !z.object({ id: z.literal(session.user.id) }).safeParse(await auth.json()).success) throw invalid();
    const body: unknown = await rpc.json();
    signal.throwIfAborted();
    if (!rpc.ok) {
      if (rpc.status === 404 && typeof body === "object" && body && "code" in body && body.code === "PGRST202") {
        throw new WorkspaceUnavailable();
      }
      if (rpc.status >= 500) throw new WorkspaceReadUnavailable("تعذّر تحميل بيانات مساحة القسم.");
      throw invalid();
    }
    const end = terminal.safeParse(body);
    if (!end.success) {
      const start = performance.now();
      const result = bindWorkspace(body, prior, session.user.id, sessionId);
      performance.measure("munjaz:supervisor-workspace-bind", { start, end: performance.now() });
      performance.clearMeasures("munjaz:supervisor-workspace-bind");
      return result;
    }
    discard();
    if (end.data.status === "ineligible") throw new SupervisorIneligible();
    if (!prior || attempt) throw invalid();
    await confirmResetOwner();
    signal.throwIfAborted();
    prior = null;
  }
  throw invalid();
}
