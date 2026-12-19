begin;

-- PostgreSQL runs BEFORE triggers alphabetically. Count the actual approval
-- state, including a manual insert auto-approved by the existing settings.
alter trigger goals_enforce_period_limit on public.goals rename to goals_validate_period_limit;

-- Keep a durable target ID as well as the live FK. The existing audited demo
-- cleanup physically deletes operational rows. Archiving/soft deletion keeps
-- the FK intact; physical deletion clears it without erasing provenance.
alter table public.weekly_plan_goal_links add column published_goal_id uuid;
update public.weekly_plan_goal_links set published_goal_id=goal_id;
alter table public.weekly_plan_goal_links
  alter column published_goal_id set not null, add unique (published_goal_id),
  alter column goal_id drop not null, add check (goal_id=published_goal_id),
  drop constraint weekly_plan_goal_links_goal_id_fkey,
  add foreign key (goal_id) references public.goals(id) on delete set null;
alter table public.weekly_plan_task_links add column published_task_id uuid;
update public.weekly_plan_task_links set published_task_id=task_id;
alter table public.weekly_plan_task_links
  alter column published_task_id set not null, add unique (published_task_id),
  alter column task_id drop not null, add check (task_id=published_task_id),
  drop constraint weekly_plan_task_links_task_id_fkey,
  add foreign key (task_id) references public.tasks(id) on delete set null;

-- One immutable receipt per revision and per request. Only the controlled RPC
-- can return it, after checking the current caller and the original request.
create table private.weekly_publications (
  request_id uuid primary key,
  revision_id uuid not null unique references public.weekly_plan_revisions(id),
  expected_version bigint not null,
  reviewer_id uuid not null references public.profiles(id),
  published_at timestamptz not null,
  goal_count integer not null default 0,
  task_count integer not null default 0
);
revoke all on private.weekly_publications from public, anon, authenticated, service_role;

-- The submission event is historical when management publishes a goal in
-- the same transaction. Keep it in the audit trail without asking management
-- to review a goal it just approved. Ordinary submission notifications retain
-- their existing trigger function and delivery rules.
create function private.is_publishing_weekly_goal(p_goal uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.weekly_plan_goal_links l
    join public.weekly_plan_objectives o on o.id=l.objective_id
    join private.weekly_publications pub on pub.revision_id=o.revision_id
    join public.weekly_plan_revisions r on r.id=pub.revision_id
    where l.goal_id=p_goal and pub.reviewer_id=auth.uid() and r.decision is null)
$$;
revoke all on function private.is_publishing_weekly_goal(uuid) from public, anon, authenticated, service_role;
drop trigger goal_approval_events_notify on public.goal_approval_events;
create trigger goal_approval_events_notify after insert on public.goal_approval_events for each row
  when (new.event_type <> 'submitted' or not private.is_publishing_weekly_goal(new.goal_id))
  execute function public.notify_goal_approval_event();

-- Use the receipt's decision time for a publication. A transaction may have
-- started before the underlying submission, which rules out now() for this event.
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
    insert into public.goal_approval_events (goal_id, event_type, actor_id, note, created_at)
    values (new.id, v_event, auth.uid(), new.approval_note,
      case when v_event='approved' and private.is_publishing_weekly_goal(new.id)
        then new.approved_at else now() end);
  end if;
  return new;
end;
$$;

-- Share the existing notification insert between the original single-task
-- caller and the publisher. Neither caller supplies an actor or recipient.
create function private.notify_created_task_assignees(p_tasks uuid[])
returns void language sql set search_path = '' as $$
  insert into public.notifications(notification_type, recipient_id, actor_id, goal_id, task_id, title, message, created_at)
  select 'task_assigned', p.id, auth.uid(), null, t.id, 'تم إسناد مهمة جديدة إليك',
    format('أُسندت إليك مهمة «%s».', t.title), a.created_at
  from public.tasks t join public.task_assignees a on a.task_id=t.id
  join public.profiles p on p.id=a.profile_id and p.is_active
  -- The single-task wrapper checks ownership; the publisher passes only its
  -- exact inserted IDs. Notifications identify the acting user in both paths.
  where t.id=any(p_tasks) and t.deleted_at is null and p.id<>auth.uid()
  on conflict do nothing
$$;
revoke all on function private.notify_created_task_assignees(uuid[]) from public, anon, authenticated, service_role;

