begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

select ok(not p.prosecdef and p.provolatile = 's' and 'row_security=on' = any(p.proconfig)
          and 'search_path=pg_catalog' = any(p.proconfig), 'stable, invoker and RLS enabled')
from pg_proc p where p.oid = 'public.read_supervisor_workspace(jsonb)'::regprocedure;
select ok(has_function_privilege('authenticated', p.oid, 'execute')
          and not has_function_privilege('anon', p.oid, 'execute')
          and not has_function_privilege('service_role', p.oid, 'execute')
          and not exists (select from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) acl
                          where grantee = 0 and privilege_type = 'EXECUTE'), 'effective execution privileges')
from pg_proc p where p.oid = 'public.read_supervisor_workspace(jsonb)'::regprocedure;

create function pg_temp.fixture_id(label text) returns uuid language sql immutable
as $$ select md5('workspace-read-contract:' || label)::uuid $$;
insert into public.departments(id,name,slug)
values (pg_temp.fixture_id('dept'),'Workspace contract','workspace-contract');
insert into auth.users(id,email,aud,role,created_at,updated_at)
values (pg_temp.fixture_id('supervisor'),'workspace-contract@example.invalid','authenticated','authenticated',now(),now());
set local request.jwt.claim.role = 'service_role';
update public.profiles set role='department_supervisor', department_id=pg_temp.fixture_id('dept'), is_active=true
where id=pg_temp.fixture_id('supervisor');

set local role authenticated;
set local request.jwt.claim.role = 'authenticated';
select set_config('request.jwt.claim.sub',pg_temp.fixture_id('supervisor')::text,true);
select set_config('request.jwt.claims', jsonb_build_object(
    'sub',pg_temp.fixture_id('supervisor'),'session_id',pg_temp.fixture_id('session'),'role','authenticated')::text,true);
create temporary table original on commit drop as select public.read_supervisor_workspace() as envelope;
select is(envelope->>'status', 'full', 'initial response contains a bound snapshot') from original;
select is((select count(*) from jsonb_object_keys(envelope->'data')), 18::bigint, 'all collections supplied')
from original;
select is(public.read_supervisor_workspace(envelope->'reference')->'data', '{}'::jsonb,
          'unchanged collections can be retained') from original;
select is(public.read_supervisor_workspace(jsonb_set(envelope->'reference','{context,version}','0')),
          '{"status":"reset_required"}'::jsonb, 'unsupported version fails closed') from original;
select is(public.read_supervisor_workspace((envelope->'reference') #- '{collections,tasks}'),
          '{"status":"reset_required"}'::jsonb, 'missing collection fails closed') from original;
select is(public.read_supervisor_workspace(jsonb_set(envelope->'reference','{collections,tasks}','false')),
          '{"status":"reset_required"}'::jsonb, 'malformed proof fails closed') from original;

insert into public.tasks(id,title,department_id,created_by,planned_date,due_date)
values (pg_temp.fixture_id('task'),'Workspace delta',pg_temp.fixture_id('dept'),auth.uid(),current_date,current_date);
create temporary table repaired on commit drop as
select public.read_supervisor_workspace(envelope->'reference') as envelope from original;
select is(envelope->'data'->'tasks', (select jsonb_agg(to_jsonb(t) order by t.created_at,t.id) from public.tasks t),
          'full replacement matches direct invoker read, including every task field') from repaired;
update public.tasks set title='Edited under the same ID' where id=pg_temp.fixture_id('task');
select ok(public.read_supervisor_workspace(envelope->'reference')->'data' ? 'tasks',
          'same-ID edit invalidates task collection') from repaired;

select ok(row_security_active('public.tasks') and row_security_active('public.task_messages'),
          'authorization comparisons run as an RLS-enforced reader');
reset role;
insert into public.task_messages(task_id,author_id,body)
select pg_temp.fixture_id('task'), pg_temp.fixture_id('supervisor'), 'Workspace history ' || n
from generate_series(1,1005) n;
set local role authenticated;
create temporary table history on commit drop as
select public.read_supervisor_workspace(envelope->'reference') as envelope from repaired;
select is(jsonb_array_length(envelope->'data'->'task_messages'), 1005, 'ordered history crosses the API row limit')
from history;
select is(envelope->'data'->'task_messages',
          (select jsonb_agg(to_jsonb(m) order by m.created_at,m.id) from public.task_messages m),
          'history replacement equals complete independently authorized rows in Legacy order')
from history;
reset role;
delete from public.task_messages where task_id=pg_temp.fixture_id('task');
set local role authenticated;
select is(public.read_supervisor_workspace(envelope->'reference')->'data'->'task_messages',
          '[]'::jsonb, 'removing the last visible row requires an explicit empty replacement') from history;

select set_config('request.jwt.claims', jsonb_build_object(
    'sub',pg_temp.fixture_id('supervisor'),'session_id',pg_temp.fixture_id('another-session'),'role','authenticated')::text,true);
select is(public.read_supervisor_workspace(envelope->'reference'), '{"status":"reset_required"}'::jsonb,
          'different signed session cannot reuse a reference') from original;
reset role;
set local request.jwt.claim.role = 'service_role';
update public.profiles set is_active=false where id=pg_temp.fixture_id('supervisor');
set local role authenticated;
set local request.jwt.claim.role = 'authenticated';
select is(public.read_supervisor_workspace(), '{"status":"ineligible"}'::jsonb, 'inactive subject receives no metadata');
select * from finish();
rollback;
