import { createHash } from "node:crypto";
import process from "node:process";
import { createClient } from "@supabase/supabase-js";
import {
  assertStagingConfiguration,
  loadStagingEnvironment,
  verifyRemoteProjectIsStaging,
} from "./lib/staging-safety.mjs";

const departmentPeople = {
  marketing: ["سارة الدوسري", "نورة العتيبي"],
  operations: ["خالد الحربي", "أحمد الغامدي"],
  warehouse: ["فهد الزهراني", "عمر المطيري"],
  technology: ["ريم القحطاني", "ليان الشهري"],
  "customer-service": ["هند السبيعي", "منى العنزي"],
  printing: ["ماجد القرني", "بدر المالكي"],
  "caravan-operations": ["عبدالله الشهراني", "راشد اليامي"],
};

function deterministicUuid(value) {
  const hash = createHash("sha256").update(`mirsad-staging:${value}`).digest("hex").split("");
  hash[12] = "4";
  hash[16] = "8";
  const value32 = hash.slice(0, 32).join("");
  return `${value32.slice(0, 8)}-${value32.slice(8, 12)}-${value32.slice(12, 16)}-${value32.slice(16, 20)}-${value32.slice(20)}`;
}

function dateOnly(date) {
  return date.toISOString().slice(0, 10);
}

function addDays(date, amount) {
  const next = new Date(date);
  next.setUTCDate(next.getUTCDate() + amount);
  return next;
}

async function requireData(result, label) {
  if (result.error) throw new Error(`${label}: ${result.error.message}`);
  return result.data;
}

