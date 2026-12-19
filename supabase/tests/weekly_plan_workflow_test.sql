begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

create function pg_temp.uid(n integer) returns uuid language sql immutable as $$
  select md5('weekly-plan-workflow-test/' || n)::uuid
$$;
create function pg_temp.actor(n integer) returns void language sql as $$
  select set_config('request.jwt.claim.sub',pg_temp.uid(n)::text,true);
  select set_config('request.jwt.claim.role','authenticated',true);
$$;
insert into public.departments(id,name,slug) select pg_temp.uid(n),'Workflow '||n,'workflow-test-'||n from generate_series(1,3) n;
insert into auth.users(id,email,aud,role,created_at,updated_at)
  select pg_temp.uid(n),'weekly-workflow-'||n||'@example.invalid','authenticated','authenticated',now(),now()
  from generate_series(11,17) n;
select set_config('request.jwt.claim.role','service_role',true);
update public.profiles p set department_id=pg_temp.uid(f.dept),role=f.role::public.app_role,is_active=true
from (values (11,1,'department_supervisor'),(12,2,'department_supervisor'),(13,1,'employee'),
 (14,null,'management'),(15,3,'department_supervisor'),(16,3,'department_supervisor'),(17,2,'employee'))
 as f(n,dept,role) where p.id=pg_temp.uid(f.n);
insert into public.profile_departments(profile_id,department_id) values(pg_temp.uid(17),pg_temp.uid(1));
create temporary table handles(name text primary key, id uuid not null);
grant select,insert on handles to authenticated;
create function pg_temp.handle(k text) returns uuid language sql stable as $$select id from pg_temp.handles where name=k$$;
create function pg_temp.routine(t text,a integer,s text,d date default null,m integer default null)
returns jsonb language sql as $$
  select jsonb_build_object('title',t,'assignee_id',pg_temp.uid(a),'schedule',s,'execution_date',d,'weekday_mask',m)
$$;
create function pg_temp.objective(tasks jsonb) returns jsonb language sql as $$
  select jsonb_build_array(jsonb_build_object('title','Weekly objective','owner_id',pg_temp.uid(11),'tasks',tasks))
$$;
create function pg_temp.save(k text,v bigint,o jsonb,r jsonb) returns bigint language sql as $$
  select version from public.save_weekly_plan_draft(pg_temp.handle(k),v,o,r)
$$;
create function pg_temp.new_plan(k text,dept integer,week date,copy boolean default false) returns void language sql as $$
  insert into pg_temp.handles select k,id from public.create_weekly_plan(pg_temp.uid(dept),week,copy)
$$;

set local role authenticated;
select pg_temp.actor(15);
select throws_ok($$select pg_temp.new_plan('ambiguous',3,'2026-01-01')$$,'23514',null,'Multiple eligible supervisors need an explicit designation');
reset role;
select is((select count(*) from public.weekly_plan_supervisors where department_id=pg_temp.uid(3)),0::bigint,'Ambiguity creates no designation');
insert into public.weekly_plan_supervisors values(pg_temp.uid(3),pg_temp.uid(16));
set local role authenticated;
select throws_ok($$select pg_temp.new_plan('wrong',3,'2026-01-01')$$,'42501',null,'Existing designation excludes the other eligible supervisor');
select pg_temp.actor(16);
select lives_ok($$select pg_temp.new_plan('designated',3,'2026-01-01')$$,'Explicit designation resolves ambiguity');
-- Exercise each status as the closest source. Clear the copied draft before
-- the next import so it does not hide the earlier plan under test.
select pg_temp.save('designated',1,'[]',jsonb_build_array(pg_temp.routine('Known source',16,'daily')));
select public.submit_weekly_plan(pg_temp.handle('designated'),2);
select pg_temp.new_plan('from-pending',3,'2026-01-03',true);
select is((select title from public.weekly_plan_items where revision_id=pg_temp.handle('from-pending')),'Known source','Pending source eligible for routine copying');
select pg_temp.save('from-pending',1,'[]','[]');
select pg_temp.actor(14);
select public.return_weekly_plan(pg_temp.handle('designated'),3,'Update');
select pg_temp.actor(16);
select pg_temp.new_plan('from-returned',3,'2026-01-10',true);
select is((select title from public.weekly_plan_items where revision_id=pg_temp.handle('from-returned')),'Known source','Returned source eligible for routine copying');
select pg_temp.save('from-returned',1,'[]','[]');
insert into handles select 'fixture-round',id from public.revise_returned_weekly_plan(pg_temp.handle('designated'),4);
select public.submit_weekly_plan(pg_temp.handle('fixture-round'),1);
-- Synthetic existing approved history only; the application has no approval RPC.
reset role;
select pg_temp.actor(14);
update public.weekly_plan_revisions set decision='approved',reviewed_by=auth.uid(),reviewed_at=clock_timestamp()
  where id=pg_temp.handle('fixture-round');
