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

  const result = spawnSync("npx", ["--no-install", "vinext", "dev"], {
    stdio: "inherit",
    env: { ...process.env, WRANGLER_LOG_PATH: ".wrangler/wrangler.log" },
  });
  process.exit(result.status ?? 1);
} catch (error) {
  console.error(error instanceof Error ? error.message : "تعذر تشغيل Staging محليًا.");
  process.exit(1);
}
