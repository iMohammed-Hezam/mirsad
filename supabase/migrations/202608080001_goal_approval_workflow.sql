-- Goal approval workflow. Existing goals remain approved; new goals start as drafts.
-- This migration is environment-agnostic and must be applied to staging before its code is deployed.

begin;

do $$
begin
  if not exists (select 1 from pg_type where typname = 'goal_approval_status') then
    create type public.goal_approval_status as enum (
      'draft', 'pending', 'approved', 'changes_requested', 'rejected'
    );
  end if;
  if not exists (select 1 from pg_type where typname = 'goal_approver_mode') then
    create type public.goal_approver_mode as enum (
      'management', 'specific_users', 'management_and_specific'
    );
  end if;
  if not exists (select 1 from pg_type where typname = 'goal_approval_event_type') then
    create type public.goal_approval_event_type as enum (
      'submitted', 'approved', 'changes_requested', 'rejected', 'withdrawn'
    );
  end if;
end
$$;

alter table public.system_settings
  add column if not exists goal_approval_enabled boolean not null default true,
  add column if not exists goal_approver_mode public.goal_approver_mode not null default 'management';

-- The temporary approved default preserves every historical goal. The final
-- default is changed to draft after existing rows have been aligned.
alter table public.goals
  add column if not exists approval_status public.goal_approval_status not null default 'approved',
  add column if not exists submitted_at timestamptz,
  add column if not exists submitted_by uuid references public.profiles(id) on delete set null,
  add column if not exists approved_at timestamptz,
  add column if not exists approved_by uuid references public.profiles(id) on delete set null,
  add column if not exists approval_note text;

update public.goals
set
  approval_status = 'approved',
  submitted_at = coalesce(submitted_at, created_at),
  submitted_by = coalesce(submitted_by, created_by),
  approved_at = coalesce(approved_at, created_at),
  approved_by = coalesce(approved_by, created_by)
where approval_status = 'approved';

alter table public.goals alter column approval_status set default 'draft';

create index if not exists goals_approval_status_idx
  on public.goals (approval_status, submitted_at desc)
  where deleted_at is null;

create table if not exists public.goal_approvers (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles(id) on delete cascade,
  created_by uuid not null default auth.uid() references public.profiles(id) on delete restrict,
  created_at timestamptz not null default now(),
  unique (profile_id)
);

create table if not exists public.goal_approval_events (
  id uuid primary key default gen_random_uuid(),
  goal_id uuid not null references public.goals(id) on delete cascade,
  event_type public.goal_approval_event_type not null,
  actor_id uuid not null references public.profiles(id) on delete restrict,
  note text,
  created_at timestamptz not null default now()
);

create index if not exists goal_approval_events_goal_created_idx
  on public.goal_approval_events (goal_id, created_at desc);

alter table public.goal_approvers enable row level security;
alter table public.goal_approval_events enable row level security;

create or replace function public.is_goal_approver(p_profile_id uuid default auth.uid())
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    exists (
      select 1
      from public.profiles as profile
      cross join public.system_settings as settings
      where profile.id = p_profile_id
        and profile.is_active
        and settings.singleton
        and (
          profile.role = 'admin'
          or (
            settings.goal_approval_enabled
            and (
              (settings.goal_approver_mode in ('management', 'management_and_specific') and profile.role = 'management')
              or (
                settings.goal_approver_mode in ('specific_users', 'management_and_specific')
                and exists (
                  select 1 from public.goal_approvers as approver
                  where approver.profile_id = profile.id
                )
              )
            )
          )
        )
    ),
    false
  )
$$;

revoke all on function public.is_goal_approver(uuid) from public;
grant execute on function public.is_goal_approver(uuid) to authenticated;

drop policy if exists goal_approvers_read on public.goal_approvers;
create policy goal_approvers_read
on public.goal_approvers for select to authenticated
using (public.is_admin() or profile_id = auth.uid());

drop policy if exists goal_approvers_admin_insert on public.goal_approvers;
create policy goal_approvers_admin_insert
on public.goal_approvers for insert to authenticated
with check (public.is_admin());

