import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  applyRecordedTaskFirstView,
} from "@/data/providers/supabase-data-provider";
import { applyCreatedTaskMessage } from "@/lib/task-conversation-state";
import type { TaskActivityEvent, TaskMessage } from "@/types";

const providerSource = readFileSync(
  new URL("../src/data/providers/supabase-data-provider.tsx", import.meta.url),
  "utf8",
);
const adapterSource = readFileSync(
  new URL("../src/data/supabase/adapter.ts", import.meta.url),
  "utf8",
);
const conversationSource = readFileSync(
  new URL("../src/features/tasks/task-conversation.tsx", import.meta.url),
  "utf8",
);

const firstViewProviderFlow = providerSource.slice(
  providerSource.indexOf("async function recordTaskFirstView("),
  providerSource.indexOf("async function sendTaskReminder("),
);
const firstViewAdapterFlow = adapterSource.slice(
  adapterSource.indexOf("async recordTaskFirstView("),
  adapterSource.indexOf("async sendTaskReminder("),
);
const messageProviderFlow = providerSource.slice(
  providerSource.indexOf("async function createTaskMessage("),
  providerSource.indexOf("async function markTaskThreadRead("),
);
const messageAdapterFlow = adapterSource.slice(
  adapterSource.indexOf("async createTaskMessage("),
  adapterSource.indexOf("async markTaskThreadRead("),
);
const conversationReadEffectStart = conversationSource.indexOf(
  "useEffect(() => {",
  conversationSource.indexOf("const threadKey"),
);
const conversationReadEffect = conversationSource.slice(
  conversationReadEffectStart,
  conversationSource.indexOf("useEffect(() => {", conversationReadEffectStart + 1),
);
const conversationSendFlowStart = conversationSource.indexOf("async function sendMessage()");
const conversationSendFlow = conversationSource.slice(
  conversationSendFlowStart,
  conversationSource.indexOf("if (!canParticipate)", conversationSendFlowStart),
);

test("فتح المهمة يكتب مرة واحدة ويحدث حدث النشاط محليًا دون Snapshot كامل", () => {
  assert.equal(
    firstViewProviderFlow.match(/requireAdapter\(\)\.recordTaskFirstView\(taskId\)/g)?.length,
    1,
  );
  assert.match(firstViewProviderFlow, /if \(recorded\) return recorded/);
  assert.match(firstViewProviderFlow, /applyRecordedTaskFirstView/);
  assert.doesNotMatch(firstViewProviderFlow, /mutate\(/);
  assert.doesNotMatch(firstViewProviderFlow, /refreshSnapshot/);
  assert.match(firstViewAdapterFlow, /rpc\("record_task_first_view"/);
  assert.match(firstViewAdapterFlow, /mapTaskActivityEventRow/);
});

test("إرسال الرسالة يحفظ الإشارات ويحدث الحالة المحلية دون Snapshot مباشر", () => {
  assert.equal(
    messageProviderFlow.match(/requireAdapter\(\)\.createTaskMessage\(/g)?.length,
    1,
  );
  assert.match(messageProviderFlow, /applyCreatedTaskMessage/);
  assert.doesNotMatch(messageProviderFlow, /refreshSnapshot/);
  assert.match(messageAdapterFlow, /rpc\("create_task_message"/);
  assert.match(messageAdapterFlow, /from\("task_message_mentions"\)/);
  assert.match(messageAdapterFlow, /mapTaskMessageRows\(\[row\], mentions\)/);
});

test("إرسال الرسالة يسبق أثر القراءة بتحديث المفتاح ويمنع طلب المرسل المكرر", () => {
  assert.match(conversationReadEffect, /latestMessageId/);
  assert.match(conversationReadEffect, /markTaskThreadRead\(taskId\)/);
  assert.match(conversationReadEffect, /\[canParticipate, currentUser\?\.id, markTaskThreadRead, messages/);
  assert.match(
    conversationSendFlow,
    /markedReadKeyRef\.current = `\$\{currentUser\?\.id \?\? "anonymous"\}:\$\{threadKey\}:\$\{message\.id\}`/,
  );
  assert.doesNotMatch(conversationSendFlow, /markTaskThreadRead\(/);
});

test("أخطاء الفتح والإرسال تستمر في تحديث خطأ العملية ثم يعاد رميها", () => {
  for (const flow of [firstViewProviderFlow, messageProviderFlow]) {
    assert.match(flow, /catch \(error\)/);
    assert.match(flow, /setOperationError\(errorMessage\(error\)\)/);
    assert.match(flow, /throw error/);
  }
});

test("polling يبقي Snapshot العام بينما التركيز يصالح الإشعارات بطلب موجه", () => {
  assert.match(providerSource, /window\.setInterval\(refreshInBackground, 30_000\)/);
  assert.match(providerSource, /window\.addEventListener\("focus", catchUpOnFocus\)/);
  assert.match(
    providerSource,
    /loadNotificationsForUser\(focusUserId, \{ background: true \}\)/,
  );
  assert.match(
    providerSource,
    /refreshSnapshot\(\{ background: true, trigger: "poll" \}\)/,
  );
});

test("حدث الفتح المرتجع يضاف محليًا بصورة idempotent", () => {
  const event: TaskActivityEvent = {
    id: "first-view-targeted",
    taskId: "task-targeted",
    eventType: "first_viewed",
    actorId: "employee-targeted",
    subjectProfileId: "employee-targeted",
    occurredAt: "2026-08-29T09:00:00.000Z",
    metadata: {},
  };
  const original = {
    untouched: "preserved",
    taskActivityEvents: [] as TaskActivityEvent[],
  };

  const once = applyRecordedTaskFirstView(original, event);
  const twice = applyRecordedTaskFirstView(once, event);

  assert.equal(once.untouched, original.untouched);
  assert.deepEqual(once.taskActivityEvents, [event]);
  assert.deepEqual(twice.taskActivityEvents, [event]);
  assert.deepEqual(original.taskActivityEvents, []);
});

test("تحديث الرسالة المحلي يحفظ الإشارات ويحدث مؤشر قراءة المرسل دون المساس ببقية الحالة", () => {
  const message: TaskMessage = {
    id: "message-targeted",
    taskId: "task-targeted",
    authorId: "sender-targeted",
    body: "راجعها مع @سارة",
    mentionedUserIds: ["mentioned-targeted"],
    createdAt: "2026-08-29T09:00:00.000Z",
  };
  const state = {
    untouched: "preserved",
    taskMessages: [] as TaskMessage[],
    taskThreadReads: [],
  };

  const next = applyCreatedTaskMessage(state, message, message.authorId);

  assert.equal(next.untouched, state.untouched);
  assert.deepEqual(next.taskMessages, [message]);
  assert.deepEqual(next.taskMessages[0].mentionedUserIds, ["mentioned-targeted"]);
  assert.deepEqual(next.taskThreadReads, [{
    taskId: message.taskId,
    profileId: message.authorId,
    lastReadAt: message.createdAt,
  }]);
});
