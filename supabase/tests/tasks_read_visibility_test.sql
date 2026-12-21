begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

create function pg_temp.fixture_id(label text) returns uuid
language sql immutable as $$select md5('tasks-read-visibility:' || label)::uuid$$;

insert into public.departments (id, name, slug)
select pg_temp.fixture_id(label), label, 'tasks-read-' || label
from unnest(array['primary', 'secondary', 'outside']) as departments(label);

insert into auth.users (id, email, aud, role, created_at, updated_at)
select pg_temp.fixture_id(label), 'tasks-read-' || label || '@example.invalid',
  'authenticated', 'authenticated', now(), now()
from unnest(array['supervisor', 'management']) as actors(label);

select set_config('request.jwt.claim.role', 'service_role', true);
update public.profiles
set role = 'department_supervisor', department_id = pg_temp.fixture_id('primary'), is_active = true
where id = pg_temp.fixture_id('supervisor');
update public.profiles set role = 'management', is_active = true where id = pg_temp.fixture_id('management');

insert into public.profile_departments (profile_id, department_id)
values (pg_temp.fixture_id('supervisor'), pg_temp.fixture_id('secondary'));

set local role authenticated;
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config('request.jwt.claim.sub', pg_temp.fixture_id('supervisor')::text, true);
select ok(row_security_active('public.tasks'), 'direct task writes exercise RLS');

with inserted as (
  insert into public.tasks (id, title, department_id, planned_date, due_date, created_by)
  values (pg_temp.fixture_id('task'), 'Secondary task', pg_temp.fixture_id('secondary'),
          current_date, current_date, auth.uid())
  returning id
)
select is((select id from inserted), pg_temp.fixture_id('task'),
  'secondary department supervisor can insert and read back the new task');

select throws_ok(
  $$insert into public.tasks (title, department_id, planned_date, due_date, created_by)
    values ('Outside task', pg_temp.fixture_id('outside'), current_date, current_date, auth.uid()) returning id$$,
  '42501', null, 'supervisor cannot insert in an unrelated department');

with locked as (
  select id from public.tasks where id = pg_temp.fixture_id('task') for update
)
select is((select id from locked), pg_temp.fixture_id('task'), 'writable row can be locked');

set local plan_cache_mode = force_generic_plan;
prepare update_visible(text) as
  update public.tasks set title = $1 where id = pg_temp.fixture_id('task') returning id;

select results_eq($$execute update_visible('Supervisor edit')$$,
  $$select pg_temp.fixture_id('task')$$, 'supervisor updates the visible task and receives its ID');

select set_config('request.jwt.claim.sub', pg_temp.fixture_id('management')::text, true);
select is((select title from public.tasks where id = pg_temp.fixture_id('task')),
  'Supervisor edit', 'management can read the updated task');
select is_empty($$execute update_visible('Management edit')$$,
  'visible task stays read-only for management using the same prepared update');

reset role;
delete from public.profile_departments
where profile_id = pg_temp.fixture_id('supervisor') and department_id = pg_temp.fixture_id('secondary');
set local role authenticated;
select set_config('request.jwt.claim.sub', pg_temp.fixture_id('supervisor')::text, true);
select is_empty($$select id from public.tasks where id = pg_temp.fixture_id('task') for update$$,
  'revoking secondary membership hides the row from locking reads');
select is_empty($$execute update_visible('Revoked edit')$$,
  'revoking membership takes effect on the same prepared update');
select throws_ok($$delete from public.tasks where id = pg_temp.fixture_id('task') returning id$$,
  '42501', null, 'authenticated direct delete is still denied');

reset role;
select is((select title from public.tasks where id = pg_temp.fixture_id('task')),
  'Supervisor edit', 'denied writes leave the stored row intact');

deallocate update_visible;
select * from finish();
rollback;
