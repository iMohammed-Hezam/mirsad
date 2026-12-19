import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { WEEK_DAYS } from "@/types";
import { getWeekDayFromDate } from "@/lib/calculations";
import {
  emptyPlan,
  planDates,
  type PlanPerson,
  type PlanTask,
  type RoutineTask,
  type WeeklyPlan,
} from "./weekly-plan";

const revisionSchema = z.object({
  id: z.string(),
  version: z.number(),
  prepared_by: z.string(),
  revision_no: z.number(),
  plan_id: z.string(),
  submitted_at: z.string().nullable(),
  decision: z.enum(["approved", "returned"]).nullable(),
  review_note: z.string().nullable(),
});
const label = z.object({ full_name: z.string() }).nullable();
const count = z.array(z.object({ count: z.number() }));
const header = z.object({
  department_id: z.string(),
  week_start: z.string(),
  rounds: z.array(
    revisionSchema.extend({ author: label, objectives: count, items: count, routines: count }),
  ),
});
const revisionFields = "id,version,prepared_by,plan_id,revision_no,submitted_at,decision,review_note";
const objective = z.object({
  id: z.string(),
  title: z.string(),
  owner_id: z.string().nullable(),
  owner: label,
  publication: z.object({ goal_id: z.string().nullable() }).nullable(),
});
const item = z.object({
  id: z.string(),
  title: z.string(),
  objective_id: z.string().nullable(),
  assignee_id: z.string().nullable(),
  person: label,
  execution_date: z.string().nullable(),
  schedule: z.enum(["single", "daily", "weekdays"]),
  weekday_mask: z.number().nullable(),
});
const weekBits = WEEK_DAYS.map((_, index) => 1 << ((index + 6) % 7));
const profile = z.object({
  id: z.string(),
  full_name: z.string(),
  role: z.string(),
  department_id: z.string().nullable(),
});
export type Directory = { owners: PlanPerson[]; members: PlanPerson[] };
type Revision = z.infer<typeof revisionSchema>;
type Result = { data: unknown; error: { code?: string; message: string } | null };

async function result(query: PromiseLike<Result>) {
  const response = await query;
  if (response.error)
    throw Object.assign(new Error(response.error.message), { code: response.error.code });
  return response.data;
}

async function pages<T>(schema: z.ZodType<T>, read: (from: number, to: number) => PromiseLike<Result>) {
  const rows: T[] = [];
  for (let from = 0; ; from += 100) {
    const page = z.array(schema).parse(await result(read(from, from + 99)));
    rows.push(...page);
    if (page.length < 100) return rows;
  }
}

function stamp(plan: WeeklyPlan, r: Revision): WeeklyPlan {
  return {
    ...plan,
    revision: { id: r.id, version: r.version, authorId: r.prepared_by },
    status: r.decision ?? (r.submitted_at ? "pending" : "draft"),
    reviewNote: r.review_note ?? "",
  };
}

export function planPayload(base: WeeklyPlan, edited: WeeklyPlan) {
  const saved = new Set(
    [...base.objectives, ...base.routines, ...base.objectives.flatMap((o) => o.tasks)].map(
      (row) => row.id,
    ),
  );
  const key = (id: string) => (saved.has(id) ? { id } : {});
  const task = (t: PlanTask) => ({
    ...key(t.id),
    title: t.title.trim(),
    assignee_id: t.assignee || null,
  });
  return {
    p_objectives: edited.objectives.map((o) => ({
      ...key(o.id),
      title: o.title.trim(),
      owner_id: o.ownerId || null,
      tasks: o.tasks.map((t) => ({ ...task(t), execution_date: t.date || null })),
    })),
    p_routines: edited.routines.map((t) => ({
      ...task(t),
      schedule: t.schedule.mode,
      execution_date: t.schedule.mode === "single" ? t.date || null : null,
      weekday_mask:
        t.schedule.mode === "weekdays"
          ? t.schedule.days.reduce((mask, d) => mask | weekBits[WEEK_DAYS.indexOf(d)], 0) || null
          : null,
    })),
  };
}

