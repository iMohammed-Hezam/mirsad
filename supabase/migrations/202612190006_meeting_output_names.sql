-- Install as the foundation owner. CREATE on private/public may be temporary;
-- runtime needs USAGE and access to the existing dependencies, never schema CREATE.
begin;
set local search_path = pg_catalog;
do $$
declare
  owner_name name := (select relowner::regrole::text from pg_class where oid='private.meeting_outputs'::regclass);
begin
  if owner_name not in ('postgres','supabase_admin') or not pg_has_role(current_user,owner_name,'SET')
     or exists (select from pg_roles where rolname in ('anon','authenticated','authenticator','service_role')
                and pg_has_role(oid,owner_name,'MEMBER')) then
    raise exception using errcode='42501',message='Meeting naming requires the trusted foundation owner';
  end if;
  execute format('set local role %I',owner_name);
  if not has_schema_privilege(current_user,'private','CREATE') or not has_schema_privilege(current_user,'public','CREATE')
     or not has_schema_privilege(current_user,'private','USAGE') or not has_schema_privilege(current_user,'public','USAGE')
     or not has_schema_privilege(current_user,'auth','USAGE')
     or not has_function_privilege(current_user,'auth.uid()','EXECUTE')
     or not has_function_privilege(current_user,'private.meeting_output_supervisor_department()','EXECUTE')
     or not has_function_privilege(current_user,'private.meeting_output_is_management()','EXECUTE')
     or not has_column_privilege(current_user,'public.profiles','full_name','SELECT')
     or exists (select from unnest(array['name','display_order','is_active','id']) col
                where not has_column_privilege(current_user,'public.departments',col,'SELECT'))
     or exists (select from pg_class where oid in ('private.meeting_output_copies'::regclass,
         'private.meeting_output_points'::regclass,'private.meeting_output_request_receipts'::regclass)
         and relowner<>current_user::regrole) then
    raise exception using errcode='42501',message='Meeting naming installation privileges missing';
  end if;
end $$;

-- Freeze workflow writes while seeding only meetings that already became public.
lock table private.meeting_outputs, private.meeting_output_copies in access exclusive mode;

create function private.meeting_name_normalize(value text) returns text
language sql immutable parallel safe security invoker set search_path='' as $$
  select nullif(btrim(value,U&'\0009\000A\000B\000C\000D\0020\0085\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000'),'')
$$;
alter table private.meeting_output_copies add column meeting_name text
  check (meeting_name is not distinct from private.meeting_name_normalize(meeting_name));

-- No global sequence: a draft or aborted transaction must not consume a number.
create table private.meeting_name_counters (
  department_id uuid not null references public.departments(id) on delete restrict,
  week_start date not null,
  last_ordinal bigint not null check(last_ordinal>0),
  primary key(department_id,week_start)
);
create table private.meeting_name_ordinals (
  meeting_id uuid primary key references private.meeting_outputs(id) on delete restrict,
  department_id uuid not null,
  week_start date not null,
  public_ordinal bigint not null check(public_ordinal>0),
  foreign key(department_id,week_start) references private.meeting_name_counters on delete restrict,
  unique(department_id,week_start,public_ordinal)
);
alter table private.meeting_name_counters enable row level security;
alter table private.meeting_name_ordinals enable row level security;
revoke all on private.meeting_name_counters,private.meeting_name_ordinals
  from public,anon,authenticated,authenticator,service_role;

-- Repeated submissions replace older timestamps. Use the immutable creation
-- timestamp and UUID to order existing public meetings once at installation.
insert into private.meeting_name_counters
  select department_id,week_start,count(*) from private.meeting_outputs
  where submission_no>0 group by department_id,week_start;
insert into private.meeting_name_ordinals
  select id,department_id,week_start,
    row_number() over(partition by department_id,week_start order by created_at,id)
  from private.meeting_outputs where submission_no>0;

create function private.meeting_name_assign() returns trigger
language plpgsql security invoker set search_path='' as $$
declare number bigint;
begin
  insert into private.meeting_name_counters as counter values(new.department_id,new.week_start,1)
  on conflict(department_id,week_start) do update set last_ordinal=counter.last_ordinal+1
  returning last_ordinal into number;
  insert into private.meeting_name_ordinals values(new.id,new.department_id,new.week_start,number);
  return null;
end $$;
create trigger meeting_name_first_submission after update on private.meeting_outputs
for each row when(old.submission_no=0 and new.submission_no=1)
execute function private.meeting_name_assign();