create or replace function public.create_task_assignment_notifications(
  p_task_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_id uuid := auth.uid();
  v_actor_role public.app_role;
  v_task public.tasks%rowtype;
begin
  if v_actor_id is null then
    raise exception using
      errcode = '42501',
      message = 'يلزم تسجيل الدخول بحساب فعال.';
  end if;

  select profile.role
    into v_actor_role
  from public.profiles as profile
  where profile.id = v_actor_id
    and profile.is_active;

  if not found
     or v_actor_role not in (
       'department_supervisor'::public.app_role,
       'super_admin'::public.app_role
     )
     or (
       v_actor_role = 'super_admin'::public.app_role
       and not public.has_active_support_access(v_actor_id)
     ) then
    raise exception using
      errcode = '42501',
      message = 'ليس لديك صلاحية إنشاء إشعارات إسناد لهذه المهمة.';
  end if;

  select task.*
    into v_task
  from public.tasks as task
  where task.id = p_task_id
    and task.created_by = v_actor_id
    and task.deleted_at is null;

  if not found then
    raise exception using
      errcode = '42501',
      message = 'المهمة غير متاحة لإنشاء إشعارات الإسناد.';
  end if;

  perform private.notify_created_task_assignees(array[v_task.id]);
end;
$$;

create or replace function public.validate_task_assignee_scope()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_routing_allowed boolean := coalesce(
    current_setting('mirsad.task_routing_transition', true) = 'allowed',
    false
  );
begin
  if v_routing_allowed and exists (
    select 1
    from public.tasks as task
    join public.profiles as profile on profile.id = new.profile_id
    where task.id = new.task_id
      and profile.is_active
      and profile.role in ('department_supervisor', 'employee')
      and public.is_profile_department_member(profile.id, task.executing_department_id)
  ) then
    return new;
  end if;
  if tg_op = 'INSERT' and public.current_profile_role() = 'management' and exists (
    select 1 from public.weekly_plan_task_links l
    join public.weekly_plan_items i on i.id=l.item_id
    join public.weekly_plan_revisions r on r.id=i.revision_id
    join private.weekly_publications receipt on receipt.revision_id=r.id
    join public.weekly_plans plan on plan.id=r.plan_id
    join public.tasks t on t.id=l.task_id
    where l.task_id=new.task_id and i.assignee_id=new.profile_id and receipt.reviewer_id=auth.uid()
      and r.submitted_at is not null and r.decision is null and t.created_by=r.prepared_by and t.reviewed_by=receipt.reviewer_id
      and t.responsible_supervisor_id=r.prepared_by and t.department_id=plan.department_id
      and t.executing_department_id=plan.department_id and t.requesting_department_id=plan.department_id
      and private.weekly_plan_eligible_assignee(new.profile_id,r.prepared_by,plan.department_id)
  ) then
    return new;
  end if;
  if not coalesce(public.is_valid_task_assignee(new.task_id, new.profile_id), false) then
    raise exception using errcode = '23514', message = 'المستخدم غير فعال أو خارج نطاق إسناد المهام المسموح.';
  end if;
  return new;
end;
$$;

create function public.approve_weekly_plan(p_revision_id uuid, p_expected_version bigint, p_request_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  revision public.weekly_plan_revisions;
  plan public.weekly_plans;
  receipt private.weekly_publications;
  goal_approval boolean;
  has_objectives boolean;
  period_year integer;
  week_no integer;
  week_end date;
  prior_transition text := current_setting('mirsad.goal_approval_transition',true);
  obj public.weekly_plan_objectives;
  goal_id_new uuid;
  task_ids uuid[];
  count_goals integer := 0;
  count_tasks integer;
  expected_tasks integer;
begin
  if actor is null or public.current_profile_role() is distinct from 'management'::public.app_role then
    raise exception 'Active management reviewer required' using errcode='42501';
  end if;
  if p_revision_id is null or p_expected_version is null or p_request_id is null then
    raise exception 'Revision, version and request ID required' using errcode='22023';
  end if;

  -- All actions on this revision share the same row lock (including return).
  -- An exact retry checks the receipt before the old version is rejected.
  select r.* into revision from public.weekly_plan_revisions r
  join public.weekly_plans p on p.id=r.plan_id
  where r.id=p_revision_id and r.submitted_at is not null and public.can_read_department(p.department_id)
  for update of r;
  if not found then raise exception 'Weekly revision unavailable' using errcode='42501'; end if;
  select * into strict plan from public.weekly_plans where id=revision.plan_id;
  perform 1 from public.departments where id=plan.department_id and is_active for share;
  if not found then raise exception 'Department unavailable' using errcode='42501'; end if;

  -- Hold the rows from which authorization and eligibility are derived until
  -- commit. The order is shared by publications even across departments.
  perform p.id from public.profiles p where p.id in (
    select actor union select revision.prepared_by union
    select owner_id from public.weekly_plan_objectives where revision_id=revision.id union
    select assignee_id from public.weekly_plan_items where revision_id=revision.id
  ) order by p.id for share;
  if public.current_profile_role() is distinct from 'management'::public.app_role
     or exists (select 1 from public.weekly_plan_revisions r where r.plan_id=plan.id and r.prepared_by=actor) then
    raise exception 'Independent management reviewer required' using errcode='42501';
  end if;
  select exists(select 1 from public.weekly_plan_objectives where revision_id=revision.id) into has_objectives;
  if has_objectives then
    select goal_approval_enabled into strict goal_approval from public.system_settings where singleton for share;
    perform 1 from public.goal_approvers where profile_id=actor for share;
    if goal_approval and not public.is_goal_approver(actor) then
      raise exception 'Goal approval authorization required' using errcode='42501';
    end if;
  end if;

  select * into receipt from private.weekly_publications where request_id=p_request_id;
  if found then
    if (receipt.revision_id,receipt.expected_version,receipt.reviewer_id)
       is distinct from (revision.id,p_expected_version,actor) then
      raise exception 'Conflicting publication request' using errcode='23505';
    end if;
    return to_jsonb(receipt);
  end if;
  if revision.decision is not null then raise exception 'Revision already reviewed' using errcode='23514'; end if;
  if revision.version<>p_expected_version then raise exception 'Weekly plan version conflict' using errcode='40001'; end if;

  perform pd.id from public.profile_departments pd where pd.department_id=plan.department_id
    and (pd.profile_id=revision.prepared_by or pd.profile_id in (
      select assignee_id from public.weekly_plan_items where revision_id=revision.id))
    order by pd.profile_id for share;
  perform 1 from public.weekly_plan_supervisors s join public.profiles p on p.id=s.supervisor_id
    where s.department_id=plan.department_id and s.supervisor_id=revision.prepared_by
      and p.role='department_supervisor' and public.is_profile_department_member(p.id,s.department_id) for share of s;
  if not found then raise exception 'Responsible supervisor no longer eligible' using errcode='23514'; end if;
  if exists (select 1 from public.weekly_plan_objectives o where o.revision_id=revision.id and not exists (
       select 1 from public.profiles p where p.id=o.owner_id and p.is_active and p.department_id=plan.department_id))
     or exists (select 1 from (select distinct assignee_id from public.weekly_plan_items where revision_id=revision.id) a
       where not private.weekly_plan_eligible_assignee(a.assignee_id,revision.prepared_by,plan.department_id)) then
    raise exception 'Objective owner or task assignee no longer eligible' using errcode='23514';
  end if;

  period_year := extract(year from plan.week_start);
  week_no := public.operational_week_number(plan.week_start);
  week_end := public.operational_week_end(period_year,week_no);
  if not private.weekly_plan_contains_date(plan.week_start,week_end) then
    raise exception 'Operational week calendar parity required' using errcode='23514';
  end if;
  insert into private.weekly_publications(request_id,revision_id,expected_version,reviewer_id,published_at)
    values(p_request_id,revision.id,p_expected_version,actor,clock_timestamp()) returning * into receipt;

  for obj in select * from public.weekly_plan_objectives where revision_id=revision.id order by position,id loop
    -- The source author submitted the content. The session always remains the
    -- actual reviewer. Standalone goal operations and their triggers stay active.
    insert into public.goals(title,goal_type,year,quarter,month,week_number,department_id,owner_id,
      start_date,end_date,created_by,submitted_by,submitted_at,approved_by,approved_at)
    values(obj.title,'weekly',period_year,extract(quarter from plan.week_start),extract(month from plan.week_start),week_no,
      plan.department_id,obj.owner_id,plan.week_start,week_end,revision.prepared_by,revision.prepared_by,
      revision.submitted_at,actor,receipt.published_at) returning id into goal_id_new;
    insert into public.weekly_plan_goal_links(objective_id,goal_id,published_goal_id) values(obj.id,goal_id_new,goal_id_new);
    if goal_approval then
      -- Record the original submission, then let the normal approved transition
      -- record the reviewer and deliver the existing goal notifications.
      insert into public.goal_approval_events(goal_id,event_type,actor_id,created_at)
        values(goal_id_new,'submitted',revision.prepared_by,revision.submitted_at);
      perform set_config('mirsad.goal_approval_transition','allowed',true);
      update public.goals set approval_status='approved',submitted_by=revision.prepared_by,
        submitted_at=revision.submitted_at,approved_by=actor,approved_at=receipt.published_at,
        status=case when end_date<public.app_current_date() then 'not_achieved'::public.goal_status
                    else 'in_progress'::public.goal_status end
        where id=goal_id_new;
      perform set_config('mirsad.goal_approval_transition',coalesce(prior_transition,''),true);
    end if;
    count_goals := count_goals+1;
  end loop;

  with occurrences as materialized (
    select gen_random_uuid() task_id,i.id item_id,i.title,i.assignee_id,g.goal_id,plan.week_start+n execution_date
    from public.weekly_plan_items i left join public.weekly_plan_goal_links g on g.objective_id=i.objective_id
    cross join generate_series(0,week_end-plan.week_start) n
    where i.revision_id=revision.id and (i.schedule='daily'
      or (i.schedule='single' and i.execution_date=plan.week_start+n)
      or (i.schedule='weekdays' and (i.weekday_mask & (1 << extract(dow from plan.week_start+n)::integer))<>0))
  ), created as (
    insert into public.tasks(id,title,department_id,requesting_department_id,executing_department_id,
      responsible_supervisor_id,execution_mode,goal_id,planned_date,due_date,created_by,reviewed_by)
    select task_id,title,plan.department_id,plan.department_id,plan.department_id,revision.prepared_by,
      case when assignee_id=revision.prepared_by then 'self'::public.task_execution_mode
           else 'employee'::public.task_execution_mode end,goal_id,execution_date,execution_date,revision.prepared_by,actor
    from occurrences returning id
  ), linked as (
    insert into public.weekly_plan_task_links(item_id,execution_date,task_id,published_task_id)
      select o.item_id,o.execution_date,c.id,c.id from occurrences o join created c on c.id=o.task_id
      returning task_id
  )
  select (select count(*) from occurrences), count(*) into expected_tasks,count_tasks from linked;
  if expected_tasks=0 or count_tasks<>expected_tasks then
    raise exception 'Incomplete weekly task publication' using errcode='23514';
  end if;

  with assignments as (
    insert into public.task_assignees(task_id,profile_id)
      select l.task_id,i.assignee_id from public.weekly_plan_items i join public.weekly_plan_task_links l on l.item_id=i.id
      where i.revision_id=revision.id returning task_id
  ) select array_agg(task_id) into task_ids from assignments;
  if cardinality(task_ids) is distinct from count_tasks then raise exception 'Incomplete task assignments'; end if;
  perform private.notify_created_task_assignees(task_ids);

  update public.weekly_plan_revisions set decision='approved',reviewed_at=receipt.published_at,
    reviewed_by=actor,version=version+1 where id=revision.id;
  update private.weekly_publications set goal_count=count_goals,task_count=count_tasks
    where request_id=p_request_id returning * into receipt;
  return to_jsonb(receipt);
end;
$$;
revoke all on function public.approve_weekly_plan(uuid,bigint,uuid) from public,anon,authenticated,service_role;
grant execute on function public.approve_weekly_plan(uuid,bigint,uuid) to authenticated;

-- Replacing a definer function keeps its owner. Grant only the privileges
-- needed inside each existing caller, even when a different role runs 2.D.
do $permissions$
declare
  edge record;
  caller_owner name;
begin
  for edge in
    select p.proowner, calls.helper from (values
      ('public.record_goal_approval_transition()'::regprocedure,
       'private.is_publishing_weekly_goal(uuid)'::regprocedure),
      ('public.create_task_assignment_notifications(uuid)'::regprocedure,
       'private.notify_created_task_assignees(uuid[])'::regprocedure),
      ('public.validate_task_assignee_scope()'::regprocedure, null::regprocedure)
    ) as calls(caller, helper)
    join pg_catalog.pg_proc p on p.oid = calls.caller
  loop
    caller_owner := pg_catalog.pg_get_userbyid(edge.proowner);
    if exists (select 1 from pg_catalog.pg_roles r
               where r.rolname in ('anon','authenticated','authenticator','service_role')
                 and pg_catalog.pg_has_role(r.oid, edge.proowner, 'MEMBER')) then
      raise exception 'API role can assume internal function owner %', caller_owner;
    end if;
    if not pg_catalog.has_schema_privilege(edge.proowner, 'private', 'USAGE') then
      execute format('grant usage on schema private to %I', caller_owner);
    end if;
    if edge.helper is not null then
      if not pg_catalog.has_function_privilege(edge.proowner, edge.helper, 'EXECUTE') then
        execute format('grant execute on function %s to %I', edge.helper, caller_owner);
      end if;
    elsif not (pg_catalog.has_column_privilege(edge.proowner, 'private.weekly_publications', 'revision_id', 'SELECT')
           and pg_catalog.has_column_privilege(edge.proowner, 'private.weekly_publications', 'reviewer_id', 'SELECT')) then
      execute format('grant select (revision_id, reviewer_id) on private.weekly_publications to %I', caller_owner);
    end if;
  end loop;
end;
$permissions$;
commit;
