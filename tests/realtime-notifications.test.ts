import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  applyNotificationLoadSuccess,
  applyRealtimeNotificationInsert,
  type NotificationLoadState,
} from "@/data/providers/supabase-data-provider";
import type { AppNotificationRow, Database } from "@/data/supabase/database";
import { subscribeToNotificationInserts } from "@/data/supabase/notification-realtime";
import type { AppNotification } from "@/types";
import type { SupabaseClient } from "@supabase/supabase-js";

const providerSource = readFileSync(
  new URL("../src/data/providers/supabase-data-provider.tsx", import.meta.url),
  "utf8",
);
const snapshotSource = readFileSync(
  new URL("../src/data/supabase/snapshot.ts", import.meta.url),
  "utf8",
);
const realtimeHelperSource = readFileSync(
  new URL("../src/data/supabase/notification-realtime.ts", import.meta.url),
  "utf8",
);
const migrationSource = readFileSync(
  new URL(
    "../supabase/migrations/202609060005_notifications_realtime_publication.sql",
    import.meta.url,
  ),
  "utf8",
);

function notification(
  id: string,
  createdAt: string,
  recipientId = "user-current",
  readAt: string | null = null,
): AppNotification {
  return {
    id,
    type: "task_message_created",
    recipientId,
    actorId: "actor-1",
    goalId: null,
    taskId: "task-1",
    taskMessageId: "message-1",
    title: "ملاحظة جديدة",
    message: "وصلت ملاحظة على المهمة",
    readAt,
    createdAt,
  };
}

function state(
  notifications: AppNotification[] = [],
  userId: string | null = "user-current",
): NotificationLoadState {
  return {
    status: userId ? "ready" : "idle",
    userId,
    notifications,
    error: null,
  };
}

test("publication migration is additive, retry-safe, and leaves RLS/replica identity unchanged", () => {
  assert.match(migrationSource, /pg_catalog\.pg_publication_tables/);
  assert.match(migrationSource, /pubname = 'supabase_realtime'/);
  assert.match(migrationSource, /tablename = 'notifications'/);
  assert.match(
    migrationSource,
    /alter publication supabase_realtime add table public\.notifications/,
  );
  assert.doesNotMatch(migrationSource, /drop publication|create publication/i);
  assert.doesNotMatch(migrationSource, /create policy|drop policy|row level security/i);
  assert.doesNotMatch(migrationSource, /replica identity/i);
});

test("realtime helper uses the recipient-scoped INSERT channel, mapper, and removeChannel", async () => {
  const row: AppNotificationRow = {
    id: "notification-live",
    notification_type: "task_message_created",
    recipient_id: "user-current",
    actor_id: "actor-1",
    goal_id: null,
    task_id: "task-1",
    task_message_id: "message-1",
    title: "ملاحظة جديدة",
    message: "وصلت ملاحظة على المهمة",
    read_at: null,
    created_at: "2026-09-06T10:00:00.000Z",
  };
  let channelName = "";
  let eventConfig: Record<string, unknown> | null = null;
  let eventCallback: ((payload: { new: AppNotificationRow }) => void) | null = null;
  let statusCallback: ((status: "SUBSCRIBED") => void) | null = null;
  let removed = false;
  const channel = {
    on(
      _event: string,
      config: Record<string, unknown>,
      callback: (payload: { new: AppNotificationRow }) => void,
    ) {
      eventConfig = config;
      eventCallback = callback;
      return channel;
    },
    subscribe(callback: (status: "SUBSCRIBED") => void) {
      statusCallback = callback;
      return channel;
    },
  };
  const client = {
    channel(name: string) {
      channelName = name;
      return channel;
    },
    removeChannel(candidate: unknown) {
      assert.equal(candidate, channel);
      removed = true;
      return Promise.resolve("ok");
    },
  } as unknown as SupabaseClient<Database>;
  const received: AppNotification[] = [];
  const statuses: string[] = [];

  const subscription = subscribeToNotificationInserts({
    client,
    userId: "user-current",
    onInsert: (item) => received.push(item),
    onStatus: (status) => statuses.push(status),
  });

  assert.equal(channelName, "mirsad:notifications:user-current");
  assert.deepEqual(eventConfig, {
    event: "INSERT",
    schema: "public",
    table: "notifications",
    filter: "recipient_id=eq.user-current",
  });
  assert.ok(eventCallback);
  assert.ok(statusCallback);
  (statusCallback as (status: "SUBSCRIBED") => void)("SUBSCRIBED");
  (eventCallback as (payload: { new: AppNotificationRow }) => void)({ new: row });
  (eventCallback as (payload: { new: AppNotificationRow }) => void)({
    new: { ...row, id: "notification-other", recipient_id: "user-other" },
  });

  assert.deepEqual(statuses, ["SUBSCRIBED"]);
  assert.equal(received.length, 1);
  assert.equal(received[0].id, row.id);
  assert.equal(received[0].recipientId, row.recipient_id);
  assert.equal(received[0].type, row.notification_type);
  assert.doesNotMatch(realtimeHelperSource, /notification_type\s*===|switch\s*\([^)]*type/);
  await subscription.unsubscribe();
  assert.equal(removed, true);
});

