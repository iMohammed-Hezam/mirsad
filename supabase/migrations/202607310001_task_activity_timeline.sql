-- مِرصد: سجل أحداث غير قابل للتعديل لتغذية الخط الزمني والإشعارات مستقبلًا.

begin;

do $$
begin
  if not exists (
    select 1
    from pg_catalog.pg_type as type
    join pg_catalog.pg_namespace as namespace on namespace.oid = type.typnamespace
    where namespace.nspname = 'public'
      and type.typname = 'task_activity_event_type'
  ) then
    create type public.task_activity_event_type as enum (
      'assigned',
      'unassigned',
      'first_viewed',
      'started',
      'paused',
      'resumed',
      'completed',
      'not_completed',
      'reopened'
    );
  end if;
end
$$;

create table if not exists public.task_activity_events (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.tasks(id) on delete restrict,
  event_type public.task_activity_event_type not null,
  actor_id uuid null references public.profiles(id) on delete set null,
  subject_profile_id uuid null references public.profiles(id) on delete set null,
  occurred_at timestamptz not null default now(),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  constraint task_activity_metadata_object check (jsonb_typeof(metadata) = 'object')
);

create index if not exists task_activity_events_task_time_idx
  on public.task_activity_events(task_id, occurred_at);
create index if not exists task_activity_events_actor_idx
  on public.task_activity_events(actor_id, occurred_at);
create index if not exists task_activity_events_subject_idx
  on public.task_activity_events(subject_profile_id, occurred_at);
create index if not exists task_activity_events_type_idx
  on public.task_activity_events(event_type, occurred_at);
create unique index if not exists task_activity_events_first_view_once_idx
  on public.task_activity_events(task_id, actor_id)
  where event_type = 'first_viewed';

alter table public.task_activity_events enable row level security;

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
      and public.can_read_task(task_id)
    )
    or (
      public.current_profile_role() = 'employee'
      and public.is_task_assignee(task_id, auth.uid())
      and (
        actor_id = auth.uid()
        or subject_profile_id = auth.uid()
        or event_type = 'reopened'
        or (
          actor_id is null
          and event_type in ('completed', 'not_completed')
        )
      )
    )
  )
);

create or replace function public.append_task_activity_event(
  p_task_id uuid,
  p_event_type public.task_activity_event_type,
  p_actor_id uuid default null,
  p_subject_profile_id uuid default null,
  p_occurred_at timestamptz default now(),
  p_metadata jsonb default '{}'::jsonb
)
returns public.task_activity_events
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event public.task_activity_events;
begin
  insert into public.task_activity_events (
    task_id,
    event_type,
    actor_id,
    subject_profile_id,
    occurred_at,
    metadata
  )
  values (
    p_task_id,
    p_event_type,
    p_actor_id,
    p_subject_profile_id,
    coalesce(p_occurred_at, now()),
    coalesce(p_metadata, '{}'::jsonb)
  )
  returning * into v_event;

  return v_event;
end;
$$;

-- ترحيل السجل التاريخي المتوفر من الجداول السابقة قبل تفعيل المشغلات.
insert into public.task_activity_events (
  task_id,
  event_type,
  actor_id,
  subject_profile_id,
  occurred_at,
  metadata
)
select
  assignment.task_id,
  'assigned'::public.task_activity_event_type,
  task.created_by,
  assignment.profile_id,
  assignment.created_at,
  jsonb_build_object('historical', true, 'assignmentId', assignment.id)
from public.task_assignees as assignment
join public.tasks as task on task.id = assignment.task_id
where not exists (
  select 1
  from public.task_activity_events as event
  where event.task_id = assignment.task_id
    and event.event_type = 'assigned'
    and event.subject_profile_id = assignment.profile_id
);

