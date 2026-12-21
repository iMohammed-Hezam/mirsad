import assert from "node:assert/strict";
import test from "node:test";
import { createClient } from "@supabase/supabase-js";
import { createSeedData } from "@/data/mock/seed";
import { applyPolicyChange, changeMockPolicy, disabledPolicy, mockAccess, parseMockPolicy } from "../policy";
import { createSeasonsPolicyTransport } from "../supabase-policy";
import { SeasonAccessError } from "../data-source";

test("disabled is the default and revoking one grant preserves independently granted access", () => {
  const users = createSeedData().users;
  const owner = users.find(u => u.role === "super_admin")!;
  const employee = users.find(u => u.role === "employee")!;
  for (const raw of [null, "{}", "invalid", '{"enabled":true,"grants":[{}]}']) {
    assert.deepEqual(parseMockPolicy(raw), disabledPolicy);
    assert.equal(mockAccess(parseMockPolicy(raw), owner).manage, false);
  }
  const role = { kind: "role" as const, value: employee.role };
  const individual = { kind: "user" as const, value: employee.id };
  let policy = changeMockPolicy(disabledPolicy, owner, { enabled: true }, users);
  assert.equal(mockAccess(policy, owner).manage, true);
  assert.equal(mockAccess(policy, employee).manage, false);
  assert.throws(() => changeMockPolicy(policy, employee, { grant: individual, add: true }, users));
  for (const grant of [role, individual, individual]) policy = changeMockPolicy(policy, owner, { grant, add: true }, users);
  assert.equal(policy.grants.length, 2);
  policy = changeMockPolicy(policy, owner, { grant: individual, add: false }, users);
  assert.ok(mockAccess(policy, employee).manage);
  assert.equal(mockAccess(policy, { ...employee, isActive: false }).manage, false);
  policy = changeMockPolicy(policy, owner, { enabled: false }, users);
  assert.deepEqual(policy.grants, [role]);
  assert.deepEqual(mockAccess(policy, employee), { view: false, manage: false });
});

function wire(handle: (url: URL, init: RequestInit) => Response | Promise<Response>) {
  const lifetime = new AbortController();
  const client = createClient("http://127.0.0.1:1", "fixture-public", {
    accessToken: async () => "unused",
    global: { fetch: async (input, init = {}) => {
      const url = new URL(String(input));
      assert.equal(url.origin, "http://127.0.0.1:1");
      assert.equal(new Headers(init.headers).get("Authorization"), "Bearer test-session");
      return handle(url, init);
    } },
  });
  return { transport: createSeasonsPolicyTransport(client, () => "test-session", lifetime.signal), lifetime };
}
const signal = new AbortController().signal;

test("effective access fails closed when the settings contract is missing; disabled never probes management", async () => {
  for (const available of [false, true]) {
    const paths: string[] = [];
    const { transport } = wire(url => {
      paths.push(url.pathname);
      return available ? Response.json([{ seasons_enabled: false }]) :
        Response.json({ code: "42703", message: "Missing column" }, { status: 400 });
    });
    if (available) assert.deepEqual(await transport.access(signal), { view: false, manage: false });
    else await assert.rejects(transport.access(signal));
    assert.deepEqual(paths, ["/rest/v1/system_settings"]);
  }
});

test("settings RPC replacement preserves unrelated grants and permission loss rejects an update", async () => {
  const history: unknown[] = [];
  const { transport } = wire((url, init) => {
    if (url.pathname.endsWith("/get_season_settings")) return Response.json({
      seasons_enabled: true, manager_roles: ["hr"], manager_user_ids: ["u1","u2"],
    });
    assert.ok(url.pathname.endsWith("/save_season_settings"));
    history.push(JSON.parse(String(init.body)));
    return Response.json({ code: "42501", message: "denied" }, { status: 403 });
  });
  const current = await transport.read(signal);
  await assert.rejects(transport.save(applyPolicyChange(current, { grant: { kind: "user", value: "u1" }, add: false }), signal), SeasonAccessError);
  assert.deepEqual(history, [{ p_enabled: true, p_manager_roles: ["hr"], p_manager_user_ids: ["u2"] }]);
});

test("late permission responses from an invalidated session cannot be published", async () => {
  let release!: () => void, entered!: () => void;
  const started = new Promise<void>(resolve => { entered = resolve; });
  const { transport, lifetime } = wire(async url => {
    if (url.pathname.endsWith("/system_settings")) return Response.json([{ seasons_enabled: true }]);
    assert.ok(url.pathname.endsWith("/can_manage_seasons"));
    entered(); await new Promise<void>(resolve => { release = resolve; });
    return Response.json(true);
  });
  const result = transport.access(signal);
  await started; lifetime.abort(); release();
  await assert.rejects(result, { name: "AbortError" });
});
