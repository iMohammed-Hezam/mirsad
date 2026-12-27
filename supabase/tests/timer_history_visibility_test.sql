begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

create function pg_temp.fixture_id(label text) returns uuid language sql immutable
as $$ select md5('timer-history-policy:' || label)::uuid $$;

insert into public.departments (id, name, slug)
values (pg_temp.fixture_id('dept'), 'Timer history', 'timer-history-policy');
insert into auth.users (id, email, aud, role, created_at, updated_at)
select pg_temp.fixture_id(actor), 'timer-history-' || actor || '@example.invalid',
       'authenticated', 'authenticated', now(), now()
from unnest(array['employee','peer','supervisor','management']) as fixtures(actor);

set local request.jwt.claim.role = 'service_role';
update public.profiles set
  role = case when id = pg_temp.fixture_id('supervisor') then 'department_supervisor'::public.app_role
              when id = pg_temp.fixture_id('management') then 'management'::public.app_role
              else 'employee'::public.app_role end,
  department_id = pg_temp.fixture_id('dept'), is_active = true, task_timer_enabled = true
where id in (pg_temp.fixture_id('employee'), pg_temp.fixture_id('peer'),
             pg_temp.fixture_id('supervisor'), pg_temp.fixture_id('management'));
update public.system_settings set task_timer_enabled = true where singleton;

insert into public.tasks (id,title,department_id,created_by,planned_date,due_date,timer_enabled)
values (pg_temp.fixture_id('task'), 'Timer history policy', pg_temp.fixture_id('dept'),
        pg_temp.fixture_id('employee'), current_date, current_date + 1, true);
insert into public.task_time_entries (task_id,profile_id,started_at,stopped_at,duration_seconds)
select pg_temp.fixture_id('task'), pg_temp.fixture_id(actor), now()-interval '5 seconds', now(), 5
from unnest(array['employee','peer']) as fixtures(actor);
insert into public.task_time_pauses (task_id,profile_id,started_at,ended_at,duration_seconds)
select pg_temp.fixture_id('task'), pg_temp.fixture_id(actor), now()-interval '7 seconds', now(), 7
from unnest(array['employee','peer']) as fixtures(actor);

set local role authenticated;
set local request.jwt.claim.role = 'authenticated';
select set_config('request.jwt.claim.sub', pg_temp.fixture_id('employee')::text, true);
select ok(row_security_active('public.task_time_entries') and row_security_active('public.task_time_pauses'),
  'both timer tables enforce row security for the reader');
select is((select id from public.tasks where id=pg_temp.fixture_id('task')), pg_temp.fixture_id('task'),
  'employee can see the parent they created');
set local plan_cache_mode = force_generic_plan;
prepare history(uuid) as select array[(select count(*) from public.task_time_entries where task_id=$1),
                                      (select count(*) from public.task_time_pauses where task_id=$1)];
select results_eq($$execute history(pg_temp.fixture_id('task'))$$, $$select array[0,0]::bigint[]$$,
  'creator without assignment cannot see even their own previous intervals');
select throws_ok($$select public.employee_start_task_timer(pg_temp.fixture_id('task'))$$,
  '42501', null, 'unassigned employee cannot start the timer');

select set_config('request.jwt.claim.sub', pg_temp.fixture_id('supervisor')::text, true);
select results_eq($$execute history(pg_temp.fixture_id('task'))$$, $$select array[2,2]::bigint[]$$,
  'authorized supervisor sees teammates on the same prepared plan');
insert into public.task_assignees(task_id, profile_id)
values (pg_temp.fixture_id('task'),pg_temp.fixture_id('employee'));
select set_config('request.jwt.claim.sub', pg_temp.fixture_id('employee')::text, true);
select results_eq($$execute history(pg_temp.fixture_id('task'))$$, $$select array[1,1]::bigint[]$$,
  'new assignment permits own historical records but not teammate records');
select is((select profile_id from public.task_time_entries where task_id=pg_temp.fixture_id('task')),
  auth.uid(), 'entry owner matches the employee');
select is((select profile_id from public.task_time_pauses where task_id=pg_temp.fixture_id('task')),
  auth.uid(), 'pause owner matches the employee');

select is((select profile_id from public.employee_start_task_timer(pg_temp.fixture_id('task'))),auth.uid(),
  'start returns the newly opened entry');
select throws_ok($$select public.employee_start_task_timer(pg_temp.fixture_id('task'))$$,
  '23505', null, 'duplicate start remains denied');
select ok((select stopped_at is not null from public.employee_pause_task_timer(pg_temp.fixture_id('task'))),
  'pause returns the closed entry');
select is((select count(*) from public.task_time_pauses where task_id=pg_temp.fixture_id('task') and ended_at is null),
  1::bigint,'pause opens one visible interval');
select ok((select stopped_at is null from public.employee_start_task_timer(pg_temp.fixture_id('task'))),
  'resume opens another entry');
select is((select status::text from public.employee_set_assigned_task_status(pg_temp.fixture_id('task'),'completed')),
  'completed','completion returns the updated task');
select is((select count(*) from public.task_time_entries where task_id=pg_temp.fixture_id('task') and stopped_at is null),
  0::bigint,'completion closes the running entry');
select is((select count(*) from public.task_time_pauses where task_id=pg_temp.fixture_id('task') and ended_at is null),
  0::bigint,'no pause remains open after resume and completion');

select throws_ok(format('insert into public.%I(task_id,profile_id) values(pg_temp.fixture_id(''task''),auth.uid()) returning id', t),
  '42501', null, t || ' denies direct insert with returning')
from unnest(array['task_time_entries','task_time_pauses']) t;
select throws_ok(format('update public.%I set duration_seconds=duration_seconds where task_id=pg_temp.fixture_id(''task'') returning id',t),
  '42501',null,t || ' denies direct update with returning')
from unnest(array['task_time_entries','task_time_pauses']) t;
select throws_ok(format('delete from public.%I where task_id=pg_temp.fixture_id(''task'') returning id',t),
  '42501',null,t || ' denies direct delete with returning')
from unnest(array['task_time_entries','task_time_pauses']) t;
select throws_ok(format('select id from public.%I where task_id=pg_temp.fixture_id(''task'') for update',t),
  '42501',null,t || ' denies direct row locking')
from unnest(array['task_time_entries','task_time_pauses']) t;

select set_config('request.jwt.claim.sub', pg_temp.fixture_id('supervisor')::text, true);
delete from public.task_assignees where task_id=pg_temp.fixture_id('task') and profile_id=pg_temp.fixture_id('employee');
select set_config('request.jwt.claim.sub', pg_temp.fixture_id('employee')::text, true);
select results_eq($$execute history(pg_temp.fixture_id('task'))$$, $$select array[0,0]::bigint[]$$,
  'assignment revocation hides both histories on the next execution');

-- Seed a historical tombstone as the migration owner. Visibility assertions
-- below run as authenticated with the same prepared statement.
set local role postgres;
update public.tasks set deleted_at=now() where id=pg_temp.fixture_id('task');
set local role authenticated;
select set_config('request.jwt.claim.sub', pg_temp.fixture_id('supervisor')::text, true);
select results_eq($$execute history(pg_temp.fixture_id('task'))$$, $$select array[0,0]::bigint[]$$,
  'supervisor loses historical visibility after task deletion');
select set_config('request.jwt.claim.sub', pg_temp.fixture_id('management')::text, true);
select results_eq($$execute history(pg_temp.fixture_id('task'))$$, $$select array[4,3]::bigint[]$$,
  'management retains history on the deleted task');

deallocate history;
select * from finish();
rollback;
