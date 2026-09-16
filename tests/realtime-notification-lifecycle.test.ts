import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

import {
  applyRealtimeNotificationInsert,
  type NotificationLoadState,
} from "@/data/providers/supabase-data-provider";
import type { AppNotificationRow, Database } from "@/data/supabase/database";
import {
  subscribeToNotificationInserts,
  type NotificationRealtimeStatus,
} from "@/data/supabase/notification-realtime";
import type { SupabaseClient } from "@supabase/supabase-js";

type RealtimeUser = { id: string; isActive: boolean };
type NotificationUpdater =
  | NotificationLoadState
  | ((current: NotificationLoadState) => NotificationLoadState);

interface LifecycleEffectArguments {
  adapterResult: { client: SupabaseClient<Database> | null };
  authUserRef: { current: RealtimeUser | null };
  authUserId: string | null;
  notificationRealtimeGeneration: { current: number };
  loadNotificationsForUser: (
    userId: string,
    options?: { background?: boolean },
  ) => Promise<void>;
  subscribeToNotificationInserts: typeof subscribeToNotificationInserts;
  updateNotificationLoad: (updater: NotificationUpdater) => void;
  applyRealtimeNotificationInsert: typeof applyRealtimeNotificationInsert;
}

type LifecycleEffect = (arguments_: LifecycleEffectArguments) => void | (() => void);

const providerSource = readFileSync(
  new URL("../src/data/providers/supabase-data-provider.tsx", import.meta.url),
  "utf8",
);

function compileProductionLifecycleEffect(): LifecycleEffect {
  const generationAnchor = providerSource.indexOf(
    "const generation = ++notificationRealtimeGeneration.current",
  );
  const effectStart = providerSource.lastIndexOf("useEffect(() => {", generationAnchor);
  const bodyStart = effectStart + "useEffect(() => {".length;
  const bodyEnd = providerSource.indexOf(
    "\n  }, [adapterResult.client, authUserId, loadNotificationsForUser, updateNotificationLoad]);",
    bodyStart,
  );

  assert.ok(generationAnchor >= 0, "Realtime lifecycle generation anchor must exist");
  assert.ok(effectStart >= 0, "Realtime lifecycle effect must exist");
  assert.ok(bodyEnd > bodyStart, "Realtime lifecycle effect boundary must exist");

  const body = providerSource.slice(bodyStart, bodyEnd);
  return runInNewContext(`
    (({
      adapterResult,
      authUserRef,
      authUserId,
      notificationRealtimeGeneration,
      loadNotificationsForUser,
      subscribeToNotificationInserts,
      updateNotificationLoad,
      applyRealtimeNotificationInsert
    }) => {${body}\n})
  `) as LifecycleEffect;
}

const runProductionLifecycleEffect = compileProductionLifecycleEffect();

class FakeRealtimeChannel {
  readonly name: string;
  event: string | null = null;
  config: Record<string, unknown> | null = null;
  insertCallback: ((payload: { new: AppNotificationRow }) => void) | null = null;
  statusCallback: ((status: NotificationRealtimeStatus) => void) | null = null;
  removeCount = 0;

  constructor(name: string) {
    this.name = name;
  }

  on(
    event: string,
    config: Record<string, unknown>,
    callback: (payload: { new: AppNotificationRow }) => void,
  ): FakeRealtimeChannel {
    this.event = event;
    this.config = config;
    this.insertCallback = callback;
    return this;
  }

  subscribe(
    callback: (status: NotificationRealtimeStatus) => void,
  ): FakeRealtimeChannel {
    this.statusCallback = callback;
    return this;
  }

  emitStatus(status: NotificationRealtimeStatus): void {
    assert.ok(this.statusCallback, "Channel must be subscribed before status emission");
    this.statusCallback(status);
  }

  emitInsert(row: AppNotificationRow): void {
    assert.ok(this.insertCallback, "Channel must register INSERT before payload emission");
    this.insertCallback({ new: row });
  }
}

class FakeRealtimeClient {
  readonly channels: FakeRealtimeChannel[] = [];

  channel(name: string): FakeRealtimeChannel {
    const channel = new FakeRealtimeChannel(name);
    this.channels.push(channel);
    return channel;
  }

  removeChannel(channel: FakeRealtimeChannel): Promise<"ok"> {
    channel.removeCount += 1;
    return Promise.resolve("ok");
  }

  asSupabaseClient(): SupabaseClient<Database> {
    return this as unknown as SupabaseClient<Database>;
  }
}

