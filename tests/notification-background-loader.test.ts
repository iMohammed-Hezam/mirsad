import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  applyNotificationLoadSuccess,
  applyReadNotificationLoadReconciliation,
  mergeNotificationsPreservingConfirmedReads,
  type NotificationLoadState,
} from "@/data/providers/supabase-data-provider";
import { createSupabaseNotificationOperations } from "@/data/supabase/notifications";
import type { AppNotificationRow, Database } from "@/data/supabase/database";
import type { AppNotification } from "@/types";
import type { SupabaseClient } from "@supabase/supabase-js";

const providerSource = readFileSync(
  new URL("../src/data/providers/supabase-data-provider.tsx", import.meta.url),
  "utf8",
);
const appShellSource = readFileSync(
  new URL("../src/components/layout/app-shell.tsx", import.meta.url),
  "utf8",
);
const snapshotSource = readFileSync(
  new URL("../src/data/supabase/snapshot.ts", import.meta.url),
  "utf8",
);

function notification(
  id: string,
  readAt: string | null = null,
  recipientId = "user-current",
): AppNotification {
  return {
    id,
    type: "task_completed",
    recipientId,
    actorId: "employee-1",
    goalId: null,
    taskId: "task-1",
    title: "اكتملت المهمة",
    message: "تم الإنجاز",
    readAt,
    createdAt: `2026-09-05T10:0${id.endsWith("2") ? "2" : "1"}:00.000Z`,
  };
}

function pendingState(
  userId = "user-current",
  notifications: AppNotification[] = [],
): NotificationLoadState {
  return { status: "pending", userId, notifications, error: null };
}

test("independent notification operation reuses snapshot query semantics and mapping", async () => {
  const row: AppNotificationRow = {
    id: "notification-1",
    notification_type: "task_completed",
    recipient_id: "user-current",
    actor_id: "employee-1",
    goal_id: null,
    task_id: "task-1",
    task_message_id: null,
    title: "اكتملت المهمة",
    message: "تم الإنجاز",
    read_at: null,
    created_at: "2026-09-05T10:01:00.000Z",
  };
  const calls: Array<{ method: string; args: unknown[] }> = [];
  const query = {
    select(...args: unknown[]) {
      calls.push({ method: "select", args });
      return query;
    },
    order(...args: unknown[]) {
      calls.push({ method: "order", args });
      return Promise.resolve({ data: [row], error: null });
    },
  };
  const client = {
    from(table: string) {
      assert.equal(table, "notifications");
      return query;
    },
  } as unknown as SupabaseClient<Database>;

  const result = await createSupabaseNotificationOperations({
    client,
    nowIso: () => "2026-09-05T10:02:00.000Z",
    mapError: (_operation, error) => error,
    createNotFoundError: () => new Error("not found"),
  }).loadNotifications();

  assert.deepEqual(calls, [
    { method: "select", args: ["*"] },
    { method: "order", args: ["created_at"] },
  ]);
  assert.equal(result.length, 1);
  assert.equal(result[0].id, row.id);
  assert.equal(result[0].recipientId, row.recipient_id);
  assert.equal(result[0].readAt, null);
});

test("independent notification operation preserves mapped error semantics", async () => {
  const databaseError = { code: "57014", message: "query timeout" };
  const query = {
    select() {
      return query;
    },
    order() {
      return Promise.resolve({ data: null, error: databaseError });
    },
  };
  const client = {
    from(table: string) {
      assert.equal(table, "notifications");
      return query;
    },
  } as unknown as SupabaseClient<Database>;

  await assert.rejects(
    createSupabaseNotificationOperations({
      client,
      nowIso: () => "2026-09-05T10:02:00.000Z",
      mapError: (operation, error) => new Error(`${operation}:${String(error.code)}`),
      createNotFoundError: () => new Error("not found"),
    }).loadNotifications(),
    /load-notifications:57014/,
  );
});

