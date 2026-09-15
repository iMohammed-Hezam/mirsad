begin;

create extension if not exists pgtap with schema extensions;
select no_plan();

insert into public.departments (id, name, slug, display_order)
values
  ('91000000-0000-4000-8000-000000000001', 'قسم قفل الأب أ', 'parent-lock-a', 941),
  ('91000000-0000-4000-8000-000000000002', 'قسم قفل الأب ب', 'parent-lock-b', 942),
  ('91000000-0000-4000-8000-000000000003', 'قسم قفل الأب ج', 'parent-lock-c', 943);

insert into auth.users (id, email, aud, role, created_at, updated_at)
values
  ('92000000-0000-4000-8000-000000000001', 'parent-lock-supervisor-a@example.invalid', 'authenticated', 'authenticated', now(), now()),
  ('92000000-0000-4000-8000-000000000002', 'parent-lock-supervisor-b@example.invalid', 'authenticated', 'authenticated', now(), now()),
  ('92000000-0000-4000-8000-000000000003', 'parent-lock-other-b@example.invalid', 'authenticated', 'authenticated', now(), now()),
  ('92000000-0000-4000-8000-000000000004', 'parent-lock-supervisor-c@example.invalid', 'authenticated', 'authenticated', now(), now()),
  ('92000000-0000-4000-8000-000000000005', 'parent-lock-employee-b@example.invalid', 'authenticated', 'authenticated', now(), now()),
  ('92000000-0000-4000-8000-000000000006', 'parent-lock-employee-c@example.invalid', 'authenticated', 'authenticated', now(), now()),
  ('92000000-0000-4000-8000-000000000007', 'parent-lock-multi@example.invalid', 'authenticated', 'authenticated', now(), now());

select set_config('request.jwt.claim.role', 'service_role', true);
update public.profiles as profile
set full_name = fixture.full_name,
    username = fixture.username,
    role = 'department_supervisor'::public.app_role,
    department_id = fixture.department_id,
    is_active = true
from (values
  ('92000000-0000-4000-8000-000000000001'::uuid, 'مشرف القفل أ', 'parent-lock-supervisor-a', '91000000-0000-4000-8000-000000000001'::uuid),
  ('92000000-0000-4000-8000-000000000002'::uuid, 'مشرف القفل ب', 'parent-lock-supervisor-b', '91000000-0000-4000-8000-000000000002'::uuid),
  ('92000000-0000-4000-8000-000000000003'::uuid, 'مشرف القفل الآخر ب', 'parent-lock-other-b', '91000000-0000-4000-8000-000000000002'::uuid),
  ('92000000-0000-4000-8000-000000000004'::uuid, 'مشرف القفل ج', 'parent-lock-supervisor-c', '91000000-0000-4000-8000-000000000003'::uuid),
  ('92000000-0000-4000-8000-000000000007'::uuid, 'مشرف القفل المتعدد', 'parent-lock-multi', '91000000-0000-4000-8000-000000000001'::uuid)
) as fixture(id, full_name, username, department_id)
where profile.id = fixture.id;

update public.profiles as profile
set full_name = fixture.full_name,
    username = fixture.username,
    role = 'employee'::public.app_role,
    department_id = fixture.department_id,
    is_active = true
from (values
  ('92000000-0000-4000-8000-000000000005'::uuid, 'موظف القفل ب', 'parent-lock-employee-b', '91000000-0000-4000-8000-000000000002'::uuid),
  ('92000000-0000-4000-8000-000000000006'::uuid, 'موظف القفل ج', 'parent-lock-employee-c', '91000000-0000-4000-8000-000000000003'::uuid)
) as fixture(id, full_name, username, department_id)
where profile.id = fixture.id;
select set_config('request.jwt.claim.role', '', true);

insert into public.profile_departments (profile_id, department_id)
values (
  '92000000-0000-4000-8000-000000000007',
  '91000000-0000-4000-8000-000000000002'
)
on conflict (profile_id, department_id) do nothing;

update public.departments
set supervision_mode = 'multiple'::public.department_supervision_mode
where id in (
  '91000000-0000-4000-8000-000000000001',
  '91000000-0000-4000-8000-000000000002'
);

