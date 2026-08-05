import { spawnSync } from "node:child_process";
import process from "node:process";
import {
  assertStagingConfiguration,
  loadStagingEnvironment,
  verifyRemoteProjectIsStaging,
} from "./lib/staging-safety.mjs";

const action = process.argv[2];
if (action !== "dev") {
  console.error("الاستخدام: node scripts/run-staging-local.mjs dev");
  process.exit(1);
}

try {
  loadStagingEnvironment();
  const { projectRef } = assertStagingConfiguration({
    requirePublicKey: true,
    requireServerSecret: true,
  });
  verifyRemoteProjectIsStaging(projectRef);

  const stagingEnvironment = {
    ...process.env,
    NEXT_PUBLIC_APP_URL: "http://localhost:3001",
    SUPABASE_SECRET_KEY: "",
    SUPABASE_SERVICE_ROLE_KEY: "",
    MIRSAD_LOCAL_PORT: "3001",
    WRANGLER_LOG_PATH: ".wrangler/wrangler.log",
  };

  console.log("تشغيل Staging المعزول على http://localhost:3001 بعد التحقق من mirsad-staging.");
  const result = spawnSync("npx", ["--no-install", "vinext", "dev", "-p", "3001"], {
    stdio: "inherit",
    env: stagingEnvironment,
  });
  process.exit(result.status ?? 1);
} catch (error) {
  console.error(error instanceof Error ? error.message : "تعذر تشغيل Staging محليًا.");
  process.exit(1);
}