export function liveValidation(plan: WeeklyPlan, submit: boolean) {
  const tasks = [...plan.routines, ...plan.objectives.flatMap((o) => o.tasks)];
  if (
    [...tasks, ...plan.objectives].some(
      (row) => row.title.trim().length < 3 || row.title.trim().length > 240,
    )
  )
    return "يجب أن يكون طول كل اسم بين 3 و240 حرفًا.";
  if (!submit) return "";
  if (!tasks.length) return "أضف مهمة واحدة على الأقل قبل الرفع.";
  if (plan.objectives.some((o) => !o.ownerId || !o.tasks.length))
    return "حدد مسؤولًا ومهمة واحدة على الأقل لكل هدف.";
  if (tasks.some((t) => !t.assignee)) return "حدد المنفذ لكل مهمة.";
  const dates = planDates(plan.start);
  const days = dates.map(getWeekDayFromDate);
  if (
    plan.objectives.some((o) => o.tasks.some((t) => !dates.includes(t.date))) ||
    plan.routines.some(
      (t) =>
        (t.schedule.mode === "single" && !dates.includes(t.date)) ||
        (t.schedule.mode === "weekdays" &&
          (!t.schedule.days.length || t.schedule.days.some((d) => !days.includes(d)))),
    )
  )
    return "صحح تواريخ التنفيذ والأيام المحددة لتوافق الأسبوع.";
  return "";
}