select set_config('mirsad.task_routing_transition', 'allowed', true);
insert into public.tasks (
  id, title, notes, department_id, parent_task_id,
  requesting_department_id, executing_department_id,
  requested_executing_department_id, responsible_supervisor_id,
  execution_mode, goal_id, planned_date, due_date, priority, status,
  routing_status, deleted_at, created_by
)
values
  (
    '93000000-0000-4000-8000-000000000001', 'أب محلي في ب', '',
    '91000000-0000-4000-8000-000000000002', null,
    '91000000-0000-4000-8000-000000000002',
    '91000000-0000-4000-8000-000000000002', null,
    '92000000-0000-4000-8000-000000000002', 'employee', null,
    '2099-10-01', '2099-10-10', 'medium', 'not_started',
    'not_required', null, '92000000-0000-4000-8000-000000000002'
  ),
  (
    '93000000-0000-4000-8000-000000000002', 'أب موجه من أ إلى ب', '',
    '91000000-0000-4000-8000-000000000001', null,
    '91000000-0000-4000-8000-000000000001',
    '91000000-0000-4000-8000-000000000002',
    '91000000-0000-4000-8000-000000000002',
    '92000000-0000-4000-8000-000000000002', 'supervisor', null,
    '2099-10-01', '2099-10-10', 'medium', 'not_started',
    'routed_external', null, '92000000-0000-4000-8000-000000000001'
  ),
  (
    '93000000-0000-4000-8000-000000000003', 'أب موجه محذوف', '',
    '91000000-0000-4000-8000-000000000001', null,
    '91000000-0000-4000-8000-000000000001',
    '91000000-0000-4000-8000-000000000002',
    '91000000-0000-4000-8000-000000000002',
    '92000000-0000-4000-8000-000000000002', 'supervisor', null,
    '2099-10-01', '2099-10-10', 'medium', 'not_started',
    'routed_external', now(), '92000000-0000-4000-8000-000000000001'
  ),
  (
    '93000000-0000-4000-8000-000000000004', 'أب توجيهه غير مكتمل', '',
    '91000000-0000-4000-8000-000000000001', null,
    '91000000-0000-4000-8000-000000000001',
    '91000000-0000-4000-8000-000000000002',
    '91000000-0000-4000-8000-000000000002',
    '92000000-0000-4000-8000-000000000002', 'supervisor', null,
    '2099-10-01', '2099-10-10', 'medium', 'not_started',
    'pending_management', null, '92000000-0000-4000-8000-000000000001'
  ),
  (
    '93000000-0000-4000-8000-000000000006', 'أب موجه لمشرف متعدد', '',
    '91000000-0000-4000-8000-000000000001', null,
    '91000000-0000-4000-8000-000000000001',
    '91000000-0000-4000-8000-000000000002',
    '91000000-0000-4000-8000-000000000002',
    '92000000-0000-4000-8000-000000000007', 'supervisor', null,
    '2099-10-01', '2099-10-10', 'medium', 'not_started',
    'routed_external', null, '92000000-0000-4000-8000-000000000001'
  );
select set_config('mirsad.task_routing_transition', '', true);

insert into public.tasks (
  id, title, notes, department_id, parent_task_id,
  requesting_department_id, executing_department_id,
  responsible_supervisor_id, execution_mode, goal_id,
  planned_date, due_date, priority, status, created_by
) values (
  '93000000-0000-4000-8000-000000000005', 'تفصيل موجود مسبقًا', '',
  '91000000-0000-4000-8000-000000000002',
  '93000000-0000-4000-8000-000000000001',
  '91000000-0000-4000-8000-000000000002',
  '91000000-0000-4000-8000-000000000002',
  '92000000-0000-4000-8000-000000000002', 'employee', null,
  '2099-10-01', '2099-10-10', 'medium', 'not_started',
  '92000000-0000-4000-8000-000000000002'
);