test("incoming INSERT merges immediately, deduplicates, sorts, and derives unread from state", () => {
  const older = notification("older", "2026-09-06T09:00:00.000Z");
  const newer = notification("newer", "2026-09-06T10:00:00.000Z");
  const once = applyRealtimeNotificationInsert(state([older]), "user-current", newer);
  const twice = applyRealtimeNotificationInsert(once, "user-current", newer);
  const loaderAfterRealtime = applyNotificationLoadSuccess(
    twice,
    "user-current",
    [older, newer],
  );

  assert.deepEqual(once.notifications.map((item) => item.id), ["newer", "older"]);
  assert.equal(twice.notifications.filter((item) => item.id === "newer").length, 1);
  assert.equal(
    loaderAfterRealtime.notifications.filter((item) => item.id === "newer").length,
    1,
  );
  assert.equal(
    loaderAfterRealtime.notifications.filter((item) => !item.readAt).length,
    2,
  );
});

test("recipient and stale-user guards prevent cross-user state leakage", () => {
  const current = state();
  const otherRecipient = notification(
    "other",
    "2026-09-06T10:00:00.000Z",
    "user-other",
  );
  assert.equal(
    applyRealtimeNotificationInsert(current, "user-current", otherRecipient),
    current,
  );
  const nextUserState = state([], "user-next");
  assert.equal(
    applyRealtimeNotificationInsert(
      nextUserState,
      "user-current",
      notification("stale", "2026-09-06T10:00:00.000Z"),
    ),
    nextUserState,
  );
});

test("provider owns one non-blocking user-scoped subscription with cleanup and bounded catch-up", () => {
  const realtimeStart = providerSource.indexOf(
    "const generation = ++notificationRealtimeGeneration.current",
  );
  const realtimeEnd = providerSource.indexOf(
    "const authUser = authUserRef.current",
    realtimeStart + 1,
  );
  const realtimeFlow = providerSource.slice(realtimeStart, realtimeEnd);

  assert.ok(realtimeStart >= 0 && realtimeEnd > realtimeStart);
  assert.match(realtimeFlow, /if \(!client \|\| !user\?\.isActive \|\| user\.id !== authUserId\) return/);
  assert.match(realtimeFlow, /subscribeToNotificationInserts\(\{/);
  assert.match(realtimeFlow, /notification\.recipientId !== userId/);
  assert.match(realtimeFlow, /applyRealtimeNotificationInsert/);
  assert.match(realtimeFlow, /!subscribedOnce \|\| connectionInterrupted/);
  assert.match(realtimeFlow, /catchUpInFlight/);
  assert.match(realtimeFlow, /catchUpQueued/);
  assert.match(realtimeFlow, /notificationRealtimeGeneration\.current \+= 1/);
  assert.match(realtimeFlow, /subscription\.unsubscribe\(\)/);
  assert.doesNotMatch(
    realtimeFlow,
    /refreshSnapshot|loadDashboardCore|setOperationError|\bmutate\(/,
  );
  assert.equal(
    providerSource.match(/subscribeToNotificationInserts\(\{/g)?.length,
    1,
  );
  assert.match(
    providerSource,
    /const retryNotifications[\s\S]*loadNotificationsForUser\(userId\)/,
  );
  assert.match(
    providerSource,
    /\[adapterResult\.client, authUserId, loadNotificationsForUser, updateNotificationLoad\]/,
  );
});

test("snapshot and periodic refresh no longer query notifications while focus keeps a bounded catch-up", () => {
  assert.doesNotMatch(snapshotSource, /from\("notifications"\)/);
  assert.match(snapshotSource, /notifications: \[\]/);
  assert.match(providerSource, /window\.setInterval\(refreshInBackground, 30_000\)/);
  assert.match(providerSource, /window\.addEventListener\("focus", catchUpOnFocus\)/);
  assert.match(
    providerSource,
    /loadNotificationsForUser\(focusUserId, \{ background: true \}\)/,
  );
  assert.doesNotMatch(
    providerSource.slice(
      providerSource.indexOf("const refreshInBackground"),
      providerSource.indexOf("const source: DataStore"),
    ),
    /setInterval\([^\n]*loadNotificationsForUser/,
  );
});