drop policy if exists goal_approvers_admin_delete on public.goal_approvers;
create policy goal_approvers_admin_delete
on public.goal_approvers for delete to authenticated
using (public.is_admin());

drop policy if exists goal_approval_events_read on public.goal_approval_events;
create policy goal_approval_events_read
on public.goal_approval_events for select to authenticated
using (
  public.is_active_user()
  and exists (
    select 1 from public.goals as goal
    where goal.id = goal_id
      and (public.can_read_department(goal.department_id) or public.is_goal_approver(auth.uid()))
      and (goal.deleted_at is null or public.is_admin())
  )
);

drop policy if exists goals_read on public.goals;
create policy goals_read
on public.goals for select to authenticated
using (
  (public.can_read_department(department_id) or public.is_goal_approver(auth.uid()))
  and (deleted_at is null or public.is_admin())
);

drop policy if exists departments_read on public.departments;
create policy departments_read
on public.departments for select to authenticated
using (
  public.can_read_department(id)
  or (public.is_active_user() and is_active and public.current_profile_role() = 'department_supervisor')
  or public.can_read_assigned_task_department(id)
  or (is_active and public.is_goal_approver(auth.uid()))
);

drop policy if exists profiles_read on public.profiles;
create policy profiles_read
on public.profiles for select to authenticated
using (
  public.is_active_user()
  and (
    public.current_profile_role() in ('admin', 'management')
    or id = auth.uid()
    or public.is_goal_approver(auth.uid())
    or public.can_executor_read_task_profile(id)
    or exists (
      select 1
      from public.goal_approval_events as approval_event
      join public.goals as approval_goal on approval_goal.id = approval_event.goal_id
      where approval_event.actor_id = profiles.id
        and public.can_read_department(approval_goal.department_id)
        and approval_goal.deleted_at is null
    )
    or (
      public.current_profile_role() = 'department_supervisor'
      and is_active
      and (
        role = 'department_supervisor'
        or (
          role = 'employee'
          and (
            public.current_supervisor_assignee_visibility() = 'all_active_users'
            or public.is_profile_department_member(id, public.current_profile_department_id())
          )
        )
      )
    )
  )
);

create or replace function public.protect_goal_approval_state()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_transition_allowed boolean := coalesce(
    current_setting('mirsad.goal_approval_transition', true) = 'allowed',
    false
  );
  v_core_changed boolean;
  v_approval_changed boolean;
  v_enabled boolean := true;
begin
  select settings.goal_approval_enabled into v_enabled
  from public.system_settings as settings
  where settings.singleton
  limit 1;

  if tg_op = 'INSERT' then
    if not coalesce(v_enabled, true) then
      new.approval_status := 'approved';
      new.submitted_at := coalesce(new.submitted_at, now());
      new.submitted_by := coalesce(new.submitted_by, auth.uid());
      new.approved_at := coalesce(new.approved_at, now());
      new.approved_by := coalesce(new.approved_by, auth.uid());
    elsif coalesce(auth.role(), '') <> 'service_role'
       and session_user not in ('postgres', 'supabase_admin')
       and not public.is_admin() then
      new.approval_status := 'draft';
      new.submitted_at := null;
      new.submitted_by := null;
      new.approved_at := null;
      new.approved_by := null;
      new.approval_note := null;
    end if;
    return new;
  end if;

  v_core_changed := row(
    new.title, new.description, new.goal_type, new.year, new.quarter, new.month,
    new.week_number, new.department_id, new.owner_id, new.parent_goal_id,
    new.start_date, new.end_date
  ) is distinct from row(
    old.title, old.description, old.goal_type, old.year, old.quarter, old.month,
    old.week_number, old.department_id, old.owner_id, old.parent_goal_id,
    old.start_date, old.end_date
  );

  v_approval_changed := row(
    new.approval_status, new.submitted_at, new.submitted_by,
    new.approved_at, new.approved_by, new.approval_note
  ) is distinct from row(
    old.approval_status, old.submitted_at, old.submitted_by,
    old.approved_at, old.approved_by, old.approval_note
  );

  if not v_transition_allowed and not public.is_admin() and v_approval_changed then
    raise exception using errcode = '42501', message = 'لا يمكن تغيير حالة اعتماد الهدف مباشرة.';
  end if;

  if not v_transition_allowed and not public.is_admin() and v_core_changed then
    if old.approval_status in ('pending', 'rejected') then
      raise exception using errcode = '42501', message = 'لا يمكن تعديل الهدف في حالة الاعتماد الحالية.';
    end if;
    if old.approval_status = 'approved' and coalesce(v_enabled, true) then
      new.approval_status := 'pending';
      new.submitted_at := now();
      new.submitted_by := auth.uid();
      new.approved_at := null;
      new.approved_by := null;
      new.approval_note := null;
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists goals_protect_approval_state on public.goals;
create trigger goals_protect_approval_state
before insert or update on public.goals
for each row execute function public.protect_goal_approval_state();

