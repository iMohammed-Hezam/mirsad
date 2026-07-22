-- مِرصد: جعل المؤقت اختياريًا لكل مهمة، ودمج دورة الحالة مع العمل الفعلي.
-- تسجل فترات العمل والتوقف لكل موظف بصورة مستقلة.

begin;

alter table public.tasks
  add column if not exists timer_enabled boolean not null default false;

create table if not exists public.task_time_pauses (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.tasks(id) on delete restrict,
  profile_id uuid not null references public.profiles(id) on delete restrict,
  started_at timestamptz not null default now(),
  ended_at timestamptz null,
  duration_seconds integer not null default 0 check (duration_seconds >= 0),
  created_at timestamptz not null default now(),
  constraint task_time_pauses_end_check check (
    (ended_at is null and duration_seconds = 0)
    or ended_at is not null
  )
);

create index if not exists idx_task_time_pauses_task_id
  on public.task_time_pauses(task_id);
create index if not exists idx_task_time_pauses_profile_id
  on public.task_time_pauses(profile_id);
create unique index if not exists idx_task_time_pauses_one_open_per_task_profile
  on public.task_time_pauses(task_id, profile_id)
  where ended_at is null;

alter table public.task_time_pauses enable row level security;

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
      and public.can_read_task(task_id)
    )
    or (
      public.current_profile_role() = 'employee'
      and profile_id = auth.uid()
      and public.is_task_assignee(task_id, auth.uid())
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
     or public.current_profile_role() <> 'employee' then
    raise exception using
      errcode = '42501',
      message = 'هذا الإجراء متاح للموظف النشط فقط.';
  end if;

  if not exists (
    select 1
    from public.system_settings as settings
    where settings.singleton
      and settings.task_timer_enabled
  ) or not exists (
    select 1
    from public.profiles as profile
    where profile.id = auth.uid()
      and profile.is_active
      and profile.role = 'employee'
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
    and task.status not in ('completed', 'cancelled')
    and public.is_task_assignee(task.id, auth.uid());

  if not found or not coalesce(v_timer_enabled, false) then
    raise exception using
      errcode = '42501',
      message = 'المؤقت غير مفعل لهذه المهمة أو المهمة غير مسندة إلى حسابك.';
  end if;

  if exists (
    select 1
    from public.task_time_entries as entry
    where entry.profile_id = auth.uid()
      and entry.stopped_at is null
  ) then
    raise exception using
      errcode = '23505',
      message = 'لديك مؤقت يعمل حاليًا. أوقفه قبل بدء مهمة أخرى.';
  end if;

  update public.task_time_pauses as pause
     set ended_at = now(),
         duration_seconds = greatest(
           0,
           floor(extract(epoch from (now() - pause.started_at)))::integer
         )
   where pause.task_id = p_task_id
     and pause.profile_id = auth.uid()
     and pause.ended_at is null;

  if v_task_status in ('not_started', 'on_hold') then
    update public.tasks
       set status = 'in_progress'
     where id = p_task_id;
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
begin
  if not public.is_active_user()
     or public.current_profile_role() <> 'employee' then
    raise exception using
      errcode = '42501',
      message = 'هذا الإجراء متاح للموظف النشط فقط.';
  end if;

  if not exists (
    select 1
    from public.system_settings as settings
    where settings.singleton
      and settings.task_timer_enabled
  ) or not exists (
    select 1
    from public.profiles as profile
    where profile.id = auth.uid()
      and profile.is_active
      and profile.role = 'employee'
      and profile.task_timer_enabled
  ) then
    raise exception using
      errcode = '42501',
      message = 'مؤقت المهام غير مفعل لهذا الحساب.';
  end if;

  select task.status
    into v_task_status
  from public.tasks as task
  where task.id = p_task_id
    and task.timer_enabled
    and task.deleted_at is null
    and task.archived_at is null
    and task.status not in ('completed', 'cancelled')
    and public.is_task_assignee(task.id, auth.uid());

  if not found then
    raise exception using
      errcode = '42501',
      message = 'المؤقت غير مفعل لهذه المهمة أو المهمة غير مسندة إلى حسابك.';
  end if;

  return query
  update public.task_time_entries as entry
     set stopped_at = now(),
         duration_seconds = greatest(
           0,
           floor(extract(epoch from (now() - entry.started_at)))::integer
         )
   where entry.task_id = p_task_id
     and entry.profile_id = auth.uid()
     and entry.stopped_at is null
  returning entry.*;

  if not found then
    raise exception using
      errcode = 'P0002',
      message = 'لا يوجد مؤقت يعمل لهذه المهمة.';
  end if;

  insert into public.task_time_pauses (task_id, profile_id)
  values (p_task_id, auth.uid());

  if v_task_status <> 'overdue'
     and not exists (
       select 1
       from public.task_time_entries as other_entry
       where other_entry.task_id = p_task_id
         and other_entry.stopped_at is null
     ) then
    update public.tasks
       set status = 'on_hold'
     where id = p_task_id;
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
     or public.current_profile_role() <> 'employee' then
    raise exception using
      errcode = '42501',
      message = 'هذا الإجراء متاح للموظف النشط فقط.';
  end if;

  select
    task.status,
    task.due_date,
    task.timer_enabled
      and profile.task_timer_enabled
      and settings.task_timer_enabled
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
  update public.tasks as task
     set status = p_status,
         completed_at = case when p_status = 'completed' then now() else null end
   where task.id = p_task_id
  returning task.*;
end;
$$;

create or replace function public.close_task_time_entries()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status in ('completed', 'cancelled')
     or new.archived_at is not null
     or new.deleted_at is not null
     or not new.timer_enabled then
    update public.task_time_entries as entry
       set stopped_at = now(),
           duration_seconds = greatest(
             0,
             floor(extract(epoch from (now() - entry.started_at)))::integer
           )
     where entry.task_id = new.id
       and entry.stopped_at is null;

    update public.task_time_pauses as pause
       set ended_at = now(),
           duration_seconds = greatest(
             0,
             floor(extract(epoch from (now() - pause.started_at)))::integer
           )
     where pause.task_id = new.id
       and pause.ended_at is null;
  end if;
  return new;
end;
$$;

drop trigger if exists tasks_close_time_entries on public.tasks;
create trigger tasks_close_time_entries
after update of status, archived_at, deleted_at, timer_enabled on public.tasks
for each row execute function public.close_task_time_entries();

create or replace function public.close_disabled_profile_timer()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (not new.task_timer_enabled or not new.is_active)
     and (old.task_timer_enabled or old.is_active) then
    update public.task_time_entries as entry
       set stopped_at = now(),
           duration_seconds = greatest(
             0,
             floor(extract(epoch from (now() - entry.started_at)))::integer
           )
     where entry.profile_id = new.id
       and entry.stopped_at is null;

    update public.task_time_pauses as pause
       set ended_at = now(),
           duration_seconds = greatest(
             0,
             floor(extract(epoch from (now() - pause.started_at)))::integer
           )
     where pause.profile_id = new.id
       and pause.ended_at is null;
  end if;
  return new;
end;
$$;

create or replace function public.close_all_timers_when_disabled()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.task_timer_enabled and not new.task_timer_enabled then
    update public.task_time_entries as entry
       set stopped_at = now(),
           duration_seconds = greatest(
             0,
             floor(extract(epoch from (now() - entry.started_at)))::integer
           )
     where entry.stopped_at is null;

    update public.task_time_pauses as pause
       set ended_at = now(),
           duration_seconds = greatest(
             0,
             floor(extract(epoch from (now() - pause.started_at)))::integer
           )
     where pause.ended_at is null;
  end if;
  return new;
end;
$$;

revoke all on table public.task_time_pauses from anon, authenticated;
grant select on table public.task_time_pauses to authenticated;

revoke all on function public.employee_start_task_timer(uuid) from public;
revoke all on function public.employee_pause_task_timer(uuid) from public;
revoke all on function public.employee_set_assigned_task_status(uuid, public.task_status) from public;
grant execute on function public.employee_start_task_timer(uuid) to authenticated;
grant execute on function public.employee_pause_task_timer(uuid) to authenticated;
grant execute on function public.employee_set_assigned_task_status(uuid, public.task_status) to authenticated;

commit;
