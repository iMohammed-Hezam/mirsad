-- No public fixture APIs. All writes, JWT claims and role changes roll back.
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

create function pg_temp.mid(integer) returns uuid language sql immutable as
$$ select ('c2a00000-0000-4000-8000-' || lpad($1::text,12,'0'))::uuid $$;
create function pg_temp.state_of(command text) returns text language plpgsql as $$
begin
  execute command;
  return '00000';
exception when others then return sqlstate;
end $$;
-- Each probe exercises the real transaction boundary and restores its fixture,
-- including when the database unexpectedly accepts the operation.
create function pg_temp.probe(command text) returns text language plpgsql as $$
begin
  set constraints all deferred;
  execute command;
  set constraints all immediate;
  raise exception using errcode='ZX001', message='probe accepted';
exception when sqlstate 'ZX001' then return '00000';
          when others then return sqlstate;
end $$;

create function pg_temp.actor(n integer) returns void language sql as
$$ select set_config('request.jwt.claim.sub', pg_temp.mid(n)::text, true) $$;

insert into public.departments(id,name,slug,display_order)
select pg_temp.mid(n),'قسم الاجتماع '||n,'meeting-test-'||n,980+n from generate_series(1,3) n;
insert into auth.users(id,email,aud,role,created_at,updated_at)
select pg_temp.mid(n),'meetings-'||n||'@example.invalid','authenticated','authenticated',now(),now()
from generate_series(11,18) n;
select set_config('request.jwt.claim.role','service_role',true);
update public.profiles p set role=f.role::public.app_role,
  department_id=pg_temp.mid(f.department), is_active=f.active
from (values (11,'department_supervisor',1,true),(12,'department_supervisor',2,true),
  (13,'management',null,true),(14,'department_supervisor',1,false),
  (15,'employee',1,true),(16,'super_admin',null,true),(17,'admin',null,true),(18,'hr',null,true)
) f(n,role,department,active) where p.id=pg_temp.mid(f.n);
insert into public.profile_departments(profile_id,department_id) values (pg_temp.mid(11),pg_temp.mid(2))
on conflict do nothing;
select set_config('request.jwt.claim.role','',true);

select pg_temp.actor(99);
select is(private.meeting_output_supervisor_department(),null::uuid,'Unknown identity has no authorized department');
select pg_temp.actor(11);
select is(private.meeting_output_supervisor_department(),pg_temp.mid(1),'Only the primary department is authorized');
select isnt(private.meeting_output_supervisor_department(),pg_temp.mid(2),'An additional membership grants no access');
select is(private.meeting_output_is_management(),false,'Supervisor is not a reviewer');
select pg_temp.actor(13);
select ok(private.meeting_output_is_management(),'Active management recognized');
select is(private.meeting_output_supervisor_department(),null::uuid,'Management cannot act as supervisor');
select pg_temp.actor(14);
select is(private.meeting_output_supervisor_department(),null::uuid,'Disabled supervisor rejected');
do $$ begin
  for i in 15..18 loop
    perform pg_temp.actor(i);
    if private.meeting_output_is_management() or private.meeting_output_supervisor_department() is not null then
      raise exception 'Unexpected authorization for fixture %',i;
    end if;
  end loop;
end $$;
select pass('Employee, platform support, user administrator and HR receive neither role');
select pg_temp.actor(11);
select set_config('request.jwt.claim.role','service_role',true);
update public.profiles set is_active=true where id=pg_temp.mid(14);
select is(private.meeting_output_supervisor_department(),null::uuid,'Duplicate active primary supervisors fail closed');
update public.profiles set is_active=false where id=pg_temp.mid(14);
update public.departments set is_active=false where id=pg_temp.mid(1);
select is(private.meeting_output_supervisor_department(),null::uuid,'Inactive primary department fails closed');
update public.departments set is_active=true where id=pg_temp.mid(1);
update public.profiles set is_active=false where id=pg_temp.mid(13);
select pg_temp.actor(13);
select is(private.meeting_output_is_management(),false,'Disabled management rejected');
update public.profiles set is_active=true where id=pg_temp.mid(13);
select set_config('request.jwt.claim.role','',true);