create or replace function public.record_goal_approval_transition()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event public.goal_approval_event_type;
begin
  if old.approval_status is not distinct from new.approval_status then
    return new;
  end if;
  v_event := case
    when new.approval_status = 'pending' then 'submitted'::public.goal_approval_event_type
    when new.approval_status = 'approved' then 'approved'::public.goal_approval_event_type
    when new.approval_status = 'changes_requested' then 'changes_requested'::public.goal_approval_event_type
    when new.approval_status = 'rejected' then 'rejected'::public.goal_approval_event_type
    when new.approval_status = 'draft' and old.approval_status = 'pending' then 'withdrawn'::public.goal_approval_event_type
    else null
  end;
  if v_event is not null and auth.uid() is not null then
    insert into public.goal_approval_events (goal_id, event_type, actor_id, note)
    values (new.id, v_event, auth.uid(), new.approval_note);
  end if;
  return new;
end;
$$;

drop trigger if exists goals_record_approval_transition on public.goals;
create trigger goals_record_approval_transition
after update of approval_status on public.goals
for each row execute function public.record_goal_approval_transition();

create or replace function public.submit_goal_for_approval(p_goal_id uuid)
returns setof public.goals
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_goal public.goals%rowtype;
  v_enabled boolean := true;
begin
  if not public.is_active_user() then
    raise exception using errcode = '42501', message = 'الحساب غير فعال.';
  end if;
  select * into v_goal from public.goals where id = p_goal_id and deleted_at is null for update;
  if not found or not public.can_write_department(v_goal.department_id) then
    raise exception using errcode = '42501', message = 'ليس لديك صلاحية إرسال هذا الهدف.';
  end if;
  if v_goal.approval_status not in ('draft', 'changes_requested') then
    raise exception using errcode = '23514', message = 'لا يمكن إرسال الهدف من حالته الحالية.';
  end if;
  select goal_approval_enabled into v_enabled from public.system_settings where singleton limit 1;
  perform pg_catalog.set_config('mirsad.goal_approval_transition', 'allowed', true);
  update public.goals
  set
    approval_status = case when coalesce(v_enabled, true) then 'pending'::public.goal_approval_status else 'approved'::public.goal_approval_status end,
    submitted_at = now(),
    submitted_by = auth.uid(),
    approved_at = case when coalesce(v_enabled, true) then null else now() end,
    approved_by = case when coalesce(v_enabled, true) then null else auth.uid() end,
    approval_note = null
  where id = p_goal_id;
  return query select * from public.goals where id = p_goal_id;
end;
$$;

