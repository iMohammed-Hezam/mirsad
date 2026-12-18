-- Weekly planning storage. Client writes will be introduced by narrow workflow RPCs.
begin;

create table public.weekly_plan_supervisors (
  department_id uuid primary key references public.departments(id),
  supervisor_id uuid not null references public.profiles(id)
);

create table public.weekly_plans (
  id uuid primary key default gen_random_uuid(),
  department_id uuid not null references public.weekly_plan_supervisors(department_id),
  week_start date not null,
  unique (department_id, week_start),
  check (week_start = public.operational_week_start(
    extract(year from week_start)::integer, public.operational_week_number(week_start)))
);

-- Each row is a whole review round. An unanswered submission and its content are
-- immutable until the single decision. Returned rounds remain readable in history.
create table public.weekly_plan_revisions (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references public.weekly_plans(id),
  revision_no integer not null check (revision_no > 0),
  prepared_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now(),
  submitted_at timestamptz,
  decision text check (decision in ('returned', 'approved')),
  reviewed_by uuid references public.profiles(id),
  reviewed_at timestamptz,
  review_note text,
  unique (plan_id, revision_no),
  check (submitted_at is null or submitted_at >= created_at),
  check ((decision is null and reviewed_at is null and reviewed_by is null and review_note is null)
      or (decision is not null and submitted_at is not null and reviewed_at is not null
          and reviewed_at >= submitted_at and reviewed_by is not null and reviewed_by <> prepared_by)),
  check (decision is distinct from 'returned' or coalesce(review_note ~ '[^[:space:]]', false))
);
create unique index weekly_plan_one_open_or_approved on public.weekly_plan_revisions(plan_id)
  where decision is distinct from 'returned';
create index weekly_plan_review_queue on public.weekly_plan_revisions(submitted_at, id)
  where submitted_at is not null and decision is null;

create table public.weekly_plan_objectives (
  id uuid primary key default gen_random_uuid(),
  revision_id uuid not null references public.weekly_plan_revisions(id),
  position integer not null default 0 check (position >= 0),
  title text not null check (char_length(btrim(title)) between 3 and 240 and title ~ '[^[:space:]]'),
  owner_id uuid references public.profiles(id),
  unique (revision_id, id)
);

-- An objective task always has one execution date. Routines have no objective.
-- SQL DOW convention for the weekday mask: bit 0 Sunday through bit 6 Saturday.
-- A missing single date / assignee may be completed later in a draft.
create table public.weekly_plan_items (
  id uuid primary key default gen_random_uuid(),
  revision_id uuid not null references public.weekly_plan_revisions(id),
  objective_id uuid,
  position integer not null default 0 check (position >= 0),
  title text not null check (char_length(btrim(title)) between 3 and 240 and title ~ '[^[:space:]]'),
  assignee_id uuid references public.profiles(id),
  schedule text not null check (schedule in ('single', 'daily', 'weekdays')),
  execution_date date,
  weekday_mask smallint,
  foreign key (revision_id, objective_id) references public.weekly_plan_objectives(revision_id, id),
  check (objective_id is null or schedule = 'single'),
  check (schedule = 'single' or execution_date is null),
  check ((schedule = 'weekdays' and weekday_mask is not null and weekday_mask between 1 and 127)
      or (schedule <> 'weekdays' and weekday_mask is null))
);
create index weekly_plan_items_revision_objective on public.weekly_plan_items(revision_id, objective_id);

-- Reserved for the future atomic publisher. A revision item and execution date
-- identify one operational task even if the publish request is retried.
create table public.weekly_plan_goal_links (
  objective_id uuid primary key references public.weekly_plan_objectives(id),
  goal_id uuid not null unique references public.goals(id)
);
create table public.weekly_plan_task_links (
  item_id uuid not null references public.weekly_plan_items(id),
  execution_date date not null,
  task_id uuid not null unique references public.tasks(id),
  primary key (item_id, execution_date)
);

-- Reuse the existing annual week identity. The baseline operational_week_end
-- extends the first partial week; do not depend on it or change it here.
create function private.weekly_plan_contains_date(p_start date, p_date date)
returns boolean language sql immutable strict set search_path = '' as $$
  select p_date between p_start and p_start + 6
     and extract(year from p_date) = extract(year from p_start)
     and public.operational_week_number(p_date) = public.operational_week_number(p_start)
$$;

create function private.weekly_plan_check_supervisor()
returns trigger language plpgsql set search_path = '' as $$
begin
  if not exists (select 1 from public.profiles p where p.id = new.supervisor_id
      and p.role = 'department_supervisor'
      and public.is_profile_department_member(p.id, new.department_id)) then
    raise exception 'Invalid weekly planning supervisor' using errcode = '23514';
  end if;
  return new;
end;
$$;
create trigger weekly_plan_check_supervisor before insert or update on public.weekly_plan_supervisors
  for each row execute function private.weekly_plan_check_supervisor();

