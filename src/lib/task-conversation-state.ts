import type { TaskMessage, TaskThreadRead } from "@/types";

type TaskConversationState = {
  taskMessages: TaskMessage[];
  taskThreadReads: TaskThreadRead[];
};

/**
 * يضيف الرسالة الجديدة محليًا فور نجاح الحفظ، ثم يترك للمزامنة الخلفية
 * جلب الإشعارات وبقية البيانات التي أنشأتها قاعدة البيانات.
 */
export function applyCreatedTaskMessage<T extends TaskConversationState>(
  state: T,
  message: TaskMessage,
  profileId: string,
): T {
  const read: TaskThreadRead = {
    taskId: message.taskId,
    profileId,
    lastReadAt: message.createdAt,
  };

  return {
    ...state,
    taskMessages: [
      ...state.taskMessages.filter((item) => item.id !== message.id),
      message,
    ],
    taskThreadReads: [
      ...state.taskThreadReads.filter(
        (item) => !(item.taskId === read.taskId && item.profileId === read.profileId),
      ),
      read,
    ],
  };
}
