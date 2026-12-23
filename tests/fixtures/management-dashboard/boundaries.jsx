// External boundaries only. Production hooks, query builders, mappers and route
// policy all run in the browser. All rows and session identities are synthetic.
import { PostgrestClient } from "@supabase/postgrest-js";
import { mapProfileRow } from "../../../src/data/supabase/mappers";

export const taskId = "00000000-0000-4000-8000-000000000001";
const day = new Date().getFullYear() + "-07-14";
const stamp = day + "T08:00:00Z";
export const fixture = {
  path: "/login", mode: "supabase", user: null, revision: 1, selected: true, approvalsEnabled: true,
  sessionNumber: 0, tokenRevision: 0, identityValid: true, requests: [], channels: new Set(), hold: null, violations: [],
};

export function signIn(role, id = role) {
  fixture.sessionNumber++;
  fixture.user = mapProfileRow({
    id, role, full_name: id, username: id, email: id + "@example.invalid",
    department_id: "department", is_active: true, created_at: stamp, updated_at: stamp,
  }, ["department"]);
}

function session() {
  if (!fixture.user) return null;
  const payload = btoa(JSON.stringify({ sub: fixture.user.id, session_id: String(fixture.sessionNumber), iat: fixture.tokenRevision }));
  return { user: { id: fixture.user.id }, access_token: "fixture." + payload + ".fixture" };
}

// This offline fixture represents an installation before the workspace RPC.
// Keep its Legacy regression cases real and supply only the two HTTP boundaries.
const nativeFetch = globalThis.fetch;
globalThis.fetch = async (input, options) => {
  const url = new URL(input, location.href);
  if (url.origin !== "https://fixture.invalid") return nativeFetch(input, options);
  const active = session();
  if (!active || new Headers(options?.headers).get("authorization") !== "Bearer " + active.access_token) {
    return Response.json({}, { status: 401 });
  }
  if (url.pathname === "/auth/v1/user") return Response.json(active.user);
  if (url.pathname === "/rest/v1/rpc/read_supervisor_workspace") {
    return Response.json({ code: "PGRST202" }, { status: 404 });
  }
  throw Error("Unexpected offline fetch");
};

export function notification(id, recipient = fixture.user.id) {
  return {
    id, recipient_id: recipient, notification_type: "task_assigned", title: id,
    message: id, read_at: null, created_at: stamp,
  };
}

function responseFor(name, params) {
  const user = fixture.user;
  const revision = fixture.revision;
  const settings = {
    singleton: true, system_name: "Revision " + revision, company_name: "Fixture",
    timezone: "Asia/Riyadh", locale: "ar", week_starts_on: 6,
    goal_approval_enabled: fixture.approvalsEnabled, goal_approver_mode: "specific_users",
    slack_notification_events: {},
  };
  switch (name) {
    case "can_manage_seasons": return false;
    case "is_goal_approver": return fixture.identityValid && fixture.user.isActive &&
      (Boolean(fixture.user.supportAccessActive) || (fixture.approvalsEnabled && fixture.selected));
    case "app_current_date": return day;
    case "get_public_branding": return [settings];
    case "system_settings": return [settings];
    case "goal_approvers": return fixture.selected ? [{ id: "approver", created_at: stamp, profile_id: user.id }] : [];
    case "support_access_sessions": return user.supportAccessActive ? [{
      id: "support", super_admin_id: user.id, started_at: stamp, ended_at: null,
    }] : [];
    case "departments": return [{ id: "department", name: "Department", is_active: true, display_order: 1 }];
    case "task_assignees": return [{ id: "00000000-0000-4000-8000-000000000003", task_id: taskId, profile_id: user.id, created_at: stamp }];
    case "tasks": return [{
      id: taskId, title: "Shared task", department_id: "department", status: "in_progress",
      priority: "high", created_by: user.id, approval_status: "approved", deleted_at: null,
      archived_at: null, planned_date: day, due_date: day,
      created_at: stamp, updated_at: stamp, timer_enabled: false,
    }];
    case "task_non_completion_reports": return params.has("id") ? [] : [{
      id: "00000000-0000-4000-8000-000000000002", task_id: taskId, profile_id: user.id,
      reason: "Report revision " + revision, created_at: stamp, resolved_at: null,
    }];
    case "task_activity_events": return [{
      id: user.id + "-event-" + revision, task_id: taskId, actor_id: user.id,
      subject_profile_id: user.id, event_type: "started", occurred_at: stamp, metadata: {},
    }];
    case "task_time_entries":
    case "task_time_pauses": return [{
      id: name + "-" + revision, task_id: taskId, profile_id: user.id,
      started_at: stamp, stopped_at: stamp, ended_at: stamp, duration_seconds: 0, created_at: stamp,
    }];
    case "notifications": return [notification(user.id + "-notice-" + revision)];
    default: return [];
  }
}