set local role authenticated;
select pg_temp.actor(16);
select pg_temp.new_plan('from-approved',3,'2026-01-17',true);
select ok(exists(select 1 from public.weekly_plan_items i join public.weekly_plan_revisions r on r.id=i.revision_id
  where r.id=pg_temp.handle('from-approved') and i.title='Known source' and r.submitted_at is null
    and r.decision is null and r.review_note is null and r.revision_no=1),'Approved source copies routines into a fresh draft without review history');

select pg_temp.actor(11);
select pg_temp.new_plan('source',1,'2025-12-20');
select is((select supervisor_id from public.weekly_plan_supervisors where department_id=pg_temp.uid(1)),pg_temp.uid(11),'Unique active member resolved server-side');
select is((select version from public.weekly_plan_revisions where id=pg_temp.handle('source')),1::bigint,'New plan reopens as initial draft at version one');
select throws_ok($$select pg_temp.new_plan('dup',1,'2025-12-20')$$,'23505',null,'Duplicate plan rejected');
select throws_ok($$select public.submit_weekly_plan(pg_temp.handle('source'),1)$$,'23514',null,'Empty submission rejected');
select is(pg_temp.save('source',1,'[{"title":"Pending owner","tasks":[{"title":"Incomplete task"}]}]',
  '[{"title":"Awaiting weekdays","schedule":"weekdays"}]'),2::bigint,'Incomplete draft saves with missing owner, assignees, dates and weekday selection');
select throws_ok($$select public.submit_weekly_plan(pg_temp.handle('source'),2)$$,'23514',null,'Incomplete objective rejected');
insert into handles select 'old-objective',id from public.weekly_plan_objectives where revision_id=pg_temp.handle('source');
insert into handles select 'old-task',id from public.weekly_plan_items where objective_id=pg_temp.handle('old-objective');
select is(pg_temp.save('source',2,jsonb_build_array(jsonb_build_object('id',pg_temp.handle('old-objective'),'title','Updated objective',
  'owner_id',pg_temp.uid(11),'tasks',jsonb_build_array(jsonb_build_object('id',pg_temp.handle('old-task'),'title','Updated linked task',
  'assignee_id',pg_temp.uid(17),'execution_date','2025-12-26')))),
  jsonb_build_array(pg_temp.routine('Friday routine',13,'single','2025-12-26'),
   pg_temp.routine('Saturday routine',11,'single','2025-12-20'),pg_temp.routine('Every day',13,'daily'),
   pg_temp.routine('Friday and Saturday',13,'weekdays',null,96))),3::bigint,'Full save updates existing rows and removes the omitted routine');
select is((select title from public.weekly_plan_items where id=pg_temp.handle('old-task')),'Updated linked task','Item identity survives editing and reopening');
select is((select count(*) from public.weekly_plan_items where revision_id=pg_temp.handle('source')),5::bigint,'Exactly the requested content survives');
select throws_ok($$select pg_temp.save('source',2,'[]','[]')$$,'PT409','WEEKLY_PLAN_VERSION_CONFLICT','Stale writer cannot erase a newer save');
select throws_ok($$select pg_temp.save('source',3,'[]',null)$$,'22023',null,'Missing collection is not interpreted as a deletion');
select pg_temp.new_plan('empty-nearer',1,'2025-12-27');
select throws_ok($$select pg_temp.save('empty-nearer',1,jsonb_build_array(jsonb_build_object(
  'id',pg_temp.handle('old-objective'),'title','Other draft ID','tasks','[]'::jsonb)),'[]')$$,'22023',null,'Existing IDs are scoped to the target draft');
