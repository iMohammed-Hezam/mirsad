import assert from "node:assert/strict";
import test from "node:test";
import { createSeedData } from "@/data/mock/seed";
import { applyNotificationLoadSuccess, applyReadNotificationLoadReconciliation, applyRealtimeNotificationInsert } from "@/data/providers/supabase-data-provider";
import { shouldRunLegacySnapshot } from "@/data/providers/snapshot-route-policy";
import { mapAppNotificationRow } from "@/data/supabase/mappers";
import { getNotificationHref } from "@/lib/notification-routing";
import { canAccessRoute } from "@/lib/permissions";
import { USER_ROLES } from "@/types";

const register = "/meeting-outputs";
test("meeting register admits active management and supervisors with a primary department", () => {
  const profile = createSeedData().users[0];
  for (const role of USER_ROLES) {
    const user = { ...profile, role, isActive: true, supportAccessActive: true, departmentId: "primary", departmentIds: ["secondary"] };
    assert.equal(canAccessRoute(user, register), ["department_supervisor", "management"].includes(role));
    assert.equal(canAccessRoute({ ...user, isActive: false }, register), false);
    assert.equal(canAccessRoute({ ...user, departmentId: null }, register), role === "management");
  }
  for (const reason of ["initial", "focus", "poll", "reminder"] as const) {
    assert.equal(shouldRunLegacySnapshot(register, reason), false);
    assert.equal(shouldRunLegacySnapshot("/plan-setup", reason), false);
  }
});

const noticeRow = { id: "notice", recipient_id: "actor", actor_id: null, goal_id: null, task_id: null, task_message_id: null,
  meeting_id: "meeting", submission_no: 2, title: "إشعار", message: "عرض الاجتماع", read_at: null, created_at: "2026-12-20" };

test("all meeting event links use the received submission and keep weekly revision routing intact", () => {
  for (const notification_type of ["meeting_output_submitted", "meeting_output_returned", "meeting_output_resubmitted", "meeting_output_approved"] as const) {
    const notice = mapAppNotificationRow({ ...noticeRow, notification_type });
    assert.equal(getNotificationHref(notice), "/meeting-outputs?meeting=meeting&submission=2");
    assert.equal(getNotificationHref({ ...notice, submissionNo: undefined }), register);
  }
  assert.equal(getNotificationHref(mapAppNotificationRow({ ...noticeRow, meeting_id: null, submission_no: null,
    weekly_revision_id: "revision", notification_type: "weekly_plan_submitted" })), "/plan-setup?revision=revision");
});

test("full inbox read drops revoked meeting notices while incremental inserts preserve authorized siblings", () => {
  const meeting = mapAppNotificationRow({ ...noticeRow, notification_type: "meeting_output_approved" });
  const weekly = { ...meeting, id: "weekly", type: "weekly_plan_submitted" as const };
  const initial = applyNotificationLoadSuccess({ status: "pending", userId: "actor", notifications: [], error: null },
    "actor", [meeting, weekly], "scope");
  const updated = applyRealtimeNotificationInsert(initial, "actor", { ...meeting, id: "second" });
  assert.equal(updated.meetingScope, "scope");
  assert.equal(updated.notifications.length, 3);
  const refreshed = applyNotificationLoadSuccess(updated, "actor", [], "new scope");
  assert.deepEqual(refreshed.notifications, [weekly]);
  assert.deepEqual(applyReadNotificationLoadReconciliation(refreshed, "actor", meeting).notifications, [weekly]);
});
