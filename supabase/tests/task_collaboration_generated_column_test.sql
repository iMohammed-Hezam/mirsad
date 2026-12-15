begin;

create extension if not exists pgtap with schema extensions;
select no_plan();

select is(
  (
    select data_type
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'tasks'
      and column_name = 'is_shared'
  ),
  'boolean',
  'tasks.is_shared is a boolean column'
);

select is(
  (
    select is_generated
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'tasks'
      and column_name = 'is_shared'
  ),
  'ALWAYS',
  'tasks.is_shared is generated always'
);

select matches(
  (
    select generation_expression
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'tasks'
      and column_name = 'is_shared'
  ),
  'requesting_department_id IS DISTINCT FROM executing_department_id',
  'generated expression compares requesting and executing departments safely'
);

select matches(
  (
    select generation_expression
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'tasks'
      and column_name = 'is_shared'
  ),
  'routing_status IS DISTINCT FROM.*not_required',
  'generated expression compares routing status safely'
);

select is(
  (
    select count(*)
    from pg_catalog.pg_indexes
    where schemaname = 'public'
      and tablename = 'tasks'
      and indexdef ilike '%is_shared%'
  ),
  0::bigint,
  'migration does not add an is_shared index'
);

select ok(
  (
    select relrowsecurity
    from pg_catalog.pg_class
    where oid = 'public.tasks'::regclass
  ),
  'tasks RLS remains enabled'
);

insert into public.departments (id, name, slug, display_order)
values
  ('c1000000-0000-4000-8000-000000000001', 'قسم عقد المشاركة أ', 'collaboration-contract-a', 971),
  ('c1000000-0000-4000-8000-000000000002', 'قسم عقد المشاركة ب', 'collaboration-contract-b', 972);

insert into auth.users (id, email, aud, role, created_at, updated_at)
values
  ('c2000000-0000-4000-8000-000000000001', 'collaboration-supervisor-a@example.invalid', 'authenticated', 'authenticated', now(), now()),
  ('c2000000-0000-4000-8000-000000000002', 'collaboration-supervisor-b@example.invalid', 'authenticated', 'authenticated', now(), now()),
  ('c2000000-0000-4000-8000-000000000003', 'collaboration-employee-b@example.invalid', 'authenticated', 'authenticated', now(), now());

select set_config('request.jwt.claim.role', 'service_role', true);
update public.profiles as profile
set full_name = fixture.full_name,
    username = fixture.username,
    role = fixture.role::public.app_role,
    department_id = fixture.department_id,
    is_active = true
from (values
  (
    'c2000000-0000-4000-8000-000000000001'::uuid,
    'مشرف عقد المشاركة أ',
    'collaboration-supervisor-a',
    'department_supervisor',
    'c1000000-0000-4000-8000-000000000001'::uuid
  ),
  (
    'c2000000-0000-4000-8000-000000000002'::uuid,
    'مشرف عقد المشاركة ب',
    'collaboration-supervisor-b',
    'department_supervisor',
    'c1000000-0000-4000-8000-000000000002'::uuid
  ),
  (
    'c2000000-0000-4000-8000-000000000003'::uuid,
    'موظف عقد المشاركة ب',
    'collaboration-employee-b',
    'employee',
    'c1000000-0000-4000-8000-000000000002'::uuid
  )
) as fixture(id, full_name, username, role, department_id)
where profile.id = fixture.id;
select set_config('request.jwt.claim.role', '', true);

