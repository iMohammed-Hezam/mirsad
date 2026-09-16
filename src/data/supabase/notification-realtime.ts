import type {
  RealtimeChannel,
  RealtimePostgresInsertPayload,
  SupabaseClient,
} from "@supabase/supabase-js";

import type { AppNotification } from "../../types";
import type { AppNotificationRow, Database } from "./database";
import { mapAppNotificationRow } from "./mappers";

export type NotificationRealtimeStatus =
  | "SUBSCRIBED"
  | "TIMED_OUT"
  | "CLOSED"
  | "CHANNEL_ERROR";

export interface NotificationRealtimeSubscription {
  channel: RealtimeChannel;
  unsubscribe: () => Promise<unknown>;
}

interface SubscribeToNotificationInsertsOptions {
  client: SupabaseClient<Database>;
  userId: string;
  onInsert: (notification: AppNotification) => void;
  onStatus?: (status: NotificationRealtimeStatus) => void;
}

export function subscribeToNotificationInserts({
  client,
  userId,
  onInsert,
  onStatus,
}: SubscribeToNotificationInsertsOptions): NotificationRealtimeSubscription {
  const channel = client
    .channel(`mirsad:notifications:${userId}`)
    .on<AppNotificationRow>(
      "postgres_changes",
      {
        event: "INSERT",
        schema: "public",
        table: "notifications",
        filter: `recipient_id=eq.${userId}`,
      },
      (payload: RealtimePostgresInsertPayload<AppNotificationRow>) => {
        if (payload.new.recipient_id !== userId) return;
        onInsert(mapAppNotificationRow(payload.new));
      },
    )
    .subscribe((status) => onStatus?.(status));

  return {
    channel,
    unsubscribe: () => client.removeChannel(channel),
  };
}
