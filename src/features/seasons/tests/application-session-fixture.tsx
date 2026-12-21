import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { createClient, type AuthChangeEvent, type Session } from "@supabase/supabase-js";
import { ApplicationSeasonsProvider, useApplicationSeasons } from "../application-provider";
import { ManagementWorkspace } from "../management-seasons";
import type { User } from "@/types";

const user: User = { id: "manager", fullName: "A", role: "management", isActive: true, departmentId: null,
  departmentIds: [], email: "", username: "a", createdAt: "", updatedAt: "", lastLoginAt: null, taskTimerEnabled: false };
function session(login: string, renewal: number): Session {
  const claims = btoa(JSON.stringify({ sub: user.id, session_id: login, iat: renewal }));
  return { user: { id: user.id }, access_token: "fixture." + claims + ".fixture" } as Session;
}
let live: Session | null = session("first", 1);
let listener: ((event: AuthChangeEvent, session: Session | null) => void) | undefined;
let saves = 0;
let completeSave: (() => void) | undefined;
let saveSignal: AbortSignal | null | undefined;
const client = createClient("http://127.0.0.1:1", "fixture-public", {
  accessToken: async () => "fixture",
  global: { fetch: async (input, init) => {
    const path = new URL(String(input)).pathname;
    if (path.endsWith("/save_season")) {
      saves++;
      saveSignal = init?.signal;
      await new Promise<void>(resolve => { completeSave = resolve; });
      return Response.json(1);
    }
    return Response.json(path.endsWith("/can_manage_seasons") ? true : []);
  } },
});
const host = { schema: client.schema.bind(client), auth: { onAuthStateChange(callback: typeof listener) {
  listener = callback;
  callback?.("INITIAL_SESSION", live);
  return { data: { subscription: { unsubscribe() { listener = undefined; } } } };
} } };
function Register() {
  const runtime = useApplicationSeasons();
  return runtime && <ManagementWorkspace {...runtime} application today="2026-12-21" back={() => undefined}/>;
}
const root = createRoot(document.getElementById("root")!);
Object.assign(window, {
  validate(loginId: string) {
    flushSync(() => root.render(<ApplicationSeasonsProvider mode="supabase" client={host as unknown as typeof client}
      user={user} loginId={loginId} support={null}><Register/></ApplicationSeasonsProvider>));
  },
  authChange(login: string | null, renewal: number) {
    live = login ? session(login, renewal) : null;
    flushSync(() => listener?.(login ? "SIGNED_IN" : "SIGNED_OUT", live));
  },
  saveCount: () => saves,
  saveAborted: () => saveSignal?.aborted,
  finishSave: () => completeSave?.(),
});