create function private.meeting_name_guard_ordinal() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  raise exception using errcode='23514',message='A public meeting ordinal is permanent';
end $$;
create trigger meeting_name_fixed_ordinal before update or delete on private.meeting_name_ordinals
for each row execute function private.meeting_name_guard_ordinal();

create function private.meeting_name_display(custom_name text,number bigint,week_number integer) returns text
language sql immutable parallel safe security invoker set search_path='' as $$
  select coalesce(custom_name,
    case when number is null then 'مسودة اجتماع'
         else 'مخرجات الاجتماع ' || coalesce(
           (array['الأول','الثاني','الثالث','الرابع','الخامس','السادس','السابع','الثامن','التاسع','العاشر'])
             [case when number between 1 and 10 then number::int end],'رقم '||number::text)
    end || ' – الأسبوع ' || week_number::text)
$$;

create or replace function private.meeting_output_guard_copy()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  head private.meeting_outputs%rowtype;
  number bigint;
  week_number integer;
  returned private.meeting_output_copies%rowtype;
begin
  if tg_op = 'INSERT' then
    if new.kind <> 'working' then
      raise exception using errcode='23514', message='A frozen snapshot must be promoted from its source';
    end if;
    return new;
  end if;

  select * into strict head from private.meeting_outputs where id=old.output_id for update;
  if tg_op = 'DELETE' then
    if old.kind='submitted' and old.reviewed_at is null then
      raise exception using errcode='23514', message='A pending submission must be reviewed';
    end if;
    if old.kind='approved' then
      raise exception using errcode='23514', message='An approved meeting cannot be deleted';
    end if;
    return old;
  end if;

  if new.output_id <> old.output_id then
    raise exception using errcode='23514', message='Meeting copy identity is fixed';
  end if;
  if old.kind='working' and new.kind='working' then
    return new;
  end if;
  if new.meeting_name is distinct from old.meeting_name or new.meeting_date is distinct from old.meeting_date or new.updated_at is distinct from old.updated_at then
    raise exception using errcode='23514', message='Frozen snapshot content and edit timestamp are immutable';
  end if;

  if old.kind='working' and new.kind='submitted' and head.review_state in ('unsubmitted','returned')
     and new.submission_no=head.submission_no+1 and new.submitted_by=old.owner_id and new.reviewed_at is null then
    if new.returned_diff is not null then
      raise exception using errcode='23514', message='The database computes the review comparison';
    end if;
    if head.review_state='returned' then
      select * into returned from private.meeting_output_copies where output_id=head.id and kind='submitted';
      if not found or returned.reviewed_at is null or returned.submission_no <> head.submission_no
         or new.baseline_submission_no is distinct from returned.submission_no
         or old.owner_id <> returned.submitted_by then
        raise exception using errcode='23514', message='Resubmission requires the latest returned source and its author';
      end if;
      new.returned_diff := private.meeting_output_returned_diff(head.id,returned.meeting_date,new.meeting_date);
      if new.meeting_name is distinct from returned.meeting_name then
        select public_ordinal into strict number from private.meeting_name_ordinals where meeting_id=head.id;
        week_number := public.operational_week_number(head.week_start);
        new.returned_diff := new.returned_diff || jsonb_build_object('meeting_name',jsonb_build_object(
          'previous',jsonb_build_object('meeting_name',returned.meeting_name,
            'display_name',private.meeting_name_display(returned.meeting_name,number,week_number)),
          'current',jsonb_build_object('meeting_name',new.meeting_name,
            'display_name',private.meeting_name_display(new.meeting_name,number,week_number))));
      end if;
      delete from private.meeting_output_copies where output_id=head.id and kind='submitted';
    elsif new.baseline_submission_no is not null then
      raise exception using errcode='23514', message='A first submission has no comparison baseline';
    end if;
    update private.meeting_outputs set review_state='pending',submission_no=new.submission_no where id=head.id;
    return new;
  end if;

  if old.kind='submitted' and old.reviewed_at is null and head.review_state='pending'
     and old.submission_no=head.submission_no and new.reviewed_at is not null
     and (new.submission_no,new.submitted_by,new.submitted_at) is not distinct from
         (old.submission_no,old.submitted_by,old.submitted_at)
     and new.returned_diff is null and new.baseline_submission_no is null then
    if new.kind='submitted' and new.return_note is not null then
      update private.meeting_outputs set review_state='returned' where id=head.id;
      return new;
    elsif new.kind='approved' then
      update private.meeting_outputs set review_state='approved'
      where id=head.id;
      return new;
    end if;
  end if;
  raise exception using errcode='23514', message='Invalid frozen snapshot change';
