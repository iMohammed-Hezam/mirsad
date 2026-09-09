begin;

create extension if not exists pgtap with schema extensions;
select no_plan();

-- All fixtures and RPC writes in this suite are isolated in this transaction
-- and are rolled back after the assertions finish.
insert into public.departments (id, name, slug, display_order)
values
  ('51000000-0000-4000-8000-000000000001', 'قسم الإنشاء الذري أ', 'atomic-create-a', 911),
  ('51000000-0000-4000-8000-000000000002', 'قسم الإنشاء الذري ب', 'atomic-create-b', 912),
  ('51000000-0000-4000-8000-000000000003', 'قسم الإنشاء الذري ج', 'atomic-create-c', 913);

insert into auth.users (id, email, aud, role, created_at, updated_at)
values
  ('52000000-0000-4000-8000-000000000001', 'atomic-super@example.invalid', 'authenticated', 'authenticated', now(), now()),
  ('52000000-0000-4000-8000-000000000002', 'atomic-admin@example.invalid', 'authenticated', 'authenticated', now(), now()),
  ('52000000-0000-4000-8000-000000000003', 'atomic-management@example.invalid', 'authenticated', 'authenticated', now(), now()),
  ('52000000-0000-4000-8000-000000000004', 'atomic-hr@example.invalid', 'authenticated', 'authenticated', now(), now()),
  ('52000000-0000-4000-8000-000000000005', 'atomic-supervisor-a@example.invalid', 'authenticated', 'authenticated', now(), now()),
  ('52000000-0000-4000-8000-000000000006', 'atomic-supervisor-ab@example.invalid', 'authenticated', 'authenticated', now(), now()),
  ('52000000-0000-4000-8000-000000000007', 'atomic-supervisor-c@example.invalid', 'authenticated', 'authenticated', now(), now()),
  ('52000000-0000-4000-8000-000000000008', 'atomic-employee-a@example.invalid', 'authenticated', 'authenticated', now(), now()),
  ('52000000-0000-4000-8000-000000000009', 'atomic-employee-b@example.invalid', 'authenticated', 'authenticated', now(), now()),
  ('52000000-0000-4000-8000-000000000010', 'atomic-inactive-a@example.invalid', 'authenticated', 'authenticated', now(), now());

select set_config('request.jwt.claim.role', 'service_role', true);
update public.profiles as profile
set full_name = fixture.full_name,
    username = fixture.username,
    role = fixture.role::public.app_role,
    department_id = fixture.department_id,
    is_active = fixture.is_active
from (values
  ('52000000-0000-4000-8000-000000000001'::uuid, 'مدير منصة ذري', 'atomic-super', 'super_admin', null::uuid, true),
  ('52000000-0000-4000-8000-000000000002'::uuid, 'مسؤول مستخدمين ذري', 'atomic-admin', 'admin', null::uuid, true),
  ('52000000-0000-4000-8000-000000000003'::uuid, 'إدارة ذرية', 'atomic-management', 'management', null::uuid, true),
  ('52000000-0000-4000-8000-000000000004'::uuid, 'موارد بشرية ذرية', 'atomic-hr', 'hr', null::uuid, true),
  ('52000000-0000-4000-8000-000000000005'::uuid, 'مشرف ذري أ', 'atomic-supervisor-a', 'department_supervisor', '51000000-0000-4000-8000-000000000001'::uuid, true),
  ('52000000-0000-4000-8000-000000000006'::uuid, 'مشرف ذري أ ب', 'atomic-supervisor-ab', 'department_supervisor', '51000000-0000-4000-8000-000000000001'::uuid, true),
  ('52000000-0000-4000-8000-000000000007'::uuid, 'مشرف ذري ج', 'atomic-supervisor-c', 'department_supervisor', '51000000-0000-4000-8000-000000000003'::uuid, true),
  ('52000000-0000-4000-8000-000000000008'::uuid, 'موظف ذري أ', 'atomic-employee-a', 'employee', '51000000-0000-4000-8000-000000000001'::uuid, true),
  ('52000000-0000-4000-8000-000000000009'::uuid, 'موظف ذري ب', 'atomic-employee-b', 'employee', '51000000-0000-4000-8000-000000000002'::uuid, true),
  ('52000000-0000-4000-8000-000000000010'::uuid, 'موظف ذري معطل', 'atomic-inactive-a', 'employee', '51000000-0000-4000-8000-000000000001'::uuid, false)
) as fixture(id, full_name, username, role, department_id, is_active)
where profile.id = fixture.id;
select set_config('request.jwt.claim.role', '', true);

