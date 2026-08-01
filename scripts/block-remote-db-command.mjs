const message = [
  "تم حظر أمر قاعدة البيانات العام لحماية Production.",
  "استخدم أوامر db:staging:* فقط بعد إنشاء مشروع mirsad-staging وإعداد .env.staging.local.",
  "نشر Production يحتاج مسار اعتماد منفصل وغير متاح من هذا الأمر.",
].join("\n");

console.error(message);
process.exit(1);
