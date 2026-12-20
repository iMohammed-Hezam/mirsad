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
    raise exception using errcode='42501',message='Meeting workflow requires the trusted foundation owner';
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
    raise exception using errcode='42501',message='Meeting workflow installation privileges missing';
  end if;
end $$;

-- NULL scope means authenticated active management. All other unauthorized
-- sessions raise before any existence, count or receipt lookup.
create function private.meeting_rpc_scope() returns uuid
language plpgsql stable security invoker set search_path='' as $$
declare dep uuid;
begin
  dep := private.meeting_output_supervisor_department();
  if dep is null and not private.meeting_output_is_management() then
    raise exception using errcode='42501',message='FORBIDDEN';
  end if;
  return dep;
end $$;

create function public.get_meeting_output_context() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
  dep uuid := private.meeting_rpc_scope();
  today date := (statement_timestamp() at time zone 'Asia/Riyadh')::date;
begin
  return jsonb_build_object('role',case when dep is null then 'management' else 'department_supervisor' end,
    'department_id',dep,'today',today,'week_start',
    public.operational_week_start(extract(year from today)::integer,public.operational_week_number(today)));
end $$;

-- Single visibility rule shared by cards, search, counts, details and print.
-- Select the caller's one visible slot before applying date and point filters.
create function private.meeting_rpc_visible(scope_id uuid, meeting uuid, department uuid,
  target_week date, on_date date, state_filter text, search_text text)
returns table(meeting_id uuid,department_id uuid,week_start date,created_at timestamptz,review_state text,
  submission_no bigint,edit_version bigint,kind text,meeting_date date)
-- SQL-standard body binds names/operators at install time (pg_catalog path).
-- INVOKER and no function-local GUC allow the planner to push page limits
-- and filters through this relation. Every calling definer pins its own path.
language sql stable security invoker
begin atomic
  select h.id,h.department_id,h.week_start,h.created_at,h.review_state,h.submission_no,
    case when scope_id is not null and (c.owner_id is not null or c.submitted_by=(select auth.uid())) then h.edit_version end,
    c.kind,c.meeting_date
  from private.meeting_outputs h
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
    and (nullif(btrim(search_text),'') is null or exists
      (select from private.meeting_output_points p where p.output_id=h.id and p.copy_kind=c.kind
       and (strpos(lower(p.title),lower(btrim(search_text)))>0 or strpos(lower(p.description),lower(btrim(search_text)))>0)));
end;

create function public.list_meeting_output_departments(p_week_start date default null,p_meeting_date date default null,
  p_state text default null,p_search text default null)
returns table(department_id uuid,department_name text,meeting_count bigint,pending_count bigint,
  returned_count bigint,approved_count bigint)
language plpgsql stable security definer set search_path='' as $$
declare dep uuid := private.meeting_rpc_scope();
begin
  if p_state is not null and p_state not in ('unsubmitted','pending','approved','returned') then
    raise exception using errcode='22023',message='VALIDATION_FAILED';
  end if;
  return query
    select d.id,d.name,count(v.meeting_id),count(*) filter(where v.review_state='pending'),
      count(*) filter(where v.review_state='returned'),count(*) filter(where v.review_state='approved')
    from public.departments d left join private.meeting_rpc_visible(dep,null,dep,p_week_start,p_meeting_date,p_state,p_search) v
      on v.department_id=d.id
    where dep is null or dep=d.id group by d.id having d.is_active or count(v.meeting_id)>0
    order by d.display_order,d.name,d.id;
end $$;

create function public.list_meeting_outputs(p_department_id uuid default null,p_week_start date default null,
  p_meeting_date date default null,p_state text default null,p_search text default null,
  p_limit integer default 25,p_offset integer default 0)
returns table(meeting_id uuid,department_id uuid,week_start date,created_at timestamptz,review_state text,
  submission_no bigint,edit_version bigint,kind text,meeting_date date,point_count bigint)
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
    select v.*,(select count(*) from private.meeting_output_points p
                where p.output_id=v.meeting_id and p.copy_kind=v.kind) from page v
    order by v.week_start desc,v.created_at desc,v.meeting_id;
end $$;

