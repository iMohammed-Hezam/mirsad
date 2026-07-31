-- مِرصد: يمكن أن يكون مشرف القسم منفذًا لمهمة، حتى لو كانت من قسم آخر.
-- صلاحية التنفيذ محصورة في الحالة والمؤقت وسبب عدم الإنجاز، ولا تمنحه إدارة القسم المالك.

begin;

create or replace function public.can_read_task(p_task_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (
      public.can_read_department(task.department_id)
      or (
        public.current_profile_role() in ('employee', 'department_supervisor')
        and public.is_task_assignee(task.id, auth.uid())
      )
    )
    and (task.deleted_at is null or public.is_admin()),
    false
  )
  from public.tasks as task
  where task.id = p_task_id
$$;

create or replace function public.can_read_assigned_task_department(p_department_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.is_active_user()
    and public.current_profile_role() in ('employee', 'department_supervisor')
    and exists (
      select 1
      from public.tasks as task
      join public.task_assignees as assignee
        on assignee.task_id = task.id
       and assignee.profile_id = auth.uid()
      where task.department_id = p_department_id
        and task.deleted_at is null
    )
$$;

create or replace function public.can_executor_read_task_profile(p_profile_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.is_active_user()
    and public.current_profile_role() in ('employee', 'department_supervisor')
    and exists (
      select 1
      from public.tasks as task
      join public.task_assignees as mine
        on mine.task_id = task.id
       and mine.profile_id = auth.uid()
      where task.deleted_at is null
        and (
          task.created_by = p_profile_id
          or exists (
            select 1
            from public.task_assignees as teammate
            where teammate.task_id = task.id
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
    and is_active
    and (
      (
        public.current_profile_role() = 'employee'
        and public.is_profile_department_member(auth.uid(), id)
      )
      or public.can_read_assigned_task_department(id)
    )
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
    or public.can_executor_read_task_profile(id)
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
using (
  (
    public.can_read_department(department_id)
    or (
      public.current_profile_role() in ('employee', 'department_supervisor')
      and public.is_task_assignee(id, auth.uid())
    )
  )
  and (deleted_at is null or public.is_admin())
);

-- مشرف القسم يرى كل سجلات تنفيذ مهام قسمه، وسجلاته الشخصية فقط في الأقسام الأخرى.
drop policy if exists task_time_entries_read on public.task_time_entries;
create policy task_time_entries_read
on public.task_time_entries
for select
to authenticated
using (
  public.is_active_user()
  and (
    public.current_profile_role() in ('admin', 'management')
    or (
      public.current_profile_role() = 'department_supervisor'
      and (
        exists (
          select 1
          from public.tasks as task
          where task.id = task_id
            and task.department_id = public.current_profile_department_id()
        )
        or (
          profile_id = auth.uid()
          and public.is_task_assignee(task_id, auth.uid())
        )
      )
    )
    or (
      public.current_profile_role() = 'employee'
      and profile_id = auth.uid()
      and public.is_task_assignee(task_id, auth.uid())
    )
  )
);

drop policy if exists task_time_pauses_read on public.task_time_pauses;
create policy task_time_pauses_read
on public.task_time_pauses
for select
to authenticated
using (
  public.is_active_user()
  and (
    public.current_profile_role() in ('admin', 'management')
    or (
      public.current_profile_role() = 'department_supervisor'
      and (
        exists (
          select 1
          from public.tasks as task
          where task.id = task_id
            and task.department_id = public.current_profile_department_id()
        )
        or (
          profile_id = auth.uid()
          and public.is_task_assignee(task_id, auth.uid())
        )
      )
    )
    or (
      public.current_profile_role() = 'employee'
      and profile_id = auth.uid()
      and public.is_task_assignee(task_id, auth.uid())
    )
  )
);

drop policy if exists task_non_completion_reports_read on public.task_non_completion_reports;
create policy task_non_completion_reports_read
on public.task_non_completion_reports
for select
to authenticated
using (
  public.is_active_user()
  and (
    public.current_profile_role() in ('admin', 'management')
    or (
      public.current_profile_role() = 'department_supervisor'
      and (
        exists (
          select 1
          from public.tasks as task
          where task.id = task_id
            and task.department_id = public.current_profile_department_id()
        )
        or (
          profile_id = auth.uid()
          and public.is_task_assignee(task_id, auth.uid())
        )
      )
    )
    or (
      public.current_profile_role() = 'employee'
      and profile_id = auth.uid()
      and public.is_task_assignee(task_id, auth.uid())
    )
  )
);

drop policy if exists task_activity_events_read on public.task_activity_events;
create policy task_activity_events_read
on public.task_activity_events
for select
to authenticated
using (
  public.is_active_user()
  and (
    public.current_profile_role() in ('admin', 'management')
    or (
      public.current_profile_role() = 'department_supervisor'
      and (
        exists (
          select 1
          from public.tasks as task
          where task.id = task_id
            and task.department_id = public.current_profile_department_id()
        )
        or (
          public.is_task_assignee(task_id, auth.uid())
          and (
            actor_id = auth.uid()
            or subject_profile_id = auth.uid()
            or event_type = 'reopened'
            or (actor_id is null and event_type in ('completed', 'not_completed'))
          )
        )
      )
    )
    or (
      public.current_profile_role() = 'employee'
      and public.is_task_assignee(task_id, auth.uid())
      and (
        actor_id = auth.uid()
        or subject_profile_id = auth.uid()
        or event_type = 'reopened'
        or (actor_id is null and event_type in ('completed', 'not_completed'))
      )
    )
  )
);

create or replace function public.employee_start_task_timer(p_task_id uuid)
returns setof public.task_time_entries
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_task_status public.task_status;
  v_timer_enabled boolean;
begin
  if not public.is_active_user()
     or public.current_profile_role() not in ('employee', 'department_supervisor') then
    raise exception using
      errcode = '42501',
      message = 'هذا الإجراء متاح لمنفذ المهمة النشط فقط.';
  end if;

  if not exists (
    select 1
    from public.system_settings as settings
    where settings.singleton and settings.task_timer_enabled
  ) or not exists (
    select 1
    from public.profiles as profile
    where profile.id = auth.uid()
      and profile.is_active
      and profile.role in ('employee', 'department_supervisor')
      and profile.task_timer_enabled
  ) then
    raise exception using
      errcode = '42501',
      message = 'مؤقت المهام غير مفعل لهذا الحساب.';
  end if;

  select task.status, task.timer_enabled
    into v_task_status, v_timer_enabled
  from public.tasks as task
  where task.id = p_task_id
    and task.deleted_at is null
    and task.archived_at is null
    and task.status not in ('completed', 'not_completed', 'cancelled')
    and public.is_task_assignee(task.id, auth.uid());

  if not found or not coalesce(v_timer_enabled, false) then
    raise exception using
      errcode = '42501',
      message = 'المؤقت غير مفعل لهذه المهمة أو المهمة غير مسندة إلى حسابك.';
  end if;

  if exists (
    select 1
    from public.task_time_entries as entry
    where entry.profile_id = auth.uid() and entry.stopped_at is null
  ) then
    raise exception using
      errcode = '23505',
      message = 'لديك مؤقت يعمل حاليًا. أوقفه قبل بدء مهمة أخرى.';
  end if;

  update public.task_time_pauses as pause
     set ended_at = now(),
         duration_seconds = greatest(0, floor(extract(epoch from (now() - pause.started_at)))::integer)
   where pause.task_id = p_task_id
     and pause.profile_id = auth.uid()
     and pause.ended_at is null;

  if v_task_status in ('not_started', 'on_hold') then
    update public.tasks set status = 'in_progress' where id = p_task_id;
  end if;

  return query
  insert into public.task_time_entries (task_id, profile_id)
  values (p_task_id, auth.uid())
  returning *;
end;
$$;

create or replace function public.employee_pause_task_timer(p_task_id uuid)
returns setof public.task_time_entries
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_task_status public.task_status;
  v_updated integer;
begin
  if not public.is_active_user()
     or public.current_profile_role() not in ('employee', 'department_supervisor') then
    raise exception using
      errcode = '42501',
      message = 'هذا الإجراء متاح لمنفذ المهمة النشط فقط.';
  end if;

  if not exists (
    select 1 from public.system_settings as settings
    where settings.singleton and settings.task_timer_enabled
  ) or not exists (
    select 1 from public.profiles as profile
    where profile.id = auth.uid()
      and profile.is_active
      and profile.role in ('employee', 'department_supervisor')
      and profile.task_timer_enabled
  ) then
    raise exception using
      errcode = '42501',
      message = 'مؤقت المهام غير مفعل لهذا الحساب.';
  end if;

  select task.status into v_task_status
  from public.tasks as task
  where task.id = p_task_id
    and task.timer_enabled
    and task.deleted_at is null
    and task.archived_at is null
    and task.status not in ('completed', 'not_completed', 'cancelled')
    and public.is_task_assignee(task.id, auth.uid());

  if not found then
    raise exception using
      errcode = '42501',
      message = 'المؤقت غير مفعل لهذه المهمة أو المهمة غير مسندة إلى حسابك.';
  end if;

  return query
  update public.task_time_entries as entry
     set stopped_at = now(),
         duration_seconds = greatest(0, floor(extract(epoch from (now() - entry.started_at)))::integer)
   where entry.task_id = p_task_id
     and entry.profile_id = auth.uid()
     and entry.stopped_at is null
  returning entry.*;

  get diagnostics v_updated = row_count;
  if v_updated = 0 then
    raise exception using
      errcode = 'P0002',
      message = 'لا يوجد مؤقت يعمل لهذه المهمة.';
  end if;

  insert into public.task_time_pauses (task_id, profile_id)
  values (p_task_id, auth.uid());

  if v_task_status <> 'overdue'
     and not exists (
       select 1 from public.task_time_entries as other_entry
       where other_entry.task_id = p_task_id and other_entry.stopped_at is null
     ) then
    update public.tasks set status = 'on_hold' where id = p_task_id;
  end if;
end;
$$;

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
  v_timer_workflow boolean;
begin
  if not public.is_active_user()
     or public.current_profile_role() not in ('employee', 'department_supervisor') then
    raise exception using
      errcode = '42501',
      message = 'هذا الإجراء متاح لمنفذ المهمة النشط فقط.';
  end if;

  select
    task.status,
    task.due_date,
    task.timer_enabled and profile.task_timer_enabled and settings.task_timer_enabled
    into v_status, v_due_date, v_timer_workflow
  from public.tasks as task
  join public.profiles as profile on profile.id = auth.uid()
  join public.system_settings as settings on settings.singleton
  where task.id = p_task_id
    and task.deleted_at is null
    and task.archived_at is null
    and public.is_task_assignee(task.id, auth.uid());

  if not found then
    raise exception using
      errcode = '42501',
      message = 'المهمة غير مسندة إلى حسابك أو لم تعد قابلة للتحديث.';
  end if;

  if v_timer_workflow and p_status in ('in_progress', 'on_hold') then
    raise exception using
      errcode = '42501',
      message = 'استخدم بدء المهمة أو تعليقها حتى يُسجل الوقت تلقائيًا.';
  end if;

  if v_status not in ('completed', 'not_completed', 'cancelled')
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
      message = 'انتقال حالة المهمة غير مسموح للمنفذ.';
  end if;

  return query
  update public.tasks as task
     set status = p_status,
         completed_at = case when p_status = 'completed' then now() else null end
   where task.id = p_task_id
  returning task.*;
end;
$$;

create or replace function public.employee_mark_task_not_completed(
  p_task_id uuid,
  p_reason text
)
returns setof public.tasks
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reason text := btrim(coalesce(p_reason, ''));
begin
  if not public.is_active_user()
     or public.current_profile_role() not in ('employee', 'department_supervisor') then
    raise exception using
      errcode = '42501',
      message = 'هذا الإجراء متاح لمنفذ المهمة النشط فقط.';
  end if;

  if char_length(v_reason) < 5 or char_length(v_reason) > 1000 then
    raise exception using
      errcode = '22023',
      message = 'اكتب سببًا واضحًا بين 5 و1000 حرف.';
  end if;

  if not exists (
    select 1
    from public.tasks as task
    where task.id = p_task_id
      and task.deleted_at is null
      and task.archived_at is null
      and task.status not in ('completed', 'not_completed', 'cancelled')
      and public.is_task_assignee(task.id, auth.uid())
  ) then
    raise exception using
      errcode = '42501',
      message = 'المهمة غير مسندة إلى حسابك أو لم تعد قابلة للإغلاق.';
  end if;

  insert into public.task_non_completion_reports (task_id, profile_id, reason)
  values (p_task_id, auth.uid(), v_reason);

  return query
  update public.tasks as task
     set status = 'not_completed', completed_at = null
   where task.id = p_task_id
  returning task.*;
end;
$$;

create or replace function public.record_task_first_view(p_task_id uuid)
returns setof public.task_activity_events
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_active_user()
     or public.current_profile_role() not in ('employee', 'department_supervisor')
     or not public.is_task_assignee(p_task_id, auth.uid())
     or not exists (
       select 1
       from public.tasks as task
       where task.id = p_task_id
         and task.deleted_at is null
         and task.archived_at is null
     ) then
    raise exception using
      errcode = '42501',
      message = 'لا يمكن تسجيل فتح مهمة غير مسندة إلى حسابك.';
  end if;

  insert into public.task_activity_events (
    task_id, event_type, actor_id, subject_profile_id
  )
  values (p_task_id, 'first_viewed', auth.uid(), auth.uid())
  on conflict do nothing;

  return query
  select event.*
  from public.task_activity_events as event
  where event.task_id = p_task_id
    and event.event_type = 'first_viewed'
    and event.actor_id = auth.uid()
  order by event.occurred_at
  limit 1;
end;
$$;

revoke all on function public.can_read_assigned_task_department(uuid) from public;
revoke all on function public.can_executor_read_task_profile(uuid) from public;
revoke all on function public.employee_start_task_timer(uuid) from public;
revoke all on function public.employee_pause_task_timer(uuid) from public;
revoke all on function public.employee_set_assigned_task_status(uuid, public.task_status) from public;
revoke all on function public.employee_mark_task_not_completed(uuid, text) from public;
revoke all on function public.record_task_first_view(uuid) from public;

grant execute on function public.can_read_assigned_task_department(uuid) to authenticated;
grant execute on function public.can_executor_read_task_profile(uuid) to authenticated;
grant execute on function public.employee_start_task_timer(uuid) to authenticated;
grant execute on function public.employee_pause_task_timer(uuid) to authenticated;
grant execute on function public.employee_set_assigned_task_status(uuid, public.task_status) to authenticated;
grant execute on function public.employee_mark_task_not_completed(uuid, text) to authenticated;
grant execute on function public.record_task_first_view(uuid) to authenticated;

commit;
