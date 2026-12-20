begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

-- Fixed identities, isolated from other suites. Actual calls below run as
-- authenticated; only fixture creation/role changes use the database owner.
create function pg_temp.mid(n int) returns uuid language sql immutable as $$
  select ('b2000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid
$$;
create function pg_temp.actor(n int) returns void language sql as $$
  select set_config('request.jwt.claim.sub',pg_temp.mid(n)::text,true)
$$;
create function pg_temp.err(command text) returns text language plpgsql as $$
begin
  execute command;
  return 'SUCCESS';
exception when others then return sqlstate||' '||sqlerrm;
end $$;
insert into public.departments(id,name,slug) select pg_temp.mid(i),'Meeting '||i,'workflow-test-'||i from generate_series(1,2) i;
insert into auth.users(id,email,aud,role,created_at,updated_at)
select pg_temp.mid(i),'workflow-'||i||'@example.invalid','authenticated','authenticated',now(),now() from generate_series(11,15) i;
select set_config('request.jwt.claim.role','service_role',true);
update public.profiles p set role=f.role::public.app_role, department_id=pg_temp.mid(f.dep),is_active=f.active
from (values (11,'department_supervisor',1,true),(12,'department_supervisor',2,true),(13,'management',null,true),
  (14,'employee',1,true),(15,'department_supervisor',1,false)) f(i,role,dep,active) where p.id=pg_temp.mid(f.i);
insert into public.profile_departments(profile_id,department_id) values(pg_temp.mid(12),pg_temp.mid(1)) on conflict do nothing;
select set_config('request.jwt.claim.role','authenticated',true);

-- Fail after real child edits and version updates, at the receipt write.
create function pg_temp.reject_fixture_receipt() returns trigger language plpgsql as $$
begin
  if new.request_id=pg_temp.mid(198) then raise exception using errcode='P0001',message='TEST_RECEIPT_FAILURE'; end if;
  return new;
end $$;
create trigger workflow_test_receipt before insert on private.meeting_output_request_receipts
for each row execute function pg_temp.reject_fixture_receipt();

select ok(to_regprocedure('public.create_meeting_output(date,date,uuid)') is not null,'Create RPC is installed');
set local role authenticated;
select pg_temp.actor(11);
select is(public.get_meeting_output_context()->>'role','department_supervisor','Context resolves the session role');
select is((select count(*) from public.list_meeting_outputs()),0::bigint,'Opening the module creates no meetings');
create temporary table results(key text primary key, body jsonb) on commit drop;
insert into results values('create',public.create_meeting_output('2044-12-31','2026-01-02',pg_temp.mid(101)));
create function pg_temp.meeting() returns uuid language sql stable as $$
  select (body->>'meeting_id')::uuid from results where key='create'
$$;
select is(public.create_meeting_output('2044-12-31','2026-01-02',pg_temp.mid(101)),
  (select body from results where key='create'),'Create retry returns original receipt');
select is(pg_temp.err($q$select public.submit_meeting_output(pg_temp.meeting(),0,pg_temp.mid(102))$q$),
  '22023 VALIDATION_FAILED','Empty meeting cannot be submitted');
select is(pg_temp.err($q$select public.create_meeting_output('2044-12-31','2026-01-03',pg_temp.mid(101))$q$),
  'PT409 REQUEST_KEY_REUSED','Same create request cannot bind different input');
select is(pg_temp.err($q$select public.create_meeting_output('2026-01-02','2026-01-02',pg_temp.mid(199))$q$),
  '22023 VALIDATION_FAILED','Interior day is not a valid operational week start');
insert into results values('sibling',public.create_meeting_output('2044-12-31','2026-01-02',pg_temp.mid(103)));
create function pg_temp.sibling() returns uuid language sql stable as $$
  select (body->>'meeting_id')::uuid from results where key='sibling'
$$;
select isnt(pg_temp.sibling(),pg_temp.meeting(),'Same week and date permit independent meetings');
create function pg_temp.newpoints() returns jsonb language sql as $$
  select jsonb_build_array(jsonb_build_object('client_id',pg_temp.mid(201),'title','Alpha','description','Queue'),
    jsonb_build_object('client_id',pg_temp.mid(202),'title','Beta'),jsonb_build_object('client_id',pg_temp.mid(203),'title','Gamma'))
$$;
insert into results values('save',public.save_meeting_output_working(pg_temp.meeting(),0,'2026-01-02',pg_temp.newpoints(),pg_temp.mid(104)));
create function pg_temp.pid(n int) returns uuid language sql as $$
  select (body->'added_points'->>pg_temp.mid(n)::text)::uuid from results where key='save'
$$;
select is(public.save_meeting_output_working(pg_temp.meeting(),0,'2026-01-02',pg_temp.newpoints(),pg_temp.mid(104)),
  (select body from results where key='save'),'Save replay returns original version and original allocated IDs');
insert into results values('before_failure',public.get_meeting_output(pg_temp.meeting()));
select is(pg_temp.err($q$select public.save_meeting_output_working(pg_temp.meeting(),1,'2030-02-01',
  jsonb_build_array(jsonb_build_object('client_id',pg_temp.mid(204),'title','rollback')),pg_temp.mid(198))$q$),
  'P0001 TEST_RECEIPT_FAILURE','Late failure aborts the write after replacing points');
select is(public.get_meeting_output(pg_temp.meeting()),(select body from results where key='before_failure'),
  'Receipt failure restores the entire private body, date, order and version');
select is(jsonb_array_length(public.get_meeting_output(pg_temp.meeting())->'points'),3,'Replay does not append twice');
select is((public.get_meeting_output(pg_temp.meeting())->'points'->0->>'point_id')::uuid,pg_temp.pid(201),'New point map follows input insertion order');
select is(pg_temp.err($q$select public.save_meeting_output_working(pg_temp.sibling(),0,'2026-01-02',pg_temp.newpoints(),pg_temp.mid(104))$q$),
  'PT409 REQUEST_KEY_REUSED','A request cannot be replayed against a different meeting');
select is(pg_temp.err($q$select public.submit_meeting_output(pg_temp.meeting(),0,pg_temp.mid(105))$q$),'PT409 STALE_EDIT','Submit checks expected edit version');
select is(pg_temp.err($q$select public.save_meeting_output_working(pg_temp.meeting(),0,current_date,'[]',pg_temp.mid(105))$q$),
  'PT409 STALE_EDIT','Save checks expected edit version');
select is(pg_temp.err($q$select public.get_approved_meeting_output(pg_temp.meeting())$q$),'PT404 NOT_FOUND','Draft cannot be printed');
select is((select count(*) from public.list_meeting_outputs(p_week_start=>'2044-12-31',p_search=>'qUeUe')),1::bigint,'Supervisor search matches visible descriptions and W54');
select is((select count(*) from public.list_meeting_outputs(p_search=>'%')),0::bigint,'Search treats percent literally');
select isnt((select meeting_id from public.list_meeting_outputs(p_limit=>1)),
  (select meeting_id from public.list_meeting_outputs(p_limit=>1,p_offset=>1)),'Ordered pages separate meetings even with timestamp ties');
select is(pg_temp.err($q$select public.review_meeting_output(pg_temp.meeting(),1,'approve',null,pg_temp.mid(190))$q$),'42501 FORBIDDEN','Supervisor cannot review');

select pg_temp.actor(13);
select is(public.get_meeting_output_context()->>'role','management','Management context has the reviewer role');
select is((select count(*) from public.list_meeting_outputs(p_search=>'Alpha')),0::bigint,'Management search omits unsubmitted content');
select is((select meeting_count from public.list_meeting_output_departments() where department_id=pg_temp.mid(1)),0::bigint,'Department count excludes drafts');
select is(pg_temp.err($q$select public.get_meeting_output(pg_temp.meeting())$q$),pg_temp.err($q$select public.get_meeting_output(pg_temp.mid(999))$q$),
  'Draft and unknown detail return identical errors');
select is(pg_temp.err($q$select public.review_meeting_output(pg_temp.meeting(),1,'return','note',pg_temp.mid(106))$q$),
  'PT404 NOT_FOUND','Review of a hidden draft cannot disclose its state');
select is(pg_temp.err($q$select public.save_meeting_output_working(pg_temp.meeting(),1,current_date,'[]',pg_temp.mid(107))$q$),
  '42501 FORBIDDEN','Management cannot edit content');
select pg_temp.actor(12);
select is((select count(*) from public.list_meeting_outputs(p_department_id=>pg_temp.mid(1))),0::bigint,'Additional membership does not authorize a department filter');
select is(pg_temp.err($q$select public.get_meeting_output(pg_temp.meeting())$q$),'PT404 NOT_FOUND','Another primary department cannot read this meeting');
select is(pg_temp.err($q$select public.submit_meeting_output(pg_temp.meeting(),1,pg_temp.mid(106))$q$),'PT404 NOT_FOUND','Another primary department cannot mutate this meeting');
select pg_temp.actor(14);
select is(pg_temp.err('select public.list_meeting_outputs()'),'42501 FORBIDDEN','Employee cannot list');
select pg_temp.actor(15);
select is(pg_temp.err('select public.get_meeting_output_context()'),'42501 FORBIDDEN','Disabled supervisor cannot open the module');
select pg_temp.actor(11);
select is(pg_temp.err($q$select public.save_meeting_output_working(pg_temp.meeting(),1,current_date,
  jsonb_build_array(jsonb_build_object('point_id',pg_temp.mid(987),'title','unknown')),pg_temp.mid(108))$q$),'22023 VALIDATION_FAILED','Unknown point is rejected');
select is(pg_temp.err(format('select public.save_meeting_output_working(pg_temp.meeting(),1,current_date,%L::jsonb,pg_temp.mid(108))',bad::text)),
  '22023 VALIDATION_FAILED','Malformed point input is rejected: '||label)
from (values ('blank title',jsonb_build_array(jsonb_build_object('point_id',pg_temp.pid(201),'title',E' \t'))),
  ('manual order',jsonb_build_array(jsonb_build_object('point_id',pg_temp.pid(201),'title','a','position',42))),
  ('duplicate',pg_temp.newpoints()||pg_temp.newpoints()),('scalar','[1]'::jsonb),('not array','{}'::jsonb)) t(label,bad);
select is(public.get_meeting_output(pg_temp.meeting())->>'edit_version','1','Failed saves preserve version and can reuse the failed key');

insert into results values('submit1',public.submit_meeting_output(pg_temp.meeting(),1,pg_temp.mid(108)));
select is(public.submit_meeting_output(pg_temp.meeting(),1,pg_temp.mid(108)),(select body from results where key='submit1'),'Submit replay succeeds after state changed');
select is(pg_temp.err($q$select public.save_meeting_output_working(pg_temp.meeting(),2,current_date,'[]',pg_temp.mid(109))$q$),
  'PT409 PENDING_LOCKED','Pending content is frozen');
select pg_temp.actor(13);
select is((select pending_count from public.list_meeting_output_departments() where department_id=pg_temp.mid(1)),1::bigint,'Pending count ignores sibling draft');
select is(public.get_meeting_output(pg_temp.meeting())->>'edit_version',null::text,'Management detail excludes private edit version');
select is(pg_temp.err($q$select public.review_meeting_output(pg_temp.meeting(),1,'return',E' \t',pg_temp.mid(109))$q$),
  '22023 VALIDATION_FAILED','Management must supply nonblank feedback');
insert into results values('return1',public.review_meeting_output(pg_temp.meeting(),1,'return','Revise one',pg_temp.mid(109)));
insert into results values('visible1',public.get_meeting_output(pg_temp.meeting()));
select pg_temp.actor(11);
insert into results values('begin',public.begin_meeting_output_edit(pg_temp.meeting(),pg_temp.mid(110)));
select is(public.begin_meeting_output_edit(pg_temp.meeting(),pg_temp.mid(110)),(select body from results where key='begin'),'Begin edit replay does not clone twice');
select is(public.get_meeting_output(pg_temp.meeting())->>'return_note','Revise one','Supervisor working copy retains the general return note');
create function pg_temp.revision() returns jsonb language sql as $$
  select jsonb_build_array(jsonb_build_object('point_id',pg_temp.pid(203),'title','Gamma'),
    jsonb_build_object('client_id',pg_temp.mid(204),'title','Delta'),
    jsonb_build_object('point_id',pg_temp.pid(201),'title','Private title','description','Private description'))
$$;
insert into results values('revision',public.save_meeting_output_working(pg_temp.meeting(),3,'2026-04-08',pg_temp.revision(),pg_temp.mid(111)));
select is((select array_agg((e->>'position')::int order by ord) from jsonb_array_elements(public.get_meeting_output(pg_temp.meeting())->'points')
  with ordinality t(e,ord)),array[1,3,4],'Reversed input retains existing positions, omission deletes and new point appends');
select is(public.get_meeting_output(pg_temp.meeting())->'points'->0->>'description','Private description','Description can be edited');
select pg_temp.actor(13);
select is(public.get_meeting_output(pg_temp.meeting()),(select body from results where key='visible1'),'Management detail does not change during private revision');
select is((select count(*) from public.list_meeting_outputs(p_search=>'Private description')),0::bigint,'Private descriptions cannot influence search');
select is((select meeting_count from public.list_meeting_output_departments('2044-12-31','2026-04-08','returned','Private title') where department_id=pg_temp.mid(1)),
  0::bigint,'Private dates and point titles cannot influence filtered department counts');
select is((select point_count from public.list_meeting_outputs(pg_temp.mid(1),'2044-12-31','2026-01-02','returned','Beta')),3::bigint,'Returned filters and point counts use the frozen submission');
select is(public.review_meeting_output(pg_temp.meeting(),1,'return','Revise one',pg_temp.mid(109)),(select body from results where key='return1'),'Matching review replay returns original response');
select pg_temp.actor(11);
select public.submit_meeting_output(pg_temp.meeting(),4,pg_temp.mid(112));
select pg_temp.actor(13);
select is(pg_temp.err($q$select public.review_meeting_output(pg_temp.meeting(),1,'approve',null,pg_temp.mid(113))$q$),
  'PT409 STALE_SUBMISSION','First-attempt conflict for an obsolete submission');
select is(public.get_meeting_output(pg_temp.meeting())->'comparison'->'modified'->0->'previous'->>'title','Alpha','First diff retains previous point content');
select is(public.get_meeting_output(pg_temp.meeting())->'comparison'->'added'->0->>'title','Delta','First diff records additions');
select is(public.get_meeting_output(pg_temp.meeting())->'comparison'->'deleted'->0->>'title','Beta','First diff records deletions');
select public.review_meeting_output(pg_temp.meeting(),2,'return','Revise two',pg_temp.mid(113));
select pg_temp.actor(11);
select public.begin_meeting_output_edit(pg_temp.meeting(),pg_temp.mid(114));
select public.submit_meeting_output(pg_temp.meeting(),6,pg_temp.mid(115));
select pg_temp.actor(13);
select is(public.get_meeting_output(pg_temp.meeting())->'comparison','{"meeting_date":null,"added":[],"modified":[],"deleted":[]}'::jsonb,
  'Second diff uses the latest returned submission');
select is(public.get_meeting_output(pg_temp.meeting())->>'baseline_submission_no','2','Second resubmission names exact returned revision');
insert into results values('approved',public.review_meeting_output(pg_temp.meeting(),3,'approve',null,pg_temp.mid(116)));
select is(public.review_meeting_output(pg_temp.meeting(),3,'approve',null,pg_temp.mid(116)),(select body from results where key='approved'),'Final approval retry returns original successful result');
select is(pg_temp.err($q$select public.review_meeting_output(pg_temp.meeting(),3,'return','late',pg_temp.mid(116))$q$),'PT409 REQUEST_KEY_REUSED','Review request cannot switch decisions');
select is(pg_temp.err($q$select public.review_meeting_output(pg_temp.meeting(),3,'return','late',pg_temp.mid(117))$q$),'PT409 FINAL_APPROVED','Conflicting final review fails');
select is(public.get_approved_meeting_output(pg_temp.meeting())->'points'->0->>'title','Private title','Print includes only finally approved points');
select is(public.get_approved_meeting_output(pg_temp.meeting())->>'return_note',null::text,'Final document discards temporary feedback');
select is(public.get_approved_meeting_output(pg_temp.meeting())->>'reviewed_by',pg_temp.mid(13)::text,'Final document includes actual reviewer');
select pg_temp.actor(11);
select is(pg_temp.err($q$select public.begin_meeting_output_edit(pg_temp.meeting(),pg_temp.mid(118))$q$),'PT409 FINAL_APPROVED','Final meeting cannot be reopened');
select is(pg_temp.err($q$select public.submit_meeting_output(pg_temp.meeting(),7,pg_temp.mid(118))$q$),'PT409 FINAL_APPROVED','Final meeting cannot be resubmitted');
select is(public.save_meeting_output_working(pg_temp.meeting(),0,'2026-01-02',pg_temp.newpoints(),pg_temp.mid(104)),
  (select body from results where key='save'),'Lost save response can replay after final approval without mutation');
select is(public.get_meeting_output(pg_temp.sibling())->>'review_state','unsubmitted','Sibling remains independent after approval');
select public.save_meeting_output_working(pg_temp.sibling(),0,'2026-01-02',pg_temp.newpoints(),pg_temp.mid(120));
select public.submit_meeting_output(pg_temp.sibling(),1,pg_temp.mid(121));
select pg_temp.actor(13);
select public.review_meeting_output(pg_temp.sibling(),1,'approve',null,pg_temp.mid(122));
select is(public.get_approved_meeting_output(pg_temp.sibling())->>'submission_no','1','Approval on first submission');
select pg_temp.actor(12);
select is(pg_temp.err($q$select public.get_approved_meeting_output(pg_temp.meeting())$q$),'PT404 NOT_FOUND','Print checks primary department');
reset role;
select set_config('request.jwt.claim.role','service_role',true);
update public.profiles set is_active=false where id=pg_temp.mid(11);
set local role authenticated;
select pg_temp.actor(11);
select is(pg_temp.err($q$select public.create_meeting_output('2044-12-31','2026-01-02',pg_temp.mid(101))$q$),
  '42501 FORBIDDEN','Deactivated author cannot replay an earlier success');
reset role;
update public.profiles set is_active=true,department_id=pg_temp.mid(2) where id=pg_temp.mid(11);
update public.profiles set is_active=false where id=pg_temp.mid(12);
set local role authenticated;
select is(pg_temp.err($q$select public.create_meeting_output('2044-12-31','2026-01-02',pg_temp.mid(101))$q$),
  'PT404 NOT_FOUND','Transferred author cannot replay a previous department receipt');
reset role;
select ok(not exists(select from private.meeting_output_request_receipts where request_id=pg_temp.mid(198)),
  'Failed write has no success receipt');
select ok((select count(*)=10 and bool_and(p.prosecdef and p.proowner=(select relowner from pg_class where oid='private.meeting_outputs'::regclass)
    and p.proconfig @> array['search_path=""'] and has_function_privilege('authenticated',p.oid,'execute')
    and not has_function_privilege('anon',p.oid,'execute') and not has_function_privilege('service_role',p.oid,'execute'))
  from pg_proc p where pronamespace='public'::regnamespace and proname in
    ('get_meeting_output_context','list_meeting_output_departments','list_meeting_outputs','get_meeting_output',
     'create_meeting_output','begin_meeting_output_edit','save_meeting_output_working','submit_meeting_output',
     'review_meeting_output','get_approved_meeting_output')),'Ten public RPCs have the foundation owner, restricted execution and pinned path');
select ok(not exists(select from pg_proc p where p.pronamespace='private'::regnamespace and p.proname like 'meeting_rpc_%'
  and has_function_privilege('authenticated',p.oid,'execute')),'Authenticated cannot invoke private helpers');
select ok(not exists(select from private.meeting_output_request_receipts where result_meta::text like '%Private title%'),
  'Receipts contain no meeting point text');
set constraints all immediate;
select * from finish();
rollback;