create function private.meeting_rpc_detail(meeting uuid,approved_only boolean) returns jsonb
language plpgsql stable security invoker set search_path='' as $$
declare dep uuid := private.meeting_rpc_scope(); result jsonb;
begin
  if meeting is not null then
    select to_jsonb(v)||jsonb_build_object('department_name',d.name,'submitted_by',f.submitted_by,
      'submitted_by_name',author.full_name,'submitted_at',f.submitted_at,'reviewed_by',f.reviewed_by,
      'reviewed_by_name',reviewer.full_name,'reviewed_at',f.reviewed_at,'return_note',f.return_note,
      'baseline_submission_no',f.baseline_submission_no,'comparison',f.returned_diff,
      'points',coalesce((select jsonb_agg(jsonb_build_object('point_id',p.point_id,'position',p.position,
        'title',p.title,'description',p.description) order by p.position)
        from private.meeting_output_points p where p.output_id=v.meeting_id and p.copy_kind=v.kind),'[]'::jsonb))
    into result from private.meeting_rpc_visible(dep,meeting,null,null,null,null,null) v
    join public.departments d on d.id=v.department_id
    left join private.meeting_output_copies f on f.output_id=v.meeting_id
      and f.kind=case when v.review_state='approved' then 'approved' else 'submitted' end
    left join public.profiles author on author.id=f.submitted_by
    left join public.profiles reviewer on reviewer.id=f.reviewed_by
    where not approved_only or v.kind='approved';
  end if;
  if result is null then raise exception using errcode='PT404',message='NOT_FOUND'; end if;
  return result;
end $$;
create function public.get_meeting_output(p_meeting_id uuid) returns jsonb
language sql stable security definer set search_path='' as $$ select private.meeting_rpc_detail(p_meeting_id,false) $$;
create function public.get_approved_meeting_output(p_meeting_id uuid) returns jsonb
language sql stable security definer set search_path='' as $$ select private.meeting_rpc_detail(p_meeting_id,true) $$;

-- Every mutation takes its actor/request lock, then its authorized meeting
-- header lock, before inspecting versions or writing children. A receipt is
-- read under the same lock even for a create whose UUID was lost in transit.
create function private.meeting_rpc_start(op text,meeting uuid,request_key uuid,args jsonb)
returns table(scope_id uuid,head private.meeting_outputs,replay jsonb)
language plpgsql security invoker set search_path='' as $$
declare receipt private.meeting_output_request_receipts%rowtype; target uuid;
begin
  scope_id := private.meeting_rpc_scope();
  if (op in ('approve','return')) <> (scope_id is null) then
    raise exception using errcode='42501',message='FORBIDDEN';
  end if;
  if request_key is null or (op<>'create' and meeting is null) then
    raise exception using errcode='22023',message='VALIDATION_FAILED';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||'/'||request_key::text,0));
  select * into receipt from private.meeting_output_request_receipts r where r.actor_id=auth.uid() and r.request_id=request_key;
  target := coalesce(meeting,receipt.output_id);
  if target is not null then
    select h.* into head from private.meeting_outputs h where h.id=target and
      (case when scope_id is null then h.review_state<>'unsubmitted' else h.department_id=scope_id end) for update;
    if head.id is null or (scope_id is not null and not exists
      (select from private.meeting_output_copies c where c.output_id=target
       and (c.owner_id=auth.uid() or c.submitted_by=auth.uid()))) then
      raise exception using errcode='PT404',message='NOT_FOUND';
    end if;
  end if;
  -- A role/department change may have committed while waiting on either lock.
  if private.meeting_rpc_scope() is distinct from scope_id then
    raise exception using errcode='42501',message='FORBIDDEN';
  end if;
  if receipt.request_id is not null then
    if receipt.operation<>op or receipt.output_id<>target
       or receipt.request_digest<>encode(sha256(convert_to(args::text,'UTF8')),'hex') then
      raise exception using errcode='PT409',message='REQUEST_KEY_REUSED';
    end if;
    replay := jsonb_build_object('meeting_id',receipt.output_id)||receipt.result_meta;
    return next;
    return;
  end if;
  set constraints private.meeting_output_slots_on_header, private.meeting_output_slots_on_copy deferred;
  return next;
end $$;