end
$$;

-- The result types grow. RESTRICT makes an unexpected dependent object abort the transaction.
drop function public.list_meeting_outputs(uuid,date,date,text,text,integer,integer);
drop function private.meeting_rpc_visible(uuid,uuid,uuid,date,date,text,text);

create function private.meeting_rpc_visible(scope_id uuid, meeting uuid, department uuid,
  target_week date, on_date date, state_filter text, search_text text)
returns table(meeting_id uuid,department_id uuid,week_start date,created_at timestamptz,review_state text,
  submission_no bigint,edit_version bigint,kind text,meeting_date date,
  meeting_name text,public_ordinal bigint,operational_week_number integer,display_name text)
-- SQL-standard body binds names/operators at install time (pg_catalog path).
-- INVOKER and no function-local GUC allow the planner to push page limits
-- and filters through this relation. Every calling definer pins its own path.
language sql stable security invoker
begin atomic
  select h.id,h.department_id,h.week_start,h.created_at,h.review_state,h.submission_no,
    case when scope_id is not null and (c.owner_id is not null or c.submitted_by=(select auth.uid())) then h.edit_version end,
    c.kind,c.meeting_date,c.meeting_name,o.public_ordinal,public.operational_week_number(h.week_start),
    private.meeting_name_display(c.meeting_name,o.public_ordinal,public.operational_week_number(h.week_start))
  from private.meeting_outputs h
  left join private.meeting_name_ordinals o on o.meeting_id=h.id
  cross join lateral (
    select slot.* from private.meeting_output_copies slot where slot.output_id=h.id and
      ((scope_id is not null and slot.kind='working' and slot.owner_id=(select auth.uid()))
       or slot.kind=case when h.review_state='approved' then 'approved' else 'submitted' end)
    order by (slot.kind='working') desc limit 1
  ) c
  where (scope_id is null or h.department_id=scope_id)
    and (scope_id is not null or h.review_state<>'unsubmitted')
    and (meeting is null or h.id=meeting) and (department is null or h.department_id=department)
    and (target_week is null or h.week_start=target_week) and (on_date is null or c.meeting_date=on_date)
    and (state_filter is null or h.review_state=state_filter)
    and (nullif(btrim(search_text),'') is null or strpos(lower(c.meeting_name),lower(btrim(search_text)))>0 or exists
      (select from private.meeting_output_points p where p.output_id=h.id and p.copy_kind=c.kind
       and (strpos(lower(p.title),lower(btrim(search_text)))>0 or strpos(lower(p.description),lower(btrim(search_text)))>0)));
end;

create function public.list_meeting_outputs(p_department_id uuid default null,p_week_start date default null,
  p_meeting_date date default null,p_state text default null,p_search text default null,
  p_limit integer default 25,p_offset integer default 0)
returns table(meeting_id uuid,department_id uuid,week_start date,created_at timestamptz,review_state text,
  submission_no bigint,edit_version bigint,kind text,meeting_date date,point_count bigint,
  meeting_name text,public_ordinal bigint,operational_week_number integer,display_name text)
language plpgsql stable security definer set search_path='' as $$
declare dep uuid := private.meeting_rpc_scope();
begin
  if p_limit is null or p_limit not between 1 and 100 or p_offset is null or p_offset<0
     or (p_state is not null and p_state not in ('unsubmitted','pending','approved','returned')) then
    raise exception using errcode='22023',message='VALIDATION_FAILED';
  end if;
  return query
    with page as materialized (
      select v.* from private.meeting_rpc_visible(dep,null,p_department_id,p_week_start,p_meeting_date,p_state,p_search) v
      order by v.week_start desc,v.created_at desc,v.meeting_id limit p_limit offset p_offset
    )
    select v.meeting_id,v.department_id,v.week_start,v.created_at,v.review_state,v.submission_no,
           v.edit_version,v.kind,v.meeting_date,(select count(*) from private.meeting_output_points p
                where p.output_id=v.meeting_id and p.copy_kind=v.kind),
           v.meeting_name,v.public_ordinal,v.operational_week_number,v.display_name from page v
    order by v.week_start desc,v.created_at desc,v.meeting_id;
end
$$;