insert into private.meeting_outputs(id,department_id,week_start)
values (pg_temp.mid(21),pg_temp.mid(1),'2026-01-01'),
       (pg_temp.mid(22),pg_temp.mid(2),'2026-01-01'),
       (pg_temp.mid(23),pg_temp.mid(1),'2044-12-31');
insert into private.meeting_output_copies(output_id,kind,meeting_date,owner_id)
select pg_temp.mid(n),'working',date '2026-03-03',pg_temp.mid(case n when 22 then 12 else 11 end)
from generate_series(21,23) n;
set constraints all immediate;
select is((select count(*) from private.meeting_outputs where id in (pg_temp.mid(21),pg_temp.mid(22),pg_temp.mid(23))),3::bigint,
  'Partial first week, valid W54 last week and separate department with same week stored');
select is(public.operational_week_number(date '2044-12-31'),54,'Valid leap-year W54');
select is((select meeting_date from private.meeting_output_copies where output_id=pg_temp.mid(21)),date '2026-03-03','Meeting date independent of target week');
create function pg_temp.sibling(n integer) returns void language plpgsql as $$
begin
  set constraints all deferred;
  insert into private.meeting_outputs(id,department_id,week_start) values(pg_temp.mid(n),pg_temp.mid(1),'2026-01-01');
  insert into private.meeting_output_copies(output_id,kind,owner_id,meeting_date)
    values(pg_temp.mid(n),'working',pg_temp.mid(11),'2026-03-03');
  insert into private.meeting_output_points(output_id,copy_kind,title) values(pg_temp.mid(n),'working','Sibling point');
  set constraints all immediate;
end $$;
select is(pg_temp.state_of('select pg_temp.sibling(24)'),'00000','Same department, week and date admit an independent meeting');
select is((select position from private.meeting_output_points where output_id=pg_temp.mid(24)),1::bigint,
  'Sibling has its own position allocator');
select is(pg_temp.probe($q$insert into private.meeting_outputs(id,department_id,week_start)
 values(pg_temp.mid(21),pg_temp.mid(1),'2026-01-03')$q$),'23505','Stable meeting identity cannot be reused');
select is(pg_temp.state_of($q$insert into private.meeting_outputs(department_id,week_start) values(pg_temp.mid(1),'2026-01-02')$q$),'23514','Interior day of partial first week rejected');
select is(pg_temp.state_of($q$insert into private.meeting_outputs(department_id,week_start) values(pg_temp.mid(99),'2026-01-03')$q$),'23503','Missing department rejected');
select is(pg_temp.state_of($q$update private.meeting_outputs set week_start='2026-01-03' where id=pg_temp.mid(21)$q$),'23514','Target week is immutable');
select is(pg_temp.state_of($q$delete from private.meeting_output_copies where output_id=pg_temp.mid(21)$q$),'23514','Draft must have working copy at commit');
select is(pg_temp.state_of($q$insert into private.meeting_output_copies(output_id,kind,meeting_date,owner_id) values(pg_temp.mid(21),'working',current_date,pg_temp.mid(11))$q$),'23505','Only one copy per slot');
select is(pg_temp.state_of($q$update private.meeting_output_copies set owner_id=null where output_id=pg_temp.mid(21)$q$),'23514','Private copy requires an owner');
select is(pg_temp.state_of($q$update private.meeting_output_copies set owner_id=pg_temp.mid(99) where output_id=pg_temp.mid(21)$q$),'23503','Missing owner rejected');
select is(pg_temp.state_of($q$update private.meeting_outputs set review_state='pending',submission_no=1 where id=pg_temp.mid(21)$q$),'23514','Pending without submitted slot rejected');

