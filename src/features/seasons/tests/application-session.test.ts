import assert from "node:assert/strict";
import test from "node:test";
import type { Session } from "@supabase/supabase-js";
import { createSeedData } from "@/data/mock/seed";
import { canAccessRoute } from "@/lib/permissions";
import { shouldRunLegacySnapshot } from "@/data/providers/snapshot-route-policy";
import { supabaseLoginId } from "@/lib/supabase-login-id";
import { applicationScope } from "../application-session";

function session(account: string, subject: string, login: string, renewal: number) {
  const claims = Buffer.from(JSON.stringify({ sub: subject, session_id: login, iat: renewal })).toString("base64url");
  return { access_token: "fixture." + claims + ".fixture", user: { id: account } } as Session;
}

test("login ownership survives token renewal and distinguishes re-login by the same user", () => {
  assert.equal(supabaseLoginId(session("A", "A", "one", 1)), supabaseLoginId(session("A", "A", "one", 2)));
  assert.notEqual(supabaseLoginId(session("A", "A", "two", 2)), supabaseLoginId(session("A", "A", "one", 2)));
  assert.equal(supabaseLoginId(session("B", "A", "one", 1)), null);
  assert.equal(supabaseLoginId(session("A", "A", "", 1)), null);
  assert.equal(supabaseLoginId(null), null);
});

test("seasons route and support scope require an authorized active principal", () => {
  const users = createSeedData().users;
  for (const user of users) {
    assert.equal(canAccessRoute(user, "/seasons"), false);
    assert.ok(canAccessRoute(user, "/seasons", true));
    assert.equal(canAccessRoute({ ...user, isActive: false }, "/seasons", true), false);
  }
  const user = { ...users.find(u => u.role === "super_admin")!, supportAccessActive: true };
  const access = { view: true, manage: true };
  const support = { id: "support", superAdminId: user.id, expiresAt: new Date(Date.now()+60000).toISOString(), endedAt: null };
  assert.equal(applicationScope(user, "one", support, access)?.supportSession?.id, "support");
  for (const inactive of [null, { ...support, superAdminId: "someone-else" }, { ...support, endedAt: "ended" },
    { ...support, expiresAt: new Date(0).toISOString() }]) {
    const scope = applicationScope(user, "one", inactive, access);
    assert.equal(scope?.access.manage, true);
    assert.equal(scope.supportSession, null);
  }
  assert.equal(applicationScope(user, null, support, access), null);
  assert.equal(applicationScope(user, "one", support, { view: false, manage: false }), null);
  for (const trigger of ["initial", "poll", "focus", "reminder"] as const)
    assert.equal(shouldRunLegacySnapshot("/seasons", trigger), false);
  assert.equal(shouldRunLegacySnapshot("/seasons", "mutation"), true);
});
