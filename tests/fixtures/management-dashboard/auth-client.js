// In-memory SDK boundary for the real auth hook. No storage, timers or network transport.
export const sdk = {
  session: null, result: null, restoreError: null, listener: null,
  profiles: 0, memberships: 0, logouts: 0, passwords: 0, restores: 0,
};

export function resetSdk(session = null) {
  Object.assign(sdk, {
    session, result: null, restoreError: null, listener: null, loginBarrier: null, beforeLogin: null, support: null,
    profiles: 0, memberships: 0, logouts: 0, passwords: 0, restores: 0,
  });
}

export function sessionFor(id, visit = id) {
  return { user: { id }, access_token: 'synthetic-' + visit };
}

export function emit(event, session) {
  sdk.session = session;
  sdk.listener?.(event, session);
}

export function row(id, role = "admin") {
  return { id, full_name: id, username: id, role, department_id: "department",
    email: id + "@example.invalid", is_active: true };
}

export const getDataMode = () => "supabase";
export const getSupabaseBrowserClient = () => client;

const client = {
  auth: {
    onAuthStateChange(listener) {
      sdk.listener = listener;
      return { data: { subscription: { unsubscribe() { sdk.listener = null; } } } };
    },
    async getSession() {
      sdk.restores++;
      return { data: { session: sdk.session }, error: sdk.restoreError };
    },
    async signInWithPassword({ email }) {
      sdk.passwords++;
      const session = sessionFor(email.split("@")[0]);
      if (sdk.beforeLogin) await sdk.beforeLogin;
      emit("SIGNED_IN", session);
      if (sdk.loginBarrier) await sdk.loginBarrier;
      return { data: { session, user: session.user }, error: null };
    },
    async signOut() {
      sdk.logouts++;
      emit("SIGNED_OUT", null);
      return { error: null };
    },
  },
  from(table) {
    if (table === "profile_departments") {
      sdk.memberships++;
      return { select() { return { eq: async () => ({ data: [], error: null }) }; } };
    }
    if (table === "support_access_sessions") {
      const query = { select: () => query, eq: () => query, is: () => query, gt: () => query,
        order: () => query, limit: () => query, maybeSingle: async () => ({ data: sdk.support, error: null }) };
      return query;
    }
    if (table !== "profiles") throw Error("Unexpected SDK read " + table);
    sdk.profiles++;
    return { select() { return { eq(_field, id) { return {
      maybeSingle: async () => sdk.result ?? { data: row(id), error: null },
    }; } }; } };
  },
};
