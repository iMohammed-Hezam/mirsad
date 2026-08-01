import { spawnSync } from "node:child_process";
import process from "node:process";
import {
  assertStagingConfiguration,
  loadStagingEnvironment,
  verifyRemoteProjectIsStaging,
} from "./lib/staging-safety.mjs";

const action = process.argv[2];
if (!new Set(["status", "check", "push"]).has(action)) {
  console.error("الاستخدام: node scripts/supabase-staging.mjs <status|check|push>");
  process.exit(1);
}

try {
  loadStagingEnvironment();
  const { projectRef, databaseUrl } = assertStagingConfiguration({ requireDatabaseUrl: true });
  verifyRemoteProjectIsStaging(projectRef);

  if (action === "push" && process.env.ALLOW_STAGING_MIGRATIONS !== "YES_I_CONFIRM_STAGING") {
    throw new Error(
      "رفض تطبيق migrations: اضبط ALLOW_STAGING_MIGRATIONS=YES_I_CONFIRM_STAGING بعد مراجعة db:staging:check.",
    );
  }

  const args =
    action === "status"
      ? ["--no-install", "supabase", "migration", "list", "--db-url", databaseUrl, "--agent", "no"]
      : [
          "--no-install",
          "supabase",
          "db",
          "push",
          "--db-url",
          databaseUrl,
          ...(action === "check" ? ["--dry-run"] : ["--yes"]),
          "--agent",
          "no",
        ];

  const result = spawnSync("npx", args, { stdio: "inherit", env: process.env });
  process.exit(result.status ?? 1);
} catch (error) {
  console.error(error instanceof Error ? error.message : "فشل التحقق من بيئة Staging.");
  process.exit(1);
}
