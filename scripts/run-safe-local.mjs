import { spawnSync } from "node:child_process";
import process from "node:process";

const action = process.argv[2];
if (!new Set(["dev", "build", "start"]).has(action)) {
  console.error("الاستخدام: node scripts/run-safe-local.mjs <dev|build|start>");
  process.exit(1);
}

const safeEnvironment = {
  ...process.env,
  NEXT_PUBLIC_APP_ENV: "development",
  NEXT_PUBLIC_DATA_MODE: "mock",
  NEXT_PUBLIC_APP_URL: "http://localhost:3000",
  NEXT_PUBLIC_SUPABASE_URL: "",
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "",
  NEXT_PUBLIC_SUPABASE_ANON_KEY: "",
  SUPABASE_SECRET_KEY: "",
  SUPABASE_SERVICE_ROLE_KEY: "",
  STAGING_SUPABASE_PROJECT_REF: "",
  STAGING_SUPABASE_SECRET_KEY: "",
  STAGING_DATABASE_URL: "",
  STAGING_DEMO_DEFAULT_PASSWORD: "",
  MIRSAD_LOCAL_PORT: "3000",
  WRANGLER_LOG_PATH: ".wrangler/wrangler.log",
};

console.log("تشغيل محلي آمن على http://localhost:3000: development + mock، من دون أي اتصال Supabase.");
const vinextArguments = ["--no-install", "vinext", action];
if (action === "dev" || action === "start") vinextArguments.push("-p", "3000");

const result = spawnSync("npx", vinextArguments, {
  stdio: "inherit",
  env: safeEnvironment,
});
process.exit(result.status ?? 1);
