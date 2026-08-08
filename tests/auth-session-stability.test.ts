import assert from "node:assert/strict";
import test from "node:test";

import { shouldRefreshSessionInBackground } from "../src/lib/auth-session";

test("تجديد جلسة المستخدم نفسه لا يفك واجهة النموذج", () => {
  assert.equal(
    shouldRefreshSessionInBackground("TOKEN_REFRESHED", "user-1", "user-1"),
    true,
  );
  assert.equal(
    shouldRefreshSessionInBackground("SIGNED_IN", "user-1", "user-1"),
    true,
  );
});

test("الدخول الحقيقي أو تغير المستخدم يبقي التحقق الكامل", () => {
  assert.equal(
    shouldRefreshSessionInBackground("INITIAL_SESSION", "user-1", "user-1"),
    false,
  );
  assert.equal(
    shouldRefreshSessionInBackground("SIGNED_IN", "user-2", "user-1"),
    false,
  );
  assert.equal(
    shouldRefreshSessionInBackground("SIGNED_OUT", null, "user-1"),
    false,
  );
});