test("independent load and later snapshot preserve confirmed reads without duplicates", () => {
  const unread = notification("notification-1");
  const ready = applyNotificationLoadSuccess(pendingState(), "user-current", [unread]);
  const locallyRead = applyReadNotificationLoadReconciliation(
    ready,
    "user-current",
    { ...unread, readAt: "2026-09-05T10:03:00.000Z" },
  );
  const afterOlderSnapshot = mergeNotificationsPreservingConfirmedReads(
    locallyRead.notifications,
    [unread],
  );

  assert.equal(afterOlderSnapshot.length, 1);
  assert.equal(afterOlderSnapshot[0].readAt, "2026-09-05T10:03:00.000Z");
});

test("snapshot first and loader later converge while keeping snapshot-only notifications", () => {
  const snapshotNotification = notification("notification-1");
  const loaderNotification = notification("notification-2");
  const ready = applyNotificationLoadSuccess(
    pendingState("user-current", [snapshotNotification]),
    "user-current",
    [loaderNotification],
  );

  assert.equal(ready.status, "ready");
  assert.deepEqual(
    new Set(ready.notifications.map((item) => item.id)),
    new Set([snapshotNotification.id, loaderNotification.id]),
  );
});

test("stale user and logged-out notification results are discarded", () => {
  const nextUserState = pendingState("user-next");
  const loggedOutState: NotificationLoadState = {
    status: "idle",
    userId: null,
    notifications: [],
    error: null,
  };
  const oldUserResult = [notification("notification-1", null, "user-old")];

  assert.equal(
    applyNotificationLoadSuccess(nextUserState, "user-old", oldUserResult),
    nextUserState,
  );
  assert.equal(
    applyNotificationLoadSuccess(loggedOutState, "user-old", oldUserResult),
    loggedOutState,
  );
  assert.equal(
    applyReadNotificationLoadReconciliation(
      nextUserState,
      "user-next",
      oldUserResult[0],
    ),
    nextUserState,
  );
});

test("provider starts an isolated user-scoped load and ignores stale in-flight results", () => {
  const loadFlow = providerSource.slice(
    providerSource.indexOf("const loadNotificationsForUser"),
    providerSource.indexOf("}, [adapter, adapterResult.error, inboxScope, updateNotificationLoad]", providerSource.indexOf("const loadNotificationsForUser")),
  );
  assert.match(loadFlow, /adapter\.loadNotifications\(\)/);
  assert.match(loadFlow, /sequence !== notificationLoadSequence\.current/);
  assert.match(loadFlow, /authUserRef\.current\?\.id !== userId/);
  assert.match(loadFlow, /notification\.recipientId === userId/);
  assert.doesNotMatch(loadFlow, /setOperationError/);
  assert.doesNotMatch(loadFlow, /logout/);
  assert.match(
    providerSource,
    /\}, \[authUserId, loadNotificationsForUser, updateNotificationLoad, supervisorLanding\]\);/,
  );
  assert.match(providerSource, /updateNotificationLoad\(EMPTY_NOTIFICATION_LOAD_STATE\)/);
});

test("bell readiness is independent, hides fake zero, and exposes local retry", () => {
  assert.match(appShellSource, /disabled=\{notificationPending\}/);
  assert.match(appShellSource, /notificationReady && unreadNotificationCount/);
  assert.match(appShellSource, /notificationFailed\s*\? "تعذر تحميل الإشعارات"/);
  assert.match(appShellSource, /onClick=\{retryNotifications\}/);
  assert.match(appShellSource, /if \(!notificationReady\) return/);
  assert.doesNotMatch(appShellSource, /disabled=\{!fullSnapshotReady\}/);
});

test("full snapshot omits notification reads and mark-one stays targeted", () => {
  const markOneFlow = providerSource.slice(
    providerSource.indexOf("async function markNotificationRead(id: string)"),
    providerSource.indexOf("async function markAllNotificationsRead()"),
  );
  assert.doesNotMatch(snapshotSource, /client\.from\("notifications"\)/);
  assert.match(snapshotSource, /notifications: \[\]/);
  assert.match(providerSource, /mergeSnapshotPreservingConfirmedNotificationReads/);
  assert.match(markOneFlow, /updateNotificationLoad\(/);
  assert.match(markOneFlow, /setSnapshot\(/);
  assert.doesNotMatch(markOneFlow, /\bmutate\(/);
  assert.doesNotMatch(markOneFlow, /refreshSnapshot/);
});
