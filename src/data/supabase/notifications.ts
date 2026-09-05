import type { PostgrestError, SupabaseClient } from "@supabase/supabase-js";

import type { AppNotification } from "../../types";
import type { Database } from "./database";
import { mapAppNotificationRow } from "./mappers";

export interface SupabaseNotificationDependencies {
  client: SupabaseClient<Database>;
  nowIso: () => string;
  mapError: (operation: string, error: PostgrestError) => Error;
  createNotFoundError: (operation: string, entity: string) => Error;
}

export interface SupabaseNotificationOperations {
  loadNotifications(): Promise<AppNotification[]>;
  markNotificationRead(id: string): Promise<AppNotification>;
  markAllNotificationsRead(): Promise<void>;
}

export function createSupabaseNotificationOperations({
  client,
  nowIso,
  mapError,
  createNotFoundError,
}: SupabaseNotificationDependencies): SupabaseNotificationOperations {
  async function loadNotifications(): Promise<AppNotification[]> {
    const response = await client
      .from("notifications")
      .select("*")
      .order("created_at");
    if (response.error) throw mapError("load-notifications", response.error);
    return (response.data ?? []).map(mapAppNotificationRow);
  }

  async function markNotificationRead(id: string): Promise<AppNotification> {
    const response = await client
      .from("notifications")
      .update({ read_at: nowIso() })
      .eq("id", id)
      .select("*")
      .maybeSingle();
    if (response.error) throw mapError("mark-notification-read", response.error);
    if (!response.data) throw createNotFoundError("mark-notification-read", "الإشعار");
    return mapAppNotificationRow(response.data);
  }

  async function markAllNotificationsRead(): Promise<void> {
    const response = await client
      .from("notifications")
      .update({ read_at: nowIso() })
      .is("read_at", null);
    if (response.error) throw mapError("mark-all-notifications-read", response.error);
  }

  return {
    loadNotifications,
    markNotificationRead,
    markAllNotificationsRead,
  };
}