-- A plan's department and week are its permanent identity.
create function private.weekly_plan_keep_identity()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'Weekly plan identity is immutable' using errcode = '23514';
end;
$$;
create trigger weekly_plan_keep_identity before update on public.weekly_plans
  for each row when (old.* is distinct from new.*) execute function private.weekly_plan_keep_identity();

create function private.weekly_plan_eligible_assignee(p_id uuid, p_supervisor uuid, p_department uuid)
returns boolean language sql stable set search_path = '' as $$
  select exists (select 1 from public.profiles p where p.id = p_id
    and public.is_profile_department_member(p.id, p_department)
    and (p.role = 'employee' or (p.role = 'department_supervisor' and p.id = p_supervisor)))
$$;

-- Both child tables use the same revision lock as submission. This protects a
-- frozen round even when a draft save and submission overlap.
create function private.weekly_plan_guard_content()
returns trigger language plpgsql set search_path = '' as $$
declare
  parent_id uuid;
  plan public.weekly_plans;
  revision public.weekly_plan_revisions;
begin
  if tg_op = 'UPDATE' and (old.id, old.revision_id) is distinct from (new.id, new.revision_id) then
    raise exception 'Planning item identity is immutable' using errcode = '23514';
  end if;
  parent_id := case when tg_op = 'DELETE' then old.revision_id else new.revision_id end;
  select * into strict revision from public.weekly_plan_revisions where id = parent_id for update;
  if revision.submitted_at is not null then
    raise exception 'Submitted content is immutable' using errcode = '23514';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  select * into strict plan from public.weekly_plans where id = revision.plan_id;
  if tg_table_name = 'weekly_plan_objectives' then
    if new.owner_id is not null and not exists (select 1 from public.profiles p
        where p.id = new.owner_id and p.is_active and p.department_id = plan.department_id) then
      raise exception 'Ineligible goal owner' using errcode = '23514';
    end if;
  else
    if new.execution_date is not null and not private.weekly_plan_contains_date(plan.week_start, new.execution_date) then
      raise exception 'Execution date outside the operational week' using errcode = '23514';
    end if;
    if new.assignee_id is not null and not private.weekly_plan_eligible_assignee(
        new.assignee_id, revision.prepared_by, plan.department_id) then
      raise exception 'Ineligible weekly plan assignee' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;
create trigger weekly_plan_guard_objectives before insert or update or delete on public.weekly_plan_objectives
  for each row execute function private.weekly_plan_guard_content();
create trigger weekly_plan_guard_items before insert or update or delete on public.weekly_plan_items
  for each row execute function private.weekly_plan_guard_content();

create function private.weekly_plan_guard_revision()
returns trigger language plpgsql set search_path = '' as $$
declare
  plan public.weekly_plans;
  previous public.weekly_plan_revisions;
begin
  if tg_op = 'DELETE' then
    if old.submitted_at is not null then
      raise exception 'Cannot delete a submitted revision' using errcode = '23514';
    end if;
    return old;
  end if;

  select * into strict plan from public.weekly_plans where id = new.plan_id for update;
  if tg_op = 'INSERT' then
    select * into previous from public.weekly_plan_revisions where plan_id = plan.id
      order by revision_no desc limit 1;
    if new.submitted_at is not null or new.revision_no <> coalesce(previous.revision_no, 0) + 1
       or (previous.id is not null and previous.decision is distinct from 'returned') then
      raise exception 'A new round must start as the next editable draft' using errcode = '23514';
    end if;
  else
    if (new.id, new.plan_id, new.revision_no, new.prepared_by, new.created_at)
       is distinct from (old.id, old.plan_id, old.revision_no, old.prepared_by, old.created_at) then
      raise exception 'Revision identity is immutable' using errcode = '23514';
    end if;
    if old.submitted_at is not null then
      if new.submitted_at is distinct from old.submitted_at or old.decision is not null or new.decision is null then
        raise exception 'Only one decision is allowed for a submitted revision' using errcode = '23514';
      end if;
      if new.reviewed_by is distinct from auth.uid() or not exists (select 1 from public.profiles p
          where p.id = new.reviewed_by and p.role = 'management' and p.is_active and not exists (select 1 from public.weekly_plan_revisions prior
            where prior.plan_id = plan.id and prior.prepared_by = p.id)) then
        raise exception 'Active independent management reviewer required' using errcode = '42501';
      end if;
      if new.decision = 'approved'
         and exists (select 1 from public.weekly_plan_objectives where revision_id = new.id)
         and coalesce((select goal_approval_enabled from public.system_settings where singleton), true)
         and not public.is_goal_approver(new.reviewed_by) then
        raise exception 'Goal approval authorization required' using errcode = '42501';
      end if;
      return new;
    end if;
  end if;

  if not exists (select 1 from public.weekly_plan_supervisors s join public.profiles p on p.id = s.supervisor_id
      where s.department_id = plan.department_id and s.supervisor_id = new.prepared_by
      and p.role = 'department_supervisor' and public.is_profile_department_member(p.id, s.department_id)) then
    raise exception 'The responsible supervisor must prepare the revision' using errcode = '23514';
  end if;
  if new.submitted_at is null then return new; end if;
  if new.prepared_by is distinct from auth.uid() or new.decision is not null then
    raise exception 'A supervisor may only submit their own draft' using errcode = '42501';
  end if;

  if not exists (select 1 from public.weekly_plan_items where revision_id = new.id)
     or exists (select 1 from public.weekly_plan_objectives o where o.revision_id = new.id
       and (not exists (select 1 from public.profiles p where p.id = o.owner_id and p.is_active and p.department_id = plan.department_id)
         or not exists (select 1 from public.weekly_plan_items i where i.revision_id = new.id and i.objective_id = o.id))) then
    raise exception 'Submission requires work, a valid owner and a task for every objective' using errcode = '23514';
  end if;
  if exists (select 1 from public.weekly_plan_items i where i.revision_id = new.id and (
      not private.weekly_plan_eligible_assignee(i.assignee_id, new.prepared_by, plan.department_id)
      or (i.schedule = 'single' and i.execution_date is null)
      or (i.schedule = 'weekdays' and not exists (select 1 from generate_series(0,6) as days(offset_days)
        where private.weekly_plan_contains_date(plan.week_start, plan.week_start + offset_days)
        and (i.weekday_mask & (1 << extract(dow from plan.week_start + offset_days)::integer)) <> 0)))) then
    raise exception 'Every submitted task needs an eligible assignee and a valid occurrence' using errcode = '23514';
  end if;
  return new;