select throws_ok($$select pg_temp.save('empty-nearer',1,'[]',jsonb_build_array(pg_temp.routine('Foreign employee',12,'daily')))$$,
  '23514',null,'Draft save enforces assignment scope');
select pg_temp.new_plan('future',1,'2026-01-03');
select pg_temp.save('future',1,'[]',jsonb_build_array(pg_temp.routine('Future routine',11,'daily')));
select pg_temp.actor(12);
select pg_temp.new_plan('other',2,'2025-12-27');
select pg_temp.save('other',1,'[]',jsonb_build_array(pg_temp.routine('Foreign routine',12,'daily')));
select throws_ok($$select pg_temp.save('source',3,'[]','[]')$$,'42501',null,'Other supervisor cannot save a foreign draft');
select throws_ok($$select pg_temp.new_plan('foreign',1,'2026-01-01')$$,'42501',null,'Other supervisor cannot create in this department');
select pg_temp.actor(14);
select is((select count(*) from public.weekly_plan_revisions where id=pg_temp.handle('source')),0::bigint,'Management cannot reopen unsubmitted revisions');
select throws_ok($$select public.return_weekly_plan(pg_temp.handle('source'),3,'Review')$$,'42501',null,'Management cannot probe a draft via review RPC');
select pg_temp.actor(11);
select pg_temp.new_plan('target',1,'2026-01-01',true);
select results_eq($$select title from public.weekly_plan_items where revision_id=pg_temp.handle('target') order by title$$,
  $$values ('Every day'),('Friday and Saturday'),('Friday routine'),('Saturday routine')$$,
  'Copies only routines from nearest earlier plan with routines, including drafts; skips future and foreign plans');
select is((select count(*) from public.weekly_plan_objectives where revision_id=pg_temp.handle('target')),0::bigint,'Routine import excludes objectives');
select is((select execution_date from public.weekly_plan_items where revision_id=pg_temp.handle('target') and title='Friday routine'),
  date '2026-01-02','Single Friday maps to Friday in the partial target week');
select is((select execution_date from public.weekly_plan_items where revision_id=pg_temp.handle('target') and title='Saturday routine'),
  null::date,'Absent Saturday requires a date correction');
select is((select execution_date from public.weekly_plan_items where revision_id=pg_temp.handle('source') and title='Saturday routine'),
  date '2025-12-20','Source date is unchanged');
select ok(not exists(select 1 from public.weekly_plan_items a join public.weekly_plan_items b on b.id=a.id
  where a.revision_id=pg_temp.handle('source') and b.revision_id=pg_temp.handle('target')),'Copied items have fresh IDs');
select is((select version from public.weekly_plan_revisions where id=pg_temp.handle('source')),3::bigint,'Source version is unchanged after copying');
select throws_ok($$select public.submit_weekly_plan(pg_temp.handle('target'),1)$$,'23514',null,'A missing selected weekday must be corrected even with another valid day');
select pg_temp.save('target',1,'[]',jsonb_build_array(pg_temp.routine('Fix date',13,'single')));
select throws_ok($$select public.submit_weekly_plan(pg_temp.handle('target'),2)$$,'23514',null,'An uncorrected single date cannot be submitted');
select pg_temp.save('target',2,'[]',jsonb_build_array(pg_temp.routine('Every valid day',13,'daily')));
select is((select version from public.submit_weekly_plan(pg_temp.handle('target'),3)),4::bigint,'Routine-only submission succeeds');
select throws_ok($$select public.submit_weekly_plan(pg_temp.handle('target'),3)$$,'PT409','WEEKLY_PLAN_VERSION_CONFLICT','Duplicate submission with previous version refused');
select throws_ok($$select pg_temp.save('target',4,'[]','[]')$$,'42501',null,'Submitted revision frozen for current-version saves');
select pg_temp.actor(13);
select throws_ok($$select public.return_weekly_plan(pg_temp.handle('target'),4,'Return')$$,'42501',null,'Employee cannot return a plan');
select pg_temp.actor(14);
select throws_ok($$select public.return_weekly_plan(pg_temp.handle('target'),4,E' \t ')$$,'23514',null,'Blank reason rejected');
select is((select review_note from public.return_weekly_plan(pg_temp.handle('target'),4,' Change routine ')),'Change routine','Management return records its reason');
select pg_temp.actor(11);
select is((select version from public.submit_weekly_plan(pg_temp.handle('source'),3)),4::bigint,'Complete objective with linked task submits');
select pg_temp.actor(14);
select public.return_weekly_plan(pg_temp.handle('source'),4,'First round reason');
select pg_temp.actor(11);
insert into handles select 'next',id from public.revise_returned_weekly_plan(pg_temp.handle('source'),5);
select ok(exists(select 1 from public.weekly_plan_items i join public.weekly_plan_objectives o on o.id=i.objective_id
  where i.revision_id=pg_temp.handle('next') and o.revision_id=i.revision_id and o.id<>pg_temp.handle('old-objective')
    and i.id<>pg_temp.handle('old-task') and i.assignee_id=pg_temp.uid(17)),'New revision preserves linked task, assignment and new parent/child IDs');