export class WeeklyPlanStore {
  private pending = new Map<string, Promise<unknown>>();
  constructor(
    private client: SupabaseClient,
    private actor: string,
    private management: boolean,
  ) {}
  private async verify() {
    const { data, error } = await this.client.auth.getSession();
    if (error || data.session?.user.id !== this.actor) throw new Error("تغيرت جلسة المستخدم.");
  }
  private read<T>(key: string, operation: () => Promise<T>): Promise<T> {
    const inFlight = this.pending.get(key) as Promise<T> | undefined;
    if (inFlight) return inFlight;
    const job = this.verify()
      .then(operation)
      .then(async (value) => {
        await this.verify();
        return value;
      })
      .finally(() => this.pending.delete(key));
    this.pending.set(key, job);
    return job;
  }
  departments(ids: string[]) {
    return this.read("departments", () =>
      pages(z.object({ id: z.string(), name: z.string() }), (a, b) => {
        const q = this.client.from("departments").select("id,name").eq("is_active", true);
        return (this.management ? q : q.in("id", ids)).order("display_order").order("id").range(a, b);
      }),
    );
  }
  register(departments: string[], start?: string) {
    return this.read("register/" + departments.join(",") + "/" + (start ?? ""), async () => {
      const heads = await pages(header, (a, b) => {
        let q = this.client
          .from("weekly_plans")
          .select(
            `department_id,week_start,rounds:weekly_plan_revisions(${revisionFields},author:profiles!prepared_by(full_name),objectives:weekly_plan_objectives(count),items:weekly_plan_items(count),routines:weekly_plan_items(count))`,
          )
          .is("rounds.routines.objective_id", null)
          .in("department_id", departments);
        if (start) q = q.eq("week_start", start);
        if (this.management) q = q.not("rounds.submitted_at", "is", null);
        return q
          .order("week_start", { ascending: false })
          .order("id")
          .order("revision_no", { referencedTable: "rounds", ascending: false })
          .limit(1, { referencedTable: "rounds" })
          .range(a, b);
      });
      return heads.flatMap((h) => {
        const r = h.rounds[0];
        if (!r) return [];
        const p = stamp(
          emptyPlan(h.week_start, h.department_id, r.author?.full_name ?? "مشرف القسم"),
          r,
        );
        p.summary = {
          objectives: r.objectives[0].count,
          tasks: r.items[0].count,
          routines: r.routines[0].count,
        };
        return [p];
      });
    });
  }
  notificationTarget(revisionId: string) {
    return this.read("notification/" + revisionId, async () => {
      const row = await result(
        this.client
          .from("weekly_plan_revisions")
          .select("plan:weekly_plans!inner(department_id,week_start)")
          .eq("id", revisionId)
          .not("submitted_at", "is", null)
          .maybeSingle(),
      );
      if (!row) throw new Error("الخطة غير متاحة لهذا الحساب.");
      const { plan } = z
        .object({ plan: z.object({ department_id: z.string(), week_start: z.string() }) })
        .parse(row);
      const [head] = await this.register([plan.department_id], plan.week_start);
      if (!head) throw new Error("الخطة غير متاحة لهذا الحساب.");
      return head;
    });
  }
  directory(dept: string): Promise<Directory> {
    return this.read("people/" + dept, async () => {
      const fields = "id,full_name,role,department_id";
      const [primary, secondary] = await Promise.all([
        pages(profile, (a, b) =>
          this.client
            .from("profiles")
            .select(fields)
            .eq("is_active", true)
            .eq("department_id", dept)
            .order("id")
            .range(a, b),
        ),
        pages(profile, (a, b) =>
          this.client
            .from("profiles")
            .select(fields + ",profile_departments!inner(department_id)")
            .eq("is_active", true)
            .eq("role", "employee")
            .eq("profile_departments.department_id", dept)
            .order("id")
            .range(a, b),
        ),
      ]);
      const person = (p: z.infer<typeof profile>) => ({ id: p.id, name: p.full_name });
      const all = new Map(
        [...primary, ...secondary].filter((p) => p.role === "employee").map((p) => [p.id, person(p)]),
      );
      return { owners: primary.map(person), members: [...all.values()] };
    });
  }
  detail(plan: WeeklyPlan) {
    const id = plan.revision!.id;
    return this.read("detail/" + id + "/" + plan.revision!.version, async () => {
      const [goals, items, links] = await Promise.all([
        pages(objective, (a, b) =>
          this.client
            .from("weekly_plan_objectives")
            .select(
              "id,title,owner_id,owner:profiles!owner_id(full_name),publication:weekly_plan_goal_links(goal_id)",
            )
            .eq("revision_id", id)
            .order("position")
            .order("id")
            .range(a, b),
        ),
        pages(item, (a, b) =>
          this.client
            .from("weekly_plan_items")
            .select(
              "id,title,objective_id,assignee_id,person:profiles!assignee_id(full_name),execution_date,schedule,weekday_mask",
            )
            .eq("revision_id", id)
            .order("position")
            .order("id")
            .range(a, b),
        ),
        plan.status === "approved"
          ? pages(z.object({ task: z.object({ status: z.string() }).nullable() }), (a, b) =>
              this.client
                .from("weekly_plan_task_links")
                .select("task:tasks(status),weekly_plan_items!inner(revision_id)")
                .eq("weekly_plan_items.revision_id", id)
                .order("item_id")
                .order("execution_date")
                .range(a, b),
            )
          : [],
      ]);
      const r = revisionSchema.parse(
        await result(
          this.client.from("weekly_plan_revisions").select(revisionFields).eq("id", id).single(),
        ),
      );
      if (r.version !== plan.revision!.version)
        throw Object.assign(new Error("تغيرت الخطة. أعد فتح السجل."), { code: "40001" });
      if (!r.submitted_at && r.revision_no > 1) {
        const prior = await result(
          this.client
            .from("weekly_plan_revisions")
            .select("review_note")
            .eq("plan_id", r.plan_id)
            .eq("revision_no", r.revision_no - 1)
            .single(),
        );
        r.review_note = z.object({ review_note: z.string().nullable() }).parse(prior).review_note;
      }
      const names: Record<string, string> = {};
      const grouped = new Map<string, PlanTask[]>();
      const routines: RoutineTask[] = [];
      for (const i of items) {
        const t = {
          id: i.id,
          title: i.title,
          assignee: i.assignee_id ?? "",
          date: i.execution_date ?? "",
        };
        if (i.person && i.assignee_id) names[i.assignee_id] = i.person.full_name;
        if (i.objective_id) {
          const group = grouped.get(i.objective_id) ?? [];
          group.push(t);
          grouped.set(i.objective_id, group);
        } else
          routines.push({
            ...t,
            date: i.schedule === "single" ? t.date : plan.start,
            schedule:
              i.schedule === "weekdays"
                ? {
                    mode: "weekdays",
                    days: WEEK_DAYS.filter(
                      (_, index) => ((i.weekday_mask ?? 0) & weekBits[index]) !== 0,
                    ),
                  }
                : { mode: i.schedule },
          });
      }
      const objectives = goals.map((g) => {
        if (g.owner_id && g.owner) names[g.owner_id] = g.owner.full_name;
        return {
          id: g.id,
          title: g.title,
          ownerId: g.owner_id ?? "",
          goalId: g.publication?.goal_id ?? undefined,
          tasks: grouped.get(g.id) ?? [],
        };
      });
      return {
        plan: {
          ...stamp(plan, r),
          summary: undefined,
          objectives,
          routines,
          progress:
            plan.status === "approved"
              ? {
                  completed: links.filter((l) => l.task?.status === "completed").length,
                  total: links.length,
                }
              : undefined,
        },
        names,
      };
    });
  }
  private async rpc(name: string, args: Record<string, unknown>) {
    await this.verify();
    const deadline = AbortSignal.timeout(12000);
    let value: unknown;
    try {
      value = await result(this.client.rpc(name, args).abortSignal(deadline));
    } catch (error) {
      if (deadline.aborted)
        throw new Error("انتهت مهلة الاتصال قبل تأكيد العملية. راجع نسخة الخادم قبل المحاولة مجددًا.");
      throw error;
    }
    await this.verify();
    return value;
  }
  async create(dept: string, start: string, copy: boolean, author: string) {
    return stamp(
      emptyPlan(start, dept, author),
      revisionSchema.parse(
        await this.rpc("create_weekly_plan", {
          p_department_id: dept,
          p_week_start: start,
          p_copy_routines: copy,
        }),
      ),
    );
  }
  private async checkVersion(revision: NonNullable<WeeklyPlan["revision"]>) {
    await this.verify();
    const current = await result(
      this.client
        .from("weekly_plan_revisions")
        .select("version")
        .eq("id", revision.id)
        .abortSignal(AbortSignal.timeout(12000))
        .maybeSingle(),
    );
    if (!current) throw Object.assign(new Error("لم تعد نسخة الخطة متاحة."), { code: "42501" });
    if (z.object({ version: z.number() }).parse(current).version !== revision.version)
      throw Object.assign(new Error("تغيّرت نسخة الخطة."), { code: "40001" });
  }
  async change(base: WeeklyPlan, action: "save" | "submit" | "revise" | "return", edited = base) {
    const names = {
      save: "save_weekly_plan_draft",
      submit: "submit_weekly_plan",
      revise: "revise_returned_weekly_plan",
      return: "return_weekly_plan",
    };
    await this.checkVersion(base.revision!);
    const data = await this.rpc(names[action], {
      p_revision_id: base.revision!.id,
      p_expected_version: base.revision!.version,
      ...(action === "save" ? planPayload(base, edited) : {}),
      ...(action === "return" ? { p_reason: edited.reviewNote } : {}),
    });
    return stamp(base, revisionSchema.parse(data));
  }
  private receiptKey(plan: WeeklyPlan) {
    return ["munjaz.weekly.approval", this.actor, plan.revision!.id, plan.revision!.version].join(".");
  }
  async recoverApproval(plan: WeeklyPlan) {
    if (!this.management || plan.status !== "approved") return;
    const previous = {
      ...plan,
      revision: { ...plan.revision!, version: plan.revision!.version - 1 },
    };
    if (localStorage.getItem(this.receiptKey(previous))) return this.approve(previous);
  }
  async approve(plan: WeeklyPlan) {
    const revision = plan.revision!;
    const key = this.receiptKey(plan);
    let request = localStorage.getItem(key);
    if (!request) {
      await this.checkVersion(revision);
      request = localStorage.getItem(key) ?? crypto.randomUUID();
      localStorage.setItem(key, request);
    }
    const receipt = z
      .object({
        request_id: z.literal(request),
        revision_id: z.literal(revision.id),
        reviewer_id: z.literal(this.actor),
        expected_version: z.literal(revision.version),
        goal_count: z.number(),
        task_count: z.number(),
      })
      .parse(
        await this.rpc("approve_weekly_plan", {
          p_request_id: request,
          p_revision_id: revision.id,
          p_expected_version: revision.version,
        }),
      );
    localStorage.removeItem(key);
    return receipt;
  }
}
