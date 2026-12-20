-- Phase 2.A. Run as the intended owner of this feature's objects. An upgrade
-- must not transfer the private schema or grant CREATE to an application role.
begin;

do $preflight$
begin
  if not has_schema_privilege(current_user, 'private', 'USAGE')
     or not has_schema_privilege(current_user, 'private', 'CREATE')
     or not has_schema_privilege(current_user, 'public', 'USAGE')
     or not has_schema_privilege(current_user, 'auth', 'USAGE')
     or not has_column_privilege(current_user, 'public.departments', 'id', 'REFERENCES')
     or not has_column_privilege(current_user, 'public.profiles', 'id', 'REFERENCES')
     or not has_function_privilege(current_user, 'auth.uid()', 'EXECUTE')
     or not has_function_privilege(current_user, 'public.operational_week_start(integer,integer)', 'EXECUTE')
     or not has_function_privilege(current_user, 'public.operational_week_number(date)', 'EXECUTE')
     or exists (select 1 from unnest(array['id','role','department_id','is_active']) c
                where not has_column_privilege(current_user,'public.profiles',c,'SELECT'))
     or exists (select 1 from unnest(array['id','is_active']) c
                where not has_column_privilege(current_user,'public.departments',c,'SELECT'))
     or exists (select 1 from pg_catalog.pg_roles r
                where r.rolname in ('anon','authenticated','authenticator','service_role')
                  and pg_has_role(r.oid, current_user, 'MEMBER')) then
    raise exception using errcode='42501', message='Meeting Outputs requires a trusted migration owner with private schema creation and dependency privileges';
  end if;
end
$preflight$;

create table private.meeting_outputs (
  id uuid primary key default gen_random_uuid(),
  department_id uuid not null references public.departments(id) on delete restrict,
  week_start date not null,
  review_state text not null default 'unsubmitted'
    check (review_state in ('unsubmitted','pending','returned','approved')),
  submission_no bigint not null default 0 check (submission_no >= 0),
  edit_version bigint not null default 0 check (edit_version >= 0),
  next_position bigint not null default 1 check (next_position > 0),
  created_at timestamptz not null default now(),
  check ((review_state = 'unsubmitted') = (submission_no = 0)),
  check (week_start between date '2020-01-01' and date '2100-12-31'
         and week_start = public.operational_week_start(extract(year from week_start)::integer,
                           public.operational_week_number(week_start)))
);
-- A week groups independent meetings. The UUID breaks creation-time ties.
create index meeting_outputs_department_week_idx
  on private.meeting_outputs (department_id, week_start desc, created_at desc, id);
create index meeting_outputs_review_idx on private.meeting_outputs (review_state, week_start desc, id);

create table private.meeting_output_copies (
  output_id uuid not null references private.meeting_outputs(id) on delete restrict,
  kind text not null check (kind in ('working','submitted','approved')),
  meeting_date date not null,
  owner_id uuid references public.profiles(id) on delete restrict,
  submission_no bigint check (submission_no > 0),
  submitted_by uuid references public.profiles(id) on delete restrict,
  submitted_at timestamptz,
  reviewed_by uuid references public.profiles(id) on delete restrict,
  reviewed_at timestamptz,
  return_note text check (return_note ~ '[^[:space:]]'),
  updated_at timestamptz not null default now(),
  baseline_submission_no bigint,
  returned_diff jsonb,
  primary key (output_id,kind),
  check ((kind = 'working') = (owner_id is not null)),
  check ((kind <> 'working') = (submission_no is not null)),
  check ((kind <> 'working') = (submitted_by is not null)),
  check ((kind <> 'working') = (submitted_at is not null)),
  check ((reviewed_at is null) = (reviewed_by is null)),
  check (reviewed_at >= submitted_at),
  check (case kind when 'working' then reviewed_at is null and return_note is null
                   when 'approved' then reviewed_at is not null and return_note is null
                   else (reviewed_at is null) = (return_note is null) end),
  check ((baseline_submission_no is null) = (returned_diff is null)),
  check (baseline_submission_no is null or
         (kind = 'submitted' and baseline_submission_no > 0 and baseline_submission_no = submission_no - 1
          and jsonb_typeof(returned_diff) = 'object'))
);
create index meeting_output_copies_date_idx on private.meeting_output_copies (kind, meeting_date, output_id);

