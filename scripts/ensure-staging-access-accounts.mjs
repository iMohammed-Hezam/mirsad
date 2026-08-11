import process from "node:process";
import { createClient } from "@supabase/supabase-js";
import {
  assertStagingConfiguration,
  loadStagingEnvironment,
  verifyRemoteProjectIsStaging,
} from "./lib/staging-safety.mjs";

const accessAccounts = [
  {
    email: "platform@mirsad-demo.invalid",
    fullName: "مدير المنصة التجريبية",
    username: "platform.demo",
    role: "super_admin",
    jobTitle: "مدير منصة Demo",
  },
  {
    email: "admin@mirsad-demo.invalid",
    fullName: "مسؤول النظام التجريبي",
    username: "admin.demo",
    role: "admin",
    jobTitle: "مسؤول نظام Demo",
  },
  {
    email: "hr@mirsad-demo.invalid",
    fullName: "مسؤولة الموارد البشرية التجريبية",
    username: "hr.demo",
    role: "hr",
    jobTitle: "موارد بشرية Demo",
  },
];

function requireData(result, label) {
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
  const existing = requireData(
    await client.auth.admin.listUsers({ page: 1, perPage: 1000 }),
    "تعذر قراءة مستخدمي Staging",
  );
  const usersByEmail = new Map(
    existing.users.map((user) => [user.email?.toLowerCase(), user]),
  );
  let createdCount = 0;

  for (const account of accessAccounts) {
    let authUser = usersByEmail.get(account.email);
    if (!authUser) {
      const created = requireData(
        await client.auth.admin.createUser({
          email: account.email,
          password,
          email_confirm: true,
          user_metadata: { full_name: account.fullName, environment: "staging" },
        }),
        `تعذر إنشاء ${account.email}`,
      );
      authUser = created.user;
      createdCount += 1;
    }

    requireData(
      await client
        .from("profiles")
        .update({
          full_name: account.fullName,
          email: account.email,
          username: account.username,
          role: account.role,
          department_id: null,
          job_title: account.jobTitle,
          task_timer_enabled: false,
          is_active: true,
        })
        .eq("id", authUser.id)
        .select("id")
        .single(),
      `تعذر تجهيز ملف ${account.email}`,
    );
  }

  console.log(
    `تم ضمان ${accessAccounts.length} حسابات إدارية على Staging؛ أُنشئ منها ${createdCount} فقط، دون تغيير بيانات العمل.`,
  );
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : "تعذر تجهيز حسابات Staging الإدارية.");
  process.exit(1);
});