function row(
  id: string,
  recipientId: string,
  createdAt = "2026-09-06T12:00:00.000Z",
): AppNotificationRow {
  return {
    id,
    notification_type: "task_assigned",
    recipient_id: recipientId,
    actor_id: "actor-1",
    goal_id: null,
    task_id: "task-1",
    task_message_id: null,
    title: "مهمة جديدة",
    message: "تم إسناد مهمة جديدة إليك.",
    read_at: null,
    created_at: createdAt,
  };
}

async function flushLifecycle(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

class ProviderLifecycleHarness {
  readonly client = new FakeRealtimeClient();
  readonly authUserRef: { current: RealtimeUser | null } = { current: null };
  readonly generation = { current: 0 };
  state: NotificationLoadState = {
    status: "idle",
    userId: null,
    notifications: [],
    error: null,
  };
  readonly loadCalls: Array<{
    userId: string;
    options: { background?: boolean } | undefined;
  }> = [];
  private cleanup: void | (() => void) = undefined;
  private renderedUserId: string | null | undefined;

  readonly loadNotificationsForUser = async (
    userId: string,
    options?: { background?: boolean },
  ): Promise<void> => {
    this.loadCalls.push({ userId, options });
  };

  readonly updateNotificationLoad = (updater: NotificationUpdater): void => {
    this.state = typeof updater === "function" ? updater(this.state) : updater;
  };

  render(userId: string | null): void {
    if (this.renderedUserId === userId) return;

    this.cleanup?.();
    const user = userId ? { id: userId, isActive: true } : null;
    this.authUserRef.current = user;
    this.state = userId
      ? { status: "ready", userId, notifications: [], error: null }
      : { status: "idle", userId: null, notifications: [], error: null };
    this.cleanup = runProductionLifecycleEffect({
      adapterResult: { client: this.client.asSupabaseClient() },
      authUserRef: this.authUserRef,
      authUserId: userId,
      notificationRealtimeGeneration: this.generation,
      loadNotificationsForUser: this.loadNotificationsForUser,
      subscribeToNotificationInserts,
      updateNotificationLoad: this.updateNotificationLoad,
      applyRealtimeNotificationInsert,
    });
    this.renderedUserId = userId;
  }

  currentChannel(): FakeRealtimeChannel {
    const channel = this.client.channels.at(-1);
    assert.ok(channel, "Expected one current Realtime channel");
    return channel;
  }

  clearLoadCalls(): void {
    this.loadCalls.length = 0;
  }
}

test("missing or inactive authenticated user does not create a channel", () => {
  for (const scenario of [
    { authUserRef: { current: null }, authUserId: null },
    {
      authUserRef: { current: { id: "user-a", isActive: false } },
      authUserId: "user-a",
    },
  ] satisfies Array<{
    authUserRef: { current: RealtimeUser | null };
    authUserId: string | null;
  }>) {
    const client = new FakeRealtimeClient();
    const loadCalls: string[] = [];
    runProductionLifecycleEffect({
      adapterResult: { client: client.asSupabaseClient() },
      authUserRef: scenario.authUserRef,
      authUserId: scenario.authUserId,
      notificationRealtimeGeneration: { current: 0 },
      loadNotificationsForUser: async (userId) => {
        loadCalls.push(userId);
      },
      subscribeToNotificationInserts,
      updateNotificationLoad: () => undefined,
      applyRealtimeNotificationInsert,
    });

    assert.equal(client.channels.length, 0);
    assert.deepEqual(loadCalls, []);
  }
});

test("active user creates one recipient-scoped INSERT channel and one initial catch-up", async () => {
  const harness = new ProviderLifecycleHarness();
  harness.render("user-a");

  assert.equal(harness.client.channels.length, 1);
  const channel = harness.currentChannel();
  assert.equal(channel.name, "mirsad:notifications:user-a");
  assert.equal(channel.event, "postgres_changes");
  assert.deepEqual(channel.config, {
    event: "INSERT",
    schema: "public",
    table: "notifications",
    filter: "recipient_id=eq.user-a",
  });

  channel.emitStatus("SUBSCRIBED");
  channel.emitStatus("SUBSCRIBED");
  await flushLifecycle();

  assert.equal(harness.loadCalls.length, 1);
  assert.equal(harness.loadCalls[0].userId, "user-a");
  assert.equal(harness.loadCalls[0].options?.background, true);

  harness.state = { ...harness.state };
  harness.render("user-a");
  assert.equal(harness.client.channels.length, 1);
  assert.equal(channel.removeCount, 0);
});

for (const failureStatus of ["CHANNEL_ERROR", "TIMED_OUT", "CLOSED"] as const) {
  test(`${failureStatus} then SUBSCRIBED performs exactly one reconnect catch-up`, async () => {
    const harness = new ProviderLifecycleHarness();
    harness.render("user-a");
    const channel = harness.currentChannel();

    channel.emitStatus("SUBSCRIBED");
    await flushLifecycle();
    channel.emitStatus(failureStatus);
    channel.emitStatus("SUBSCRIBED");
    channel.emitStatus("SUBSCRIBED");
    await flushLifecycle();

    assert.equal(harness.loadCalls.length, 2);
    assert.deepEqual(harness.loadCalls.map((call) => call.userId), ["user-a", "user-a"]);
    assert.equal(channel.removeCount, 0);
    assert.equal(harness.state.status, "ready");
  });
}

test("repeated failure signals wait for successful restoration and do not create a storm", async () => {
  const harness = new ProviderLifecycleHarness();
  harness.render("user-a");
  const channel = harness.currentChannel();

  channel.emitStatus("SUBSCRIBED");
  await flushLifecycle();
  channel.emitStatus("CHANNEL_ERROR");
  channel.emitStatus("TIMED_OUT");
  channel.emitStatus("CHANNEL_ERROR");
  await flushLifecycle();
  assert.equal(harness.loadCalls.length, 1);

  channel.emitStatus("SUBSCRIBED");
  channel.emitStatus("SUBSCRIBED");
  await flushLifecycle();
  assert.equal(harness.loadCalls.length, 2);
});

test("healthy INSERT merges once without catch-up or workspace reload paths", async () => {
  const harness = new ProviderLifecycleHarness();
  harness.render("user-a");
  const channel = harness.currentChannel();
  channel.emitStatus("SUBSCRIBED");
  await flushLifecycle();
  harness.clearLoadCalls();

  const notification = row("notification-a", "user-a");
  channel.emitInsert(notification);
  channel.emitInsert(notification);

  assert.equal(harness.state.notifications.length, 1);
  assert.equal(harness.state.notifications[0].id, notification.id);
  assert.equal(
    harness.state.notifications.filter((item) => !item.readAt).length,
    1,
  );
  assert.equal(harness.loadCalls.length, 0);
});

test("logout and user switch remove A, create B, and reject late A callbacks", async () => {
  const harness = new ProviderLifecycleHarness();
  harness.render("user-a");
  const channelA = harness.currentChannel();
  channelA.emitStatus("SUBSCRIBED");
  await flushLifecycle();

  const generationBeforeLogout = harness.generation.current;
  harness.render(null);
  assert.equal(channelA.removeCount, 1);
  assert.ok(harness.generation.current > generationBeforeLogout);
  assert.equal(harness.client.channels.length, 1);

  harness.render("user-b");
  const channelB = harness.currentChannel();
  assert.equal(harness.client.channels.length, 2);
  assert.equal(channelB.name, "mirsad:notifications:user-b");
  assert.equal(channelB.config?.filter, "recipient_id=eq.user-b");
  channelB.emitStatus("SUBSCRIBED");
  await flushLifecycle();
  harness.clearLoadCalls();

  channelA.emitInsert(row("late-a", "user-a"));
  channelA.emitStatus("CHANNEL_ERROR");
  channelA.emitStatus("SUBSCRIBED");
  channelB.emitInsert(row("wrong-recipient", "user-a"));
  await flushLifecycle();

  assert.equal(harness.state.userId, "user-b");
  assert.deepEqual(harness.state.notifications, []);
  assert.equal(harness.loadCalls.length, 0);
  assert.equal(channelB.removeCount, 0);
});

test("subscription failures preserve state and leave manual loader fallback usable", async () => {
  const harness = new ProviderLifecycleHarness();
  harness.render("user-a");
  const channel = harness.currentChannel();
  channel.emitStatus("SUBSCRIBED");
  await flushLifecycle();
  channel.emitInsert(row("existing-a", "user-a"));
  harness.clearLoadCalls();

  channel.emitStatus("CHANNEL_ERROR");
  channel.emitStatus("TIMED_OUT");
  await flushLifecycle();

  assert.equal(harness.state.status, "ready");
  assert.equal(harness.state.error, null);
  assert.deepEqual(harness.state.notifications.map((item) => item.id), ["existing-a"]);
  assert.equal(harness.loadCalls.length, 0);

  await harness.loadNotificationsForUser("user-a", { background: true });
  assert.equal(harness.loadCalls.length, 1);
});
