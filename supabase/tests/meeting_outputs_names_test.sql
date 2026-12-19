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

-- Use a previous partial operational week (W54) for every default fixture.
select ok(to_regprocedure('public.create_meeting_output_with_name(date,date,uuid,text)') is not null,
          'An optional name can be supplied on create');
set local role authenticated;
select pg_temp.actor(11);
create temporary table names(key text primary key, id uuid, receipt jsonb);
create function pg_temp.id(label text) returns uuid language sql stable as $$
  select id from names where key=label
$$;
create function pg_temp.add(label text, name text, week date default '2044-12-31') returns void language plpgsql as $$
declare result jsonb;
begin
  result := public.create_meeting_output_with_name(week,'2026-01-01',gen_random_uuid(),name);
  insert into names values(label,(result->>'meeting_id')::uuid,result);
end $$;
create function pg_temp.body(label text) returns jsonb language sql stable as $$
  select public.get_meeting_output(pg_temp.id(label))
$$;
create function pg_temp.save(label text, name text, request uuid default gen_random_uuid()) returns jsonb language sql as $$
  select public.save_meeting_output_working_with_name(pg_temp.id(label),(doc->>'edit_version')::bigint,
    (doc->>'meeting_date')::date,
    case when doc->'points'='[]'::jsonb then jsonb_build_array(jsonb_build_object('client_id',pg_temp.mid(500),'title','Point only'))
         else (select jsonb_agg(p-'position') from jsonb_array_elements(doc->'points') p) end,request,name)
  from pg_temp.body(label) doc
$$;
create function pg_temp.submit(label text, request uuid default gen_random_uuid()) returns jsonb language sql as $$
  select public.submit_meeting_output(pg_temp.id(label),(pg_temp.body(label)->>'edit_version')::bigint,request)
$$;
create function pg_temp.reopen(label text) returns void language plpgsql as $$
begin
  perform pg_temp.actor(13);
  perform public.review_meeting_output(pg_temp.id(label),(pg_temp.body(label)->>'submission_no')::bigint,'return','تعديل',gen_random_uuid());
  perform pg_temp.actor(11);
  perform public.begin_meeting_output_edit(pg_temp.id(label),gen_random_uuid());
end $$;
select pg_temp.add('hidden','اسم خاص');
select pg_temp.add('empty','');
select pg_temp.add('null',null);
select pg_temp.add('main',U&'\0009\00a0\2003\000a');
select is((select count(*) from public.list_meeting_outputs() where meeting_name is null and public_ordinal is null
  and operational_week_number=54 and display_name='مسودة اجتماع – الأسبوع 54'),3::bigint,'NULL, empty and Unicode whitespace select private draft fallback');
select is(pg_temp.body('hidden')->>'meeting_name','اسم خاص','Arabic draft name is versioned content');
select pg_temp.actor(13);
select is((select count(*) from public.list_meeting_outputs(p_search=>'اسم خاص')),0::bigint,'Draft name is invisible to management search');
select is((select meeting_count from public.list_meeting_output_departments(p_search=>'اسم خاص') where department_id=pg_temp.mid(1)),0::bigint,
  'Draft name is invisible to department counters');
select pg_temp.actor(11);
select pg_temp.save('main',null);
select is(pg_temp.err($q$select pg_temp.submit('main',pg_temp.mid(198))$q$),'P0001 TEST_RECEIPT_FAILURE','Late first-submit failure reaches receipt write');
select is(pg_temp.body('main')->>'public_ordinal',null::text,'Failed submit leaves draft without public ordinal');
select pg_temp.submit('main');
select is(pg_temp.body('main')->>'display_name','مخرجات الاجتماع الأول – الأسبوع 54','First public ordinal excludes drafts and rolled-back submission');
select pg_temp.add('second','  فريق 🚀  ');
select is(pg_temp.body('second')->>'display_name','فريق 🚀','Outer whitespace is trimmed and Unicode is preserved');
select pg_temp.save('second','فريق 🚀');
select pg_temp.submit('second');
select is(pg_temp.body('second')->>'public_ordinal','2','Another meeting on the same date receives number two even with a custom name');
select pg_temp.add('pastweek',null,'2026-01-01');
select pg_temp.save('pastweek','');
select pg_temp.submit('pastweek');
select is(pg_temp.body('pastweek')->>'display_name','مخرجات الاجتماع الأول – الأسبوع 1','Partial first week in another year starts its own sequence');
select pg_temp.actor(12);
select pg_temp.add('otherdept',null);
select pg_temp.save('otherdept',null);
select pg_temp.submit('otherdept');
select is(pg_temp.body('otherdept')->>'public_ordinal','1','Another primary department has an independent sequence');
select pg_temp.actor(11);
select pg_temp.reopen('main');
select pg_temp.save('main','تقرير جديد');
select pg_temp.actor(13);
select is(pg_temp.body('main')->>'display_name','مخرجات الاجتماع الأول – الأسبوع 54','Management still sees the returned name');
select is((select meeting_count from public.list_meeting_output_departments(p_search=>'جديد') where department_id=pg_temp.mid(1)),0::bigint,
  'Private edit cannot affect management counters');
