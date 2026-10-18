"use client";

import { AtSign, GitBranch, MessageCircleMore, Send } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, Textarea } from "@/components/ui";
import { useData } from "@/data/providers/data-provider";
import { useTaskDetailActions } from "@/data/providers/task-detail-actions";
import type { TaskListItem } from "@/data/tasks";
import { formatArabicDate } from "@/lib/date-utils";
import {
  canAccessTaskConversation,
  getTaskParticipantIds,
} from "@/lib/task-collaboration";
import {
  ROLE_LABELS,
  type Task,
  type TaskMessage,
  type TaskThreadRead,
} from "@/types";
import type { TaskDetailSectionStatus } from "./use-targeted-task-detail";

const URL_PATTERN = /(https?:\/\/[^\s]+)/g;

function MessageBody({ body }: { body: string }) {
  return (
    <p className="whitespace-pre-wrap break-words text-xs leading-6">
      {body.split(URL_PATTERN).map((part, index) =>
        part.startsWith("http://") || part.startsWith("https://") ? (
          <a
            key={`${part}-${index}`}
            className="font-bold underline underline-offset-2"
            href={part}
            rel="noreferrer"
            target="_blank"
          >
            {part}
          </a>
        ) : part,
      )}
    </p>
  );
}

type ConversationTask = Task | TaskListItem;
type DisplayMessage = TaskMessage & { sourceTask: ConversationTask };

