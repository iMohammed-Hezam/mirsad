-- مِرصد: مؤقت تنفيذ اختياري، بمفتاح رئيسي ومفتاح مستقل لكل موظف.
-- الكتابة في سجلات الوقت محصورة في دوال آمنة؛ ولا يستطيع الموظف تشغيل
-- أكثر من مؤقت واحد أو تشغيله على مهمة غير مسندة إليه.

begin;

alter table public.profiles
  add column if not exists task_timer_enabled boolean not null default false;

alter table public.system_settings
  add column if not exists task_timer_enabled boolean not null default false;

alter table public.tasks
  add column if not exists estimated_minutes integer null;

alter table public.tasks
  drop constraint if exists tasks_estimated_minutes_check;

alter table public.tasks
  add constraint tasks_estimated_minutes_check
  check (estimated_minutes is null or estimated_minutes between 1 and 10080);

create table if not exists public.task_time_entries (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.tasks(id) on delete restrict,
  profile_id uuid not null references public.profiles(id) on delete restrict,
  started_at timestamptz not null default now(),
  stopped_at timestamptz null,
  duration_seconds integer not null default 0 check (duration_seconds >= 0),
  created_at timestamptz not null default now(),
  constraint task_time_entries_stop_check check (
    (stopped_at is null and duration_seconds = 0)
    or stopped_at is not null
  )
);

create index if not exists idx_task_time_entries_task_id
  on public.task_time_entries(task_id);
create index if not exists idx_task_time_entries_profile_id
  on public.task_time_entries(profile_id);
create unique index if not exists idx_task_time_entries_one_running_per_profile
  on public.task_time_entries(profile_id)
  where stopped_at is null;

alter table public.task_time_entries enable row level security;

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
    and task.deleted_at is null
    and task.archived_at is null
    and task.status not in ('completed', 'cancelled')
    and public.is_task_assignee(task.id, auth.uid());

  if not found then
    raise exception using
      errcode = '42501',
      message = 'المهمة غير مسندة إلى حسابك أو لم تعد قابلة للتوقيت.';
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
begin
  if not public.is_active_user()
     or public.current_profile_role() <> 'employee' then
    raise exception using
      errcode = '42501',
      message = 'هذا الإجراء متاح للموظف النشط فقط.';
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
     or new.deleted_at is not null then
    update public.task_time_entries as entry
       set stopped_at = now(),
           duration_seconds = greatest(
             0,
             floor(extract(epoch from (now() - entry.started_at)))::integer
           )
     where entry.task_id = new.id
       and entry.stopped_at is null;
  end if;
  return new;
end;
$$;

drop trigger if exists tasks_close_time_entries on public.tasks;
create trigger tasks_close_time_entries
after update of status, archived_at, deleted_at on public.tasks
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
  end if;
  return new;
end;
$$;

drop trigger if exists profiles_close_disabled_timer on public.profiles;
create trigger profiles_close_disabled_timer
after update of task_timer_enabled, is_active on public.profiles
for each row execute function public.close_disabled_profile_timer();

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
  end if;
  return new;
end;
$$;

drop trigger if exists settings_close_all_timers on public.system_settings;
create trigger settings_close_all_timers
after update of task_timer_enabled on public.system_settings
for each row execute function public.close_all_timers_when_disabled();

revoke all on table public.task_time_entries from anon, authenticated;
grant select on table public.task_time_entries to authenticated;

revoke all on function public.employee_start_task_timer(uuid) from public;
revoke all on function public.employee_pause_task_timer(uuid) from public;
grant execute on function public.employee_start_task_timer(uuid) to authenticated;
grant execute on function public.employee_pause_task_timer(uuid) to authenticated;

commit;