create table private.meeting_output_points (
  output_id uuid not null,
  copy_kind text not null,
  point_id uuid not null,
  position bigint not null check (position > 0),
  title text not null check (title ~ '[^[:space:]]'),
  description text check (description ~ '[^[:space:]]'),
  primary key (output_id, copy_kind, point_id),
  unique (output_id, copy_kind, position),
  foreign key (output_id,copy_kind) references private.meeting_output_copies(output_id,kind) on update cascade on delete cascade
);

-- Receipts can replay a version and allocate point IDs; they cannot become
-- an alternative store for meeting titles, descriptions or return notes.
create function private.meeting_output_valid_receipt(meta jsonb)
returns boolean language plpgsql immutable strict security invoker set search_path = '' as $$
declare
  entry record;
  uuid_pattern constant text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
begin
  if jsonb_typeof(meta) <> 'object' or
     meta - array['submission_no','edit_version','added_points'] <> '{}'::jsonb then return false; end if;
  for entry in select * from jsonb_each(meta - 'added_points') loop
    if jsonb_typeof(entry.value) <> 'number' or entry.value::text !~ '^[0-9]+$' then return false; end if;
  end loop;
  if meta ? 'added_points' then
    if jsonb_typeof(meta->'added_points') <> 'object' then return false; end if;
    for entry in select * from jsonb_each(meta->'added_points') loop
      if entry.key !~ uuid_pattern or jsonb_typeof(entry.value) <> 'string'
         or (entry.value #>> '{}') !~ uuid_pattern then return false; end if;
    end loop;
  end if;
  return true;
end
$$;

create table private.meeting_output_request_receipts (
  actor_id uuid not null references public.profiles(id) on delete restrict,
  request_id uuid not null,
  operation text not null check (operation in ('create','begin_edit','save','submit','approve','return')),
  output_id uuid not null references private.meeting_outputs(id) on delete restrict,
  request_digest text not null check (request_digest ~ '^[0-9a-f]{64}$'),
  result_meta jsonb not null check (private.meeting_output_valid_receipt(result_meta)),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '24 hours'),
  primary key (actor_id,request_id),
  check (expires_at > created_at)
);
create index meeting_output_receipts_expiry_idx on private.meeting_output_request_receipts (expires_at);

-- SECURITY INVOKER throughout: future trusted RPC owners need explicit access
-- to their dependencies. No internal helper is an application entry point.
create function private.meeting_output_supervisor_department()
returns uuid language sql stable security invoker set search_path = '' as $$
  select p.department_id
  from public.profiles p join public.departments d on d.id = p.department_id
  where p.id = auth.uid() and p.is_active and p.role = 'department_supervisor' and d.is_active
    and not exists (select 1 from public.profiles other
                    where other.department_id = p.department_id and other.is_active
                      and other.role = 'department_supervisor' and other.id <> p.id)
$$;

create function private.meeting_output_is_management()
returns boolean language sql stable security invoker set search_path = '' as $$
  select exists (select 1 from public.profiles p
                 where p.id = auth.uid() and p.is_active and p.role = 'management')
$$;