select is((select count(*) from public.list_meeting_outputs(p_search=>'جديد')),0::bigint,'Private edit cannot enter management search');
select pg_temp.actor(11);
select is((select count(*) from public.list_meeting_outputs(p_search=>'جديد')),1::bigint,'Supervisor can search own working name');
select pg_temp.submit('main');
select is(pg_temp.body('main')->'comparison',jsonb_build_object('added','[]'::jsonb,'modified','[]'::jsonb,'deleted','[]'::jsonb,
  'meeting_date',null,'meeting_name',jsonb_build_object('previous',jsonb_build_object('meeting_name',null,'display_name','مخرجات الاجتماع الأول – الأسبوع 54'),
  'current',jsonb_build_object('meeting_name','تقرير جديد','display_name','تقرير جديد'))),'Name-only change includes automatic and custom names without point changes');
select pg_temp.reopen('main');
select is(pg_temp.body('main')->>'meeting_name','تقرير جديد','Reopening copies the submitted name');
select pg_temp.save('main',U&'\00a0تقرير جديد\2002');
select pg_temp.submit('main');
select ok(not (pg_temp.body('main')->'comparison' ? 'meeting_name'),'Equivalent normalized names do not produce changes');
select pg_temp.reopen('main');
select pg_temp.save('main','   ');
select pg_temp.submit('main');
select is(pg_temp.body('main')#>>'{comparison,meeting_name,current,display_name}','مخرجات الاجتماع الأول – الأسبوع 54','Clearing custom name restores original ordinal');
select is(pg_temp.body('main')#>>'{comparison,meeting_name,previous,meeting_name}','تقرير جديد','Comparison uses latest returned custom name');
select pg_temp.reopen('second');
select public.save_meeting_output_working_with_name(pg_temp.id('second'),(pg_temp.body('second')->>'edit_version')::bigint,
  '2026-02-02',jsonb_build_array(jsonb_build_object('point_id',pg_temp.body('second')#>>'{points,0,point_id}','title','New point')),gen_random_uuid(),'تقرير نهائي');
select pg_temp.submit('second');
select ok(pg_temp.body('second')#>>'{comparison,meeting_name,previous,meeting_name}'='فريق 🚀'
  and pg_temp.body('second')#>>'{comparison,meeting_date,current}'='2026-02-02'
  and pg_temp.body('second')#>>'{comparison,modified,0,current,title}'='New point','Custom rename, date and point changes compose');
select pg_temp.actor(13);
select is((select meeting_name from public.list_meeting_outputs(p_search=>'نهائي')),'تقرير نهائي','Management can now search the resubmitted name');
select public.review_meeting_output(pg_temp.id('second'),2,'approve',null,gen_random_uuid());
select is(public.get_approved_meeting_output(pg_temp.id('second'))->>'display_name','تقرير نهائي','Approved PDF uses frozen custom name');
select public.review_meeting_output(pg_temp.id('main'),4,'approve',null,gen_random_uuid());
select is(public.get_approved_meeting_output(pg_temp.id('main'))->>'display_name','مخرجات الاجتماع الأول – الأسبوع 54','Approved print uses original public ordinal');
select pg_temp.actor(11);
select is(pg_temp.err($q$select pg_temp.save('second','late')$q$),'PT409 FINAL_APPROVED','Approved name cannot be edited');
select is(pg_temp.err($q$select pg_temp.save('pastweek','late')$q$),'PT409 PENDING_LOCKED','Pending name cannot be edited');
insert into names(key,receipt) values('replay',public.create_meeting_output_with_name('2044-12-31','2026-01-01',pg_temp.mid(600),' عرض '));
update names set id=(receipt->>'meeting_id')::uuid where key='replay';
select is(public.create_meeting_output_with_name('2044-12-31','2026-01-01',pg_temp.mid(600),'عرض'),(select receipt from names where key='replay'),'Name-normalized create replays');
select is(pg_temp.err($q$select public.create_meeting_output_with_name('2044-12-31','2026-01-01',pg_temp.mid(600),'other')$q$),'PT409 REQUEST_KEY_REUSED','Create fingerprint includes the name');
update names set receipt=public.save_meeting_output_working_with_name(id,0,'2026-01-01','[]',pg_temp.mid(601),'جديد') where key='replay';
select is(public.save_meeting_output_working_with_name(pg_temp.id('replay'),0,'2026-01-01','[]',pg_temp.mid(601),' جديد '),(select receipt from names where key='replay'),'Named save replays exact receipt');
select is(pg_temp.err($q$select public.save_meeting_output_working_with_name(pg_temp.id('replay'),0,'2026-01-01','[]',pg_temp.mid(601),null)$q$),'PT409 REQUEST_KEY_REUSED','Changed name with same save key conflicts');
select is(pg_temp.err($q$select public.save_meeting_output_working_with_name(pg_temp.id('replay'),0,'2026-01-01','[]',pg_temp.mid(602),null)$q$),'PT409 STALE_EDIT','Named save still uses optimistic version');
select public.save_meeting_output_working(pg_temp.id('replay'),1,'2026-01-01','[]',pg_temp.mid(602));
select is(pg_temp.body('replay')->>'meeting_name','جديد','Legacy save preserves existing name');
reset role;
select is(left(pg_temp.err($q$update private.meeting_output_copies set meeting_name='changed' where output_id=pg_temp.id('second') and kind='approved'$q$),5),'23514','Storage rejects frozen name mutations');
select ok(not exists(select from private.meeting_output_request_receipts where result_meta ?| array['meeting_name','display_name']),'Receipts exclude name content');
select ok(not exists(select from pg_class c cross join pg_roles r where c.oid in ('private.meeting_name_counters'::regclass,'private.meeting_name_ordinals'::regclass)
  and r.rolname in ('anon','authenticated','authenticator','service_role') and (not c.relrowsecurity or has_table_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE'))),'No direct counter or ordinal access for clients');
select * from finish();
rollback;
