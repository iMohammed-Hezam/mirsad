-- مِرصد: إغلاق المهمة دون إنجاز بسبب إلزامي، مع سجل تاريخي وصلاحيات قراءة.

alter type public.task_status add value if not exists 'not_completed';

begin;

create table if not exists public.task_non_completion_reports (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.tasks(id) on delete restrict,
  profile_id uuid not null references public.profiles(id) on delete restrict,
  reason text not null check (char_length(btrim(reason)) between 5 and 1000),
  created_at timestamptz not null default now(),
  resolved_at timestamptz null
);

create index if not exists idx_task_non_completion_reports_task_id
  on public.task_non_completion_reports(task_id);
create index if not exists idx_task_non_completion_reports_profile_id
  on public.task_non_completion_reports(profile_id);
create index if not exists idx_task_non_completion_reports_open
  on public.task_non_completion_reports(task_id)
  where resolved_at is null;

alter table public.task_non_completion_reports enable row level security;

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
      and public.can_read_task(task_id)
    )
    or (
      public.current_profile_role() = 'employee'
      and profile_id = auth.uid()
      and public.is_task_assignee(task_id, auth.uid())
    )
  )
);

create or replace function public.apply_task_lifecycle()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_timezone text;
  v_today date;
begin
  select s.timezone
    into v_timezone
  from public.system_settings as s
  where s.singleton
  limit 1;

  v_timezone := coalesce(v_timezone, 'Asia/Riyadh');
  v_today := pg_catalog.timezone(v_timezone, now())::date;

  if new.status = 'completed' then
    new.completed_at := coalesce(new.completed_at, now());
    new.completion_delay_days := greatest(
      0,
      pg_catalog.timezone(v_timezone, new.completed_at)::date - new.due_date
    );
  elsif new.status = 'not_completed' then
    new.completed_at := null;
    new.completion_delay_days := greatest(0, v_today - new.due_date);
  else
    new.completed_at := null;
    new.completion_delay_days := 0;

    if new.status <> 'cancelled' and new.due_date < v_today then
      new.status := 'overdue';
    end if;
  end if;

  return new;
end;
$$;

create or replace function public.refresh_overdue_tasks()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_updated integer;
begin
  if coalesce(auth.role(), '') <> 'service_role'
     and session_user not in ('postgres', 'supabase_admin')
     and not public.is_admin() then
    raise exception using
      errcode = '42501',
      message = 'غير مصرح بتحديث حالة المهام.';
  end if;

  update public.tasks
    set status = 'overdue'
  where due_date < public.app_current_date()
    and archived_at is null
    and deleted_at is null
    and status not in ('completed', 'not_completed', 'cancelled', 'overdue');

  get diagnostics v_updated = row_count;
  return v_updated;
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
     or public.current_profile_role() <> 'employee' then
    raise exception using
      errcode = '42501',
      message = 'هذا الإجراء متاح للموظف النشط فقط.';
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
     set status = 'not_completed',
         completed_at = null
   where task.id = p_task_id
  returning task.*;
end;
$$;

create or replace function public.resolve_task_non_completion_reports()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.status = 'not_completed' and new.status <> 'not_completed' then
    update public.task_non_completion_reports as report
       set resolved_at = now()
     where report.task_id = new.id
       and report.resolved_at is null;
  end if;
  return new;
end;
$$;

create or replace function public.require_non_completion_report()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'not_completed'
     and old.status <> 'not_completed'
     and not exists (
       select 1
       from public.task_non_completion_reports as report
       where report.task_id = new.id
         and report.resolved_at is null
     ) then
    raise exception using
      errcode = '23514',
      message = 'لا يمكن تسجيل المهمة كغير منجزة دون سبب محفوظ من الموظف.';
  end if;
  return new;
end;
$$;

drop trigger if exists tasks_require_non_completion_report on public.tasks;
create trigger tasks_require_non_completion_report
before update of status on public.tasks
for each row execute function public.require_non_completion_report();

drop trigger if exists tasks_resolve_non_completion_reports on public.tasks;
create trigger tasks_resolve_non_completion_reports
after update of status on public.tasks
for each row execute function public.resolve_task_non_completion_reports();

create or replace function public.close_task_time_entries()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status in ('completed', 'not_completed', 'cancelled')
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

create or replace function public.ensure_time_entry_task_is_open()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1
    from public.tasks as task
    where task.id = new.task_id
      and task.timer_enabled
      and task.deleted_at is null
      and task.archived_at is null
      and task.status not in ('completed', 'not_completed', 'cancelled')
  ) then
    raise exception using
      errcode = '23514',
      message = 'لا يمكن تشغيل المؤقت لمهمة مغلقة أو غير مفعلة.';
  end if;
  return new;
end;
$$;

drop trigger if exists task_time_entries_require_open_task on public.task_time_entries;
create trigger task_time_entries_require_open_task
before insert on public.task_time_entries
for each row execute function public.ensure_time_entry_task_is_open();

revoke all on table public.task_non_completion_reports from anon, authenticated;
grant select on table public.task_non_completion_reports to authenticated;

revoke all on function public.employee_mark_task_not_completed(uuid, text) from public;
grant execute on function public.employee_mark_task_not_completed(uuid, text) to authenticated;

commit;