select set_config('mirsad.task_routing_transition', 'allowed', true);
insert into public.tasks (
  id, title, notes, department_id, parent_task_id,
  requesting_department_id, executing_department_id,
  requested_executing_department_id, responsible_supervisor_id,
  execution_mode, planned_date, due_date, priority, status,
  routing_status, created_by
)
values
  (
    'c3000000-0000-4000-8000-000000000001', 'مهمة داخلية أ', '',
    'c1000000-0000-4000-8000-000000000001', null,
    'c1000000-0000-4000-8000-000000000001',
    'c1000000-0000-4000-8000-000000000001', null, null,
    'employee', '2099-11-01', '2099-11-10', 'medium', 'not_started',
    'not_required', 'c2000000-0000-4000-8000-000000000001'
  ),
  (
    'c3000000-0000-4000-8000-000000000002', 'مهمة موجهة من أ إلى ب', '',
    'c1000000-0000-4000-8000-000000000001', null,
    'c1000000-0000-4000-8000-000000000001',
    'c1000000-0000-4000-8000-000000000002',
    'c1000000-0000-4000-8000-000000000002',
    'c2000000-0000-4000-8000-000000000002',
    'supervisor', '2099-11-02', '2099-11-10', 'medium', 'not_started',
    'routed_external', 'c2000000-0000-4000-8000-000000000001'
  ),
  (
    'c3000000-0000-4000-8000-000000000003', 'مهمة تنتظر توجيه الإدارة', '',
    'c1000000-0000-4000-8000-000000000001', null,
    'c1000000-0000-4000-8000-000000000001',
    'c1000000-0000-4000-8000-000000000002',
    'c1000000-0000-4000-8000-000000000002', null,
    'supervisor', '2099-11-03', '2099-11-10', 'medium', 'not_started',
    'pending_management', 'c2000000-0000-4000-8000-000000000001'
  ),
  (
    'c3000000-0000-4000-8000-000000000004', 'مهمة أعيدت للقسم أ', '',
    'c1000000-0000-4000-8000-000000000001', null,
    'c1000000-0000-4000-8000-000000000001',
    'c1000000-0000-4000-8000-000000000001',
    'c1000000-0000-4000-8000-000000000002', null,
    'supervisor', '2099-11-04', '2099-11-10', 'medium', 'not_started',
    'returned_internal', 'c2000000-0000-4000-8000-000000000001'
  ),
  (
    'c3000000-0000-4000-8000-000000000005', 'مهمة موجهة داخل أ', '',
    'c1000000-0000-4000-8000-000000000001', null,
    'c1000000-0000-4000-8000-000000000001',
    'c1000000-0000-4000-8000-000000000001',
    'c1000000-0000-4000-8000-000000000002',
    'c2000000-0000-4000-8000-000000000001',
    'supervisor', '2099-11-05', '2099-11-10', 'medium', 'not_started',
    'routed_external', 'c2000000-0000-4000-8000-000000000001'
  ),
  (
    'c3000000-0000-4000-8000-000000000006', 'مهمة داخلية ب', '',
    'c1000000-0000-4000-8000-000000000002', null,
    'c1000000-0000-4000-8000-000000000002',
    'c1000000-0000-4000-8000-000000000002', null, null,
    'employee', '2099-11-06', '2099-11-10', 'medium', 'not_started',
    'not_required', 'c2000000-0000-4000-8000-000000000002'
  );
select set_config('mirsad.task_routing_transition', '', true);

insert into public.tasks (
  id, title, notes, department_id, parent_task_id,
  requesting_department_id, executing_department_id,
  responsible_supervisor_id, execution_mode,
  planned_date, due_date, priority, status, created_by
)
values (
  'c3000000-0000-4000-8000-000000000007', 'مهمة تفصيلية مشتركة', '',
  'c1000000-0000-4000-8000-000000000002',
  'c3000000-0000-4000-8000-000000000002',
  'c1000000-0000-4000-8000-000000000001',
  'c1000000-0000-4000-8000-000000000002',
  'c2000000-0000-4000-8000-000000000002', 'employee',
  '2099-11-07', '2099-11-10', 'medium', 'not_started',
  'c2000000-0000-4000-8000-000000000002'
);

select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config('request.jwt.claim.sub', 'c2000000-0000-4000-8000-000000000001', true);
set local role authenticated;

select throws_ok(
  $$insert into public.task_assignees (task_id, profile_id)
    values ('c3000000-0000-4000-8000-000000000006', 'c2000000-0000-4000-8000-000000000003')$$,
  '42501', null, 'supervisor A cannot assign work on the local B task'
);

select throws_ok(
  $$insert into public.task_assignees (task_id, profile_id)
    values ('c3000000-0000-4000-8000-000000000007', 'c2000000-0000-4000-8000-000000000003')$$,
  '42501', null, 'supervisor A cannot assign work on the detail executed by department B'
);