insert into private.meeting_output_points(output_id,copy_kind,title,description)
select pg_temp.mid(21),'working','نقطة '||n,'   ' from generate_series(1,3) n order by n;
select is((select array_agg(position order by title) from private.meeting_output_points where output_id=pg_temp.mid(21)),array[1,2,3]::bigint[],'Server allocates increasing positions');
select ok((select bool_and(description is null) from private.meeting_output_points where output_id=pg_temp.mid(21)),'Blank optional descriptions normalized');
select is(pg_temp.state_of($q$update private.meeting_output_points set position=9 where output_id=pg_temp.mid(21) and position=2$q$),'23514','Manual reordering rejected');
select is(pg_temp.state_of($q$update private.meeting_output_points set point_id=pg_temp.mid(55) where output_id=pg_temp.mid(21) and position=2$q$),'23514','Point identity immutable');
select is(pg_temp.state_of($q$insert into private.meeting_output_points values(pg_temp.mid(21),'working',pg_temp.mid(99),50,'manual',null)$q$),'23514','Client-supplied new point/order pair rejected');
select is(pg_temp.state_of($q$insert into private.meeting_output_points(output_id,copy_kind,title) values(pg_temp.mid(21),'working',E' \t')$q$),'23514','Whitespace-only title rejected');
select is(pg_temp.state_of($q$insert into private.meeting_output_points(output_id,copy_kind,point_id,position,title)
 select pg_temp.mid(22),'working',point_id,position,title from private.meeting_output_points where output_id=pg_temp.mid(21) and position=1$q$),'23514','Point cannot borrow identity from another department record');
update private.meeting_output_points set title='edited' where output_id=pg_temp.mid(21) and position=3;
delete from private.meeting_output_points where output_id=pg_temp.mid(21) and position=2;
insert into private.meeting_output_points(output_id,copy_kind,title) values(pg_temp.mid(21),'working','new');
select is((select array_agg(position order by position) from private.meeting_output_points where output_id=pg_temp.mid(21)),array[1,3,4]::bigint[],'Edit and delete preserve relative order; additions append');

-- Trusted fixture operations use the same storage transitions as a future
-- workflow. Every transition is evaluated before the next fixture is used.
create function pg_temp.submit_fixture(baseline bigint default null) returns void language sql as $$
  update private.meeting_output_copies c set kind='submitted',submitted_by=c.owner_id,owner_id=null,
    submitted_at=now(),submission_no=h.submission_no+1,
    baseline_submission_no=baseline
  from private.meeting_outputs h where h.id=pg_temp.mid(21) and c.output_id=h.id and c.kind='working'
$$;
create function pg_temp.return_fixture() returns void language sql as $$
  update private.meeting_output_copies set reviewed_by=pg_temp.mid(13),reviewed_at=now(),return_note='Revise',
    baseline_submission_no=null,returned_diff=null where output_id=pg_temp.mid(21) and kind='submitted'
$$;
create function pg_temp.approve_fixture() returns void language sql as $$
  update private.meeting_output_copies set kind='approved',reviewed_by=pg_temp.mid(13),reviewed_at=now(),
    baseline_submission_no=null,returned_diff=null where output_id=pg_temp.mid(21) and kind='submitted'
$$;
create function pg_temp.reopen_fixture() returns void language sql as $$
  insert into private.meeting_output_copies(output_id,kind,meeting_date,owner_id)
    select output_id,'working',meeting_date,submitted_by from private.meeting_output_copies
    where output_id=pg_temp.mid(21) and kind='submitted';
  insert into private.meeting_output_points(output_id,copy_kind,point_id,position,title,description)
    select output_id,'working',point_id,position,title,description from private.meeting_output_points
    where output_id=pg_temp.mid(21) and copy_kind='submitted'
$$;
create function pg_temp.snapshot(slot text) returns jsonb language sql stable as $$
  select jsonb_build_object('date',c.meeting_date,'number',c.submission_no,'author',c.submitted_by,
    'submitted_at',c.submitted_at,'edited_at',c.updated_at,'points',coalesce(
    (select jsonb_agg(jsonb_build_array(p.point_id,p.position,p.title,p.description) order by p.position)
     from private.meeting_output_points p where p.output_id=c.output_id and p.copy_kind=c.kind),'[]'::jsonb))
  from private.meeting_output_copies c where c.output_id=pg_temp.mid(21) and c.kind=slot