insert into public.profile_departments (profile_id, department_id)
values (
  '52000000-0000-4000-8000-000000000006',
  '51000000-0000-4000-8000-000000000002'
)
on conflict (profile_id, department_id) do nothing;

select set_config('mirsad.goal_approval_transition', 'allowed', true);
insert into public.goals (
  id, title, description, goal_type, year, department_id, owner_id,
  start_date, end_date, status, created_by, approval_status,
  submitted_at, submitted_by, approved_at, approved_by
) values
  (
    '53000000-0000-4000-8000-000000000001', 'هدف ذري معتمد', '',
    'annual', 2099, '51000000-0000-4000-8000-000000000002',
    '52000000-0000-4000-8000-000000000009', '2099-01-01', '2099-12-31',
    'in_progress', '52000000-0000-4000-8000-000000000006', 'approved', now(),
    '52000000-0000-4000-8000-000000000006', now(),
    '52000000-0000-4000-8000-000000000003'
  ),
  (
    '53000000-0000-4000-8000-000000000002', 'هدف ذري غير معتمد', '',
    'annual', 2099, '51000000-0000-4000-8000-000000000002',
    '52000000-0000-4000-8000-000000000009', '2099-01-01', '2099-12-31',
    'in_progress', '52000000-0000-4000-8000-000000000006', 'pending', now(),
    '52000000-0000-4000-8000-000000000006', null, null
  );
select set_config('mirsad.goal_approval_transition', '', true);

create function pg_temp.sqlstate_of(p_sql text)
returns text
language plpgsql
as $$
begin
  execute p_sql;
  return null;
exception when others then
  return sqlstate;
end;
$$;

create function pg_temp.create_atomic_task(
  p_title text,
  p_department_id uuid,
  p_assignee_ids uuid[],
  p_parent_task_id uuid default null,
  p_goal_id uuid default null,
  p_execution_mode public.task_execution_mode default 'employee',
  p_status public.task_status default 'not_started'
)
returns jsonb
language sql
as $$
  select public.create_task_with_assignees(
    p_title,
    '',
    p_department_id,
    p_parent_task_id,
    p_goal_id,
    '2099-04-01',
    '2099-04-02',
    'medium',
    p_status,
    p_execution_mode,
    p_assignee_ids,
    case when p_status = 'completed' then now() else null end,
    false,
    null
  )
$$;

create temporary table atomic_results (
  result_name text primary key,
  payload jsonb not null
);
grant select, insert on table atomic_results to authenticated;

-- The function contract and grants are narrow before any business validation.
select ok(
  has_function_privilege(
    'authenticated',
    'public.create_task_with_assignees(text,text,uuid,uuid,uuid,date,date,public.task_priority,public.task_status,public.task_execution_mode,uuid[],timestamp with time zone,boolean,integer)',
    'execute'
  ),
  'authenticated can execute the atomic task creation RPC'
);
select ok(
  not has_function_privilege(
    'anon',
    'public.create_task_with_assignees(text,text,uuid,uuid,uuid,date,date,public.task_priority,public.task_status,public.task_execution_mode,uuid[],timestamp with time zone,boolean,integer)',
    'execute'
  ),
  'anon cannot execute the atomic task creation RPC'
);
select ok(
  not has_function_privilege(
    'service_role',
    'public.create_task_with_assignees(text,text,uuid,uuid,uuid,date,date,public.task_priority,public.task_status,public.task_execution_mode,uuid[],timestamp with time zone,boolean,integer)',
    'execute'
  ),
  'service role has no execute grant on the user workflow RPC'
);
select is(
  (
    select procedure.prosecdef
    from pg_catalog.pg_proc as procedure
    where procedure.oid = 'public.create_task_with_assignees(text,text,uuid,uuid,uuid,date,date,public.task_priority,public.task_status,public.task_execution_mode,uuid[],timestamp with time zone,boolean,integer)'::regprocedure
  ),
  false,
  'atomic task creation is SECURITY INVOKER'
);
select ok(
  (
    select 'search_path=""' = any(procedure.proconfig)
    from pg_catalog.pg_proc as procedure
    where procedure.oid = 'public.create_task_with_assignees(text,text,uuid,uuid,uuid,date,date,public.task_priority,public.task_status,public.task_execution_mode,uuid[],timestamp with time zone,boolean,integer)'::regprocedure
  ),
  'atomic task creation has an empty search_path'
);