async function main() {
  loadStagingEnvironment();
  const { projectRef, supabaseUrl } = assertStagingConfiguration({
    requireAdminSecret: true,
    requirePublicKey: true,
  });
  verifyRemoteProjectIsStaging(projectRef);

  const password = process.env.STAGING_DEMO_DEFAULT_PASSWORD?.trim();
  if (!password || password.startsWith("REPLACE_") || password.length < 12) {
    throw new Error("STAGING_DEMO_DEFAULT_PASSWORD مطلوب ويجب ألا يقل عن 12 حرفًا.");
  }

  const client = createClient(supabaseUrl, process.env.STAGING_SUPABASE_SECRET_KEY, {
    auth: { autoRefreshToken: false, detectSessionInUrl: false, persistSession: false },
  });

  const departments = await requireData(
    await client.from("departments").select("id,name,slug").eq("is_active", true).order("display_order"),
    "تعذر تحميل أقسام Staging",
  );
  if (!departments?.length) throw new Error("لا توجد أقسام بعد تطبيق migrations على Staging.");

  const demoAdminEmail = "admin@mirsad-demo.invalid";
  const accounts = [
    {
      email: demoAdminEmail,
      fullName: "مديرة النظام التجريبية",
      username: "admin.demo",
      role: "admin",
      departmentSlug: null,
      jobTitle: "مديرة نظام Demo",
    },
    {
      email: "management@mirsad-demo.invalid",
      fullName: "مدير الإدارة التجريبية",
      username: "management.demo",
      role: "management",
      departmentSlug: null,
      jobTitle: "الإدارة العامة Demo",
    },
    ...departments.flatMap((department) => {
      const [supervisorName, employeeName] = departmentPeople[department.slug] ?? [
        `مشرف ${department.name}`,
        `موظف ${department.name}`,
      ];
      return [
        {
          email: `${department.slug}.supervisor@mirsad-demo.invalid`,
          fullName: supervisorName,
          username: `${department.slug}.supervisor.demo`,
          role: "department_supervisor",
          departmentSlug: department.slug,
          jobTitle: `مشرف ${department.name} — Demo`,
        },
        {
          email: `${department.slug}.employee@mirsad-demo.invalid`,
          fullName: employeeName,
          username: `${department.slug}.employee.demo`,
          role: "employee",
          departmentSlug: department.slug,
          jobTitle: `موظف ${department.name} — Demo`,
        },
      ];
    }),
  ];

  const existingUsers = await requireData(
    await client.auth.admin.listUsers({ page: 1, perPage: 1000 }),
    "تعذر قراءة مستخدمي Staging",
  );
  const userByEmail = new Map(existingUsers.users.map((user) => [user.email?.toLowerCase(), user]));
  const departmentBySlug = new Map(departments.map((department) => [department.slug, department]));
  const profileByKey = new Map();

  for (const account of accounts) {
    let authUser = userByEmail.get(account.email);
    if (!authUser) {
      const created = await requireData(
        await client.auth.admin.createUser({
          email: account.email,
          password,
          email_confirm: true,
          user_metadata: { full_name: account.fullName, environment: "staging" },
        }),
        `تعذر إنشاء ${account.email}`,
      );
      authUser = created.user;
    } else {
      await requireData(
        await client.auth.admin.updateUserById(authUser.id, {
          password,
          user_metadata: { full_name: account.fullName, environment: "staging" },
        }),
        `تعذر تحديث حساب ${account.email}`,
      );
    }

    const department = account.departmentSlug
      ? departmentBySlug.get(account.departmentSlug)
      : null;
    await requireData(
      await client
        .from("profiles")
        .update({
          full_name: account.fullName,
          email: account.email,
          username: account.username,
          role: account.role,
          department_id: department?.id ?? null,
          job_title: account.jobTitle,
          task_timer_enabled: account.role === "employee",
          is_active: true,
        })
        .eq("id", authUser.id)
        .select("id")
        .single(),
      `تعذر تجهيز ملف ${account.email}`,
    );

    profileByKey.set(
      account.departmentSlug ? `${account.departmentSlug}:${account.role}` : account.role,
      authUser.id,
    );
  }

  await requireData(
    await client
      .from("system_settings")
      .update({
        system_name: "مِرصد — نسخة تجريبية",
        company_name: "شركة مِرصد التجريبية",
        supervisor_assignee_visibility: "all_active_users",
        task_timer_enabled: true,
        slack_enabled: false,
        version: "staging-demo",
      })
      .eq("singleton", true),
    "تعذر ضبط إعدادات Demo",
  );

  const adminId = profileByKey.get("admin");
  const now = new Date();
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth() + 1;
  const quarter = Math.ceil(month / 3);
  const weekNumber = Math.min(5, Math.ceil(now.getUTCDate() / 7));
  const monthStart = new Date(Date.UTC(year, month - 1, 1));
  const monthEnd = new Date(Date.UTC(year, month, 0));
  const weekStart = new Date(Date.UTC(year, month - 1, (weekNumber - 1) * 7 + 1));
  const weekEnd = new Date(
    Date.UTC(year, month - 1, Math.min(weekNumber * 7, monthEnd.getUTCDate())),
  );

  const goals = [];
  const tasks = [];
  const assignees = [];
  const taskBlueprints = [
    ["مراجعة خطة العمل الأسبوعية", "completed", "medium", -4, -3],
    ["متابعة مؤشرات الأداء اليومية", "in_progress", "high", 0, 2],
    ["معالجة الأعمال المتأخرة", "overdue", "high", -4, -1],
    ["مراجعة الطلبات المعلقة", "on_hold", "medium", -1, 3],
    ["تجهيز تقرير نهاية الأسبوع", "not_started", "low", 1, 4],
  ];

  for (const department of departments) {
    const supervisorId = profileByKey.get(`${department.slug}:department_supervisor`);
    const employeeId = profileByKey.get(`${department.slug}:employee`);
    const annualId = deterministicUuid(`goal:${department.slug}:annual:${year}`);
    const monthlyId = deterministicUuid(`goal:${department.slug}:monthly:${year}-${month}`);
    const weeklyId = deterministicUuid(`goal:${department.slug}:weekly:${year}-${month}-${weekNumber}`);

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
        owner_id: supervisorId,
        parent_goal_id: null,
        start_date: `${year}-01-01`,
        end_date: `${year}-12-31`,
        status: "in_progress",
        archived_at: null,
        deleted_at: null,
        created_by: adminId,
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
        owner_id: supervisorId,
        parent_goal_id: annualId,
        start_date: dateOnly(monthStart),
        end_date: dateOnly(monthEnd),
        status: "in_progress",
        archived_at: null,
        deleted_at: null,
        created_by: adminId,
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
        owner_id: supervisorId,
        parent_goal_id: monthlyId,
        start_date: dateOnly(weekStart),
        end_date: dateOnly(weekEnd),
        status: "in_progress",
        archived_at: null,
        deleted_at: null,
        created_by: adminId,
      },
    );

    taskBlueprints.forEach(([title, status, priority, plannedOffset, dueOffset], index) => {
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
        completed_at: status === "completed" ? addDays(now, -2).toISOString() : null,
        timer_enabled: index === 1,
        estimated_minutes: index === 1 ? 90 : null,
        completion_delay_days: 0,
        archived_at: null,
        deleted_at: null,
        created_by: adminId,
      });
      assignees.push({
        id: deterministicUuid(`assignee:${department.slug}:${index}`),
        task_id: taskId,
        profile_id: index === 4 ? supervisorId : employeeId,
      });
    });
  }

  for (const goal of goals) {
    Object.assign(goal, {
      approval_status: "approved",
      submitted_at: now.toISOString(),
      submitted_by: adminId,
      approved_at: now.toISOString(),
      approved_by: adminId,
      approval_note: "بيانات Demo معتمدة تلقائيًا عند التهيئة",
    });
  }

  await requireData(
    await client.from("goals").upsert(goals, { onConflict: "id" }),
    "تعذر إنشاء أهداف Demo",
  );
  await requireData(
    await client.from("tasks").upsert(tasks, { onConflict: "id" }),
    "تعذر إنشاء مهام Demo",
  );
  const actingClient = createClient(
    supabaseUrl,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    { auth: { autoRefreshToken: false, detectSessionInUrl: false, persistSession: false } },
  );
  await requireData(
    await actingClient.auth.signInWithPassword({ email: demoAdminEmail, password }),
    "تعذر بدء جلسة مدير Demo لإسناد المهام",
  );
  try {
    await requireData(
      await actingClient
        .from("task_assignees")
        .upsert(assignees, { onConflict: "task_id,profile_id" }),
      "تعذر إسناد مهام Demo",
    );
  } finally {
    await actingClient.auth.signOut();
  }

  console.log(
    `اكتملت تهيئة Staging بأمان: ${accounts.length} حسابًا، ${goals.length} هدفًا، ${tasks.length} مهمة.`,
  );
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : "تعذر تجهيز بيانات Staging.");
  process.exit(1);
});