$$;
select is(pg_temp.probe('select pg_temp.submit_fixture(1)'),'23514','First submission cannot name a comparison baseline');
set constraints all deferred;
create temporary table original_points on commit drop as
  select point_id,position from private.meeting_output_points where output_id=pg_temp.mid(21) and copy_kind='working';
select pg_temp.submit_fixture();
set constraints all immediate;
select is((select count(*) from private.meeting_output_points p join original_points using(point_id,position)
  where p.output_id=pg_temp.mid(21) and p.copy_kind='submitted'),3::bigint,'Snapshot retains stable keys and positions');
select is(pg_temp.probe(format(
  'update private.meeting_output_points set %s where output_id=pg_temp.mid(21) and copy_kind=''submitted'' and position=1', change)),
  '23514','Frozen submitted point rejects '||change)
from (values ('title=''changed'''),('description=''changed'''),('point_id=pg_temp.mid(95)'),('position=95')) v(change);
select is(pg_temp.probe($q$delete from private.meeting_output_points
  where output_id=pg_temp.mid(21) and copy_kind='submitted' and position=1$q$),
  '23514','Frozen submitted point cannot be removed');
select is(pg_temp.probe(format(
  'update private.meeting_output_copies set %s where output_id=pg_temp.mid(21) and kind=''submitted''', change)),
  '23514','Frozen submitted snapshot rejects '||change)
from (values ('meeting_date=meeting_date+1'), ('submitted_at=submitted_at-interval ''1 second'''), ('submitted_by=pg_temp.mid(12)'), ('submission_no=submission_no+1'), ('updated_at=updated_at+interval ''1 second''')) v(change);
select is(pg_temp.state_of($q$insert into private.meeting_output_copies(output_id,kind,meeting_date,owner_id) values(pg_temp.mid(21),'working',current_date,pg_temp.mid(11))$q$),'23514','Pending cannot coexist with a working copy');
select is(pg_temp.state_of($q$update private.meeting_output_copies set return_note='  ' where output_id=pg_temp.mid(21) and kind='submitted'$q$),'23514','Blank return note rejected');
select is(pg_temp.state_of($q$update private.meeting_output_copies set reviewed_by=pg_temp.mid(13),reviewed_at=now() where output_id=pg_temp.mid(21) and kind='submitted'$q$),'23514','Returned submitted copy requires a note');
select is(pg_temp.state_of($q$update private.meeting_outputs set review_state='approved' where id=pg_temp.mid(21)$q$),'23514','Approved header requires matching approved slot');
set constraints all deferred;
select pg_temp.return_fixture();
set constraints all immediate;
select ok((select review_state='returned' and submission_no=1 from private.meeting_outputs
  where id=pg_temp.mid(21)) and pg_temp.snapshot('approved') is null,'First return requires no approved snapshot');
create temporary table returned_source on commit drop as
  select pg_temp.snapshot('submitted') as body, return_note as note from private.meeting_output_copies
  where output_id=pg_temp.mid(21) and kind='submitted';
select ok(not exists (select from private.meeting_output_request_receipts where output_id=pg_temp.mid(21)),
  'Retention fixture has no receipt');
create function pg_temp.discard_meeting() returns void language sql as $$
  delete from private.meeting_output_copies where output_id=pg_temp.mid(21);
  delete from private.meeting_outputs where id=pg_temp.mid(21)
$$;
select is(pg_temp.probe('select pg_temp.discard_meeting()'),'23514','Returned meeting and points survive copy and parent cleanup without a draft');
select is(pg_temp.probe($q$delete from private.meeting_output_copies where output_id=pg_temp.mid(21) and kind='submitted'$q$),
  '23514','Returned review source requires atomic replacement');
select is(pg_temp.probe($q$update private.meeting_output_copies set return_note='Changed after decision'
  where output_id=pg_temp.mid(21) and kind='submitted'$q$),'23514','Recorded return decision is immutable');
select is(pg_temp.probe('select pg_temp.approve_fixture()'),'23514','A returned submission cannot be promoted');
select pg_temp.reopen_fixture();
select is(pg_temp.probe('select pg_temp.discard_meeting()'),'23514','Returned meeting and points survive copy and parent cleanup with a draft');
select is(pg_temp.probe($q$update private.meeting_outputs set submission_no=0,review_state='unsubmitted' where id=pg_temp.mid(21)$q$),
  '23514','Submission sequence cannot be reset');
