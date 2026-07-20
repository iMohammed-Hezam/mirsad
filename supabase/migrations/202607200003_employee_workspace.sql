-- مِرصد: مساحة الموظف. يقرأ الموظف مهامه المسندة فقط، ويحدّث حالتها
-- عبر دالة ضيقة لا تسمح بتعديل بيانات المهمة أو الإسناد أو الحذف.

begin;

create or replace function public.is_task_assignee(
  p_task_id uuid,
  p_profile_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.task_assignees as ta
    join public.tasks as t on t.id = ta.task_id
    where ta.task_id = p_task_id
      and ta.profile_id = p_profile_id
      and t.deleted_at is null
  )
$$;

create or replace function public.can_read_task(p_task_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (
      public.can_read_department(t.department_id)
      or (
        public.current_profile_role() = 'employee'
        and public.is_task_assignee(t.id, auth.uid())
      )
    )
    and (t.deleted_at is null or public.is_admin()),
    false
  )
  from public.tasks as t
  where t.id = p_task_id
$$;

create or replace function public.can_employee_read_task_profile(p_profile_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.is_active_user()
    and public.current_profile_role() = 'employee'
    and exists (
      select 1
      from public.tasks as t
      join public.task_assignees as mine
        on mine.task_id = t.id
       and mine.profile_id = auth.uid()
      where t.deleted_at is null
        and (
          t.created_by = p_profile_id
          or exists (
            select 1
            from public.task_assignees as teammate
            where teammate.task_id = t.id
              and teammate.profile_id = p_profile_id
          )
        )
    )
$$;

drop policy if exists departments_read on public.departments;
create policy departments_read
on public.departments
for select
to authenticated
using (
  public.can_read_department(id)
  or (
    public.is_active_user()
    and public.current_profile_role() = 'employee'
    and is_active
    and public.is_profile_department_member(auth.uid(), id)
  )
);

drop policy if exists profiles_read on public.profiles;
create policy profiles_read
on public.profiles
for select
to authenticated
using (
  public.is_active_user()
  and (
    public.current_profile_role() in ('admin', 'management')
    or id = auth.uid()
    or public.can_employee_read_task_profile(id)
    or (
      public.current_profile_role() = 'department_supervisor'
      and is_active
      and role in ('department_supervisor', 'employee')
      and (
        public.current_supervisor_assignee_visibility() = 'all_active_users'
        or public.is_profile_department_member(
          id,
          public.current_profile_department_id()
        )
      )
    )
  )
);

drop policy if exists tasks_read on public.tasks;
create policy tasks_read
on public.tasks
for select
to authenticated
using (public.can_read_task(id));

create or replace function public.employee_set_assigned_task_status(
  p_task_id uuid,
  p_status public.task_status
)
returns setof public.tasks
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status public.task_status;
  v_due_date date;
begin
  if not public.is_active_user()
     or public.current_profile_role() <> 'employee' then
    raise exception using
      errcode = '42501',
      message = 'هذا الإجراء متاح للموظف النشط فقط.';
  end if;

  select t.status, t.due_date
    into v_status, v_due_date
  from public.tasks as t
  where t.id = p_task_id
    and t.deleted_at is null
    and t.archived_at is null
    and public.is_task_assignee(t.id, auth.uid());

  if not found then
    raise exception using
      errcode = '42501',
      message = 'المهمة غير مسندة إلى حسابك أو لم تعد قابلة للتحديث.';
  end if;

  if v_status not in ('completed', 'cancelled')
     and v_due_date < public.app_current_date() then
    v_status := 'overdue'::public.task_status;
  end if;

  if not (
    (v_status = 'not_started' and p_status in ('in_progress', 'on_hold', 'completed'))
    or (v_status = 'in_progress' and p_status in ('on_hold', 'completed'))
    or (v_status = 'on_hold' and p_status in ('in_progress', 'completed'))
    or (v_status = 'overdue' and p_status = 'completed')
  ) then
    raise exception using
      errcode = '42501',
      message = 'انتقال حالة المهمة غير مسموح لهذا الحساب.';
  end if;

  return query
  update public.tasks as t
     set status = p_status,
         completed_at = case when p_status = 'completed' then now() else null end
   where t.id = p_task_id
  returning t.*;
end;
$$;

revoke all on function public.is_task_assignee(uuid, uuid) from public;
revoke all on function public.can_employee_read_task_profile(uuid) from public;
revoke all on function public.employee_set_assigned_task_status(uuid, public.task_status) from public;

grant execute on function public.is_task_assignee(uuid, uuid) to authenticated;
grant execute on function public.can_employee_read_task_profile(uuid) to authenticated;
grant execute on function public.employee_set_assigned_task_status(uuid, public.task_status) to authenticated;

commit;