select set_config('request.jwt.claim.sub', '92000000-0000-4000-8000-000000000002', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
insert into public.task_assignees (task_id, profile_id)
values
  ('93000000-0000-4000-8000-000000000001', '92000000-0000-4000-8000-000000000002'),
  ('93000000-0000-4000-8000-000000000002', '92000000-0000-4000-8000-000000000002'),
  ('93000000-0000-4000-8000-000000000004', '92000000-0000-4000-8000-000000000002'),
  ('93000000-0000-4000-8000-000000000005', '92000000-0000-4000-8000-000000000005');

select set_config('request.jwt.claim.sub', '92000000-0000-4000-8000-000000000007', true);
insert into public.task_assignees (task_id, profile_id)
values
  ('93000000-0000-4000-8000-000000000006', '92000000-0000-4000-8000-000000000007');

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

create function pg_temp.create_detail(
  p_title text,
  p_actor_id uuid,
  p_department_id uuid,
  p_parent_id uuid,
  p_assignee_ids uuid[],
  p_goal_id uuid default null
)
returns jsonb
language plpgsql
as $$
declare
  v_result jsonb;
begin
  perform set_config('request.jwt.claim.sub', p_actor_id::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  set local role authenticated;
  select public.create_task_with_assignees(
    p_title, '', p_department_id, p_parent_id, p_goal_id,
    '2099-10-02', '2099-10-09', 'medium', 'not_started', 'employee',
    p_assignee_ids, false, null
  ) into v_result;
  reset role;
  return v_result;
exception when others then
  reset role;
  raise;
end;
$$;

create temporary table parent_lock_results (
  result_name text primary key,
  payload jsonb not null
);

insert into parent_lock_results (result_name, payload)
values (
  'local',
  pg_temp.create_detail(
    'تفصيل محلي ناجح',
    '92000000-0000-4000-8000-000000000002',
    '91000000-0000-4000-8000-000000000002',
    '93000000-0000-4000-8000-000000000001',
    array['92000000-0000-4000-8000-000000000005']::uuid[]
  )
), (
  'cross-department',
  pg_temp.create_detail(
    'تفصيل موجه ناجح',
    '92000000-0000-4000-8000-000000000002',
    '91000000-0000-4000-8000-000000000002',
    '93000000-0000-4000-8000-000000000002',
    array[
      '92000000-0000-4000-8000-000000000005',
      '92000000-0000-4000-8000-000000000005'
    ]::uuid[]
  )
), (
  'multi-department',
  pg_temp.create_detail(
    'تفصيل مشرف متعدد ناجح',
    '92000000-0000-4000-8000-000000000007',
    '91000000-0000-4000-8000-000000000002',
    '93000000-0000-4000-8000-000000000006',
    array['92000000-0000-4000-8000-000000000005']::uuid[]
  )
);

select is(
  (select count(*) from public.tasks where title = 'تفصيل محلي ناجح'),
  1::bigint,
  'local parent and responsible local supervisor still succeed'
);

select ok(
  (
    select
      child.parent_task_id = parent.id
      and parent.department_id = '91000000-0000-4000-8000-000000000001'::uuid
      and child.department_id = '91000000-0000-4000-8000-000000000002'::uuid
      and child.requesting_department_id = parent.requesting_department_id
      and child.executing_department_id = parent.executing_department_id
      and child.responsible_supervisor_id = parent.responsible_supervisor_id
      and child.goal_id is null
    from public.tasks as child
    join public.tasks as parent on parent.id = child.parent_task_id
    where child.title = 'تفصيل موجه ناجح'
  ),
  'routed detail inherits server-owned routing while parent ownership stays in A'
);

select is(
  jsonb_array_length(
    (select payload -> 'assignee_ids' from parent_lock_results where result_name = 'cross-department')
  ),
  1,
  'duplicate assignee IDs remain normalized'
);

select is(
  (select count(*) from public.tasks where title = 'تفصيل مشرف متعدد ناجح'),
  1::bigint,
  'responsible supervisor with verified secondary membership succeeds'
);

select is(
  pg_temp.sqlstate_of($$select pg_temp.create_detail(
    'رفض مشرف ب الآخر',
    '92000000-0000-4000-8000-000000000003',
    '91000000-0000-4000-8000-000000000002',
    '93000000-0000-4000-8000-000000000002',
    array['92000000-0000-4000-8000-000000000005']::uuid[]
  )$$),
  '23503',
  'another supervisor in B is denied'
);

select is(
  pg_temp.sqlstate_of($$select pg_temp.create_detail(
    'رفض مشرف أ المرسل',
    '92000000-0000-4000-8000-000000000001',
    '91000000-0000-4000-8000-000000000002',
    '93000000-0000-4000-8000-000000000002',
    array['92000000-0000-4000-8000-000000000005']::uuid[]
  )$$),
  '42501',
  'sender supervisor A cannot create execution details in B'
);

select is(
  pg_temp.sqlstate_of($$select pg_temp.create_detail(
    'رفض مشرف ج',
    '92000000-0000-4000-8000-000000000004',
    '91000000-0000-4000-8000-000000000002',
    '93000000-0000-4000-8000-000000000002',
    array['92000000-0000-4000-8000-000000000005']::uuid[]
  )$$),
  '42501',
  'unrelated supervisor C is denied'
);

select is(
  pg_temp.sqlstate_of($$select pg_temp.create_detail(
    'رفض انتحال قسم أ',
    '92000000-0000-4000-8000-000000000002',
    '91000000-0000-4000-8000-000000000001',
    '93000000-0000-4000-8000-000000000002',
    array['92000000-0000-4000-8000-000000000005']::uuid[]
  )$$),
  '42501',
  'responsible supervisor cannot spoof requesting department A'
);

select is(
  pg_temp.sqlstate_of($$select pg_temp.create_detail(
    'رفض انتحال قسم ج',
    '92000000-0000-4000-8000-000000000002',
    '91000000-0000-4000-8000-000000000003',
    '93000000-0000-4000-8000-000000000002',
    array['92000000-0000-4000-8000-000000000006']::uuid[]
  )$$),
  '42501',
  'responsible supervisor cannot spoof unrelated department C'
);

select is(
  pg_temp.sqlstate_of($$select pg_temp.create_detail(
    'رفض منفذ خارج ب',
    '92000000-0000-4000-8000-000000000002',
    '91000000-0000-4000-8000-000000000002',
    '93000000-0000-4000-8000-000000000002',
    array['92000000-0000-4000-8000-000000000006']::uuid[]
  )$$),
  '23514',
  'assignee outside executing department B is denied'
);

select is(
  pg_temp.sqlstate_of($$select pg_temp.create_detail(
    'رفض قائمة فارغة',
    '92000000-0000-4000-8000-000000000002',
    '91000000-0000-4000-8000-000000000002',
    '93000000-0000-4000-8000-000000000002',
    '{}'::uuid[]
  )$$),
  '22023',
  'empty assignee list remains denied'
);

select is(
  pg_temp.sqlstate_of($$select pg_temp.create_detail(
    'رفض أب محذوف',
    '92000000-0000-4000-8000-000000000002',
    '91000000-0000-4000-8000-000000000002',
    '93000000-0000-4000-8000-000000000003',
    array['92000000-0000-4000-8000-000000000005']::uuid[]
  )$$),
  '23503',
  'deleted parent is denied'
);

select is(
  pg_temp.sqlstate_of($$select pg_temp.create_detail(
    'رفض تفصيل كأب',
    '92000000-0000-4000-8000-000000000002',
    '91000000-0000-4000-8000-000000000002',
    '93000000-0000-4000-8000-000000000005',
    array['92000000-0000-4000-8000-000000000005']::uuid[]
  )$$),
  '23503',
  'detail task cannot be used as a parent'
);

select is(
  pg_temp.sqlstate_of($$select pg_temp.create_detail(
    'رفض توجيه غير مكتمل',
    '92000000-0000-4000-8000-000000000002',
    '91000000-0000-4000-8000-000000000002',
    '93000000-0000-4000-8000-000000000004',
    array['92000000-0000-4000-8000-000000000005']::uuid[]
  )$$),
  '23503',
  'parent with an ineligible routing state is denied'
);

select is(
  pg_temp.sqlstate_of($$select pg_temp.create_detail(
    'رفض هدف مباشر',
    '92000000-0000-4000-8000-000000000002',
    '91000000-0000-4000-8000-000000000002',
    '93000000-0000-4000-8000-000000000002',
    array['92000000-0000-4000-8000-000000000005']::uuid[],
    '99999999-0000-4000-8000-000000000001'
  )$$),
  '23514',
  'detail task still rejects a direct goal'
);

select is(
  (select count(*) from public.tasks where title like 'رفض %'),
  0::bigint,
  'all rejected detail-task calls leave no child task'
);

select set_config('request.jwt.claim.sub', '92000000-0000-4000-8000-000000000002', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;
update public.tasks
set title = 'محاولة تعديل عنوان الأب',
    due_date = '2099-10-20',
    department_id = '91000000-0000-4000-8000-000000000002',
    routing_status = 'not_required'
where id = '93000000-0000-4000-8000-000000000002';
update public.tasks
set deleted_at = now()
where id = '93000000-0000-4000-8000-000000000002';
reset role;

select ok(
  (
    select
      title = 'أب موجه من أ إلى ب'
      and due_date = '2099-10-10'::date
      and department_id = '91000000-0000-4000-8000-000000000001'::uuid
      and routing_status = 'routed_external'::public.task_routing_status
      and deleted_at is null
    from public.tasks
    where id = '93000000-0000-4000-8000-000000000002'
  ),
  'responsible supervisor B still cannot edit, reroute, move, or soft-delete parent A'
);

set local role authenticated;
select is(
  pg_temp.sqlstate_of($$delete from public.tasks where id = '93000000-0000-4000-8000-000000000002'$$),
  '42501',
  'responsible supervisor B still cannot hard-delete parent A'
);
select ok(
  pg_temp.sqlstate_of($$select public.delete_pending_task(
    '93000000-0000-4000-8000-000000000002', 'duplicate', null
  )$$) is not null,
  'responsible supervisor B cannot delete the approved routed parent through audited deletion'
);
reset role;

select ok(
  exists (
    select 1 from public.tasks
    where id = '93000000-0000-4000-8000-000000000002'
      and deleted_at is null
  ),
  'parent remains present after all mutation attempts'
);

select is(
  pg_temp.sqlstate_of($$select pg_temp.create_detail(
    'فشل ذري بمنفذ غير صالح',
    '92000000-0000-4000-8000-000000000002',
    '91000000-0000-4000-8000-000000000002',
    '93000000-0000-4000-8000-000000000002',
    array['92000000-0000-4000-8000-000000000006']::uuid[]
  )$$),
  '23514',
  'invalid assignment aborts routed detail creation'
);

select is(
  (select count(*) from public.tasks where title = 'فشل ذري بمنفذ غير صالح'),
  0::bigint,
  'invalid assignment rolls the child task back atomically'
);

select is(
  (
    select count(*)
    from public.task_assignees as assignment
    join public.tasks as task on task.id = assignment.task_id
    where task.title = 'فشل ذري بمنفذ غير صالح'
  ),
  0::bigint,
  'invalid assignment leaves no orphan assignment'
);

select ok(
  pg_get_functiondef(
    'public.lock_detail_task_parent(uuid,uuid)'::regprocedure
  ) ilike '%for share of parent%',
  'privileged helper preserves a transaction-scoped parent row lock'
);

select is(
  (
    select procedure.prosecdef
    from pg_catalog.pg_proc as procedure
    where procedure.oid = 'public.create_task_with_assignees(text,text,uuid,uuid,uuid,date,date,public.task_priority,public.task_status,public.task_execution_mode,uuid[],boolean,integer)'::regprocedure
  ),
  false,
  'atomic create remains SECURITY INVOKER'
);

select is(
  (
    select procedure.prosecdef
    from pg_catalog.pg_proc as procedure
    where procedure.oid = 'public.lock_detail_task_parent(uuid,uuid)'::regprocedure
  ),
  true,
  'only the narrow parent lock helper is SECURITY DEFINER'
);

select ok(
  (
    select 'search_path=""' = any(procedure.proconfig)
    from pg_catalog.pg_proc as procedure
    where procedure.oid = 'public.lock_detail_task_parent(uuid,uuid)'::regprocedure
  ),
  'parent lock helper has an empty safe search_path'
);

select ok(
  has_function_privilege(
    'authenticated',
    'public.lock_detail_task_parent(uuid,uuid)',
    'execute'
  ),
  'authenticated callers can reach the guarded helper through the atomic RPC'
);

select ok(
  not has_function_privilege(
    'anon',
    'public.lock_detail_task_parent(uuid,uuid)',
    'execute'
  ),
  'anonymous callers cannot execute the parent lock helper'
);

select ok(
  not has_function_privilege(
    'service_role',
    'public.lock_detail_task_parent(uuid,uuid)',
    'execute'
  ),
  'service role cannot execute the user-workflow parent lock helper'
);

select * from finish();
rollback;