create or replace function public.withdraw_goal_approval(p_goal_id uuid)
returns setof public.goals
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_goal public.goals%rowtype;
begin
  if not public.is_active_user() then
    raise exception using errcode = '42501', message = 'الحساب غير فعال.';
  end if;
  select * into v_goal from public.goals where id = p_goal_id and deleted_at is null for update;
  if not found or v_goal.approval_status <> 'pending' then
    raise exception using errcode = '23514', message = 'الهدف ليس بانتظار الاعتماد.';
  end if;
  if not public.is_admin() and v_goal.created_by <> auth.uid() then
    raise exception using errcode = '42501', message = 'ليس لديك صلاحية سحب هذا الطلب.';
  end if;
  perform pg_catalog.set_config('mirsad.goal_approval_transition', 'allowed', true);
  update public.goals
  set approval_status = 'draft', submitted_at = null, submitted_by = null, approval_note = null
  where id = p_goal_id;
  return query select * from public.goals where id = p_goal_id;
end;
$$;

create or replace function public.review_goal_approval(
  p_goal_id uuid,
  p_decision public.goal_approval_status,
  p_note text default ''
)
returns setof public.goals
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_goal public.goals%rowtype;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if not public.is_goal_approver(auth.uid()) then
    raise exception using errcode = '42501', message = 'ليست لديك صلاحية اعتماد الأهداف.';
  end if;
  if p_decision not in ('approved', 'changes_requested', 'rejected') then
    raise exception using errcode = '23514', message = 'قرار الاعتماد غير صالح.';
  end if;
  if p_decision <> 'approved' and coalesce(char_length(v_note), 0) < 3 then
    raise exception using errcode = '23514', message = 'سبب الإرجاع أو الرفض مطلوب.';
  end if;
  select * into v_goal from public.goals where id = p_goal_id and deleted_at is null for update;
  if not found or v_goal.approval_status <> 'pending' then
    raise exception using errcode = '23514', message = 'الهدف ليس بانتظار الاعتماد.';
  end if;
  if not public.is_admin() and v_goal.created_by = auth.uid() then
    raise exception using errcode = '42501', message = 'لا يمكنك اعتماد هدف أنشأته بنفسك.';
  end if;
  perform pg_catalog.set_config('mirsad.goal_approval_transition', 'allowed', true);
  update public.goals
  set
    approval_status = p_decision,
    approved_at = case when p_decision = 'approved' then now() else null end,
    approved_by = case when p_decision = 'approved' then auth.uid() else null end,
    approval_note = v_note,
    status = case
      when status in ('archived', 'cancelled') then status
      when p_decision <> 'approved' then status
      when exists (
        select 1 from public.tasks as task
        where task.goal_id = p_goal_id and task.deleted_at is null and task.status <> 'cancelled'
      ) and not exists (
        select 1 from public.tasks as task
        where task.goal_id = p_goal_id and task.deleted_at is null and task.status not in ('completed', 'cancelled')
      ) then 'achieved'::public.goal_status
      when end_date < public.app_current_date() then 'not_achieved'::public.goal_status
      else 'in_progress'::public.goal_status
    end
  where id = p_goal_id;
  return query select * from public.goals where id = p_goal_id;
end;
$$;

revoke all on function public.submit_goal_for_approval(uuid) from public;
revoke all on function public.withdraw_goal_approval(uuid) from public;
revoke all on function public.review_goal_approval(uuid, public.goal_approval_status, text) from public;
grant execute on function public.submit_goal_for_approval(uuid) to authenticated;
grant execute on function public.withdraw_goal_approval(uuid) to authenticated;
grant execute on function public.review_goal_approval(uuid, public.goal_approval_status, text) to authenticated;

create or replace function public.validate_task_goal_approval()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status public.goal_approval_status;
begin
  if new.goal_id is null then return new; end if;
  select approval_status into v_status from public.goals where id = new.goal_id and deleted_at is null;
  if v_status is distinct from 'approved'::public.goal_approval_status then
    raise exception using errcode = '23514', message = 'لا يمكن ربط مهمة بهدف غير معتمد.';
  end if;
  return new;
end;
$$;

drop trigger if exists tasks_validate_goal_approval on public.tasks;
create trigger tasks_validate_goal_approval
before insert or update of goal_id on public.tasks
for each row execute function public.validate_task_goal_approval();

create or replace function public.enforce_goal_period_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_limit integer := 15;
  v_count integer;