-- A point freezes in place. The foreign key moves its slot only when its
-- parent changes kind; cleanup cascades only after the old slot is gone.
create function private.meeting_output_order_point()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  -- Serialize ordinary working-point edits with the snapshot used for a diff.
  -- Fresh point allocation below already locks the header through its UPDATE.
  if tg_op='DELETE' and old.copy_kind='working' then
    perform 1 from private.meeting_outputs where id=old.output_id for update;
  elsif tg_op='UPDATE' and old.copy_kind='working' and new.copy_kind='working' then
    perform 1 from private.meeting_outputs where id=old.output_id for update;
  elsif tg_op='INSERT' and new.copy_kind='working' and new.point_id is not null then
    perform 1 from private.meeting_outputs where id=new.output_id for update;
  end if;
  if tg_op = 'DELETE' then
    if old.copy_kind <> 'working' and exists (select from private.meeting_output_copies
        where output_id=old.output_id and kind=old.copy_kind) then
      raise exception using errcode='23514', message='Frozen meeting points cannot be deleted';
    end if;
    return old;
  end if;
  if tg_op = 'UPDATE' then
    if (new.output_id,new.point_id,new.position) is distinct from (old.output_id,old.point_id,old.position) then
      raise exception using errcode='23514', message='Point identity and insertion order are immutable';
    end if;
    if (old.copy_kind,new.copy_kind) in (('working','submitted'),('submitted','approved'))
       and (new.title,new.description) is not distinct from (old.title,old.description)
       and not exists (select from private.meeting_output_copies where output_id=old.output_id and kind=old.copy_kind)
       and exists (select from private.meeting_output_copies where output_id=new.output_id and kind=new.copy_kind) then
      return new;
    end if;
    if old.copy_kind <> 'working' or new.copy_kind <> 'working' then
      raise exception using errcode='23514', message='Frozen meeting points cannot be edited or moved';
    end if;
  elsif new.copy_kind <> 'working' then
    raise exception using errcode='23514', message='Points can only be inserted in a working copy';
  elsif new.point_id is null and new.position is null then
    update private.meeting_outputs set next_position = next_position + 1
    where id = new.output_id returning next_position - 1 into new.position;
    new.point_id := pg_catalog.gen_random_uuid();
  elsif not exists (select 1 from private.meeting_output_points p
                    where p.output_id = new.output_id and p.copy_kind <> 'working'
                      and p.point_id = new.point_id and p.position = new.position) then
    raise exception using errcode='23514', message='Copied points must retain their source identity and order';
  end if;
  if new.description !~ '[^[:space:]]' then new.description := null; end if;
  return new;
end
$$;
create trigger meeting_output_point_order before insert or update or delete on private.meeting_output_points
for each row execute function private.meeting_output_order_point();

create function private.meeting_output_guard_header()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if tg_op='INSERT' then
    if new.review_state <> 'unsubmitted' or new.submission_no <> 0 then
      raise exception using errcode='23514', message='A meeting starts as an unsubmitted draft';
    end if;
    return new;
  end if;
  if tg_op='DELETE' then
    if old.submission_no > 0 then
      raise exception using errcode='23514', message='A submitted meeting must be retained';
    end if;
    return old;
  end if;
  if old.review_state='approved' then
    raise exception using errcode='23514', message='Approval is final';
  end if;
  if new.submission_no is not null and (new.review_state,new.submission_no) is distinct from (old.review_state,old.submission_no)
     and not ((old.review_state in ('unsubmitted','returned') and new.review_state='pending'
               and new.submission_no=old.submission_no+1)
          or (old.review_state='pending' and new.review_state in ('returned','approved')
               and new.submission_no=old.submission_no)) then
    raise exception using errcode='23514', message='Invalid meeting state or submission sequence';
  end if;
  if (new.id,new.department_id,new.week_start,new.created_at) is distinct from (old.id,old.department_id,old.week_start,old.created_at)
     or new.next_position < old.next_position or new.edit_version < old.edit_version
     or new.submission_no < old.submission_no then
    raise exception using errcode='23514', message='Meeting identity is fixed and counters cannot decrease';
  end if;
  return new;
end
$$;
create trigger meeting_output_header_guard before insert or update or delete on private.meeting_outputs
for each row execute function private.meeting_output_guard_header();

-- Called with the meeting header locked and the returned and working slots
-- both intact. The diff lives only on the next pending submission.
create function private.meeting_output_returned_diff(meeting_id uuid, previous_date date, working_date date)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with previous as (
    select point_id,position,title,description from private.meeting_output_points
    where output_id=meeting_id and copy_kind='submitted'
  ), working as (
    select point_id,position,title,description from private.meeting_output_points
    where output_id=meeting_id and copy_kind='working'
  )
  select jsonb_build_object(
    'meeting_date', case when previous_date <> working_date
      then jsonb_build_object('previous',previous_date,'current',working_date) end,
    'added', coalesce(jsonb_agg(to_jsonb(w) order by w.position) filter (where p.point_id is null),'[]'::jsonb),
    'deleted', coalesce(jsonb_agg(to_jsonb(p) order by p.position) filter (where w.point_id is null),'[]'::jsonb),
    'modified', coalesce(jsonb_agg(jsonb_build_object('previous',to_jsonb(p),'current',to_jsonb(w)) order by w.position)
      filter (where p.point_id is not null and w.point_id is not null and
              (p.title,p.description) is distinct from (w.title,w.description)),'[]'::jsonb))
  from previous p full join working w using(point_id)
