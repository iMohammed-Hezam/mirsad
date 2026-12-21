import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { createClient, type AuthChangeEvent, type Session } from "@supabase/supabase-js";
import { SupabaseApplicationSeasons } from "../supabase-application";
import { useApplicationSeasons } from "../application-provider";
import { ManagementWorkspace } from "../management-seasons";
import type { User } from "@/types";

const user: User = { id: "manager", fullName: "A", role: "employee", isActive: true, departmentId: null,
  departmentIds: [], email: "", username: "a", createdAt: "", updatedAt: "", lastLoginAt: null, taskTimerEnabled: false };
function session(login: string, renewal: number): Session {
  const claims = btoa(JSON.stringify({ sub: user.id, session_id: login, iat: renewal }));
  return { user: { id: user.id }, access_token: "fixture." + claims + ".fixture" } as Session;
}
let live: Session | null = session("first", 1);
type Listener = (event: AuthChangeEvent, session: Session | null) => void;
const listeners = new Set<Listener>();
let enabled = false;
let delegated = false;
const paths: string[] = [];
let saves = 0;
let completeSave: (() => void) | undefined;
let saveSignal: AbortSignal | null | undefined;
const client = createClient("http://127.0.0.1:1", "fixture-public", {
  accessToken: async () => "fixture",
  global: { fetch: async (input, init) => {
    const path = new URL(String(input)).pathname;
    paths.push(path.split("/").at(-1)!);
    if (path.endsWith("/system_settings")) return Response.json([{ seasons_enabled: enabled }]);
    if (path.endsWith("/save_season")) {
      saves++;
      saveSignal = init?.signal;
      await new Promise<void>(resolve => { completeSave = resolve; });
      return Response.json(1);
    }
    return Response.json(path.endsWith("/can_manage_seasons") ? delegated : []);
  } },
});
const host = { schema: client.schema.bind(client), auth: { onAuthStateChange(callback: Listener) {
  listeners.add(callback);
  callback?.("INITIAL_SESSION", live);
  return { data: { subscription: { unsubscribe() { listeners.delete(callback); } } } };
} } };
function Register() {
  const runtime = useApplicationSeasons();
  return runtime && <ManagementWorkspace {...runtime} application today="2026-12-21" back={() => undefined}/>;
}
const root = createRoot(document.getElementById("root")!);
Object.assign(window, {
  validate(loginId: string) {
    flushSync(() => root.render(<SupabaseApplicationSeasons settingsPage={false} client={host as unknown as typeof client}
      user={user} loginId={loginId} support={null}><span>Dashboard ready</span><Register/></SupabaseApplicationSeasons>));
  },
  authChange(login: string | null, renewal: number) {
    live = login ? session(login, renewal) : null;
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
