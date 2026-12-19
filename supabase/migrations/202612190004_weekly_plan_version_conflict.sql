-- A client's expected revision is immutable throughout an HTTP request.
-- Keep PostgreSQL serialization errors available to the transaction runner.
-- CREATE OR REPLACE preserves the existing owners, signatures and grants.
begin;

create or replace function private.lock_weekly_plan_revision(p_revision_id uuid, p_expected_version bigint, p_management boolean)
returns public.weekly_plan_revisions language plpgsql set search_path = '' as $$
declare
  revision public.weekly_plan_revisions;
begin
  select r.* into revision from public.weekly_plan_revisions r where r.id = p_revision_id
    and case when p_management then r.submitted_at is not null and public.current_profile_role() = 'management'
      else private.is_responsible_weekly_plan_supervisor(r.plan_id) end
    for update;
  if not found then raise exception 'Weekly revision unavailable' using errcode = '42501'; end if;
  if revision.version is distinct from p_expected_version then
    raise exception 'WEEKLY_PLAN_VERSION_CONFLICT' using errcode = 'PT409';
  end if;
  return revision;
end;
$$;

create or replace function public.approve_weekly_plan(p_revision_id uuid, p_expected_version bigint, p_request_id uuid)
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
  if revision.version <> p_expected_version then
    raise exception 'WEEKLY_PLAN_VERSION_CONFLICT' using errcode = 'PT409';
  end if;
  if revision.decision is not null then raise exception 'Revision already reviewed' using errcode='23514'; end if;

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

commit;
