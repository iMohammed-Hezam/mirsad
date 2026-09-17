import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  applyReadNotificationReconciliation,
  mergeSnapshotPreservingConfirmedNotificationReads,
} from "@/data/providers/supabase-data-provider";
import { createSeedData } from "@/data/mock/seed";
import {
  createSupabaseDataAdapter,
  type MirsadSupabaseClient,
  type SupabaseDataSnapshot,
} from "@/data/supabase/adapter";
import type { AppNotificationRow } from "@/data/supabase/database";
import type { AppNotification } from "@/types";

const providerSource = readFileSync(
  new URL("../src/data/providers/supabase-data-provider.tsx", import.meta.url),
  "utf8",
);
const appShellSource = readFileSync(
  new URL("../src/components/layout/app-shell.tsx", import.meta.url),
  "utf8",
);

const providerMarkOneFlow = providerSource.slice(
  providerSource.indexOf("async function markNotificationRead(id: string)"),
  providerSource.indexOf("async function markAllNotificationsRead()"),
);
const notificationClickFlow = appShellSource.slice(
  appShellSource.indexOf("notifications.length ? notifications.slice"),
  appShellSource.indexOf("لا توجد إشعارات بعد"),
);
const providerMarkAllFlow = providerSource.slice(
  providerSource.indexOf("async function markAllNotificationsRead()"),
  providerSource.indexOf("async function createTaskMessage("),
);

function snapshotWithNotifications(
  notifications: AppNotification[],
  currentUserId = "user-current",
): SupabaseDataSnapshot {
  const seed = createSeedData();
  return {
    ...seed,
    notifications,
    currentUser: { ...seed.users[0], id: currentUserId },
    hrPerformance: [],
  };
}

