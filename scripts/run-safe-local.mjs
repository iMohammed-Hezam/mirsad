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
  WRANGLER_LOG_PATH: ".wrangler/wrangler.log",
};

console.log("تشغيل محلي آمن: development + mock، من دون أي اتصال Supabase.");
const result = spawnSync("npx", ["--no-install", "vinext", action], {
  stdio: "inherit",
  env: safeEnvironment,
});
process.exit(result.status ?? 1);
