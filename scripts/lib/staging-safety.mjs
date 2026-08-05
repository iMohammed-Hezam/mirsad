import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import process from "node:process";

export const EXPECTED_STAGING_PROJECT_NAME = "mirsad-staging";

export function loadStagingEnvironment() {
  const envFile = ".env.staging.local";
  if (existsSync(envFile)) process.loadEnvFile(envFile);
}

function required(name) {
  const value = process.env[name]?.trim();
  if (!value || /^(YOUR_|REPLACE_)/.test(value)) {
    throw new Error(`متغير Staging المطلوب غير مضبوط: ${name}`);
  }
  return value;
}

function refFromSupabaseUrl(rawUrl) {
  const url = new URL(rawUrl);
  const match = url.hostname.match(/^([a-z0-9]+)\.supabase\.co$/i);
  if (!match) throw new Error("NEXT_PUBLIC_SUPABASE_URL ليس رابط مشروع Supabase صالحًا.");
  return match[1];
}

function databaseUrlMatchesRef(rawUrl, projectRef) {
  const url = new URL(rawUrl);
  return (
    url.hostname === `db.${projectRef}.supabase.co` ||
    url.username === `postgres.${projectRef}` ||
    url.hostname.includes(projectRef)
  );
}

export function assertStagingConfiguration({
  requireDatabaseUrl = false,
  requireAdminSecret = false,
  requireServerSecret = false,
  requirePublicKey = false,
  requireHttpsAppUrl = false,
} = {}) {
  if (process.env.NEXT_PUBLIC_APP_ENV?.trim().toLowerCase() !== "staging") {
    throw new Error("رفض التنفيذ: NEXT_PUBLIC_APP_ENV يجب أن يساوي staging.");
  }
  if (process.env.NEXT_PUBLIC_DATA_MODE?.trim().toLowerCase() !== "supabase") {
    throw new Error("رفض التنفيذ: Staging المشترك يجب أن يعمل بوضع supabase.");
  }

  const projectRef = required("STAGING_SUPABASE_PROJECT_REF");
  const supabaseUrl = required("NEXT_PUBLIC_SUPABASE_URL");
  if (refFromSupabaseUrl(supabaseUrl) !== projectRef) {
    throw new Error("رفض التنفيذ: رابط Supabase لا يطابق STAGING_SUPABASE_PROJECT_REF.");
  }

  if (requirePublicKey) required("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY");
  if (requireAdminSecret) required("STAGING_SUPABASE_SECRET_KEY");
  if (requireServerSecret) required("STAGING_SUPABASE_SECRET_KEY");

  let databaseUrl;
  if (requireDatabaseUrl) {
    databaseUrl = required("STAGING_DATABASE_URL");
    if (!databaseUrlMatchesRef(databaseUrl, projectRef)) {
      throw new Error("رفض التنفيذ: اتصال PostgreSQL لا يطابق مشروع Staging المحدد.");
    }
  }

  if (requireHttpsAppUrl) {
    const appUrl = new URL(required("NEXT_PUBLIC_APP_URL"));
    if (appUrl.protocol !== "https:" || appUrl.hostname === "localhost") {
      throw new Error("NEXT_PUBLIC_APP_URL في Staging يجب أن يكون رابط HTTPS مستقلًا.");
    }
  }

  return { projectRef, supabaseUrl, databaseUrl };
}

export function verifyRemoteProjectIsStaging(projectRef) {
  const result = spawnSync(
    "npx",
    ["--no-install", "supabase", "projects", "list", "--output", "json", "--agent", "no"],
    { encoding: "utf8", env: process.env },
  );

  if (result.status !== 0) {
    throw new Error("تعذر التحقق من مشروع Supabase. سجل الدخول إلى CLI ثم حاول مجددًا.");
  }

  let projects;
  try {
    projects = JSON.parse(result.stdout);
  } catch {
    throw new Error("تعذر قراءة قائمة مشاريع Supabase للتحقق من الهدف.");
  }

  const project = projects.find((item) => item.ref === projectRef || item.id === projectRef);
  if (!project) throw new Error("مشروع Staging المحدد غير موجود في حساب Supabase الحالي.");

  const projectName = String(project.name ?? "").trim().toLowerCase();
  if (projectName.includes("production") || projectName !== EXPECTED_STAGING_PROJECT_NAME) {
    throw new Error(
      `رفض التنفيذ: المشروع المستهدف يجب أن يكون اسمه ${EXPECTED_STAGING_PROJECT_NAME} بالضبط.`,
    );
  }
  if (project.status && project.status !== "ACTIVE_HEALTHY") {
    throw new Error("مشروع Staging غير جاهز أو غير سليم حاليًا.");
  }

  return project;
}
