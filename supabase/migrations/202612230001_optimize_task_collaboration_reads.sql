begin;

-- Under tasks_read the only extra parent visibility beyond can_read_task is
-- employee authorship. Preserve the assignment requirement for those readers.
alter policy task_messages_read on public.task_messages
using (exists (
  select 1 from public.tasks t
  where t.id = task_messages.task_id
    and case when (select public.current_profile_role()) = 'employee'
      then public.is_task_assignee(t.id, (select auth.uid()))
      else true
    end
));

alter policy task_routing_events_read on public.task_routing_events
using (exists (
  select 1 from public.tasks t
  where t.id = task_routing_events.task_id
    and case when (select public.current_profile_role()) = 'employee'
      then public.is_task_assignee(t.id, (select auth.uid()))
      else true
    end
));

-- The parent message SELECT already enforces the task authorization above.
alter policy task_message_mentions_read on public.task_message_mentions
using (exists (
  select 1 from public.task_messages m
  where m.id = task_message_mentions.message_id
));

commit;