$$;

-- The only way to create a frozen slot is to promote its source row. Clients
-- have no DML access. Workflow writers lock the header first and defer the
-- slot constraint across cleanup, promotion and the FK's point cascades.
create function private.meeting_output_guard_copy()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  head private.meeting_outputs%rowtype;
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
  if new.meeting_date is distinct from old.meeting_date or new.updated_at is distinct from old.updated_at then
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
create trigger meeting_output_copy_guard before insert or update or delete on private.meeting_output_copies
for each row execute function private.meeting_output_guard_copy();

-- Defer slot checks to transaction end: a later workflow can atomically
-- replace one snapshot with another without relaxing the committed invariant.
create function private.meeting_output_check_slots()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  target uuid;
  head private.meeting_outputs%rowtype;
  working_owner uuid;
  sent private.meeting_output_copies%rowtype;
  approved_no bigint;
begin
  if tg_table_name = 'meeting_outputs' then
    target := new.id;
  elsif tg_op = 'DELETE' then
    target := old.output_id;
  else
    if tg_op = 'UPDATE' and old.kind='working' and new.kind='working' and old.owner_id is distinct from new.owner_id then
      raise exception using errcode='23514', message='Meeting copy identity and working owner are immutable';
    end if;
    target := new.output_id;
  end if;
  select * into head from private.meeting_outputs where id = target for update;
  if not found then return null; end if;
  select owner_id into working_owner from private.meeting_output_copies where output_id=target and kind='working';
  select * into sent from private.meeting_output_copies where output_id=target and kind='submitted';
  select submission_no into approved_no from private.meeting_output_copies where output_id=target and kind='approved';
  if not (case head.review_state
    when 'unsubmitted' then working_owner is not null and sent.output_id is null and approved_no is null
    when 'approved' then working_owner is null and sent.output_id is null and approved_no is not distinct from head.submission_no
    else sent.submission_no is not distinct from head.submission_no
      and approved_no is null
      and (sent.reviewed_at is not null) = (head.review_state = 'returned')
      and (working_owner is null or (head.review_state='returned' and working_owner = sent.submitted_by))
      and ((sent.returned_diff is not null) =
           (head.review_state='pending' and head.submission_no > 1))
    end) then
    raise exception using errcode='23514', message='Meeting copy slots do not match review state';
  end if;
  return null;
end
$$;
create constraint trigger meeting_output_slots_on_header after insert or update of review_state,submission_no
on private.meeting_outputs deferrable initially deferred for each row
execute function private.meeting_output_check_slots();
create constraint trigger meeting_output_slots_on_copy after insert or update or delete
on private.meeting_output_copies deferrable initially deferred for each row
execute function private.meeting_output_check_slots();

alter table private.meeting_outputs enable row level security;
alter table private.meeting_output_copies enable row level security;
alter table private.meeting_output_points enable row level security;
alter table private.meeting_output_request_receipts enable row level security;

revoke all on private.meeting_outputs, private.meeting_output_copies, private.meeting_output_points,
  private.meeting_output_request_receipts from public, anon, authenticated, authenticator, service_role;
revoke all on function private.meeting_output_supervisor_department(), private.meeting_output_is_management(),
  private.meeting_output_order_point(), private.meeting_output_guard_header(), private.meeting_output_check_slots(),
  private.meeting_output_guard_copy(), private.meeting_output_returned_diff(uuid,date,date),
  private.meeting_output_valid_receipt(jsonb)
  from public, anon, authenticated, authenticator, service_role;

commit;
