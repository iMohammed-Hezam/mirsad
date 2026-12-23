begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

select ok(not prosecdef and provolatile = 's' and 'row_security=on' = any(proconfig)
          and 'search_path=pg_catalog' = any(proconfig), p.proname || ' uses stable invoker RLS')
from pg_proc p where p.oid in ('public.read_task_timer_summary(uuid)'::regprocedure,
                              'public.read_task_timer_history(uuid,text,uuid)'::regprocedure);
select ok(has_function_privilege('authenticated', f, 'execute')
          and not has_function_privilege('anon', f, 'execute')
          and not has_function_privilege('service_role', f, 'execute'), f || ' execution grants')
from unnest(array['public.read_task_timer_summary(uuid)', 'public.read_task_timer_history(uuid,text,uuid)']) f;

create function pg_temp.fixture_id(label text) returns uuid language sql immutable
as $$ select md5('timer-read-contract:' || label)::uuid $$;
insert into public.departments (id, name, slug)
values (pg_temp.fixture_id('dept'), 'Timer read contract', 'timer-read-contract');
insert into auth.users (id, email, aud, role, created_at, updated_at)
select pg_temp.fixture_id(actor), 'timer-read-' || actor || '@example.invalid', 'authenticated', 'authenticated', now(), now()
from unnest(array['employee','peer','supervisor','management']) actor;
set local request.jwt.claim.role = 'service_role';
update public.profiles set
  role = case when id = pg_temp.fixture_id('management') then 'management'::public.app_role
              when id = pg_temp.fixture_id('supervisor') then 'department_supervisor'::public.app_role
              else 'employee'::public.app_role end,
  department_id = pg_temp.fixture_id('dept'), is_active = true
where id in (pg_temp.fixture_id('employee'),pg_temp.fixture_id('peer'),pg_temp.fixture_id('supervisor'),pg_temp.fixture_id('management'));
insert into public.tasks (id,title,department_id,created_by,planned_date,due_date,timer_enabled)
values (pg_temp.fixture_id('task'),'Read contract',pg_temp.fixture_id('dept'),pg_temp.fixture_id('employee'),current_date,current_date+1,true);
set local role authenticated;
set local request.jwt.claim.role = 'authenticated';
select set_config('request.jwt.claim.sub',pg_temp.fixture_id('supervisor')::text,true);
insert into public.task_assignees(task_id,profile_id) values (pg_temp.fixture_id('task'),pg_temp.fixture_id('employee'));
reset role;
insert into public.task_time_entries(task_id, profile_id, started_at, stopped_at, duration_seconds)
select pg_temp.fixture_id('task'),pg_temp.fixture_id(actor),now()-interval '30 seconds',now(),7
from unnest(array['employee','peer']) actor;
-- Open intervals use elapsed time, including the zero floor for future starts.
insert into public.task_time_entries(task_id,profile_id,started_at,duration_seconds)
values (pg_temp.fixture_id('task'),pg_temp.fixture_id('peer'),now()+interval '1 day',0);
insert into public.task_time_pauses(task_id,profile_id,started_at,ended_at,duration_seconds)
values (pg_temp.fixture_id('task'),pg_temp.fixture_id('employee'),now()-interval '10 seconds',now(),4);

set local role authenticated;
set local request.jwt.claim.role = 'authenticated';
select set_config('request.jwt.claim.sub',pg_temp.fixture_id('employee')::text,true);
select ok(row_security_active('public.task_time_entries') and row_security_active('public.task_time_pauses'), 'RLS active');
select is(public.read_task_timer_summary(pg_temp.fixture_id('task'))->'work_seconds','7'::jsonb,'employee sees own stored work only');
select is(public.read_task_timer_summary(pg_temp.fixture_id('task'))->'pause_seconds','4'::jsonb,'pause total is independent of work');
select is(jsonb_array_length(public.read_task_timer_summary(pg_temp.fixture_id('task'))->'owners'),1,'teammate absent from summary metadata');
select is(jsonb_array_length(public.read_task_timer_history(pg_temp.fixture_id('task'),'entries')->'rows'),1,'employee history matches scope');
select set_config('request.jwt.claim.sub',pg_temp.fixture_id('supervisor')::text,true);
select is(public.read_task_timer_summary(pg_temp.fixture_id('task'))->'work_seconds','14'::jsonb,'supervisor includes both owners and clamps future open time');
select is(public.read_task_timer_summary(pg_temp.fixture_id('task'))->'entry_count','3'::jsonb,'open rows included in count');
select is(public.read_task_timer_history(pg_temp.fixture_id('task'),'verify')->'entries'->0,
          public.read_task_timer_history(pg_temp.fixture_id('task'),'entries')->'proof','page proof matches verifier');
select is(public.read_task_timer_history(pg_temp.fixture_id('task'),'verify')->'pauses'->0,
          public.read_task_timer_history(pg_temp.fixture_id('task'),'pauses')->'proof','pause page proof matches verifier');
select is(public.read_task_timer_history(pg_temp.fixture_id('other'),'verify')->'entries','[]'::jsonb,'empty scope has zero proofs');
select is(public.read_task_timer_history(pg_temp.fixture_id('other'),'entries')->'proof','null'::jsonb,'empty page has a null proof');
select throws_ok($$select public.read_task_timer_history(null,'entries')$$,'22023',null,'require a task');
select throws_ok($$select public.read_task_timer_history(pg_temp.fixture_id('task'),'verify',pg_temp.fixture_id('peer'))$$,'22023',null,'verification always starts at beginning');
select throws_ok($$select public.read_task_timer_history(pg_temp.fixture_id('task'),'all')$$,'22023',null,'reject invalid kind');

delete from public.task_assignees where task_id=pg_temp.fixture_id('task') and profile_id=pg_temp.fixture_id('employee');
select set_config('request.jwt.claim.sub',pg_temp.fixture_id('employee')::text,true);
select is(public.read_task_timer_summary(pg_temp.fixture_id('task'))->'owners','[]'::jsonb,'creator loses history when assignment is revoked');
select is(public.read_task_timer_history(pg_temp.fixture_id('task'),'verify')->'pauses','[]'::jsonb,'no stale pause proof after revocation');
set local role postgres;
update public.task_time_entries set stopped_at=started_at, duration_seconds=0
where task_id=pg_temp.fixture_id('task') and stopped_at is null;
update public.tasks set archived_at=now() where id=pg_temp.fixture_id('task');
set local role authenticated;
select set_config('request.jwt.claim.sub',pg_temp.fixture_id('supervisor')::text,true);
select is(public.read_task_timer_summary(pg_temp.fixture_id('task'))->'entry_count','3'::jsonb,'archiving retains authorized history');
set local role postgres;
update public.tasks set deleted_at=now() where id=pg_temp.fixture_id('task');
set local role authenticated;
select is(public.read_task_timer_summary(pg_temp.fixture_id('task'))->'entry_count','0'::jsonb,'supervisor loses deleted history');
select set_config('request.jwt.claim.sub',pg_temp.fixture_id('management')::text,true);
select is(public.read_task_timer_summary(pg_temp.fixture_id('task'))->'entry_count','3'::jsonb,'management retains deleted history');
select * from finish();
rollback;