begin
  if new.deleted_at is not null
     or new.status in ('archived', 'cancelled')
     or new.approval_status in ('draft', 'rejected') then
    return new;
  end if;
  select settings.goal_limit_per_period into v_limit
  from public.system_settings as settings where settings.singleton limit 1;
  v_limit := coalesce(v_limit, 15);
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      concat_ws(':', new.department_id::text, new.goal_type::text, new.year::text,
        coalesce(new.quarter::text, '-'), coalesce(new.month::text, '-'),
        coalesce(new.week_number::text, '-')),
      0
    )
  );
  select count(*)::integer into v_count
  from public.goals as goal
  where goal.id <> new.id
    and goal.deleted_at is null
    and goal.department_id = new.department_id
    and goal.goal_type = new.goal_type
    and goal.year = new.year
    and goal.quarter is not distinct from new.quarter
    and goal.month is not distinct from new.month
    and goal.week_number is not distinct from new.week_number
    and goal.status not in ('archived', 'cancelled')
    and goal.approval_status not in ('draft', 'rejected');
  if v_count >= v_limit then
    raise exception using errcode = '23514',
      message = format('تم بلوغ الحد الأعلى للأهداف في هذه الفترة (%s).', v_limit);
  end if;
  return new;
end;
$$;

drop trigger if exists goals_enforce_period_limit on public.goals;
create trigger goals_enforce_period_limit
before insert or update of department_id, goal_type, year, quarter, month, week_number, status, approval_status, deleted_at
on public.goals
for each row execute function public.enforce_goal_period_limit();

-- Only approved goals participate in automatic lifecycle status refreshes.
create or replace function public.refresh_goal_statuses()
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
      message = 'غير مصرح بتحديث حالة الأهداف.';
  end if;

  with metrics as (
    select
      goal.id,
      goal.status as old_status,
      case
        when count(task.id) filter (where task.status <> 'cancelled') > 0
          and count(task.id) filter (where task.status = 'completed')
            = count(task.id) filter (where task.status <> 'cancelled')
          then 'achieved'::public.goal_status
        when goal.end_date < public.app_current_date()
          then 'not_achieved'::public.goal_status
        else 'in_progress'::public.goal_status
      end as next_status
    from public.goals as goal
    left join public.tasks as task
      on task.goal_id = goal.id
     and task.deleted_at is null
    where goal.deleted_at is null
      and goal.approval_status = 'approved'
      and goal.status not in ('archived', 'cancelled')
    group by goal.id, goal.status, goal.end_date
  )
  update public.goals as goal
    set status = metrics.next_status
  from metrics
  where goal.id = metrics.id
    and metrics.old_status is distinct from metrics.next_status;

  get diagnostics v_updated = row_count;
  return v_updated;
end;
$$;

-- Disabling the workflow releases draft/pending/change-requested goals.
-- Rejected goals remain rejected because they are final decisions.
create or replace function public.release_goals_when_approval_disabled()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.goal_approval_enabled and not new.goal_approval_enabled then
    perform pg_catalog.set_config('mirsad.goal_approval_transition', 'allowed', true);
    update public.goals
    set
      approval_status = 'approved',
      submitted_at = coalesce(submitted_at, now()),
      submitted_by = coalesce(submitted_by, auth.uid(), created_by),
      approved_at = now(),
      approved_by = coalesce(auth.uid(), created_by),
      approval_note = 'اعتماد تلقائي بعد تعطيل اشتراط الاعتماد من إعدادات النظام'
    where deleted_at is null
      and approval_status in ('draft', 'pending', 'changes_requested');
  end if;
  return new;
end;
$$;

drop trigger if exists settings_release_goal_approvals on public.system_settings;
create trigger settings_release_goal_approvals
after update of goal_approval_enabled on public.system_settings
for each row execute function public.release_goals_when_approval_disabled();

grant select on table public.goal_approvers to authenticated;
grant select on table public.goal_approval_events to authenticated;
grant insert, delete on table public.goal_approvers to authenticated;

revoke all on function public.release_goals_when_approval_disabled() from public;

commit;
