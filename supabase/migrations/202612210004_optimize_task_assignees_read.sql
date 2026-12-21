-- The parent lookup runs under tasks_read. An employee may read a task they
-- created before assignment, but may read its assignment rows only if assigned.
alter policy task_assignees_read on public.task_assignees
using (
  exists (
    select 1
    from public.tasks as t
    where t.id = task_assignees.task_id
      and case when (select public.current_profile_role()) = 'employee'
        then public.is_task_assignee(t.id, (select auth.uid()))
        else true
      end
  )
);