-- Supervisor B can assign department B's employee to both tasks under RLS.
select set_config('request.jwt.claim.sub', 'c2000000-0000-4000-8000-000000000002', true);
insert into public.task_assignees (task_id, profile_id)
values
  (
    'c3000000-0000-4000-8000-000000000006',
    'c2000000-0000-4000-8000-000000000003'
  ),
  (
    'c3000000-0000-4000-8000-000000000007',
    'c2000000-0000-4000-8000-000000000003'
  );

reset role;
select set_config('request.jwt.claim.sub', '', true);
select set_config('request.jwt.claim.role', '', true);

select is(
  (select is_shared from public.tasks where id = 'c3000000-0000-4000-8000-000000000001'),
  false,
  'A/A/not_required is internal'
);
select is(
  (select is_shared from public.tasks where id = 'c3000000-0000-4000-8000-000000000007'),
  true,
  'cross-department not-required child is shared'
);
select is(
  (select is_shared from public.tasks where id = 'c3000000-0000-4000-8000-000000000003'),
  true,
  'A/B/pending_management is shared'
);
select is(
  (select is_shared from public.tasks where id = 'c3000000-0000-4000-8000-000000000002'),
  true,
  'A/B/routed_external is shared'
);
select is(
  (select is_shared from public.tasks where id = 'c3000000-0000-4000-8000-000000000004'),
  true,
  'A/A/returned_internal is shared'
);
select is(
  (select is_shared from public.tasks where id = 'c3000000-0000-4000-8000-000000000005'),
  true,
  'A/A/routed_external is shared'
);

select is(
  (
    select count(*)
    from public.tasks
    where is_shared is distinct from (
      requesting_department_id is distinct from executing_department_id
      or routing_status is distinct from
        'not_required'::public.task_routing_status
    )
  ),
  0::bigint,
  'predicate mismatches are zero for all existing and fixture rows'
);

select is(
  (
    select count(*)
    from public.tasks as task
    join public.task_assignees as assignment
      on assignment.task_id = task.id
    where assignment.profile_id = 'c2000000-0000-4000-8000-000000000003'
      and task.is_shared
  ),
  1::bigint,
  'assignee plus shared filter returns one unique matching task'
);

select is(
  (
    select count(*)
    from public.tasks as task
    join public.task_assignees as assignment
      on assignment.task_id = task.id
    where assignment.profile_id = 'c2000000-0000-4000-8000-000000000003'
      and not task.is_shared
  ),
  1::bigint,
  'assignee plus internal filter returns one unique matching task'
);

select is(
  (
    select count(*)
    from (
      select task.id
      from public.tasks as task
      where task.id between
        'c3000000-0000-4000-8000-000000000001'::uuid
        and 'c3000000-0000-4000-8000-000000000007'::uuid
        and task.is_shared
      order by task.created_at, task.id
      limit 1 offset 1
    ) as page
  ),
  1::bigint,
  'shared filter supports stable server pagination and ordering'
);

select set_config('request.jwt.claim.sub', 'c2000000-0000-4000-8000-000000000003', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;

select ok(
  exists (
    select 1
    from public.tasks
    where id = 'c3000000-0000-4000-8000-000000000007'
      and is_shared
      and routing_status = 'not_required'
  ),
  'visible child does not require visible parent for shared classification'
);

select ok(
  not exists (
    select 1
    from public.tasks
    where id = 'c3000000-0000-4000-8000-000000000002'
  ),
  'assigned employee cannot read the cross-department parent owned by A'
);

select is(
  (
    select count(*)
    from public.tasks
    where id between
      'c3000000-0000-4000-8000-000000000001'::uuid
      and 'c3000000-0000-4000-8000-000000000007'::uuid
  ),
  2::bigint,
  'RLS exposes only the two department-B fixture tasks to employee B'
);

select is(
  (
    select count(*)
    from public.task_assignees
    where profile_id = 'c2000000-0000-4000-8000-000000000003'
  ),
  2::bigint,
  'assignee visibility remains scoped to the employee fixture assignments'
);

reset role;

select * from finish();
rollback;