with ordered_entries as (
  select
    entry.*,
    row_number() over (
      partition by entry.task_id, entry.profile_id
      order by entry.started_at, entry.id
    ) as sequence_number
  from public.task_time_entries as entry
)
insert into public.task_activity_events (
  task_id,
  event_type,
  actor_id,
  subject_profile_id,
  occurred_at,
  metadata
)
select
  entry.task_id,
  case
    when entry.sequence_number = 1 then 'started'::public.task_activity_event_type
    else 'resumed'::public.task_activity_event_type
  end,
  entry.profile_id,
  entry.profile_id,
  entry.started_at,
  jsonb_build_object('historical', true, 'timeEntryId', entry.id)
from ordered_entries as entry
where not exists (
  select 1
  from public.task_activity_events as event
  where event.metadata ->> 'timeEntryId' = entry.id::text
);

insert into public.task_activity_events (
  task_id,
  event_type,
  actor_id,
  subject_profile_id,
  occurred_at,
  metadata
)
select
  pause.task_id,
  'paused'::public.task_activity_event_type,
  pause.profile_id,
  pause.profile_id,
  pause.started_at,
  jsonb_build_object('historical', true, 'pauseId', pause.id)
from public.task_time_pauses as pause
where not exists (
  select 1
  from public.task_activity_events as event
  where event.metadata ->> 'pauseId' = pause.id::text
);

insert into public.task_activity_events (
  task_id,
  event_type,
  actor_id,
  subject_profile_id,
  occurred_at,
  metadata
)
select
  report.task_id,
  'not_completed'::public.task_activity_event_type,
  report.profile_id,
  report.profile_id,
  report.created_at,
  jsonb_build_object('historical', true, 'reportId', report.id)
from public.task_non_completion_reports as report
where not exists (
  select 1
  from public.task_activity_events as event
  where event.event_type = 'not_completed'
    and event.metadata ->> 'reportId' = report.id::text
);

insert into public.task_activity_events (
  task_id,
  event_type,
  actor_id,
  subject_profile_id,
  occurred_at,
  metadata
)
select
  report.task_id,
  'reopened'::public.task_activity_event_type,
  null,
  null,
  report.resolved_at,
  jsonb_build_object('historical', true, 'reportId', report.id)
from public.task_non_completion_reports as report
where report.resolved_at is not null
  and not exists (
    select 1
    from public.task_activity_events as event
    where event.event_type = 'reopened'
      and event.metadata ->> 'reportId' = report.id::text
  );

insert into public.task_activity_events (
  task_id,
  event_type,
  actor_id,
  subject_profile_id,
  occurred_at,
  metadata
)
select
  task.id,
  'completed'::public.task_activity_event_type,
  null,
  null,
  task.completed_at,
  jsonb_build_object('historical', true)
from public.tasks as task
where task.status = 'completed'
  and task.completed_at is not null
  and not exists (
    select 1
    from public.task_activity_events as event
    where event.task_id = task.id
      and event.event_type = 'completed'
  );

create or replace function public.log_task_assignment_activity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_task_id uuid;
  v_profile_id uuid;
  v_assignment_id uuid;
  v_occurred_at timestamptz;
  v_actor_id uuid := auth.uid();
begin
  if tg_op = 'INSERT' then
    v_task_id := new.task_id;
    v_profile_id := new.profile_id;
    v_assignment_id := new.id;
    v_occurred_at := new.created_at;
  else
    v_task_id := old.task_id;
    v_profile_id := old.profile_id;
    v_assignment_id := old.id;
    v_occurred_at := now();
  end if;

  if v_actor_id is null and tg_op = 'INSERT' then
    select task.created_by into v_actor_id
    from public.tasks as task
    where task.id = v_task_id;
  end if;

  perform public.append_task_activity_event(
    v_task_id,
    case
      when tg_op = 'INSERT' then 'assigned'::public.task_activity_event_type
      else 'unassigned'::public.task_activity_event_type
    end,
    v_actor_id,
    v_profile_id,
    v_occurred_at,
    jsonb_build_object('assignmentId', v_assignment_id)
  );
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

drop trigger if exists task_assignees_log_activity on public.task_assignees;
create trigger task_assignees_log_activity
after insert or delete on public.task_assignees
for each row execute function public.log_task_assignment_activity();