-- A supervisor may create in an active secondary department. Duplicate input
-- IDs are normalized before the single assignment INSERT.
select set_config('request.jwt.claim.sub', '52000000-0000-4000-8000-000000000006', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;
insert into atomic_results (result_name, payload)
select 'supervisor-secondary', pg_temp.create_atomic_task(
  'مهمة ذرية في القسم الإضافي',
  '51000000-0000-4000-8000-000000000002',
  array[
    '52000000-0000-4000-8000-000000000009',
    '52000000-0000-4000-8000-000000000009',
    '52000000-0000-4000-8000-000000000006'
  ]::uuid[],
  null,
  '53000000-0000-4000-8000-000000000001'
);
reset role;

select is(
  (select count(*) from public.tasks where title = 'مهمة ذرية في القسم الإضافي'),
  1::bigint,
  'valid supervisor task is created exactly once'
);
select is(
  (select approval_status from public.tasks where title = 'مهمة ذرية في القسم الإضافي'),
  'approved'::public.task_approval_status,
  'normal supervisor task is approved by the existing approval trigger'
);
select is(
  (select created_by from public.tasks where title = 'مهمة ذرية في القسم الإضافي'),
  '52000000-0000-4000-8000-000000000006'::uuid,
  'created_by is derived from auth.uid'
);
select is(
  (select goal_id from public.tasks where title = 'مهمة ذرية في القسم الإضافي'),
  '53000000-0000-4000-8000-000000000001'::uuid,
  'the approved same-department goal is linked to the stored task'
);
select is(
  (
    select count(*)
    from public.task_assignees as assignment
    join public.tasks as task on task.id = assignment.task_id
    where task.title = 'مهمة ذرية في القسم الإضافي'
  ),
  2::bigint,
  'duplicate assignee IDs are persisted exactly once'
);
select is(
  (
    select count(*)
    from public.task_activity_events as activity
    join public.tasks as task on task.id = activity.task_id
    where task.title = 'مهمة ذرية في القسم الإضافي'
      and activity.event_type = 'assigned'
  ),
  2::bigint,
  'assignment activity is created by the existing trigger'
);
select is(
  (select payload -> 'task' ->> 'goal_id' from atomic_results where result_name = 'supervisor-secondary'),
  '53000000-0000-4000-8000-000000000001',
  'return payload includes the created task row'
);
select is(
  jsonb_array_length(
    (select payload -> 'assignee_ids' from atomic_results where result_name = 'supervisor-secondary')
  ),
  2,
  'return payload includes normalized assignee IDs'
);

-- A valid detail task inherits its parent scope and supervisor server-side.
set local role authenticated;
insert into atomic_results (result_name, payload)
select 'detail-task', pg_temp.create_atomic_task(
  'مهمة ذرية تفصيلية',
  '51000000-0000-4000-8000-000000000002',
  array['52000000-0000-4000-8000-000000000009']::uuid[],
  (
    select id from public.tasks
    where title = 'مهمة ذرية في القسم الإضافي'
  )
);
reset role;
select ok(
  (
    select child.parent_task_id = parent.id
      and child.department_id = parent.executing_department_id
      and child.requesting_department_id = parent.requesting_department_id
      and child.executing_department_id = parent.executing_department_id
      and child.responsible_supervisor_id = parent.responsible_supervisor_id
      and child.goal_id is null
    from public.tasks as child
    join public.tasks as parent
      on parent.title = 'مهمة ذرية في القسم الإضافي'
    where child.title = 'مهمة ذرية تفصيلية'
  ),
  'detail task inherits the authoritative parent scope'
);
select is(
  (
    select parent.detail_task_count
    from public.tasks as parent
    where parent.title = 'مهمة ذرية في القسم الإضافي'
  ),
  1,
  'the existing parent progress trigger counts the atomic detail task'
);

-- Invalid assignment/reference inputs abort the whole function statement.
set local role authenticated;
select is(
  pg_temp.sqlstate_of($$select pg_temp.create_atomic_task('فشل منفذ غير موجود', '51000000-0000-4000-8000-000000000002', array['59999999-0000-4000-8000-000000000001']::uuid[])$$),
  '23514',
  'unknown assignee is rejected'
);
select is(
  pg_temp.sqlstate_of($$select pg_temp.create_atomic_task('فشل منفذ معطل', '51000000-0000-4000-8000-000000000001', array['52000000-0000-4000-8000-000000000010']::uuid[])$$),
  '23514',
  'inactive assignee is rejected'
);
select is(
  pg_temp.sqlstate_of($$select pg_temp.create_atomic_task('فشل منفذ خارج القسم', '51000000-0000-4000-8000-000000000002', array['52000000-0000-4000-8000-000000000008']::uuid[])$$),
  '23514',
  'out-of-scope assignee is rejected'
);
select is(
  pg_temp.sqlstate_of($$select pg_temp.create_atomic_task('فشل قائمة منفذين فارغة', '51000000-0000-4000-8000-000000000002', '{}'::uuid[])$$),
  '22023',
  'empty assignee list is rejected'
);
select is(
  pg_temp.sqlstate_of($$select pg_temp.create_atomic_task('فشل قسم غير مصرح', '51000000-0000-4000-8000-000000000003', array['52000000-0000-4000-8000-000000000007']::uuid[])$$),
  '42501',
  'unrelated department is rejected'
);
select is(
  pg_temp.sqlstate_of($$select pg_temp.create_atomic_task('فشل هدف غير معتمد', '51000000-0000-4000-8000-000000000002', array['52000000-0000-4000-8000-000000000009']::uuid[], null, '53000000-0000-4000-8000-000000000002')$$),
  '22023',
  'unapproved goal is rejected'
);
select is(
  pg_temp.sqlstate_of($$select pg_temp.create_atomic_task('فشل مهمة رئيسية مفقودة', '51000000-0000-4000-8000-000000000002', array['52000000-0000-4000-8000-000000000009']::uuid[], '59999999-0000-4000-8000-000000000002')$$),
  '23503',
  'missing parent task is rejected'
);
reset role;

select is(
  (select count(*) from public.tasks where title like 'فشل %'),
  0::bigint,
  'all invalid calls leave no partial task'
);
select is(
  (
    select count(*)
    from public.task_assignees as assignment
    join public.tasks as task on task.id = assignment.task_id
    where task.title like 'فشل %'
  ),
  0::bigint,
  'all invalid calls leave no partial assignments'
);

-- Non-supervisor application roles cannot manufacture approved tasks.
select set_config('request.jwt.claim.sub', '52000000-0000-4000-8000-000000000002', true);
set local role authenticated;
select is(
  pg_temp.sqlstate_of($$select pg_temp.create_atomic_task('رفض مسؤول المستخدمين', '51000000-0000-4000-8000-000000000001', array['52000000-0000-4000-8000-000000000008']::uuid[])$$),
  '42501',
  'ordinary admin is denied'
);
reset role;

select set_config('request.jwt.claim.sub', '52000000-0000-4000-8000-000000000003', true);
set local role authenticated;
select is(
  pg_temp.sqlstate_of($$select pg_temp.create_atomic_task('رفض الإدارة', '51000000-0000-4000-8000-000000000001', array['52000000-0000-4000-8000-000000000008']::uuid[])$$),
  '42501',
  'management is denied'
);
reset role;

select set_config('request.jwt.claim.sub', '52000000-0000-4000-8000-000000000004', true);
set local role authenticated;
select is(
  pg_temp.sqlstate_of($$select pg_temp.create_atomic_task('رفض الموارد البشرية', '51000000-0000-4000-8000-000000000001', array['52000000-0000-4000-8000-000000000008']::uuid[])$$),
  '42501',
  'HR is denied'
);
reset role;

select set_config('request.jwt.claim.sub', '52000000-0000-4000-8000-000000000008', true);
set local role authenticated;
select is(
  pg_temp.sqlstate_of($$select pg_temp.create_atomic_task('رفض الموظف', '51000000-0000-4000-8000-000000000001', array['52000000-0000-4000-8000-000000000008']::uuid[])$$),
  '42501',
  'employee is denied even when the JWT remains authenticated'
);
reset role;

-- Super Admin must have a currently active support session.
select set_config('request.jwt.claim.sub', '52000000-0000-4000-8000-000000000001', true);
set local role authenticated;
select is(
  pg_temp.sqlstate_of($$select pg_temp.create_atomic_task('مدير بلا دعم', '51000000-0000-4000-8000-000000000001', array['52000000-0000-4000-8000-000000000008']::uuid[])$$),
  '42501',
  'super admin without support is denied'
);
reset role;

insert into public.support_access_sessions (
  id, super_admin_id, reason, started_at, expires_at
) values (
  '54000000-0000-4000-8000-000000000001',
  '52000000-0000-4000-8000-000000000001',
  'جلسة دعم ذرية منتهية',
  now() - interval '2 hours',
  now() - interval '1 hour'
);
set local role authenticated;
select is(
  pg_temp.sqlstate_of($$select pg_temp.create_atomic_task('مدير بدعم منتهي', '51000000-0000-4000-8000-000000000001', array['52000000-0000-4000-8000-000000000008']::uuid[])$$),
  '42501',
  'expired support session is denied'
);
reset role;

insert into public.support_access_sessions (
  id, super_admin_id, reason, started_at, expires_at, ended_at
) values (
  '54000000-0000-4000-8000-000000000002',
  '52000000-0000-4000-8000-000000000001',
  'جلسة دعم ذرية منهاة',
  now() - interval '10 minutes',
  now() + interval '30 minutes',
  now() - interval '1 minute'
);
set local role authenticated;
select is(
  pg_temp.sqlstate_of($$select pg_temp.create_atomic_task('مدير بدعم منهى', '51000000-0000-4000-8000-000000000001', array['52000000-0000-4000-8000-000000000008']::uuid[])$$),
  '42501',
  'ended support session is denied'
);
reset role;

insert into public.support_access_sessions (
  id, super_admin_id, reason, started_at, expires_at
) values (
  '54000000-0000-4000-8000-000000000003',
  '52000000-0000-4000-8000-000000000001',
  'جلسة دعم ذرية فعالة',
  now() - interval '1 minute',
  now() + interval '30 minutes'
);
set local role authenticated;
insert into atomic_results (result_name, payload)
select 'super-admin', pg_temp.create_atomic_task(
  'مهمة ذرية بجلسة دعم',
  '51000000-0000-4000-8000-000000000001',
  array['52000000-0000-4000-8000-000000000008']::uuid[]
);
reset role;
select is(
  (select count(*) from public.tasks where title = 'مهمة ذرية بجلسة دعم'),
  1::bigint,
  'super admin with active support may create a valid task'
);

-- A failure in the existing assignment activity trigger rolls every write back.
create function pg_temp.reject_atomic_activity()
returns trigger
language plpgsql
as $$
begin
  raise exception 'forced assignment activity failure';
end;
$$;
create trigger task_activity_force_atomic_failure
before insert on public.task_activity_events
for each row execute function pg_temp.reject_atomic_activity();

select set_config('request.jwt.claim.sub', '52000000-0000-4000-8000-000000000005', true);
set local role authenticated;
select is(
  pg_temp.sqlstate_of($$select pg_temp.create_atomic_task('فشل مشغل النشاط', '51000000-0000-4000-8000-000000000001', array['52000000-0000-4000-8000-000000000008']::uuid[])$$),
  'P0001',
  'assignment activity failure is surfaced'
);
reset role;
drop trigger task_activity_force_atomic_failure on public.task_activity_events;

select is(
  (select count(*) from public.tasks where title = 'فشل مشغل النشاط'),
  0::bigint,
  'activity failure rolls the task back'
);
select is(
  (
    select count(*)
    from public.task_assignees as assignment
    join public.tasks as task on task.id = assignment.task_id
    where task.title = 'فشل مشغل النشاط'
  ),
  0::bigint,
  'activity failure leaves no partial assignment'
);
select is(
  (
    select count(*)
    from public.task_activity_events as activity
    join public.tasks as task on task.id = activity.task_id
    where task.title = 'فشل مشغل النشاط'
  ),
  0::bigint,
  'activity failure leaves no partial activity'
);

-- Existing specialized workflows and the fail-closed legacy delete remain.
select ok(
  to_regprocedure('public.submit_employee_task(text,text,uuid,date,date,public.task_priority)') is not null,
  'employee task submission RPC remains available'
);
select ok(
  to_regprocedure('public.review_employee_task(uuid,public.task_approval_status,text,text,text,date,date,public.task_priority,uuid,uuid[],boolean,integer)') is not null,
  'employee task review RPC remains available'
);
select ok(
  to_regprocedure('public.submit_cross_department_task(text,text,uuid,uuid,uuid,date,date,public.task_priority,uuid)') is not null,
  'cross-department task submission RPC remains available'
);
select ok(
  not has_function_privilege(
    'authenticated',
    'public.soft_delete_task(uuid)',
    'execute'
  ),
  'legacy soft delete remains fail-closed'
);

select * from finish();
rollback;
