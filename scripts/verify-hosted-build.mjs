import process from "node:process";
import {
  assertStagingConfiguration,
  loadStagingEnvironment,
} from "./lib/staging-safety.mjs";

function required(name) {
  const value = process.env[name]?.trim();
  if (!value || /^(YOUR_|REPLACE_)/.test(value)) {
    throw new Error(`متغير النشر المطلوب غير مضبوط: ${name}`);
  }
  return value;
}

try {
  const environment = process.env.NEXT_PUBLIC_APP_ENV?.trim().toLowerCase();
  if (environment === "staging") {
    loadStagingEnvironment();
    assertStagingConfiguration({
      requirePublicKey: true,
      requireServerSecret: true,
      requireHttpsAppUrl: true,
    });
  } else if (environment === "production") {
    if (process.env.NEXT_PUBLIC_DATA_MODE?.trim().toLowerCase() !== "supabase") {
      throw new Error("Production المستضافة يجب أن تعمل بوضع supabase.");
    }
    const appUrl = new URL(required("NEXT_PUBLIC_APP_URL"));
    if (appUrl.protocol !== "https:" || appUrl.hostname === "localhost") {
      throw new Error("NEXT_PUBLIC_APP_URL في Production يجب أن يكون رابط HTTPS.");
    }
    required("NEXT_PUBLIC_SUPABASE_URL");
    required("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY");
    required("SUPABASE_SECRET_KEY");
  } else {
    throw new Error("بناء Vercel مسموح فقط عندما تكون البيئة staging أو production.");
  }

  console.log(`تم التحقق من إعدادات بناء ${environment} دون تعديل أي قاعدة بيانات.`);
} catch (error) {
  console.error(error instanceof Error ? error.message : "إعدادات النشر غير مكتملة.");
  process.exit(1);
}