create function public.create_meeting_output_with_name(p_week_start date,p_meeting_date date,p_request_id uuid,p_meeting_name text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  name text := private.meeting_name_normalize(p_meeting_name);
  args jsonb := jsonb_build_array(p_week_start,p_meeting_date)
    || case when name is null then '[]'::jsonb else jsonb_build_array(name) end;
  ctx record; meeting uuid;
begin
  select * into ctx from private.meeting_rpc_start('create',null,p_request_id,args);
  if ctx.replay is not null then return ctx.replay; end if;
  if p_week_start is null or p_meeting_date is null or not isfinite(p_meeting_date)
     or p_week_start not between date '2020-01-01' and date '2100-12-31' then
    raise exception using errcode='22023',message='VALIDATION_FAILED';
  end if;
  if p_week_start<>public.operational_week_start(extract(year from p_week_start)::int,public.operational_week_number(p_week_start)) then
    raise exception using errcode='22023',message='VALIDATION_FAILED';
  end if;
  insert into private.meeting_outputs(department_id,week_start) values(ctx.scope_id,p_week_start) returning id into meeting;
  insert into private.meeting_output_copies(output_id,kind,owner_id,meeting_date,meeting_name) values(meeting,'working',auth.uid(),p_meeting_date,name);
  return private.meeting_rpc_finish('create',meeting,p_request_id,args,jsonb_build_object('edit_version',0,'submission_no',0));
end
$$;

-- Keep the original callable signature and digest for existing clients and receipts.
create or replace function public.create_meeting_output(p_week_start date,p_meeting_date date,p_request_id uuid) returns jsonb
language sql security definer set search_path='' as $$
  select public.create_meeting_output_with_name(p_week_start,p_meeting_date,p_request_id,null)
$$;

create or replace function public.begin_meeting_output_edit(p_meeting_id uuid,p_request_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  args jsonb := '[]'; ctx record; h private.meeting_outputs%rowtype; version bigint;
begin
  select * into ctx from private.meeting_rpc_start('begin_edit',p_meeting_id,p_request_id,args);
  if ctx.replay is not null then return ctx.replay; end if;
  h := ctx.head;
  perform private.meeting_rpc_editable(h,h.edit_version);
  if h.review_state<>'returned' or exists(select from private.meeting_output_copies where output_id=h.id and kind='working') then
    raise exception using errcode='PT409',message='INVALID_TRANSITION';
  end if;
  insert into private.meeting_output_copies(output_id,kind,meeting_date,owner_id,meeting_name)
    select h.id,'working',c.meeting_date,auth.uid(),c.meeting_name from private.meeting_output_copies c
    where c.output_id=h.id and c.kind='submitted' and c.submitted_by=auth.uid() and c.reviewed_at is not null;
  if not found then raise exception using errcode='PT409',message='INVALID_TRANSITION'; end if;
  insert into private.meeting_output_points(output_id,copy_kind,point_id,position,title,description)
    select h.id,'working',p.point_id,p.position,p.title,p.description from private.meeting_output_points p
    where p.output_id=h.id and p.copy_kind='submitted';
  update private.meeting_outputs set edit_version=edit_version+1 where id=h.id returning edit_version into version;
  return private.meeting_rpc_finish('begin_edit',h.id,p_request_id,args,jsonb_build_object('edit_version',version,'submission_no',h.submission_no));
end
$$;

create function private.meeting_name_save(p_meeting_id uuid,p_expected_edit_version bigint,p_meeting_date date,
  p_points jsonb,p_request_id uuid,p_meeting_name text,p_set_name boolean) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare
  name text := private.meeting_name_normalize(p_meeting_name);
  args jsonb := jsonb_build_array(p_expected_edit_version,p_meeting_date,p_points)
    || case when p_set_name then jsonb_build_array(name) else '[]'::jsonb end;
  ctx record; h private.meeting_outputs%rowtype; mapping jsonb; version bigint;
  uuid_pattern constant text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
begin
  select * into ctx from private.meeting_rpc_start('save',p_meeting_id,p_request_id,args);
  if ctx.replay is not null then return ctx.replay; end if;
  h := ctx.head;
  perform private.meeting_rpc_editable(h,p_expected_edit_version);
  if not exists(select from private.meeting_output_copies where output_id=h.id and kind='working' and owner_id=auth.uid()) then
    raise exception using errcode='PT409',message='INVALID_TRANSITION';
  end if;
  if p_meeting_date is null or not isfinite(p_meeting_date) or jsonb_typeof(p_points) is distinct from 'array' then
    raise exception using errcode='22023',message='VALIDATION_FAILED';
  end if;
  if exists(select from jsonb_array_elements(p_points) e where jsonb_typeof(e)<>'object') then
    raise exception using errcode='22023',message='VALIDATION_FAILED';
  end if;
  if exists(select from jsonb_array_elements(p_points) e
    where e-array['title','description','point_id','client_id']<>'{}'::jsonb
      or jsonb_typeof(e->'title') is distinct from 'string' or e->>'title' !~ '[^[:space:]]'
      or (e ? 'description' and jsonb_typeof(e->'description') not in ('string','null'))
      or (e ? 'client_id')=(e ? 'point_id') or coalesce(e->>'client_id',e->>'point_id','') !~ uuid_pattern) then
    raise exception using errcode='22023',message='VALIDATION_FAILED';
  end if;
  if exists(select from jsonb_array_elements(p_points) e group by e ? 'client_id',
       coalesce(e->>'point_id',e->>'client_id')::uuid having count(*)>1)
     or exists(select from jsonb_array_elements(p_points) e where e ? 'point_id' and not exists
       (select from private.meeting_output_points p where p.output_id=h.id and p.copy_kind='working' and p.point_id=(e->>'point_id')::uuid)) then
    raise exception using errcode='22023',message='VALIDATION_FAILED';
  end if;
  update private.meeting_output_copies set meeting_date=p_meeting_date,updated_at=clock_timestamp(),
    meeting_name=case when p_set_name then name else meeting_name end
    where output_id=h.id and kind='working' and owner_id=auth.uid();
  delete from private.meeting_output_points p where p.output_id=h.id and p.copy_kind='working' and not exists
    (select from jsonb_array_elements(p_points) e where (e->>'point_id')::uuid=p.point_id);
  update private.meeting_output_points p set title=btrim(e->>'title'),description=nullif(btrim(e->>'description'),'')
    from jsonb_array_elements(p_points) e where p.output_id=h.id and p.copy_kind='working' and p.point_id=(e->>'point_id')::uuid;
  insert into private.meeting_output_points(output_id,copy_kind,title,description)
    select h.id,'working',btrim(e->>'title'),nullif(btrim(e->>'description'),'')
    from jsonb_array_elements(p_points) with ordinality input(e,ord) where e ? 'client_id' order by ord;
  -- Position allocation is serialized by the header. Pair the ordered input
  -- additions with exactly the server-generated point IDs from this save.
  select coalesce(jsonb_object_agg(src.client_id,dst.point_id),'{}'::jsonb) into mapping from
    (select e->>'client_id' as client_id,row_number() over(order by ord) as seq
     from jsonb_array_elements(p_points) with ordinality input(e,ord) where e ? 'client_id') src join
    (select point_id,row_number() over(order by position) as seq from private.meeting_output_points
     where output_id=h.id and copy_kind='working' and position>=h.next_position) dst using(seq);
  update private.meeting_outputs set edit_version=edit_version+1 where id=h.id returning edit_version into version;
  return private.meeting_rpc_finish('save',h.id,p_request_id,args,
    jsonb_build_object('submission_no',h.submission_no,'edit_version',version,'added_points',mapping));
end
$$;

create or replace function public.save_meeting_output_working(p_meeting_id uuid,p_expected_edit_version bigint,p_meeting_date date,
  p_points jsonb,p_request_id uuid) returns jsonb
language sql security definer set search_path='' as $$
  select private.meeting_name_save(p_meeting_id,p_expected_edit_version,p_meeting_date,p_points,p_request_id,null,false)
$$;

create function public.save_meeting_output_working_with_name(p_meeting_id uuid,p_expected_edit_version bigint,p_meeting_date date,
  p_points jsonb,p_request_id uuid,p_meeting_name text) returns jsonb
language sql security definer set search_path='' as $$
  select private.meeting_name_save(p_meeting_id,p_expected_edit_version,p_meeting_date,p_points,p_request_id,p_meeting_name,true)
$$;

revoke all on function private.meeting_name_normalize(text), private.meeting_name_display(text,bigint,integer),
  private.meeting_name_assign(), private.meeting_name_guard_ordinal(),
  private.meeting_name_save(uuid,bigint,date,jsonb,uuid,text,boolean),
  private.meeting_rpc_visible(uuid,uuid,uuid,date,date,text,text),
  public.list_meeting_outputs(uuid,date,date,text,text,integer,integer),
  public.create_meeting_output_with_name(date,date,uuid,text),
  public.save_meeting_output_working_with_name(uuid,bigint,date,jsonb,uuid,text)
  from public,anon,authenticated,authenticator,service_role;
grant execute on function public.list_meeting_outputs(uuid,date,date,text,text,integer,integer),
  public.create_meeting_output_with_name(date,date,uuid,text),
  public.save_meeting_output_working_with_name(uuid,bigint,date,jsonb,uuid,text) to authenticated;
commit;
