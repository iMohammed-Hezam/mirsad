import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getMonthWeekPeriod } from "../../lib/calculations";

type DepartmentRow = {
  id: string;
  name: string;
  slug: string;
};

type ProfileRow = {
  id: string;
  role: "department_supervisor" | "employee";
  department_id: string | null;
};

const taskBlueprints = [
  ["مراجعة خطة العمل الأسبوعية", "completed", "medium", -4, -3],
  ["متابعة مؤشرات الأداء اليومية", "in_progress", "high", 0, 2],
  ["معالجة الأعمال المتأخرة", "overdue", "high", -4, -1],
  ["مراجعة الطلبات المعلقة", "on_hold", "medium", -1, 3],
  ["تجهيز تقرير نهاية الأسبوع", "not_started", "low", 1, 4],
] as const;

function deterministicUuid(value: string): string {
  const hash = createHash("sha256")
    .update(`mirsad-staging:${value}`)
    .digest("hex")
    .split("");
  hash[12] = "4";
  hash[16] = "8";
  const value32 = hash.slice(0, 32).join("");
  return `${value32.slice(0, 8)}-${value32.slice(8, 12)}-${value32.slice(12, 16)}-${value32.slice(16, 20)}-${value32.slice(20)}`;
}

function dateOnly(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function addDays(date: Date, amount: number): Date {
  const next = new Date(date);
  next.setUTCDate(next.getUTCDate() + amount);
  return next;
}

function requireRows<T>(
  result: { data: T[] | null; error: { message: string } | null },
  label: string,
): T[] {
  if (result.error) throw new Error(`${label}: ${result.error.message}`);
  return result.data ?? [];
}

function requireWrite(
  result: { error: { message: string } | null },
  label: string,
): void {
  if (result.error) throw new Error(`${label}: ${result.error.message}`);
}

export async function populateStagingDemoActivity(
  client: SupabaseClient,
  actorId: string,
): Promise<{ goals: number; tasks: number; assignments: number }> {
  const departments = requireRows<DepartmentRow>(
    await client
      .from("departments")
      .select("id,name,slug")
      .eq("is_active", true)
      .order("display_order"),
    "تعذر تحميل أقسام Demo",
  );
  if (!departments.length) throw new Error("لا توجد أقسام نشطة لتعبئة بيانات Demo.");

  const profiles = requireRows<ProfileRow>(
    await client
      .from("profiles")
      .select("id,role,department_id")
      .eq("is_active", true)
      .like("username", "%.demo")
      .in("role", ["department_supervisor", "employee"]),
    "تعذر تحميل حسابات Demo",
  );

  const now = new Date();
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth() + 1;
  const quarter = Math.ceil(month / 3);
  const weekPeriod = getMonthWeekPeriod(now);
  const weekNumber = weekPeriod.weekNumber;
  const monthStart = new Date(Date.UTC(year, month - 1, 1));
  const monthEnd = new Date(Date.UTC(year, month, 0));
  const weekStart = new Date(`${weekPeriod.startDate}T00:00:00.000Z`);
  const weekEnd = new Date(`${weekPeriod.endDate}T00:00:00.000Z`);
  const goals: Record<string, unknown>[] = [];
  const tasks: Record<string, unknown>[] = [];
  const assignees: Record<string, unknown>[] = [];

  for (const department of departments) {
    const supervisor = profiles.find(
      (profile) =>
        profile.department_id === department.id &&
        profile.role === "department_supervisor",
    );
    const employee = profiles.find(
      (profile) =>
        profile.department_id === department.id && profile.role === "employee",
    );
    if (!supervisor) {
      throw new Error(`لا يوجد مشرف Demo نشط في قسم ${department.name}.`);
    }

    const annualId = deterministicUuid(`goal:${department.slug}:annual:${year}`);
    const monthlyId = deterministicUuid(`goal:${department.slug}:monthly:${year}-${month}`);
    const weeklyId = deterministicUuid(
      `goal:${department.slug}:weekly:${year}-${month}-${weekNumber}`,
    );

    goals.push(
      {
        id: annualId,
        title: `رفع كفاءة ${department.name} خلال ${year}`,
        description: "هدف سنوي تجريبي لقياس تقدم القسم داخل بيئة Demo فقط.",
        goal_type: "annual",
        year,
        quarter: null,
        month: null,
        week_number: null,
        department_id: department.id,
        owner_id: supervisor.id,
        parent_goal_id: null,
        start_date: `${year}-01-01`,
        end_date: `${year}-12-31`,
        status: "in_progress",
        archived_at: null,
        deleted_at: null,
        created_by: actorId,
      },
      {
        id: monthlyId,
        title: `خطة ${department.name} الشهرية`,
        description: "هدف شهري تجريبي مرتبط بالهدف السنوي.",
        goal_type: "monthly",
        year,
        quarter,
        month,
        week_number: null,
        department_id: department.id,
        owner_id: supervisor.id,
        parent_goal_id: annualId,
        start_date: dateOnly(monthStart),
        end_date: dateOnly(monthEnd),
        status: "in_progress",
        archived_at: null,
        deleted_at: null,
        created_by: actorId,
      },
      {
        id: weeklyId,
        title: `إنجاز أولويات ${department.name} للأسبوع ${weekNumber}`,
        description: "هدف أسبوعي تجريبي لتوزيع مهام الفريق.",
        goal_type: "weekly",
        year,
        quarter,
        month,
        week_number: weekNumber,
        department_id: department.id,
        owner_id: supervisor.id,
        parent_goal_id: monthlyId,
        start_date: dateOnly(weekStart),
        end_date: dateOnly(weekEnd),
        status: "in_progress",
        archived_at: null,
        deleted_at: null,
        created_by: actorId,
      },
    );

    taskBlueprints.forEach(
      ([title, status, priority, plannedOffset, dueOffset], index) => {
        const taskId = deterministicUuid(`task:${department.slug}:${index}`);
        tasks.push({
          id: taskId,
          title: `${title} — ${department.name}`,
          notes: "بيانات تجريبية آمنة مخصصة لبيئة Staging فقط.",
          department_id: department.id,
          goal_id: weeklyId,
          parent_task_id: null,
          requesting_department_id: department.id,
          executing_department_id: department.id,
          responsible_supervisor_id: null,
          execution_mode: "employee",
          progress: status === "completed" ? 100 : 0,
          detail_task_count: 0,
          completed_detail_task_count: 0,
          planned_date: dateOnly(addDays(now, plannedOffset)),
          due_date: dateOnly(addDays(now, dueOffset)),
          priority,
          status,
          completed_at:
            status === "completed" ? addDays(now, -2).toISOString() : null,
          timer_enabled: index === 1,
          estimated_minutes: index === 1 ? 90 : null,
          completion_delay_days: 0,
          archived_at: null,
          deleted_at: null,
          created_by: actorId,
        });
        assignees.push({
          id: deterministicUuid(`assignee:${department.slug}:${index}`),
          task_id: taskId,
          profile_id: index === 4 || !employee ? supervisor.id : employee.id,
        });
      },
    );
  }

  for (const goal of goals) {
    Object.assign(goal, {
      approval_status: "approved",
      submitted_at: now.toISOString(),
      submitted_by: actorId,
      approved_at: now.toISOString(),
      approved_by: actorId,
      approval_note: "بيانات Demo معتمدة تلقائيًا عند التهيئة",
    });
  }

  requireWrite(
    await client.from("goals").upsert(goals, { onConflict: "id" }),
    "تعذر إنشاء أهداف Demo",
  );
  requireWrite(
    await client.from("tasks").upsert(tasks, { onConflict: "id" }),
    "تعذر إنشاء مهام Demo",
  );
  requireWrite(
    await client
      .from("task_assignees")
      .upsert(assignees, { onConflict: "task_id,profile_id" }),
    "تعذر إسناد مهام Demo",
  );

  return {
    goals: goals.length,
    tasks: tasks.length,
    assignments: assignees.length,
  };
}