select throws_ok($$select public.revise_returned_weekly_plan(pg_temp.handle('source'),5)$$,'23514',null,'Duplicate reopening cannot create a third draft');
select pg_temp.actor(14);
select is((select count(*) from public.weekly_plan_items where revision_id=pg_temp.handle('next')),0::bigint,'Unsubmitted replacement remains private');
select pg_temp.actor(11);
select pg_temp.save('next',1,pg_temp.objective('[]'),jsonb_build_array(pg_temp.routine('Extra routine',13,'daily')));
select throws_ok($$select public.submit_weekly_plan(pg_temp.handle('next'),2)$$,'23514',null,'Routines cannot replace the required task for an objective');
select pg_temp.save('next',2,'[]',jsonb_build_array(pg_temp.routine('Revised routine',17,'daily')));
reset role;
delete from public.profile_departments where profile_id=pg_temp.uid(17) and department_id=pg_temp.uid(1);
set local role authenticated;
select throws_ok($$select public.submit_weekly_plan(pg_temp.handle('next'),3)$$,'23514',null,'Submission rechecks lost employee membership');
select pg_temp.save('next',3,'[]',jsonb_build_array(pg_temp.routine('Revised routine',11,'daily')));
select is((select revision_no from public.submit_weekly_plan(pg_temp.handle('next'),4)),2,'Corrected revision resubmits as round two');
select pg_temp.actor(14);
select public.return_weekly_plan(pg_temp.handle('next'),5,'Second round reason');
select results_eq($$select review_note from public.weekly_plan_revisions where plan_id=(select plan_id from public.weekly_plan_revisions
  where id=pg_temp.handle('next')) order by revision_no$$,$$values ('First round reason'),('Second round reason')$$,'Every submitted round retains its own reason');
reset role;
select set_config('request.jwt.claim.role','service_role',true);
update public.profiles set role='employee' where id=pg_temp.uid(11);
set local role authenticated;
select pg_temp.actor(11);
select throws_ok($$select pg_temp.save('future',2,'[]','[]')$$,'42501',null,'Former supervisor loses access even with the latest version');
select pg_temp.actor(14);
select throws_ok($$select pg_temp.save('source',5,'[]','[]')$$,'42501',null,'Management cannot edit returned content');
reset role;
set local role anon;
select throws_ok($$select public.submit_weekly_plan(null,6)$$,'42501','permission denied for function submit_weekly_plan','Anonymous caller cannot execute workflow');
reset role;
select is((select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public'
  and p.proname in ('create_weekly_plan','save_weekly_plan_draft','submit_weekly_plan','return_weekly_plan','revise_returned_weekly_plan')
  and has_function_privilege('authenticated',p.oid,'execute') and not has_function_privilege('anon',p.oid,'execute')),
  5::bigint,'Exactly the five authorized workflow entry points have authenticated-only client access');
select ok(not exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='private'
  and p.proname in ('require_weekly_plan_creator','lock_weekly_plan_revision','copy_weekly_plan_items','save_weekly_plan_item')
  and has_function_privilege('authenticated',p.oid,'execute')),'Internal workflow helpers cannot be called by application users');
select is((select count(*) from public.goals where department_id=pg_temp.uid(1)),0::bigint,'Workflow creates no operational goals');
select is((select count(*) from public.tasks where department_id=pg_temp.uid(1)),0::bigint,'Workflow creates no operational tasks');
select * from finish();
rollback;
