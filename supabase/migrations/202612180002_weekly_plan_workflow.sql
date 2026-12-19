begin;

alter table public.weekly_plan_revisions
  add column version bigint not null default 1 check (version > 0);

-- A draft can be saved while its weekday picker is still empty. Submission
-- already requires a real occurrence; the RPC also checks every selected day.
alter table public.weekly_plan_items drop constraint weekly_plan_items_check2,
  add constraint weekly_plan_items_weekday_selection check (
    (schedule = 'weekdays' and (weekday_mask is null or weekday_mask between 1 and 127))
    or (schedule <> 'weekdays' and weekday_mask is null)
  );

-- Prefer an explicit designation. Bootstrap only the unambiguous case, using
-- the same active department membership predicate as task routing.
create function private.require_weekly_plan_creator(p_department_id uuid)
returns uuid language plpgsql set search_path = '' as $$
declare
  actor uuid := auth.uid();
  designated uuid;
begin
  if public.current_profile_role() is distinct from 'department_supervisor'::public.app_role
     or not public.is_profile_department_member(actor, p_department_id) then
    raise exception 'Department supervisor required' using errcode = '42501';
  end if;
  select supervisor_id into designated from public.weekly_plan_supervisors
    where department_id = p_department_id for share;
  if not found then
    if (select count(*) from public.profiles p where p.is_active and p.role = 'department_supervisor'
          and public.is_profile_department_member(p.id, p_department_id)) <> 1 then
      raise exception 'Responsible supervisor must be designated for this department' using errcode = '23514';
    end if;
    insert into public.weekly_plan_supervisors(department_id, supervisor_id) values (p_department_id, actor)
      on conflict (department_id) do nothing;
    select supervisor_id into strict designated from public.weekly_plan_supervisors
      where department_id = p_department_id for share;
  end if;
  if designated is distinct from actor then
    raise exception 'Responsible supervisor required' using errcode = '42501';
  end if;
  return actor;
end;
$$;

-- Never expose the existence/version of a draft to management or another
-- department. All mutations of existing content serialize on this row.
create function private.lock_weekly_plan_revision(p_revision_id uuid, p_expected_version bigint, p_management boolean)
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
    raise exception 'Weekly plan version conflict' using errcode = '40001';
  end if;
  return revision;
end;
$$;

-- Both a routine import and a new review round get fresh row IDs. The single
-- date is matched by weekday, so a missing day in a partial week stays NULL.
create function private.copy_weekly_plan_items(
  p_source uuid, p_source_objective uuid, p_target uuid, p_target_objective uuid,
  p_department uuid, p_supervisor uuid, p_week_start date
) returns void language sql set search_path = '' as $$
  insert into public.weekly_plan_items
    (revision_id, objective_id, position, title, assignee_id, schedule, execution_date, weekday_mask)
  select p_target, p_target_objective, i.position, i.title,
    case when private.weekly_plan_eligible_assignee(i.assignee_id, p_supervisor, p_department) then i.assignee_id end,
    i.schedule,
    (select p_week_start + n from generate_series(0,6) n
      where extract(dow from p_week_start + n) = extract(dow from i.execution_date)
        and private.weekly_plan_contains_date(p_week_start, p_week_start + n)),
    i.weekday_mask
  from public.weekly_plan_items i
  where i.objective_id is not distinct from p_source_objective and i.revision_id = coalesce(p_source, (
    -- Resolve the source and read its rows in one snapshot even during a save.
    select latest.id from public.weekly_plans p
    cross join lateral (select r.id from public.weekly_plan_revisions r where r.plan_id = p.id
      order by r.revision_no desc limit 1) latest
    where p.department_id = p_department and p.week_start < p_week_start
      and exists (select 1 from public.weekly_plan_items routine
        where routine.revision_id = latest.id and routine.objective_id is null)
    order by p.week_start desc limit 1))
$$;

create function public.create_weekly_plan(p_department_id uuid, p_week_start date, p_copy_routines boolean default false)
returns public.weekly_plan_revisions language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := private.require_weekly_plan_creator(p_department_id);
  plan_id uuid;
  draft public.weekly_plan_revisions;
begin
  insert into public.weekly_plans(department_id, week_start) values (p_department_id, p_week_start) returning id into plan_id;
  insert into public.weekly_plan_revisions(plan_id, revision_no, prepared_by) values (plan_id, 1, actor) returning * into draft;
  if p_copy_routines then
    perform private.copy_weekly_plan_items(null, null, draft.id, null, p_department_id, actor, p_week_start);
  end if;
  return draft;
end;
$$;