end;
$$;
create trigger weekly_plan_guard_revision before insert or update or delete on public.weekly_plan_revisions
  for each row execute function private.weekly_plan_guard_revision();

-- Called by RLS only. Avoid recursive policies between plan heads and revisions.
create function private.is_responsible_weekly_plan_supervisor(p_plan_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.weekly_plans plan join public.weekly_plan_supervisors s using (department_id)
    where plan.id = p_plan_id and s.supervisor_id = (select auth.uid())
      and public.current_profile_role() = 'department_supervisor'
      and public.is_profile_department_member(s.supervisor_id, s.department_id))
$$;

alter table public.weekly_plan_supervisors enable row level security;
alter table public.weekly_plans enable row level security;
alter table public.weekly_plan_revisions enable row level security;
alter table public.weekly_plan_objectives enable row level security;
alter table public.weekly_plan_items enable row level security;
alter table public.weekly_plan_goal_links enable row level security;
alter table public.weekly_plan_task_links enable row level security;

create policy weekly_supervisor_self on public.weekly_plan_supervisors for select to authenticated
  using (supervisor_id = (select auth.uid()) and public.current_profile_role() = 'department_supervisor'
    and public.is_profile_department_member(supervisor_id, department_id));
create policy weekly_revision_read on public.weekly_plan_revisions for select to authenticated
  using (private.is_responsible_weekly_plan_supervisor(plan_id) or (submitted_at is not null
    and (select public.is_active_user()) and (select public.current_profile_role()) = 'management'));
create policy weekly_plan_read on public.weekly_plans for select to authenticated
  using (private.is_responsible_weekly_plan_supervisor(id) or exists (
    select 1 from public.weekly_plan_revisions r where r.plan_id = weekly_plans.id and r.submitted_at is not null));
create policy weekly_objective_read on public.weekly_plan_objectives for select to authenticated
  using (exists (select 1 from public.weekly_plan_revisions r where r.id = revision_id));
create policy weekly_item_read on public.weekly_plan_items for select to authenticated
  using (exists (select 1 from public.weekly_plan_revisions r where r.id = revision_id));
create policy weekly_goal_link_read on public.weekly_plan_goal_links for select to authenticated
  using (exists (select 1 from public.weekly_plan_objectives o where o.id = objective_id));
create policy weekly_task_link_read on public.weekly_plan_task_links for select to authenticated
  using (exists (select 1 from public.weekly_plan_items i where i.id = item_id));

revoke all on public.weekly_plan_supervisors, public.weekly_plans, public.weekly_plan_revisions,
  public.weekly_plan_objectives, public.weekly_plan_items, public.weekly_plan_goal_links,
  public.weekly_plan_task_links from public, anon, authenticated, service_role;
grant select on public.weekly_plan_supervisors, public.weekly_plans, public.weekly_plan_revisions,
  public.weekly_plan_objectives, public.weekly_plan_items, public.weekly_plan_goal_links,
  public.weekly_plan_task_links to authenticated;
revoke all on function private.weekly_plan_contains_date(date,date), private.weekly_plan_check_supervisor(),
  private.weekly_plan_keep_identity(), private.weekly_plan_eligible_assignee(uuid,uuid,uuid),
  private.weekly_plan_guard_content(), private.weekly_plan_guard_revision(),
  private.is_responsible_weekly_plan_supervisor(uuid) from public, anon, authenticated, service_role;
grant execute on function private.is_responsible_weekly_plan_supervisor(uuid) to authenticated;
commit;
