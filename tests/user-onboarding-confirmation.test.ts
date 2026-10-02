import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  mapSupabaseSignInError,
  SupabaseAuthError,
} from "@/data/supabase/auth";

const authSource = readFileSync(
  new URL("../src/data/supabase/auth.ts", import.meta.url),
  "utf8",
);
const loginPageSource = readFileSync(
  new URL("../src/features/auth/login-page.tsx", import.meta.url),
  "utf8",
);
const adminPageSource = readFileSync(
  new URL("../src/features/admin/admin-pages.tsx", import.meta.url),
  "utf8",
);
const temporaryPasswordRouteSource = readFileSync(
  new URL("../app/api/admin/temporary-password/route.ts", import.meta.url),
  "utf8",
);
const inviteRouteSource = readFileSync(
  new URL("../app/api/admin/invite/route.ts", import.meta.url),
  "utf8",
);

function authError(code: string, message = "safe test message") {
  return Object.assign(new Error(message), { code, status: 400 });
}

test("المستخدم المدعو غير المؤكد يحصل على رسالة تأكيد البريد", () => {
  const result = mapSupabaseSignInError(
    authError("email_not_confirmed", "Invalid login credentials"),
  );

  assert.ok(result instanceof SupabaseAuthError);
  assert.equal(result.code, "EMAIL_NOT_CONFIRMED");
  assert.equal(result.message, "يجب تأكيد البريد الإلكتروني قبل تسجيل الدخول.");
});

test("كلمة المرور غير الصحيحة تبقى خطأ بيانات دخول مستقلًا", () => {
  const result = mapSupabaseSignInError(authError("invalid_credentials"));

  assert.equal(result.code, "INVALID_CREDENTIALS");
  assert.equal(result.message, "البريد الإلكتروني أو كلمة المرور غير صحيحة.");
});

for (const code of ["over_request_rate_limit", "over_email_send_rate_limit"]) {
  test(`رمز ${code} يعرض رسالة معدل المحاولات الآمنة`, () => {
    const result = mapSupabaseSignInError(authError(code));

    assert.equal(result.code, "RATE_LIMITED");
    assert.equal(result.message, "تمت محاولات كثيرة، حاول مرة أخرى بعد قليل.");
  });
}

test("خطأ Auth غير المعروف يستخدم الرسالة الآمنة الاحتياطية", () => {
  const result = mapSupabaseSignInError(authError("unexpected_failure", "raw provider detail"));

  assert.equal(result.code, "SESSION_ERROR");
  assert.equal(result.message, "تعذر تسجيل الدخول. تحقق من الاتصال وحاول مجددًا");
  assert.doesNotMatch(result.message, /raw provider detail/);
});

test("مسار كلمة المرور يجهز المستخدم المحدد فقط للدخول المباشر", () => {
  assert.match(
    temporaryPasswordRouteSource,
    /updateUserById\(\s*target\.id,\s*\{[\s\S]*?password:\s*parsed\.data\.password,[\s\S]*?email_confirm:\s*true,?\s*\}/,
  );
  assert.equal(
    (temporaryPasswordRouteSource.match(/auth\.admin\.updateUserById/g) ?? []).length,
    1,
  );
});

test("التحقق من المدير النشط يسبق إنشاء عميل Admin", () => {
  const authorizationCheck = temporaryPasswordRouteSource.indexOf(
    "![\"super_admin\", \"admin\"].includes(callerProfile.role)",
  );
  const adminClient = temporaryPasswordRouteSource.indexOf(
    "const adminClient = createSupabaseAdminClient()",
  );

  assert.ok(authorizationCheck >= 0);
  assert.ok(adminClient > authorizationCheck);
  assert.match(temporaryPasswordRouteSource, /callerProfile\.is_active/);
});

test("تجهيز مستخدم موجود لا ينشئ Auth user أو يغير ملفه وعضوياته", () => {
  assert.doesNotMatch(temporaryPasswordRouteSource, /createUser\(|inviteUserByEmail/);
  assert.doesNotMatch(temporaryPasswordRouteSource, /from\("profile_departments"\)/);
  assert.doesNotMatch(temporaryPasswordRouteSource, /from\("profiles"\)[\s\S]*?\.update\(/);
  assert.match(temporaryPasswordRouteSource, /\.from\("profiles"\)[\s\S]*?\.select\("id,is_active,role"\)/);
});

test("الدعوة العادية تبقى خاضعة لتأكيد البريد", () => {
  assert.match(inviteRouteSource, /inviteUserByEmail\(normalizedEmail/);
  assert.doesNotMatch(inviteRouteSource, /email_confirm/);
  assert.match(inviteRouteSource, /message:\s*"تم إرسال الدعوة بنجاح\."/);
});

test("لا يوجد تأكيد جماعي أو استعلام لكل مستخدمي Auth", () => {
  assert.doesNotMatch(temporaryPasswordRouteSource, /listUsers\(|for\s*\([^)]*user|\.map\([^)]*updateUserById/);
  assert.equal((temporaryPasswordRouteSource.match(/email_confirm/g) ?? []).length, 1);
});

test("كلمة المرور والأسرار لا تُسجل ولا تُعاد في الاستجابة", () => {
  assert.doesNotMatch(temporaryPasswordRouteSource, /console\.(?:log|info|warn|error)/);
  assert.equal((temporaryPasswordRouteSource.match(/parsed\.data\.password/g) ?? []).length, 1);
  assert.doesNotMatch(temporaryPasswordRouteSource, /access_token|refresh_token|service_role/);
});

test("الواجهة تميز نجاح الدعوة عن جاهزية الدخول المباشر", () => {
  assert.match(adminPageSource, /تم إرسال دعوة المستخدم/);
  assert.match(adminPageSource, /تم تجهيز الحساب للدخول/);
  assert.match(temporaryPasswordRouteSource, /تم تجهيز الحساب للدخول باستخدام كلمة المرور المؤقتة/);
});

test("صفحة الدخول تعرض رسائل Auth الآمنة بدل طمسها", () => {
  assert.match(loginPageSource, /error instanceof SupabaseAuthError/);
  assert.match(loginPageSource, /toast\.error\(message\)/);
  assert.match(authSource, /const code = getSupabaseAuthErrorCode\(error\)/);
});

test("تدفق المستخدم المؤكد يبقى Session ثم Profile وMemberships", () => {
  const signInFlow = authSource.slice(
    authSource.indexOf("export async function signInToSupabase"),
    authSource.indexOf("export async function signOutFromSupabase"),
  );

  assert.ok(signInFlow.indexOf("client.auth.signInWithPassword") >= 0);
  assert.ok(
    signInFlow.indexOf("fetchActiveSupabaseProfile") >
      signInFlow.indexOf("client.auth.signInWithPassword"),
  );
  assert.match(authSource, /\.from\("profile_departments"\)/);
});