const readRpcs = new Set(["can_manage_seasons", "app_current_date", "get_public_branding", "get_hr_performance_summary"]);
const rest = new PostgrestClient("https://fixture.invalid/rest/v1", {
  fetch: async (input, options) => {
    const url = new URL(input);
    const name = url.pathname.split("/").at(-1);
    if (url.origin !== "https://fixture.invalid" ||
        (options.method !== "GET" && !(options.method === "POST" && readRpcs.has(name)))) {
      fixture.violations.push(name);
      throw new Error("Unexpected fixture operation");
    }
    const counted = new Headers(options.headers).get("prefer")?.includes("count=exact") ?? false;
    fixture.requests.push({ name, params: url.searchParams, counted });
    let data = responseFor(name, url.searchParams);
    let total = data?.length;
    if (fixture.large && (name === "tasks" || name === "task_assignees")) {
      const params = url.searchParams;
      // Tied timestamps force both Core and Legacy to use the UUID tie-breaker.
      let rows = fixture.large[name];
      const department = params.get("or")?.match(/department_id\.eq\.([^,)]+)/)?.[1];
      if (department) rows = rows.filter(row => row.department_id === department || row.requesting_department_id === department);
      for (const key of ["task_id", "profile_id", "id"]) {
        const predicate = params.get(key);
        if (predicate?.startsWith("in.(")) {
          const ids = new Set(predicate.slice(4, -1).split(","));
          rows = rows.filter(row => ids.has(row[key]));
        } else if (predicate?.startsWith("eq.")) rows = rows.filter(row => row[key] === predicate.slice(3));
        else if (predicate?.startsWith("gt.")) rows = rows.filter(row => row[key] > predicate.slice(3));
      }
      const after = params.get("or")?.match(/id\.gt\."?([a-z\d-]+)/)?.[1];
      if (after) rows = rows.filter(row => row.id > after);
      total = rows.length;
      data = rows.slice(0, Math.min(283, Number(params.get("limit") ?? 1000)));
    }
    const timerHistory = fixture.timerHistory?.[name];
    if (timerHistory) {
      const ids = url.searchParams.get("task_id")?.slice(4, -1).split(",");
      data = timerHistory.filter(row => row.profile_id === fixture.user.id && (!ids || ids.includes(row.task_id)));
      total = data.length;
    }
    if (fixture.meetingNotices && name === "notifications") {
      data = [...data, ...fixture.meetingNotices];
    }
    const gate = fixture.hold;
    if (gate && gate.matches(name, url.searchParams)) {
      gate.hits++;
      await gate.promise;
      if (gate.fail) return Response.json({ code: "57014", message: "Fixture cancellation" }, { status: 500 });
    }
    if (timerHistory && url.searchParams.get("select") === "id") {
      return new Response(data.length ? "id\n" + data[0].id : "\n");
    }
    const headers = counted ? { "Content-Range": `0-${data.length - 1}/${total}` } : {};
    return Response.json(data, { headers });
  },
});

const client = Object.assign(rest, {
  auth: {
    onAuthStateChange(callback) {
      callback("INITIAL_SESSION", session());
      return { data: { subscription: { unsubscribe() {} } } };
    },
    getUser: async () => {
      fixture.requests.push({ name: "auth-user", params: new URLSearchParams() });
      return { data: { user: fixture.identityValid && fixture.user ? { id: fixture.user.id } : null }, error: null };
    },
    getSession: async () => ({
      data: { session: session() },
      error: null,
    }),
  },
  channel() {
    const channel = {
      on(_type, filter, callback) {
        this.filter = filter;
        this.insert = callback;
        return this;
      },
      subscribe(callback) {
        fixture.channels.add(this);
        callback("SUBSCRIBED");
        return this;
      },
    };
    return channel;
  },
  removeChannel(channel) { fixture.channels.delete(channel); return Promise.resolve(); },
});

export const getSupabaseBrowserClient = () => client;
export const getDataMode = () => fixture.mode;
export const isSupabaseConfigured = () => true;
export const consumeValidatedSupabaseIdentity = () => fixture.user;
const refreshProfile = async () => {
  fixture.requests.push({ name: "active-profile", params: new URLSearchParams() });
  return fixture.user;
};
const signOut = async () => { fixture.user = null; };
const reconcileVerifiedProfile = () => {};
export const useSupabaseAuth = () => ({ reconcileVerifiedProfile, verification: fixture.user ? "allowed" : "unauthenticated", signOut, session: session(), user: fixture.user, refreshProfile, isLoading: false, error: null });
export const usePathname = () => fixture.path;
const router = { replace() {}, push() {}, prefetch() {} };
export const useRouter = () => router;
export default function Link({ href, children, ...props }) {
  return <a href={href} {...props}>{children}</a>;
}
