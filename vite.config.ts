import vinext from "vinext";
import { defineConfig } from "vite";
import hostingConfig from "./.openai/hosting.json";
import { sites } from "./build/sites-vite-plugin";

const SITE_CREATOR_PLACEHOLDER_DATABASE_ID =
  "00000000-0000-4000-8000-000000000000";

const { d1, r2 } = hostingConfig;

// macOS Seatbelt blocks FSEvents, so Codex previews need polling for HMR.
const isCodexSeatbeltSandbox = process.env.CODEX_SANDBOX === "seatbelt";
const appEnvironment = process.env.NEXT_PUBLIC_APP_ENV?.trim().toLowerCase();
const dataMode = process.env.NEXT_PUBLIC_DATA_MODE?.trim().toLowerCase();
const isStagingRuntime = appEnvironment === "staging";
const configuredLocalPort = Number(process.env.MIRSAD_LOCAL_PORT || 0);

// A Vinext/Vite process is local tooling. Remote Supabase access is permitted
// only through the verified Staging runner. Production builds use Next.js on
// the approved hosting pipeline and never pass through this local runtime.
if (dataMode === "supabase" && !isStagingRuntime) {
  throw new Error(
    "رفض التشغيل: الاتصال المحلي بـSupabase مسموح فقط عبر npm run dev:staging.",
  );
}
if (isStagingRuntime && dataMode !== "supabase") {
  throw new Error("رفض التشغيل: بيئة staging يجب أن تعمل بوضع supabase.");
}

// The Cloudflare-powered local runtime does not automatically expose arbitrary
// inherited server variables. Pass only the verified Staging variables when
// running `dev:staging`; never inject the generic Production secret there.
const stagingRuntimeVars = isStagingRuntime
  ? Object.fromEntries(
      [
        "NEXT_PUBLIC_APP_ENV",
        "NEXT_PUBLIC_DATA_MODE",
        "NEXT_PUBLIC_APP_URL",
        "NEXT_PUBLIC_SUPABASE_URL",
        "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
        "STAGING_SUPABASE_PROJECT_REF",
        "STAGING_SUPABASE_SECRET_KEY",
      ].flatMap((name) => {
        const value = process.env[name];
        return value ? [[name, value]] : [];
      }),
    )
  : {};

const localBindingConfig = {
  main: "./worker/index.ts",
  compatibility_flags: ["nodejs_compat"],
  vars: stagingRuntimeVars,
  d1_databases: d1
    ? [
        {
          binding: d1,
          database_name: "site-creator-d1",
          database_id: SITE_CREATOR_PLACEHOLDER_DATABASE_ID,
        },
      ]
    : [],
  r2_buckets: r2
    ? [
        {
          binding: r2,
          bucket_name: "site-creator-r2",
        },
      ]
    : [],
};

export default defineConfig(async () => {
  // Keep Wrangler and Miniflare state project-local. These are non-secret tool
  // settings; application environment belongs in ignored `.env*` files.
  process.env.WRANGLER_WRITE_LOGS ??= "false";
  process.env.WRANGLER_LOG_PATH ??= ".wrangler/logs";
  process.env.MINIFLARE_REGISTRY_PATH ??= ".wrangler/registry";

  // Wrangler snapshots its log path while the Cloudflare plugin is imported.
  const { cloudflare } = await import("@cloudflare/vite-plugin");

  const server = {
    ...(configuredLocalPort
      ? { port: configuredLocalPort, strictPort: true }
      : {}),
    ...(isCodexSeatbeltSandbox
      ? { watch: { useFsEvents: false, usePolling: true } }
      : {}),
  };

  return {
    server: Object.keys(server).length ? server : undefined,
    plugins: [
      vinext(),
      sites(),
      cloudflare({
        viteEnvironment: { name: "rsc", childEnvironments: ["ssr"] },
        config: localBindingConfig,
      }),
    ],
  };
});