select is(pg_temp.probe($q$update private.meeting_outputs set submission_no=null where id=pg_temp.mid(21)$q$),
  '23502','Submission sequence cannot be cleared');
select is(pg_temp.probe($q$insert into private.meeting_output_points(output_id,copy_kind,title)
  values(pg_temp.mid(21),'submitted','extra')$q$),'23514','Frozen submitted snapshot rejects new points');
-- Distinct added, deleted and edited points, plus an unchanged point.
update private.meeting_output_copies set meeting_date=meeting_date+1 where output_id=pg_temp.mid(21) and kind='working';
update private.meeting_output_points set title='revised',description='detail' where output_id=pg_temp.mid(21) and copy_kind='working' and position=1;
delete from private.meeting_output_points where output_id=pg_temp.mid(21) and copy_kind='working' and position=3;
insert into private.meeting_output_points(output_id,copy_kind,title) values(pg_temp.mid(21),'working','added in revision');
select ok(pg_temp.snapshot('submitted')=(select body from returned_source) and
  (select return_note from private.meeting_output_copies where output_id=pg_temp.mid(21) and kind='submitted')=(select note from returned_source),
  'Private edits preserve every returned point and management note');
create temporary table expected_diff on commit drop as
  select jsonb_build_object('meeting_date',jsonb_build_object('previous','2026-03-03','current','2026-03-04'),
    'added',jsonb_build_array(w5.point),'deleted',jsonb_build_array(p3.point),
    'modified',jsonb_build_array(jsonb_build_object('previous',p1.point,'current',w1.point))) as body
  from (select to_jsonb(p)-'output_id'-'copy_kind' as point from private.meeting_output_points p
        where output_id=pg_temp.mid(21) and copy_kind='working' and position=5) w5,
       (select to_jsonb(p)-'output_id'-'copy_kind' as point from private.meeting_output_points p
        where output_id=pg_temp.mid(21) and copy_kind='submitted' and position=3) p3,
       (select to_jsonb(p)-'output_id'-'copy_kind' as point from private.meeting_output_points p
        where output_id=pg_temp.mid(21) and copy_kind='submitted' and position=1) p1,
       (select to_jsonb(p)-'output_id'-'copy_kind' as point from private.meeting_output_points p
        where output_id=pg_temp.mid(21) and copy_kind='working' and position=1) w1;
select is(pg_temp.probe('select pg_temp.submit_fixture()'),'23514','Resubmission requires the latest baseline number');
select is(pg_temp.probe($q$delete from private.meeting_output_copies where output_id=pg_temp.mid(21) and kind='submitted';
  select pg_temp.submit_fixture(1)$q$),'23514','Resubmission cannot discard its comparison source before computing the diff');
-- Missing submit time fails the copy CHECK after the trigger has computed
-- the diff, removed the returned slot and advanced the header.
select is(pg_temp.probe($q$update private.meeting_output_copies set kind='submitted',owner_id=null,
  submitted_by=pg_temp.mid(11),submission_no=2,baseline_submission_no=1
  where output_id=pg_temp.mid(21) and kind='working'$q$),'23514','Late submission failure rolls back the entire promotion');
select ok((select review_state='returned' and submission_no=1 from private.meeting_outputs where id=pg_temp.mid(21))
  and (select count(*)=3 and bool_or(title='added in revision') from private.meeting_output_points
       where output_id=pg_temp.mid(21) and copy_kind='working'),
  'Failed promotion preserves the returned header and private edits');
select ok(pg_temp.snapshot('submitted')=(select body from returned_source) and
  (select return_note='Revise' from private.meeting_output_copies where output_id=pg_temp.mid(21) and kind='submitted'),
  'Failed replacement restores the returned date, points and note');