-- The save RPC accepts the entire editor content. IDs are generated for new
-- rows. A supplied ID must identify an existing row in this same draft.
create function private.save_weekly_plan_item(p_revision uuid, p_objective uuid, p_position integer, p_item jsonb)
returns uuid language plpgsql set search_path = '' as $$
declare
  item_id uuid := (p_item->>'id')::uuid;
  item_title text := btrim(p_item->>'title');
  assignee uuid := (p_item->>'assignee_id')::uuid;
  mode text := case when p_objective is not null then 'single' else p_item->>'schedule' end;
  on_date date := (p_item->>'execution_date')::date;
  days smallint := (p_item->>'weekday_mask')::smallint;
begin
  if jsonb_typeof(p_item) is distinct from 'object' or jsonb_typeof(p_item->'title') is distinct from 'string'
     or p_item - array['id','title','assignee_id','schedule','execution_date','weekday_mask'] <> '{}'::jsonb
     or (p_objective is not null and p_item ? 'schedule' and p_item->>'schedule' is distinct from 'single') then
    raise exception 'Invalid weekly item payload' using errcode = '22023';
  end if;
  if item_id is null then
    insert into public.weekly_plan_items(revision_id, objective_id, position, title, assignee_id, schedule, execution_date, weekday_mask)
      values (p_revision, p_objective, p_position, item_title, assignee, mode, on_date, days) returning id into item_id;
  else
    update public.weekly_plan_items set objective_id = p_objective, position = p_position, title = item_title,
      assignee_id = assignee, schedule = mode, execution_date = on_date, weekday_mask = days
      where revision_id = p_revision and id = item_id;
    if not found then raise exception 'Unknown item in draft' using errcode = '22023'; end if;
  end if;
  return item_id;
end;
$$;

create function public.save_weekly_plan_draft(p_revision_id uuid, p_expected_version bigint, p_objectives jsonb, p_routines jsonb)
returns public.weekly_plan_revisions language plpgsql security definer set search_path = '' as $$
declare
  draft public.weekly_plan_revisions := private.lock_weekly_plan_revision(p_revision_id, p_expected_version, false);
  obj record;
  item record;
  obj_id uuid;
  item_id uuid;
  kept_objectives uuid[] := '{}';
  kept_items uuid[] := '{}';
begin
  if draft.prepared_by <> auth.uid() or draft.submitted_at is not null then
    raise exception 'Only the author can edit an open draft' using errcode = '42501';
  end if;
  if jsonb_typeof(p_objectives) is distinct from 'array' or jsonb_typeof(p_routines) is distinct from 'array' then
    raise exception 'Both objectives and routines arrays are required' using errcode = '22023';
  end if;
  for obj in select * from jsonb_array_elements(p_objectives) with ordinality as o(body, pos) loop
    if jsonb_typeof(obj.body) is distinct from 'object' or jsonb_typeof(obj.body->'title') is distinct from 'string'
       or jsonb_typeof(obj.body->'tasks') is distinct from 'array'
       or obj.body - array['id','title','owner_id','tasks'] <> '{}'::jsonb then
      raise exception 'Invalid objective payload' using errcode = '22023';
    end if;
    obj_id := (obj.body->>'id')::uuid;
    if obj_id is null then
      insert into public.weekly_plan_objectives(revision_id, position, title, owner_id)
        values (draft.id, obj.pos - 1, btrim(obj.body->>'title'), (obj.body->>'owner_id')::uuid) returning id into obj_id;
    else
      update public.weekly_plan_objectives set position = obj.pos - 1, title = btrim(obj.body->>'title'),
        owner_id = (obj.body->>'owner_id')::uuid where revision_id = draft.id and id = obj_id;
      if not found then raise exception 'Unknown objective in draft' using errcode = '22023'; end if;
    end if;
    if obj_id = any(kept_objectives) then raise exception 'Duplicate objective ID' using errcode = '22023'; end if;
    kept_objectives := array_append(kept_objectives, obj_id);
    for item in select * from jsonb_array_elements(obj.body->'tasks') with ordinality as t(body, pos) loop
      item_id := private.save_weekly_plan_item(draft.id, obj_id, (item.pos - 1)::integer, item.body);
      kept_items := array_append(kept_items, item_id);
    end loop;
  end loop;
  for item in select * from jsonb_array_elements(p_routines) with ordinality as t(body, pos) loop
    item_id := private.save_weekly_plan_item(draft.id, null, (item.pos - 1)::integer, item.body);
    kept_items := array_append(kept_items, item_id);
  end loop;
  if exists (select 1 from unnest(kept_items) x group by x having count(*) > 1) then
    raise exception 'Duplicate item ID' using errcode = '22023';
  end if;
  delete from public.weekly_plan_items where revision_id = draft.id and id <> all(kept_items);
  delete from public.weekly_plan_objectives where revision_id = draft.id and id <> all(kept_objectives);
  update public.weekly_plan_revisions set version = version + 1 where id = draft.id returning * into draft;
  return draft;