create function private.meeting_rpc_finish(op text,meeting uuid,request_key uuid,args jsonb,meta jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
begin
  -- Evaluate the invoker constraint triggers while the trusted RPC owner is
  -- still effective. No notification side effects in this phase.
  set constraints private.meeting_output_slots_on_header, private.meeting_output_slots_on_copy immediate;
  insert into private.meeting_output_request_receipts(actor_id,request_id,operation,output_id,request_digest,result_meta)
    values(auth.uid(),request_key,op,meeting,encode(sha256(convert_to(args::text,'UTF8')),'hex'),meta);
  return jsonb_build_object('meeting_id',meeting)||meta;
end $$;

create function public.create_meeting_output(p_week_start date,p_meeting_date date,p_request_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  args jsonb := jsonb_build_array(p_week_start,p_meeting_date);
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
  insert into private.meeting_output_copies(output_id,kind,owner_id,meeting_date) values(meeting,'working',auth.uid(),p_meeting_date);
  return private.meeting_rpc_finish('create',meeting,p_request_id,args,jsonb_build_object('edit_version',0,'submission_no',0));
end $$;

create function private.meeting_rpc_editable(h private.meeting_outputs,expected bigint) returns void
language plpgsql security invoker set search_path='' as $$
begin
  if h.review_state='approved' then raise exception using errcode='PT409',message='FINAL_APPROVED'; end if;
  if h.review_state='pending' then raise exception using errcode='PT409',message='PENDING_LOCKED'; end if;
  if expected is null or expected<0 then raise exception using errcode='22023',message='VALIDATION_FAILED'; end if;
  if expected<>h.edit_version then raise exception using errcode='PT409',message='STALE_EDIT'; end if;
end $$;

create function public.begin_meeting_output_edit(p_meeting_id uuid,p_request_id uuid) returns jsonb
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
  insert into private.meeting_output_copies(output_id,kind,meeting_date,owner_id)
    select h.id,'working',c.meeting_date,auth.uid() from private.meeting_output_copies c
    where c.output_id=h.id and c.kind='submitted' and c.submitted_by=auth.uid() and c.reviewed_at is not null;
  if not found then raise exception using errcode='PT409',message='INVALID_TRANSITION'; end if;
  insert into private.meeting_output_points(output_id,copy_kind,point_id,position,title,description)
    select h.id,'working',p.point_id,p.position,p.title,p.description from private.meeting_output_points p
    where p.output_id=h.id and p.copy_kind='submitted';
  update private.meeting_outputs set edit_version=edit_version+1 where id=h.id returning edit_version into version;
  return private.meeting_rpc_finish('begin_edit',h.id,p_request_id,args,jsonb_build_object('edit_version',version,'submission_no',h.submission_no));
end $$;

-- Save a complete working body. Existing points carry point_id; newly added
-- points carry a caller-local client_id. Omission deletes an existing point.
create function public.save_meeting_output_working(p_meeting_id uuid,p_expected_edit_version bigint,p_meeting_date date,
  p_points jsonb,p_request_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  args jsonb := jsonb_build_array(p_expected_edit_version,p_meeting_date,p_points);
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
  update private.meeting_output_copies set meeting_date=p_meeting_date,updated_at=clock_timestamp()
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
end $$;

create function public.submit_meeting_output(p_meeting_id uuid,p_expected_edit_version bigint,p_request_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare args jsonb := jsonb_build_array(p_expected_edit_version); ctx record; h private.meeting_outputs%rowtype; version bigint;
begin
  select * into ctx from private.meeting_rpc_start('submit',p_meeting_id,p_request_id,args);
  if ctx.replay is not null then return ctx.replay; end if;
  h := ctx.head;
  perform private.meeting_rpc_editable(h,p_expected_edit_version);
  if not exists(select from private.meeting_output_copies where output_id=h.id and kind='working' and owner_id=auth.uid()) then
    raise exception using errcode='PT409',message='INVALID_TRANSITION';
  end if;
  if not exists(select from private.meeting_output_points where output_id=h.id and copy_kind='working') then
    raise exception using errcode='22023',message='VALIDATION_FAILED';
  end if;
  update private.meeting_output_copies set kind='submitted',owner_id=null,submitted_by=auth.uid(),
    submitted_at=clock_timestamp(),submission_no=h.submission_no+1,
    baseline_submission_no=case when h.review_state='returned' then h.submission_no end
    where output_id=h.id and kind='working' and owner_id=auth.uid();
  if not found then raise exception using errcode='PT409',message='INVALID_TRANSITION'; end if;
  update private.meeting_outputs set edit_version=edit_version+1 where id=h.id returning edit_version into version;
  return private.meeting_rpc_finish('submit',h.id,p_request_id,args,jsonb_build_object('submission_no',h.submission_no+1,'edit_version',version));
end $$;

create function public.review_meeting_output(p_meeting_id uuid,p_expected_submission_no bigint,p_decision text,
  p_return_note text,p_request_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare args jsonb := jsonb_build_array(p_expected_submission_no,p_decision,p_return_note); ctx record; h private.meeting_outputs%rowtype;
begin
  if p_decision is null or p_decision not in ('approve','return') then
    if private.meeting_rpc_scope() is not null then raise exception using errcode='42501',message='FORBIDDEN'; end if;
    raise exception using errcode='22023',message='VALIDATION_FAILED';
  end if;
  select * into ctx from private.meeting_rpc_start(p_decision,p_meeting_id,p_request_id,args);
  if ctx.replay is not null then return ctx.replay; end if;
  h := ctx.head;
  if p_expected_submission_no is null or p_expected_submission_no<1
     or (p_decision='return' and coalesce(p_return_note,'') !~ '[^[:space:]]')
     or (p_decision='approve' and p_return_note is not null) then
    raise exception using errcode='22023',message='VALIDATION_FAILED';
  end if;
  if h.review_state='approved' then raise exception using errcode='PT409',message='FINAL_APPROVED'; end if;
  if h.submission_no<>p_expected_submission_no then raise exception using errcode='PT409',message='STALE_SUBMISSION'; end if;
  if h.review_state<>'pending' then raise exception using errcode='PT409',message='INVALID_TRANSITION'; end if;
  update private.meeting_output_copies set kind=case when p_decision='approve' then 'approved' else 'submitted' end,
    reviewed_by=auth.uid(),reviewed_at=clock_timestamp(),return_note=btrim(p_return_note),
    baseline_submission_no=null,returned_diff=null
    where output_id=h.id and kind='submitted' and submission_no=p_expected_submission_no and reviewed_at is null;
  if not found then raise exception using errcode='PT409',message='INVALID_TRANSITION'; end if;
  return private.meeting_rpc_finish(p_decision,h.id,p_request_id,args,jsonb_build_object('submission_no',h.submission_no));
end $$;

-- Enumerate only this migration's exact signatures. The ACLs and owner
-- checks take effect atomically with creation, regardless of default grants.
do $$
declare fn regprocedure; exposed boolean;
begin
  foreach fn in array array[
    'private.meeting_rpc_scope()'::regprocedure,
    'private.meeting_rpc_visible(uuid,uuid,uuid,date,date,text,text)'::regprocedure,
    'private.meeting_rpc_detail(uuid,boolean)'::regprocedure,
    'private.meeting_rpc_start(text,uuid,uuid,jsonb)'::regprocedure,
    'private.meeting_rpc_finish(text,uuid,uuid,jsonb,jsonb)'::regprocedure,
    'private.meeting_rpc_editable(private.meeting_outputs,bigint)'::regprocedure,
    'public.get_meeting_output_context()'::regprocedure,
    'public.list_meeting_output_departments(date,date,text,text)'::regprocedure,
    'public.list_meeting_outputs(uuid,date,date,text,text,integer,integer)'::regprocedure,
    'public.get_meeting_output(uuid)'::regprocedure,'public.get_approved_meeting_output(uuid)'::regprocedure,
    'public.create_meeting_output(date,date,uuid)'::regprocedure,'public.begin_meeting_output_edit(uuid,uuid)'::regprocedure,
    'public.save_meeting_output_working(uuid,bigint,date,jsonb,uuid)'::regprocedure,
    'public.submit_meeting_output(uuid,bigint,uuid)'::regprocedure,'public.review_meeting_output(uuid,bigint,text,text,uuid)'::regprocedure
  ] loop
    select pronamespace='public'::regnamespace into exposed from pg_proc where oid=fn;
    if not exists(select from pg_proc where oid=fn and proowner=current_user::regrole and prosecdef=exposed
                  and (case when fn='private.meeting_rpc_visible(uuid,uuid,uuid,date,date,text,text)'::regprocedure
                    then proconfig is null and prosqlbody is not null else proconfig @> array['search_path=""'] end)) then
      raise exception using errcode='42501',message='Unexpected meeting workflow function configuration';
    end if;
    execute format('revoke all on function %s from public, anon, authenticated, authenticator, service_role',fn);
    if exposed then execute format('grant execute on function %s to authenticated',fn); end if;
  end loop;
end $$;
commit;