export function TaskConversation({
  task,
  childTasks,
  messages: scopedMessages,
  threadReads,
  loadState,
  onMessageCreated,
  onRetry,
  users: targetedUsers,
}: {
  task: Task;
  childTasks: TaskListItem[];
  messages: TaskMessage[];
  threadReads: TaskThreadRead[];
  loadState: TaskDetailSectionStatus;
  onMessageCreated: (message: TaskMessage) => void;
  onRetry: () => void;
  users?: ReturnType<typeof useData>["users"];
}) {
  const { currentUser, users: workspaceUsers } = useData();
  const users = targetedUsers ?? workspaceUsers;
  const { createTaskMessage, markTaskThreadRead } = useTaskDetailActions();
  const [body, setBody] = useState("");
  const [mentionedUserIds, setMentionedUserIds] = useState<string[]>([]);
  const [sending, setSending] = useState(false);
  const [localThreadReadUpdates, setLocalThreadReadUpdates] = useState<TaskThreadRead[]>([]);
  const scrollRef = useRef<HTMLDivElement>(null);
  const markedReadKeyRef = useRef("");
  const threadTasks = useMemo(
    () => (task.parentTaskId === null ? [task, ...childTasks] : [task]),
    [childTasks, task],
  );
  const threadTaskIds = useMemo(() => threadTasks.map((item) => item.id), [threadTasks]);
  const messages = useMemo<DisplayMessage[]>(
    () => scopedMessages
      .filter((message) => threadTaskIds.includes(message.taskId))
      .map((message) => ({
        ...message,
        sourceTask: threadTasks.find((item) => item.id === message.taskId) as ConversationTask,
      }))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
    [scopedMessages, threadTaskIds, threadTasks],
  );
  const canParticipate = canAccessTaskConversation(currentUser, task);
  const participantIds = useMemo(() => {
    const ids = new Set<string>();
    for (const threadTask of threadTasks) {
      getTaskParticipantIds(threadTask, users).forEach((id) => ids.add(id));
    }
    return ids;
  }, [threadTasks, users]);
  const mentionQuery = body.match(/(?:^|\s)@([^@\s]*)$/)?.[1]?.toLocaleLowerCase("ar") ?? null;
  const mentionCandidates = mentionQuery === null
    ? []
    : users.filter((user) =>
        user.isActive &&
        user.id !== currentUser?.id &&
        participantIds.has(user.id) &&
        user.fullName.toLocaleLowerCase("ar").includes(mentionQuery),
      ).slice(0, 6);
  const effectiveThreadReads = useMemo(() => {
    const merged = [...threadReads];
    for (const update of localThreadReadUpdates) {
      const existingIndex = merged.findIndex(
        (item) => item.taskId === update.taskId && item.profileId === update.profileId,
      );
      if (existingIndex === -1) merged.push(update);
      else merged[existingIndex] = update;
    }
    return merged;
  }, [localThreadReadUpdates, threadReads]);
  const unreadCount = currentUser
    ? messages.filter((message) => {
        if (message.authorId === currentUser.id) return false;
        const readAt = effectiveThreadReads.find(
          (read) => read.taskId === message.taskId && read.profileId === currentUser.id,
        )?.lastReadAt;
        return !readAt || message.createdAt > readAt;
      }).length
    : 0;
  const threadKey = threadTaskIds.join(":");

  useEffect(() => {
    if (!canParticipate) return;
    const latestMessageId = messages.at(-1)?.id ?? "empty";
    const readKey = `${currentUser?.id ?? "anonymous"}:${threadKey}:${latestMessageId}`;
    if (markedReadKeyRef.current === readKey) return;
    markedReadKeyRef.current = readKey;
    for (const taskId of threadTaskIds) {
      void Promise.resolve(markTaskThreadRead(taskId))
        .then((read) => {
          setLocalThreadReadUpdates((current) => [
            ...current.filter(
              (item) => !(item.taskId === read.taskId && item.profileId === read.profileId),
            ),
            read,
          ]);
        })
        .catch(() => undefined);
    }
  }, [canParticipate, currentUser?.id, markTaskThreadRead, messages, threadKey, threadTaskIds]);

  useEffect(() => {
    const targetId = window.location.hash.slice(1);
    const target = targetId ? document.getElementById(targetId) : null;
    if (target) target.scrollIntoView({ behavior: "smooth", block: "center" });
    else scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
  }, [messages.length]);

  function selectMention(userId: string) {
    const user = users.find((candidate) => candidate.id === userId);
    if (!user) return;
    setBody((current) => current.replace(/(?:^|\s)@([^@\s]*)$/, (match) => {
      const prefix = match.startsWith(" ") ? " " : "";
      return `${prefix}@${user.fullName} `;
    }));
    setMentionedUserIds((current) => [...new Set([...current, userId])]);
  }

  async function sendMessage() {
    if (!body.trim()) return;
    setSending(true);
    try {
      const activeMentions = mentionedUserIds.filter((userId) => {
        const user = users.find((candidate) => candidate.id === userId);
        return user ? body.includes(`@${user.fullName}`) : false;
      });
      const message = await createTaskMessage(task.id, body, activeMentions);
      onMessageCreated(message);
      markedReadKeyRef.current = `${currentUser?.id ?? "anonymous"}:${threadKey}:${message.id}`;
      setBody("");
      setMentionedUserIds([]);
      toast.success("تم إرسال الملاحظة");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر إرسال الملاحظة");
    } finally {
      setSending(false);
    }
  }

  if (!canParticipate) return null;

  return (
    <Card className="overflow-hidden border-blue-100">
      <CardHeader className="flex-row items-center justify-between border-b border-slate-100 bg-slate-50/65">
        <div className="flex items-center gap-3">
          <span className="grid size-10 place-items-center rounded-xl bg-[#EAF3FF] text-[#2F80ED]">
            <MessageCircleMore className="size-5" />
          </span>
          <div>
            <CardTitle>محادثة المهمة</CardTitle>
            <p className="mt-1 text-[10px] text-slate-500">ملاحظات وروابط العمل محفوظة في سجل المهمة.</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {unreadCount ? <Badge variant="red">{unreadCount} غير مقروءة</Badge> : null}
          <Badge variant="outline">{messages.length} رسالة</Badge>
        </div>
      </CardHeader>
      <CardContent className="p-0">
        <div ref={scrollRef} className="max-h-[430px] min-h-52 space-y-3 overflow-y-auto bg-[#F8FAFC] p-4">
          {loadState === "loading" || loadState === "idle" ? (
            <div className="space-y-3" aria-live="polite">
              {[0, 1, 2].map((item) => (
                <div key={item} className="h-16 animate-pulse rounded-xl bg-white" />
              ))}
              <p className="text-center text-xs text-slate-400">جارٍ تحميل محادثة المهمة...</p>
            </div>
          ) : loadState === "error" ? (
            <div className="grid min-h-44 place-items-center text-center">
              <div>
                <p className="text-xs font-bold text-[#D64545]">تعذر تحميل محادثة المهمة.</p>
                <Button className="mt-3" size="sm" variant="outline" onClick={onRetry}>
                  إعادة المحاولة
                </Button>
              </div>
            </div>
          ) : messages.length ? messages.map((message) => {
            const author = users.find((user) => user.id === message.authorId);
            const mine = message.authorId === currentUser?.id;
            const fromChild = message.sourceTask.id !== task.id;
            return (
              <article
                id={`task-message-${message.id}`}
                key={message.id}
                className={`flex ${mine ? "justify-start" : "justify-end"}`}
              >
                <div className={`max-w-[88%] rounded-2xl px-4 py-3 shadow-sm sm:max-w-[72%] ${mine ? "rounded-tr-sm bg-[#123F5D] text-white" : "rounded-tl-sm border border-slate-200 bg-white text-slate-700"}`}>
                  <div className="mb-2 flex flex-wrap items-center gap-2">
                    <span className={`text-[10px] font-black ${mine ? "text-white" : "text-[#123F5D]"}`}>{author?.fullName ?? "مستخدم"}</span>
                    <span className={`text-[9px] ${mine ? "text-white/60" : "text-slate-400"}`}>{author ? ROLE_LABELS[author.role] : ""}</span>
                    {message.mentionedUserIds.length ? <AtSign className="size-3" aria-label="تتضمن إشارة" /> : null}
                  </div>
                  <MessageBody body={message.body} />
                  <div className={`mt-2 flex flex-wrap items-center justify-between gap-2 text-[9px] ${mine ? "text-white/55" : "text-slate-400"}`}>
                    <time dateTime={message.createdAt}>{formatArabicDate(message.createdAt, "d MMM، HH:mm")}</time>
                    {fromChild ? (
                      <Link className="inline-flex items-center gap-1 font-bold underline" href={`/tasks/${message.sourceTask.id}#task-message-${message.id}`}>
                        <GitBranch className="size-3" /> {message.sourceTask.title}
                      </Link>
                    ) : null}
                  </div>
                </div>
              </article>
            );
          }) : (
            <div className="grid min-h-44 place-items-center text-center">
              <div><MessageCircleMore className="mx-auto size-8 text-slate-300" /><p className="mt-3 text-xs font-bold text-slate-500">ابدأ محادثة المهمة</p><p className="mt-1 text-[10px] text-slate-400">اكتب ملاحظة أو الصق رابطًا، واستخدم @ للإشارة إلى شخص.</p></div>
            </div>
          )}
        </div>
        <div className="relative border-t border-slate-100 bg-white p-4">
          {mentionCandidates.length ? (
            <div className="absolute bottom-[calc(100%-6px)] right-4 z-20 w-72 overflow-hidden rounded-xl border border-slate-200 bg-white p-1 shadow-xl">
              {mentionCandidates.map((user) => (
                <button key={user.id} className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-right hover:bg-slate-50" onClick={() => selectMention(user.id)} type="button">
                  <span className="grid size-7 place-items-center rounded-lg bg-[#EAF3FF] text-[10px] font-black text-[#2F80ED]">{user.fullName.slice(0, 1)}</span>
                  <span><span className="block text-xs font-black text-[#123F5D]">{user.fullName}</span><span className="block text-[9px] text-slate-400">{ROLE_LABELS[user.role]}</span></span>
                </button>
              ))}
            </div>
          ) : null}
          <div className="flex items-end gap-2">
            <Textarea
              aria-label="اكتب ملاحظة"
              className="min-h-20 flex-1 resize-none"
              maxLength={2000}
              onChange={(event) => setBody(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey && mentionCandidates.length === 0) {
                  event.preventDefault();
                  void sendMessage();
                }
              }}
              placeholder="اكتب ملاحظة… استخدم @ للإشارة إلى مشارك"
              value={body}
            />
            <Button aria-label="إرسال الملاحظة" disabled={!body.trim()} loading={sending} onClick={() => void sendMessage()} size="icon">
              <Send className="size-4" />
            </Button>
          </div>
          <p className="mt-2 text-[9px] text-slate-400">Enter للإرسال • Shift + Enter لسطر جديد • لا توجد مرفقات في هذه المرحلة</p>
        </div>
      </CardContent>
    </Card>
  );
}