end;
$$;

create function public.submit_weekly_plan(p_revision_id uuid, p_expected_version bigint)
returns public.weekly_plan_revisions language plpgsql security definer set search_path = '' as $$
declare
  draft public.weekly_plan_revisions := private.lock_weekly_plan_revision(p_revision_id, p_expected_version, false);
  available_days integer;
begin
  if draft.prepared_by <> auth.uid() or draft.submitted_at is not null then
    raise exception 'Only the author can submit an open draft' using errcode = '42501';
  end if;
  select bit_or(1 << extract(dow from p.week_start + n)::integer) into available_days
    from public.weekly_plans p cross join generate_series(0,6) n
    where p.id = draft.plan_id and private.weekly_plan_contains_date(p.week_start, p.week_start + n);
  if exists (select 1 from public.weekly_plan_items i where i.revision_id = draft.id
      and i.schedule = 'weekdays' and (i.weekday_mask & available_days) <> i.weekday_mask) then
    raise exception 'Correct selected weekdays unavailable in this week' using errcode = '23514';
  end if;
  -- Foundation trigger rechecks contents, authorship, owners and active assignees.
  update public.weekly_plan_revisions set version = version + 1, submitted_at = clock_timestamp()
    where id = draft.id returning * into draft;
  return draft;
end;
$$;

create function public.return_weekly_plan(p_revision_id uuid, p_expected_version bigint, p_reason text)
returns public.weekly_plan_revisions language plpgsql security definer set search_path = '' as $$
declare
  revision public.weekly_plan_revisions := private.lock_weekly_plan_revision(p_revision_id, p_expected_version, true);
begin
  if revision.decision is not null then raise exception 'Revision already reviewed' using errcode = '23514'; end if;
  update public.weekly_plan_revisions set version = version + 1, decision = 'returned',
    reviewed_by = auth.uid(), reviewed_at = clock_timestamp(), review_note = btrim(p_reason)
    where id = revision.id returning * into revision;
  return revision;
end;
$$;

create function public.revise_returned_weekly_plan(p_revision_id uuid, p_expected_version bigint)
returns public.weekly_plan_revisions language plpgsql security definer set search_path = '' as $$
declare
  source public.weekly_plan_revisions := private.lock_weekly_plan_revision(p_revision_id, p_expected_version, false);
  plan public.weekly_plans;
  draft public.weekly_plan_revisions;
  obj public.weekly_plan_objectives;
  new_objective_id uuid;
begin
  if source.decision is distinct from 'returned' then
    raise exception 'A returned review is required' using errcode = '23514';
  end if;
  select * into strict plan from public.weekly_plans where id = source.plan_id;
  insert into public.weekly_plan_revisions(plan_id, revision_no, prepared_by)
    values (plan.id, source.revision_no + 1, auth.uid()) returning * into draft;
  for obj in select * from public.weekly_plan_objectives where revision_id = source.id loop
    insert into public.weekly_plan_objectives(revision_id, position, title, owner_id)
      values (draft.id, obj.position, obj.title,
        (select id from public.profiles where id = obj.owner_id and is_active and department_id = plan.department_id))
      returning id into new_objective_id;
    perform private.copy_weekly_plan_items(source.id, obj.id, draft.id, new_objective_id,
      plan.department_id, draft.prepared_by, plan.week_start);
  end loop;
  perform private.copy_weekly_plan_items(source.id, null, draft.id, null, plan.department_id, draft.prepared_by, plan.week_start);
  return draft;
end;
$$;

revoke all on function private.require_weekly_plan_creator(uuid), private.lock_weekly_plan_revision(uuid,bigint,boolean),
  private.copy_weekly_plan_items(uuid,uuid,uuid,uuid,uuid,uuid,date), private.save_weekly_plan_item(uuid,uuid,integer,jsonb)
  from public, anon, authenticated, service_role;
revoke all on function public.create_weekly_plan(uuid,date,boolean), public.save_weekly_plan_draft(uuid,bigint,jsonb,jsonb),
  public.submit_weekly_plan(uuid,bigint), public.return_weekly_plan(uuid,bigint,text), public.revise_returned_weekly_plan(uuid,bigint)
  from public, anon, authenticated, service_role;
grant execute on function public.create_weekly_plan(uuid,date,boolean), public.save_weekly_plan_draft(uuid,bigint,jsonb,jsonb),
  public.submit_weekly_plan(uuid,bigint), public.return_weekly_plan(uuid,bigint,text), public.revise_returned_weekly_plan(uuid,bigint)
  to authenticated;
commit;