test("تعليم إشعار واحد يستدعي Adapter مرة ويصالح الحالة دون Snapshot", () => {
  assert.equal(
    providerMarkOneFlow.match(/requireAdapter\(\)\.markNotificationRead\(id\)/g)?.length,
    1,
  );
  assert.match(providerMarkOneFlow, /applyReadNotificationReconciliation/);
  assert.match(providerMarkOneFlow, /setSnapshot\(/);
  assert.match(providerMarkOneFlow, /updateNotificationLoad\(/);
  assert.doesNotMatch(providerMarkOneFlow, /\bmutate\(/);
  assert.doesNotMatch(providerMarkOneFlow, /refreshSnapshot/);
  assert.match(providerMarkOneFlow, /if \(notification\.readAt\) return notification/);
});

test("الـAdapter يعيد الإشعار الحقيقي عبر المسار السلوكي بعد تحديث read_at", async () => {
  const readAt = "2026-09-05T10:15:00.000Z";
  const row: AppNotificationRow = {
    id: "notification-adapter",
    notification_type: "task_completed",
    recipient_id: "user-current",
    actor_id: "employee-1",
    goal_id: null,
    task_id: "task-1",
    task_message_id: null,
    title: "اكتملت المهمة",
    message: "تم الإنجاز",
    read_at: readAt,
    created_at: "2026-09-05T10:00:00.000Z",
  };
  const actions: Array<{ method: string; args: unknown[] }> = [];
  const client = {
    from(table: string) {
      assert.equal(table, "notifications");
      const query = {
        update(...args: unknown[]) {
          actions.push({ method: "update", args });
          return query;
        },
        eq(...args: unknown[]) {
          actions.push({ method: "eq", args });
          return query;
        },
        select(...args: unknown[]) {
          actions.push({ method: "select", args });
          return query;
        },
        maybeSingle() {
          actions.push({ method: "maybeSingle", args: [] });
          return Promise.resolve({ data: row, error: null });
        },
      };
      return query;
    },
  };

  const returned = await createSupabaseDataAdapter(
    client as unknown as MirsadSupabaseClient,
    { now: () => new Date(readAt) },
  ).markNotificationRead(row.id);

  assert.deepEqual(actions, [
    { method: "update", args: [{ read_at: readAt }] },
    { method: "eq", args: ["id", row.id] },
    { method: "select", args: ["*"] },
    { method: "maybeSingle", args: [] },
  ]);
  assert.equal(returned.id, row.id);
  assert.equal(returned.recipientId, row.recipient_id);
  assert.equal(returned.readAt, readAt);
});

test("نقرة الإشعار غير المقروء تنتظر القراءة ثم تنتقل للوجهة", () => {
  assert.match(notificationClickFlow, /setNotificationOpen\(false\)/);
  assert.match(notificationClickFlow, /if \(notification\.readAt\) return/);
  assert.match(notificationClickFlow, /event\.preventDefault\(\)/);
  assert.match(notificationClickFlow, /pendingNotificationReadsRef\.current\.has\(notification\.id\)/);
  assert.match(
    notificationClickFlow,
    /await Promise\.resolve\(markNotificationRead\(notification\.id\)\)/,
  );
  assert.match(notificationClickFlow, /router\.push\(notificationHref\)/);
  assert.doesNotMatch(notificationClickFlow, /setTimeout/);
});

test("عداد غير المقروء مشتق من readAt في قائمة الإشعارات الحالية", () => {
  assert.match(
    providerSource,
    /const unreadNotificationCount = notifications\.filter\(\(notification\) => !notification\.readAt\)\.length/,
  );
});

test("المصالحة المحلية تنقص العداد واحدًا فقط ولا تكرر الإشعار", () => {
  const unread: AppNotification = {
    id: "notification-unread",
    type: "task_completed",
    recipientId: "supervisor-1",
    actorId: "employee-1",
    goalId: null,
    taskId: "task-1",
    title: "اكتملت المهمة",
    message: "تم الإنجاز",
    readAt: null,
    createdAt: "2026-08-29T09:00:00.000Z",
  };
  const alreadyRead: AppNotification = {
    ...unread,
    id: "notification-read",
    readAt: "2026-08-29T09:01:00.000Z",
  };
  const returned = { ...unread, readAt: "2026-08-29T09:02:00.000Z" };
  const state = { untouched: "preserved", notifications: [unread, alreadyRead] };

  const once = applyReadNotificationReconciliation(state, returned);
  const twice = applyReadNotificationReconciliation(once, returned);
  const unreadBefore = state.notifications.filter((item) => !item.readAt).length;
  const unreadAfter = once.notifications.filter((item) => !item.readAt).length;

  assert.equal(unreadBefore - unreadAfter, 1);
  assert.equal(unreadAfter, 0);
  assert.equal(twice.notifications.filter((item) => !item.readAt).length, 0);
  assert.equal(twice.notifications.filter((item) => item.id === returned.id).length, 1);
  assert.equal(once.untouched, state.untouched);
  assert.equal(state.notifications[0].readAt, null);
});

test("Snapshot أقدم لا يعيد الإشعار المؤكد إلى غير مقروء", () => {
  const unread: AppNotification = {
    id: "notification-unread",
    type: "task_completed",
    recipientId: "user-current",
    actorId: "employee-1",
    goalId: null,
    taskId: "task-1",
    title: "اكتملت المهمة",
    message: "تم الإنجاز",
    readAt: null,
    createdAt: "2026-08-29T09:00:00.000Z",
  };
  const snapshot = snapshotWithNotifications([unread]);

  const readAt = "2026-08-29T09:02:00.000Z";
  const current = applyReadNotificationReconciliation(snapshot, { ...unread, readAt });
  const restored = mergeSnapshotPreservingConfirmedNotificationReads(current, snapshot);

  assert.equal(
    restored.notifications.find((notification) => notification.id === unread.id)?.readAt,
    readAt,
  );
  assert.equal(
    restored.notifications.filter((notification) => !notification.readAt).length,
    current.notifications.filter((notification) => !notification.readAt).length,
  );
});

test("Snapshot أحدث بقيمة readAt مؤكدة يبقى مصدر الحقيقة", () => {
  const unread: AppNotification = {
    id: "notification-unread",
    type: "task_completed",
    recipientId: "user-current",
    actorId: "employee-1",
    goalId: null,
    taskId: "task-1",
    title: "اكتملت المهمة",
    message: "تم الإنجاز",
    readAt: null,
    createdAt: "2026-08-29T09:00:00.000Z",
  };
  const snapshot = snapshotWithNotifications([unread]);

  const current = applyReadNotificationReconciliation(snapshot, {
    ...unread,
    readAt: "2026-08-29T09:02:00.000Z",
  });
  const incomingReadAt = "2026-08-29T09:03:00.000Z";
  const incoming = applyReadNotificationReconciliation(snapshot, {
    ...unread,
    readAt: incomingReadAt,
  });
  const refreshed = mergeSnapshotPreservingConfirmedNotificationReads(current, incoming);

  assert.equal(
    refreshed.notifications.find((notification) => notification.id === unread.id)?.readAt,
    incomingReadAt,
  );
});

test("حماية حالة القراءة لا تنقل إشعارات بين مستخدمين مختلفين", () => {
  const unread: AppNotification = {
    id: "notification-unread",
    type: "task_completed",
    recipientId: "user-current",
    actorId: "employee-1",
    goalId: null,
    taskId: "task-1",
    title: "اكتملت المهمة",
    message: "تم الإنجاز",
    readAt: null,
    createdAt: "2026-08-29T09:00:00.000Z",
  };
  const current = snapshotWithNotifications([unread]);
  const incoming = snapshotWithNotifications([unread], "user-next");
  const locallyRead = applyReadNotificationReconciliation(current, {
    ...unread,
    readAt: "2026-08-29T09:02:00.000Z",
  });

  assert.equal(
    mergeSnapshotPreservingConfirmedNotificationReads(locallyRead, incoming),
    incoming,
  );
});

test("التحديث الدوري يدمج القراءة المؤكدة ولا يكرر كتابة الإشعار", () => {
  const refreshFlow = providerSource.slice(
    providerSource.indexOf("const refreshSnapshot"),
    providerSource.indexOf("useEffect(() => {", providerSource.indexOf("const refreshSnapshot")),
  );

  assert.match(refreshFlow, /mergeSnapshotPreservingConfirmedNotificationReads/);
  assert.doesNotMatch(refreshFlow, /markNotificationRead/);
  assert.doesNotMatch(refreshFlow, /\.from\("notifications"\)/);
});

test("تحديد الكل كمقروء يصالح حالة الإشعارات مباشرة دون Snapshot", () => {
  assert.match(
    providerMarkAllFlow,
    /await requireAdapter\(\)\.markAllNotificationsRead\(\)/,
  );
  assert.match(providerMarkAllFlow, /updateNotificationLoad\(/);
  assert.match(providerMarkAllFlow, /mergeNotificationsPreservingConfirmedReads/);
  assert.doesNotMatch(providerMarkAllFlow, /\bmutate\(/);
  assert.doesNotMatch(providerMarkAllFlow, /refreshSnapshot/);
});