set constraints all deferred;
select pg_temp.submit_fixture(1);
set constraints all immediate;
select is((select returned_diff from private.meeting_output_copies where output_id=pg_temp.mid(21) and kind='submitted'),
  (select body from expected_diff),'Server comparison includes exact added, deleted and modified points and changed date');
set constraints all deferred;
select pg_temp.return_fixture();
set constraints all immediate;
select ok((select submission_no=2 and reviewed_at is not null and return_note='Revise' and returned_diff is null
  from private.meeting_output_copies where output_id=pg_temp.mid(21) and kind='submitted'),
  'Second return becomes the sole current review source');
select pg_temp.reopen_fixture();
set constraints all immediate;
select is(pg_temp.state_of($q$update private.meeting_output_copies set owner_id=pg_temp.mid(12)
  where output_id=pg_temp.mid(21) and kind='working'$q$),'23514','Returned content cannot get a different editor');
set constraints all deferred;
-- Both candidate submissions start from the same working row. Only the
-- baseline number differs; neither operation edits a frozen copy.
select is(pg_temp.probe($q$select pg_temp.submit_fixture(1)$q$),'23514','Resubmission rejects a stale returned baseline during promotion');
select is(pg_temp.probe($q$select pg_temp.submit_fixture(2)$q$),'00000','Resubmission accepts the latest returned baseline during promotion');
select pg_temp.submit_fixture(2);
set constraints all immediate;
select is((select returned_diff from private.meeting_output_copies where output_id=pg_temp.mid(21) and kind='submitted'),
  '{"meeting_date":null,"added":[],"deleted":[],"modified":[]}'::jsonb,'Latest unchanged revision has an empty diff against submission two');
create temporary table first_approval on commit drop as select pg_temp.snapshot('submitted') as body;
select is(pg_temp.probe($q$delete from private.meeting_output_copies where output_id=pg_temp.mid(21) and kind='submitted'$q$),
  '23514','Pending review source cannot be discarded');
select is(pg_temp.probe($q$update private.meeting_output_copies set kind='approved',reviewed_at=now(),reviewed_by=pg_temp.mid(13),
  returned_diff=null,baseline_submission_no=null,meeting_date=meeting_date+1 where output_id=pg_temp.mid(21) and kind='submitted'$q$),
  '23514','Approval cannot change the reviewed meeting date');
select is(pg_temp.probe($q$update private.meeting_output_copies set kind='approved',reviewed_at=now(),reviewed_by=pg_temp.mid(13),
  returned_diff=null,baseline_submission_no=null,submission_no=2 where output_id=pg_temp.mid(21) and kind='submitted'$q$),
  '23514','Approval cannot use an older submission number');
select is(pg_temp.snapshot('submitted'),(select body from first_approval),'Failed approval preserves the complete pending snapshot');
set constraints all deferred;
select pg_temp.approve_fixture();
set constraints all immediate;
select is(pg_temp.snapshot('approved'),(select body from first_approval),'First approval exactly matches the reviewed submission');
select is(pg_temp.probe($q$delete from private.meeting_output_copies where output_id=pg_temp.mid(21) and kind='approved'$q$),
  '23514','First approval is retained');
select ok((select review_state='approved' and submission_no=3 from private.meeting_outputs where id=pg_temp.mid(21))
  and pg_temp.snapshot('working') is null and pg_temp.snapshot('submitted') is null
  and (select submitted_by=pg_temp.mid(11) and reviewed_by=pg_temp.mid(13) and reviewed_at is not null
       and returned_diff is null and baseline_submission_no is null and return_note is null
       from private.meeting_output_copies where output_id=pg_temp.mid(21) and kind='approved'),
  'Final approval retains review metadata and removes all temporary review data');
select is(pg_temp.probe($q$insert into private.meeting_output_copies(output_id,kind,owner_id,meeting_date)
  values(pg_temp.mid(21),'working',pg_temp.mid(11),'2026-03-05')$q$),'23514','Final approval forbids a new private revision');
select is(pg_temp.probe($q$insert into private.meeting_output_copies(output_id,kind,owner_id,meeting_date)
  values(pg_temp.mid(21),'working',pg_temp.mid(11),'2026-03-05'); select pg_temp.submit_fixture()$q$),
  '23514','Final approval cannot enter another submission or comparison cycle');
