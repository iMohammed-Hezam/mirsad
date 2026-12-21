-- Session predicates are uncorrelated so PostgreSQL can evaluate them once per
-- statement. Both current_profile_role and support access require an active
-- profile. Keep this branch aligned with can_read_department: departments_read
-- exposes active departments to supervisors, and membership narrows that set.
alter policy tasks_read on public.tasks
using (
  (
    (select public.has_active_support_access(auth.uid()))
    or (select public.current_profile_role()) = 'management'
    or (
      (select public.current_profile_role()) = 'department_supervisor'
      and (
        department_id in (
          select d.id
          from public.departments as d
          where public.is_profile_department_member((select auth.uid()), d.id)
        )
        or requesting_department_id = (select public.current_profile_department_id())
      )
    )
    or (
      (select public.current_profile_role()) in ('employee', 'department_supervisor')
      and public.is_task_assignee(id, (select auth.uid()))
    )
    or (
      (select public.current_profile_role()) = 'employee'
      and created_by = (select auth.uid())
    )
  )
  and (deleted_at is null or (select public.is_admin()))
);
