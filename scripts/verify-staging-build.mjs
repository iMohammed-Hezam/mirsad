import {
  assertStagingConfiguration,
  loadStagingEnvironment,
} from "./lib/staging-safety.mjs";

try {
  loadStagingEnvironment();
  assertStagingConfiguration({
    requirePublicKey: true,
    requireServerSecret: true,
    requireHttpsAppUrl: true,
  });
  console.log("تم التحقق من إعدادات بناء Staging دون الاتصال بقاعدة البيانات.");
} catch (error) {
  console.error(error instanceof Error ? error.message : "إعدادات Staging غير مكتملة.");
  process.exit(1);
}