select is(pg_temp.probe($q$update private.meeting_outputs set edit_version=edit_version+1 where id=pg_temp.mid(21)$q$),
  '23514','Approved parent cannot be edited');
select is(pg_temp.probe($q$update private.meeting_output_copies set kind='submitted',return_note='reopen'
  where output_id=pg_temp.mid(21) and kind='approved'$q$),'23514','Final approval cannot be returned');
select is(pg_temp.probe($q$delete from private.meeting_outputs where id=pg_temp.mid(21)$q$),'23514','Approved parent cannot be deleted');
select ok((select review_state='unsubmitted' and submission_no=0 from private.meeting_outputs where id=pg_temp.mid(24))
  and (select count(*)=1 and min(title)='Sibling point' from private.meeting_output_points where output_id=pg_temp.mid(24) and copy_kind='working'),
  'Approval of one meeting leaves the sibling draft and points independent');
set constraints all deferred;
update private.meeting_output_copies set kind='submitted',submitted_by=owner_id,owner_id=null,
  submission_no=1,submitted_at=now() where output_id=pg_temp.mid(24) and kind='working';
set constraints all immediate;
select ok((select review_state='pending' and submission_no=1 from private.meeting_outputs where id=pg_temp.mid(24))
  and (select returned_diff is null and baseline_submission_no is null from private.meeting_output_copies
       where output_id=pg_temp.mid(24) and kind='submitted'),'First submission has no temporary comparison');
set constraints all deferred;
update private.meeting_output_copies set kind='approved',reviewed_by=pg_temp.mid(13),reviewed_at=now()
  where output_id=pg_temp.mid(24) and kind='submitted';
set constraints all immediate;
select ok((select review_state='approved' and submission_no=1 from private.meeting_outputs where id=pg_temp.mid(24))
  and (select count(*)=1 and min(title)='Sibling point' from private.meeting_output_points
       where output_id=pg_temp.mid(24) and copy_kind='approved'),
  'An independent meeting may be approved on its first submission');
select is(pg_temp.state_of('select pg_temp.sibling(25)'),'00000','Another meeting can be created in the same week after final approval');
select is(pg_temp.probe(format(
  'update private.meeting_output_points set %s where output_id=pg_temp.mid(21) and copy_kind=''approved'' and position=1', change)),
  '23514','Frozen approved point rejects '||change)
from (values ('title=''changed'''),('description=''changed'''),('point_id=pg_temp.mid(95)'),('position=95')) v(change);
select is(pg_temp.probe($q$delete from private.meeting_output_points
  where output_id=pg_temp.mid(21) and copy_kind='approved' and position=1$q$),
  '23514','Frozen approved point cannot be removed');
select is(pg_temp.probe(format(
  'update private.meeting_output_copies set %s where output_id=pg_temp.mid(21) and kind=''approved''', change)),
  '23514','Frozen approved snapshot rejects '||change)
from (values ('meeting_date=meeting_date+1'), ('submitted_at=submitted_at-interval ''1 second'''), ('submitted_by=pg_temp.mid(12)'), ('submission_no=submission_no+1'), ('updated_at=updated_at+interval ''1 second'''), ('reviewed_by=pg_temp.mid(12)'), ('reviewed_at=reviewed_at+interval ''1 second''')) v(change);
select is(pg_temp.probe($q$insert into private.meeting_output_points(output_id,copy_kind,title)
  values(pg_temp.mid(21),'approved','extra')$q$),'23514','Final approval cannot be extended');
select is(pg_temp.probe($q$
  create temporary table saved_approval on commit drop as select * from private.meeting_output_copies
    where output_id=pg_temp.mid(21) and kind='approved';
  delete from private.meeting_output_copies where output_id=pg_temp.mid(21) and kind='approved';
  update saved_approval set meeting_date=meeting_date+1;
  insert into private.meeting_output_copies select * from saved_approval$q$),
  '23514','Cannot replace approved content under the same submission number');
select is(pg_temp.snapshot('approved'),(select body from first_approval),'Final printing source retains exact date, points and submission metadata');

