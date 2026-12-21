import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { createClient, type AuthChangeEvent, type Session } from "@supabase/supabase-js";
import { SupabaseApplicationSeasons } from "../supabase-application";
import { usePlatformSeasonsPolicy } from "../platform-policy";
import { canManageSeasons } from "../data-source";
import { useApplicationSeasons } from "../application-provider";
import { ManagementWorkspace } from "../management-seasons";
import type { SupportAccessSession, User } from "@/types";

const user: User = { id: "manager", fullName: "A", role: "employee", isActive: true, departmentId: null,
  departmentIds: [], email: "", username: "a", createdAt: "", updatedAt: "", lastLoginAt: null, taskTimerEnabled: false };
function session(login: string, renewal: number, account = user.id): Session {
  const claims = btoa(JSON.stringify({ sub: account, session_id: login, iat: renewal }));
  return { user: { id: account }, access_token: "fixture." + claims + ".fixture" } as Session;
}
let live: Session | null = session("first", 1);
type Listener = (event: AuthChangeEvent, session: Session | null) => void;
const listeners = new Set<Listener>();
let enabled = false;
let delegated = false;
const paths: string[] = [];
let pausePath = "";
let releaseRead: (() => void) | undefined;
let failSettings = false;
let denySeasons = false;
let subscriptions = 0;
let saves = 0;
let completeSave: (() => void) | undefined;
let saveSignal: AbortSignal | null | undefined;
const client = createClient("http://127.0.0.1:1", "fixture-public", {
  accessToken: async () => "fixture",
  global: { fetch: async (input, init) => {
    const url = new URL(String(input));
    const path = url.pathname;
    const endpoint = path.split("/").at(-1)!;
    paths.push(endpoint);
    const manageAtRequest = delegated;
    if (endpoint === pausePath) {
      pausePath = "";
      // Deliberately ignore cancellation to exercise late transport completions.
      await new Promise<void>(resolve => { releaseRead = resolve; });
    }
    if (endpoint === "seasons" && denySeasons) return Response.json({ code: "42501" }, { status: 403 });
    if (endpoint === "get_season_settings") return failSettings
      ? Response.json({ code: "fixture" }, { status: 400 })
      : Response.json({ seasons_enabled: enabled, manager_roles: [], manager_user_ids: ["delegate"] });
    if (endpoint === "profiles" && url.searchParams.get("id")?.startsWith("in.")) return Response.json([{ id: "delegate", full_name: "Delegate" }]);
    if (path.endsWith("/system_settings")) return Response.json([{ seasons_enabled: enabled }]);
    if (path.endsWith("/save_season")) {
      saves++;
      saveSignal = init?.signal;
      await new Promise<void>(resolve => { completeSave = resolve; });
      return Response.json(1);
    }
    return Response.json(path.endsWith("/can_manage_seasons") ? manageAtRequest : []);
  } },
});
const host = { schema: client.schema.bind(client), auth: { onAuthStateChange(callback: Listener) {
  subscriptions++;
  listeners.add(callback);
  callback?.("INITIAL_SESSION", live);
  return { data: { subscription: { unsubscribe() { listeners.delete(callback); } } } };
} } };
function Register() {
  const runtime = useApplicationSeasons();
  return runtime && <ManagementWorkspace {...runtime} application today="2026-12-21" back={() => undefined}/>;
}
function PolicyProbe() {
  const runtime = useApplicationSeasons();
  const controls = usePlatformSeasonsPolicy();
  return <><nav>{runtime && canManageSeasons(runtime.scope) && <a href="#seasons">إدارة المواسم</a>}</nav>
    {controls && <output>{controls.labels.get("delegate")}</output>}</>;
}

type Support = Pick<SupportAccessSession, "id" | "superAdminId" | "endedAt" | "expiresAt">;
const root = createRoot(document.getElementById("root")!);
Object.assign(window, {
  showPolicy(settingsPage: boolean, profile: Partial<User> = {}, support: Support | null = null, loginId = "first") {
    flushSync(() => root.render(<SupabaseApplicationSeasons settingsPage={settingsPage} client={host as unknown as typeof client}
      user={{ ...user, role: "super_admin", ...profile }} loginId={loginId} support={support}><PolicyProbe/></SupabaseApplicationSeasons>));
  },
  setPolicy(active: boolean, manage: boolean) { enabled = active; delegated = manage; },
  holdNext(path: string) { pausePath = path; releaseRead = undefined; },
  releaseRead: () => releaseRead?.(),
  readIsHeld: () => Boolean(releaseRead),
  denySeasons(value: boolean) { denySeasons = value; },
  failSettings(value: boolean) { failSettings = value; },
  subscriptionCounts: () => [subscriptions, listeners.size],
  validate(loginId: string) {
    flushSync(() => root.render(<SupabaseApplicationSeasons settingsPage={false} client={host as unknown as typeof client}
      user={user} loginId={loginId} support={null}><span>Dashboard ready</span><Register/></SupabaseApplicationSeasons>));
  },
  authChange(login: string | null, renewal: number, account?: string) {
    live = login ? session(login, renewal, account) : null;
    flushSync(() => { for (const callback of [...listeners]) callback(login ? "SIGNED_IN" : "SIGNED_OUT", live); });
  },
  policy(active: boolean, manage: boolean) {
    enabled = active; delegated = manage;
    window.dispatchEvent(new Event("focus"));
  },
  reads: () => [...paths],
  saveCount: () => saves,
  saveAborted: () => saveSignal?.aborted,
  finishSave: () => completeSave?.(),
});
