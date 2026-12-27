-- Supervisors use parent task visibility. For employees, a visible task alone
-- is insufficient: the interval must be their own and the assignment current.
-- Management and active support retain access to history on deleted tasks.

alter policy task_time_entries_read on public.task_time_entries
using (
  (select public.is_active_user())
  and (
    (select public.has_active_support_access(auth.uid()))
    or (select public.current_profile_role()) = 'management'
    or (
      (select public.current_profile_role()) = 'department_supervisor'
      and exists (
        select 1 from public.tasks as parent
        where parent.id = task_time_entries.task_id
      )
    )
    or (
      (select public.current_profile_role()) = 'employee'
      and profile_id = (select auth.uid())
      and exists (
        select 1 from public.task_assignees as a
        where a.profile_id = (select auth.uid())
          and a.task_id = task_time_entries.task_id
      )
    )
  )
);

alter policy task_time_pauses_read on public.task_time_pauses
using (
  (select public.is_active_user())
  and (
    (select public.has_active_support_access(auth.uid()))
    or (select public.current_profile_role()) = 'management'
    or (
      (select public.current_profile_role()) = 'department_supervisor'
      and exists (
        select 1 from public.tasks as parent
        where parent.id = task_time_pauses.task_id
      )
    )
    or (
      (select public.current_profile_role()) = 'employee'
      and profile_id = (select auth.uid())
      and exists (
        select 1 from public.task_assignees as a
        where a.profile_id = (select auth.uid())
          and a.task_id = task_time_pauses.task_id
      )
    )
  )
);