insert into private.meeting_output_request_receipts(actor_id,request_id,operation,output_id,request_digest,result_meta)
values(pg_temp.mid(11),pg_temp.mid(91),'submit',pg_temp.mid(21),repeat('a',64),'{"submission_no":2}');
select is(pg_temp.state_of($q$insert into private.meeting_output_request_receipts select * from private.meeting_output_request_receipts where request_id=pg_temp.mid(91)$q$),'23505','Same actor/request key cannot be recorded twice');
select is(pg_temp.state_of($q$update private.meeting_output_request_receipts set expires_at=created_at where request_id=pg_temp.mid(91)$q$),'23514','Receipt expiry must follow creation');

select is(pg_temp.state_of($q$update private.meeting_output_request_receipts set result_meta='{"return_note":"private"}'
 where request_id=pg_temp.mid(91)$q$),'23514','No meeting content in receipt metadata');
select is(pg_temp.state_of($q$update private.meeting_output_request_receipts set result_meta='{"added_points":{"draft":"private"}}'
 where request_id=pg_temp.mid(91)$q$),'23514','Point mapping accepts identifiers only');
select ok(private.meeting_output_valid_receipt(jsonb_build_object('edit_version',7,'added_points',
  jsonb_build_object(pg_temp.mid(61)::text,pg_temp.mid(62)::text))),'Valid replay metadata can map stable point IDs');

select ok(c.relrowsecurity and not exists (select 1 from pg_policy p where p.polrelid=c.oid),
          'Default-deny RLS on '||c.relname)
from pg_class c join pg_namespace n on c.relnamespace=n.oid
where n.nspname='private' and c.relname in ('meeting_outputs','meeting_output_points','meeting_output_copies','meeting_output_request_receipts') order by c.relname;
select ok(not exists (select 1 from unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER','MAINTAIN']) privilege
          where has_table_privilege(r.oid,c.oid,privilege)), r.rolname || ' has no table privileges on ' || c.relname)
from pg_roles r cross join pg_class c
where c.relnamespace='private'::regnamespace and c.relkind='r' and c.relname like 'meeting_output%'
and r.rolname in ('anon','authenticated','authenticator','service_role') order by r.rolname,c.relname;
select ok(not has_function_privilege(r.oid,p.oid,'EXECUTE'),r.rolname || ' cannot execute ' || p.proname)
from pg_roles r cross join pg_proc p join pg_namespace n on n.oid=p.pronamespace
where n.nspname='private' and p.proname like 'meeting_output_%' and r.rolname in ('anon','authenticated','authenticator','service_role')
order by r.rolname,p.proname;

-- Actual statements as client roles, including the service role that bypasses RLS.
select pg_temp.actor(13);
set local role authenticated;
select is(pg_temp.state_of('select * from private.meeting_output_copies'),'42501','Management cannot directly read private drafts');
select is(pg_temp.state_of('select * from private.meeting_output_points'),'42501','Management cannot read private point bodies');
select is(pg_temp.state_of('select * from private.meeting_outputs'),'42501','Management cannot infer private records from headers');
select is(pg_temp.state_of('select * from private.meeting_output_request_receipts'),'42501','Management cannot infer edits from receipts');
select is(pg_temp.state_of('select private.meeting_output_supervisor_department()'),'42501','Internal helper inaccessible to client');
select pg_temp.actor(11);
select is(pg_temp.state_of($q$insert into private.meeting_outputs(department_id,week_start) values(pg_temp.mid(1),'2026-01-03')$q$),'42501','Supervisor cannot create a record directly');
select is(pg_temp.state_of('update private.meeting_output_points set title=title'),'42501','Direct update denied');
select is(pg_temp.state_of('delete from private.meeting_output_copies'),'42501','Direct delete denied');
reset role;
set local role anon;
select is(pg_temp.state_of('select * from private.meeting_outputs'),'42501','Anonymous read denied');
reset role;
set local role service_role;
select is(pg_temp.state_of('select * from private.meeting_outputs'),'42501','Service role lacks table access');
reset role;
select * from finish();
rollback;