create or replace function public.log_task_time_entry_activity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_has_previous boolean;
begin
  select exists (
    select 1
    from public.task_time_entries as entry
    where entry.task_id = new.task_id
      and entry.profile_id = new.profile_id
      and entry.id <> new.id
  ) into v_has_previous;

  perform public.append_task_activity_event(
    new.task_id,
    case
      when v_has_previous then 'resumed'::public.task_activity_event_type
      else 'started'::public.task_activity_event_type
    end,
    new.profile_id,
    new.profile_id,
    new.started_at,
    jsonb_build_object('timeEntryId', new.id)
  );
  return new;
end;
$$;

drop trigger if exists task_time_entries_log_activity on public.task_time_entries;
create trigger task_time_entries_log_activity
after insert on public.task_time_entries
for each row execute function public.log_task_time_entry_activity();

create or replace function public.log_task_pause_activity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.append_task_activity_event(
    new.task_id,
    'paused'::public.task_activity_event_type,
    new.profile_id,
    new.profile_id,
    new.started_at,
    jsonb_build_object('pauseId', new.id)
  );
  return new;
end;
$$;

drop trigger if exists task_time_pauses_log_activity on public.task_time_pauses;
create trigger task_time_pauses_log_activity
after insert on public.task_time_pauses
for each row execute function public.log_task_pause_activity();

create or replace function public.log_task_status_activity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_id uuid := auth.uid();
  v_subject_id uuid;
  v_report_id uuid;
  v_event_type public.task_activity_event_type;
  v_metadata jsonb := '{}'::jsonb;
begin
  if old.status = new.status then return new; end if;

  if v_actor_id is not null and public.is_task_assignee(new.id, v_actor_id) then
    v_subject_id := v_actor_id;
  end if;

  if old.status in ('completed', 'not_completed', 'cancelled')
     and new.status not in ('completed', 'not_completed', 'cancelled') then
    v_event_type := 'reopened';
    select report.id into v_report_id
    from public.task_non_completion_reports as report
    where report.task_id = new.id
      and report.resolved_at is null
    order by report.created_at desc
    limit 1;
    if v_report_id is not null then
      v_metadata := jsonb_build_object('reportId', v_report_id);
    end if;
  elsif new.status = 'completed' then
    v_event_type := 'completed';
  elsif new.status = 'not_completed' then
    v_event_type := 'not_completed';
    select report.id into v_report_id
    from public.task_non_completion_reports as report
    where report.task_id = new.id
      and report.resolved_at is null
    order by report.created_at desc
    limit 1;
    if v_report_id is not null then
      v_metadata := jsonb_build_object('reportId', v_report_id);
    end if;
  elsif not new.timer_enabled and new.status = 'in_progress' then
    v_event_type := case
      when old.status = 'on_hold' then 'resumed'::public.task_activity_event_type
      else 'started'::public.task_activity_event_type
    end;
  elsif not new.timer_enabled and new.status = 'on_hold' then
    v_event_type := 'paused';
  end if;

  if v_event_type is not null then
    perform public.append_task_activity_event(
      new.id,
      v_event_type,
      v_actor_id,
      v_subject_id,
      now(),
      v_metadata
    );
  end if;
  return new;
end;
$$;

drop trigger if exists tasks_log_status_activity on public.tasks;
create trigger tasks_log_status_activity
after update of status on public.tasks
for each row execute function public.log_task_status_activity();

create or replace function public.record_task_first_view(p_task_id uuid)
returns setof public.task_activity_events
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_active_user()
     or public.current_profile_role() <> 'employee'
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
    task_id,
    event_type,
    actor_id,
    subject_profile_id
  )
  values (
    p_task_id,
    'first_viewed',
    auth.uid(),
    auth.uid()
  )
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

revoke all on table public.task_activity_events from anon, authenticated;
grant select on table public.task_activity_events to authenticated;

revoke all on function public.append_task_activity_event(
  uuid,
  public.task_activity_event_type,
  uuid,
  uuid,
  timestamptz,
  jsonb
) from public;
revoke all on function public.record_task_first_view(uuid) from public;
grant execute on function public.record_task_first_view(uuid) to authenticated;

commit;
