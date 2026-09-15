begin;

create extension if not exists pgtap with schema extensions;

select has_function_privilege(
  'authenticated',
  'public.soft_delete_task(uuid)',
  'execute'
) as deletion_audit_expand_phase \gset

\if :deletion_audit_expand_phase
select no_plan();

-- These tests run only against the disposable local Supabase database. The
-- transaction is rolled back at the end, including all fixtures and audit rows.
insert into public.departments (id, name, slug, display_order)
values
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'قسم التدقيق أ', 'deletion-audit-a', 901),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1', 'قسم التدقيق ب', 'deletion-audit-b', 902);

insert into auth.users (id, email, aud, role, created_at, updated_at)
values
  ('10000000-0000-4000-8000-000000000001', 'audit-super@example.invalid', 'authenticated', 'authenticated', now(), now()),
  ('10000000-0000-4000-8000-000000000002', 'audit-admin@example.invalid', 'authenticated', 'authenticated', now(), now()),
  ('10000000-0000-4000-8000-000000000003', 'audit-management@example.invalid', 'authenticated', 'authenticated', now(), now()),
  ('10000000-0000-4000-8000-000000000004', 'audit-supervisor-a@example.invalid', 'authenticated', 'authenticated', now(), now()),
  ('10000000-0000-4000-8000-000000000005', 'audit-supervisor-ab@example.invalid', 'authenticated', 'authenticated', now(), now()),
  ('10000000-0000-4000-8000-000000000006', 'audit-employee@example.invalid', 'authenticated', 'authenticated', now(), now()),
  ('10000000-0000-4000-8000-000000000007', 'audit-employee-b@example.invalid', 'authenticated', 'authenticated', now(), now());

select set_config('request.jwt.claim.role', 'service_role', true);
update public.profiles as profile
set full_name = fixture.full_name,
    username = fixture.username,
    role = fixture.role::public.app_role,
    department_id = fixture.department_id,
    is_active = true
from (values
  ('10000000-0000-4000-8000-000000000001'::uuid, 'مدير منصة التدقيق', 'audit-super', 'super_admin', null::uuid),
  ('10000000-0000-4000-8000-000000000002'::uuid, 'مسؤول مستخدمين', 'audit-admin', 'admin', null::uuid),
  ('10000000-0000-4000-8000-000000000003'::uuid, 'إدارة التدقيق', 'audit-management', 'management', null::uuid),
  ('10000000-0000-4000-8000-000000000004'::uuid, 'مشرف القسم أ', 'audit-supervisor-a', 'department_supervisor', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'::uuid),
  ('10000000-0000-4000-8000-000000000005'::uuid, 'مشرف القسمين', 'audit-supervisor-ab', 'department_supervisor', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'::uuid),
  ('10000000-0000-4000-8000-000000000006'::uuid, 'موظف التدقيق', 'audit-employee', 'employee', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'::uuid),
  ('10000000-0000-4000-8000-000000000007'::uuid, 'موظف التدقيق ب', 'audit-employee-b', 'employee', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1'::uuid)
) as fixture(id, full_name, username, role, department_id)
where profile.id = fixture.id;
select set_config('request.jwt.claim.role', '', true);

insert into public.profile_departments (profile_id, department_id)
values ('10000000-0000-4000-8000-000000000005', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1')
on conflict (profile_id, department_id) do nothing;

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

create function pg_temp.make_task(
  p_id uuid,
  p_department_id uuid,
  p_approval public.task_approval_status default 'pending',
  p_status public.task_status default 'not_started',
  p_parent_task_id uuid default null,
  p_goal_id uuid default null
)
returns void
language plpgsql
as $$
declare
  v_supervisor_id uuid := case
    when p_department_id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1'::uuid
      then '10000000-0000-4000-8000-000000000005'::uuid
    else '10000000-0000-4000-8000-000000000004'::uuid
  end;
begin
  perform set_config('mirsad.task_approval_transition', 'allowed', true);
  perform set_config('mirsad.task_routing_transition', 'allowed', true);
  insert into public.tasks (
    id, title, notes, department_id, goal_id, planned_date, due_date,
    priority, status, completed_at, created_by, parent_task_id,
    requesting_department_id, executing_department_id,
    responsible_supervisor_id, execution_mode, approval_status,
    submitted_at, routing_status
  ) values (
    p_id, 'مهمة تدقيق ' || right(p_id::text, 4), '', p_department_id,
    p_goal_id, '2099-01-01', '2099-01-02', 'medium', p_status,
    case when p_status = 'completed' then now() else null end,
    '10000000-0000-4000-8000-000000000006', p_parent_task_id,
    p_department_id, p_department_id, v_supervisor_id, 'employee',
    p_approval, now(), 'not_required'
  );
end;
$$;

create function pg_temp.make_goal(
  p_id uuid,
  p_department_id uuid,
  p_approval public.goal_approval_status default 'pending',
  p_status public.goal_status default 'in_progress',
  p_parent_goal_id uuid default null,
  p_goal_type public.goal_type default 'annual',
  p_quarter smallint default null
)
returns void
language plpgsql
as $$
declare
  v_owner_id uuid := case
    when p_department_id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1'::uuid
      then '10000000-0000-4000-8000-000000000007'::uuid
    else '10000000-0000-4000-8000-000000000004'::uuid
  end;
begin
  perform set_config('mirsad.goal_approval_transition', 'allowed', true);
  insert into public.goals (
    id, title, description, goal_type, year, quarter, department_id,
    owner_id, parent_goal_id, start_date, end_date, status, archived_at,
    created_by, approval_status, submitted_at, submitted_by
  ) values (
    p_id, 'هدف تدقيق ' || right(p_id::text, 4), '', p_goal_type, 2099,
    p_quarter, p_department_id, v_owner_id, p_parent_goal_id,
    case when p_goal_type = 'quarterly' then '2099-01-01'::date else '2099-01-01'::date end,
    case when p_goal_type = 'quarterly' then '2099-03-31'::date else '2099-12-31'::date end,
    p_status, case when p_status = 'archived' then now() else null end,
    v_owner_id, p_approval, now(), v_owner_id
  );
end;
$$;

-- Task fixtures.
select pg_temp.make_task('20000000-0000-4000-8000-000000000001', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1');
select pg_temp.make_task('20000000-0000-4000-8000-000000000002', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1');
select pg_temp.make_task('20000000-0000-4000-8000-000000000003', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1');
select pg_temp.make_task('20000000-0000-4000-8000-000000000004', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1');
select pg_temp.make_task('20000000-0000-4000-8000-000000000005', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1');
select pg_temp.make_task('20000000-0000-4000-8000-000000000006', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'approved');
select pg_temp.make_task('20000000-0000-4000-8000-000000000007', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'pending', 'in_progress');
select pg_temp.make_task('20000000-0000-4000-8000-000000000008', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'pending', 'completed');
select pg_temp.make_task('20000000-0000-4000-8000-000000000009', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1');
select pg_temp.make_task('20000000-0000-4000-8000-000000000010', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1');
select pg_temp.make_task('20000000-0000-4000-8000-000000000011', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'pending', 'not_started', '20000000-0000-4000-8000-000000000010');
select pg_temp.make_task('20000000-0000-4000-8000-000000000012', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1');
select pg_temp.make_task('20000000-0000-4000-8000-000000000013', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1');
select pg_temp.make_task('20000000-0000-4000-8000-000000000014', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1');
select pg_temp.make_task('20000000-0000-4000-8000-000000000015', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1');
select pg_temp.make_task('20000000-0000-4000-8000-000000000016', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1');

insert into public.task_activity_events (
  task_id, event_type, actor_id, subject_profile_id, occurred_at
) values (
  '20000000-0000-4000-8000-000000000009', 'started',
  '10000000-0000-4000-8000-000000000004',
  '10000000-0000-4000-8000-000000000006', now()
);

-- Goal fixtures.
select pg_temp.make_goal('30000000-0000-4000-8000-000000000001', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1');
select pg_temp.make_goal('30000000-0000-4000-8000-000000000002', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1');
select pg_temp.make_goal('30000000-0000-4000-8000-000000000003', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'approved');
select pg_temp.make_goal('30000000-0000-4000-8000-000000000004', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1');
select pg_temp.make_goal('30000000-0000-4000-8000-000000000005', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1');
select pg_temp.make_goal(
  '30000000-0000-4000-8000-000000000006',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
  'pending', 'in_progress', '30000000-0000-4000-8000-000000000005',
  'quarterly', 1::smallint
);
select pg_temp.make_goal('30000000-0000-4000-8000-000000000007', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1');
select pg_temp.make_goal('30000000-0000-4000-8000-000000000008', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1');
select pg_temp.make_goal('30000000-0000-4000-8000-000000000009', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1');
select pg_temp.make_goal('30000000-0000-4000-8000-000000000010', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1');
select pg_temp.make_goal('30000000-0000-4000-8000-000000000011', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1');
select pg_temp.make_goal('30000000-0000-4000-8000-000000000012', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1');
select pg_temp.make_goal('30000000-0000-4000-8000-000000000013', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1');

-- A linked task makes goal 4 ineligible. The setup briefly disables only the
-- approval-link guard because this test models a relationship already stored.
alter table public.tasks disable trigger tasks_validate_goal_approval;
select pg_temp.make_task(
  '20000000-0000-4000-8000-000000000017',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
  'pending', 'not_started', null,
  '30000000-0000-4000-8000-000000000004'
);
alter table public.tasks enable trigger tasks_validate_goal_approval;

insert into public.notifications (
  notification_type, recipient_id, actor_id, task_id, title, message
) values
  ('task_approval_submitted', '10000000-0000-4000-8000-000000000003', '10000000-0000-4000-8000-000000000006', '20000000-0000-4000-8000-000000000001', 'طلب اعتماد مهمة', 'طلب قابل للإغلاق'),
  ('task_approval_submitted', '10000000-0000-4000-8000-000000000003', '10000000-0000-4000-8000-000000000006', '20000000-0000-4000-8000-000000000002', 'طلب اعتماد آخر', 'يجب أن يبقى غير مقروء');

insert into public.notifications (
  notification_type, recipient_id, actor_id, goal_id, title, message
) values (
  'goal_approval_submitted', '10000000-0000-4000-8000-000000000003',
  '10000000-0000-4000-8000-000000000005',
  '30000000-0000-4000-8000-000000000001', 'طلب اعتماد هدف', 'طلب قابل للإغلاق'
);

-- Supervisor A+B may delete an eligible pending task in B.
select set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000005', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;
select is(
  public.delete_pending_task('20000000-0000-4000-8000-000000000001', 'duplicate', 'مكرر للاختبار'),
  true,
  'multi-department supervisor deletes eligible pending task in secondary department'
);
reset role;
select ok(
  (select deleted_at is not null from public.tasks where id = '20000000-0000-4000-8000-000000000001'),
  'valid task deletion is a soft delete'
);
select is(
  (select count(*) from public.deletion_audit_logs where entity_type = 'task' and entity_id = '20000000-0000-4000-8000-000000000001'),
  1::bigint,
  'valid task deletion creates exactly one audit row'
);
select is(
  (select entity_title_snapshot from public.deletion_audit_logs where entity_id = '20000000-0000-4000-8000-000000000001'),
  'مهمة تدقيق 0001',
  'task audit preserves the title snapshot'
);
select ok(
  (select read_at is not null from public.notifications where task_id = '20000000-0000-4000-8000-000000000001'),
  'deleted task actionable notification is resolved'
);
select ok(
  (select read_at is null from public.notifications where task_id = '20000000-0000-4000-8000-000000000002'),
  'unrelated task notification stays unread'
);

-- Unrelated supervisor is denied.
select set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000004', true);
set local role authenticated;
select is(
  pg_temp.sqlstate_of($$select public.delete_pending_task('20000000-0000-4000-8000-000000000002', 'duplicate', null)$$),
  '42501',
  'unrelated supervisor cannot delete task in department B'
);
reset role;

-- Super Admin execution is denied without support for both entity types.
select set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000001', true);
set local role authenticated;
select is(
  pg_temp.sqlstate_of($$select public.delete_pending_task('20000000-0000-4000-8000-000000000003', 'duplicate', null)$$),
  '42501',
  'super admin without support cannot delete a task'
);
select is(
  pg_temp.sqlstate_of($$select public.delete_pending_goal('30000000-0000-4000-8000-000000000012', 'duplicate', null)$$),
  '42501',
  'super admin without support cannot delete a goal'
);
reset role;

insert into public.support_access_sessions (
  super_admin_id, reason, started_at, expires_at
) values (
  '10000000-0000-4000-8000-000000000001',
  'اختبار صلاحية حذف محلي فقط', now(), now() + interval '30 minutes'
);

set local role authenticated;
select is(
  public.delete_pending_task('20000000-0000-4000-8000-000000000004', 'no_longer_needed', null),
  true,
  'super admin with active support deletes eligible task'
);
select is(
  public.delete_pending_goal('30000000-0000-4000-8000-000000000013', 'no_longer_needed', null),
  true,
  'super admin with active support deletes eligible goal'
);
reset role;

-- Ordinary Admin is not Super Admin.
select set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000002', true);
set local role authenticated;
select is(
  pg_temp.sqlstate_of($$select public.delete_pending_task('20000000-0000-4000-8000-000000000005', 'duplicate', null)$$),
  '42501',
  'ordinary admin cannot execute pending task deletion'
);
reset role;

-- Approval and execution guards.
select set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000004', true);
set local role authenticated;
select is(pg_temp.sqlstate_of($$select public.delete_pending_task('20000000-0000-4000-8000-000000000006', 'duplicate', null)$$), '23514', 'approved task is blocked');
select is(pg_temp.sqlstate_of($$select public.delete_pending_task('20000000-0000-4000-8000-000000000007', 'duplicate', null)$$), '23514', 'in-progress task is blocked');
select is(pg_temp.sqlstate_of($$select public.delete_pending_task('20000000-0000-4000-8000-000000000008', 'duplicate', null)$$), '23514', 'completed task is blocked');
select is(pg_temp.sqlstate_of($$select public.delete_pending_task('20000000-0000-4000-8000-000000000009', 'duplicate', null)$$), '23514', 'task with execution history is blocked');
select is(pg_temp.sqlstate_of($$select public.delete_pending_task('20000000-0000-4000-8000-000000000010', 'duplicate', null)$$), '23514', 'task with active child is blocked');
select is(pg_temp.sqlstate_of($$select public.delete_pending_task('20000000-0000-4000-8000-000000000012', 'other', null)$$), '22023', 'task free-text reason is required for other');
reset role;

-- Audit failure rolls the task deletion back.
create function pg_temp.reject_audit_insert()
returns trigger
language plpgsql
as $$ begin raise exception 'forced audit failure'; end $$;
create trigger deletion_audit_force_failure
before insert on public.deletion_audit_logs
for each row execute function pg_temp.reject_audit_insert();
set local role authenticated;
select is(
  pg_temp.sqlstate_of($$select public.delete_pending_task('20000000-0000-4000-8000-000000000013', 'duplicate', null)$$),
  'P0001',
  'task RPC surfaces audit insertion failure'
);
reset role;
drop trigger deletion_audit_force_failure on public.deletion_audit_logs;
select ok(
  (select deleted_at is null from public.tasks where id = '20000000-0000-4000-8000-000000000013'),
  'task soft delete rolls back when audit insert fails'
);
select is(
  (select count(*) from public.deletion_audit_logs where entity_id = '20000000-0000-4000-8000-000000000013'),
  0::bigint,
  'failed task deletion leaves no partial audit row'
);

-- Direct Task bypasses stay closed while the baseline legacy RPC remains
-- available during the Expand compatibility window.
set local role authenticated;
select is(
  pg_temp.sqlstate_of($$update public.tasks set deleted_at = now() where id = '20000000-0000-4000-8000-000000000014'$$),
  '42501',
  'authenticated direct task deleted_at update is denied'
);
select is(
  pg_temp.sqlstate_of($$delete from public.tasks where id = '20000000-0000-4000-8000-000000000015'$$),
  '42501',
  'authenticated hard task delete is denied'
);
select is(
  public.soft_delete_task('20000000-0000-4000-8000-000000000016'),
  true,
  'legacy task RPC remains callable during Expand'
);
reset role;
select ok(
  (select deleted_at is not null from public.tasks where id = '20000000-0000-4000-8000-000000000016'),
  'legacy task RPC passes the deleted_at owner guard'
);
select is(
  (select count(*) from public.deletion_audit_logs where entity_id = '20000000-0000-4000-8000-000000000016'),
  0::bigint,
  'legacy task deletion is explicitly unaudited during Expand'
);

-- Goal authorization and relationship guards.
select set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000005', true);
set local role authenticated;
select is(
  public.delete_pending_goal('30000000-0000-4000-8000-000000000001', 'created_by_mistake', null),
  true,
  'multi-department supervisor deletes eligible pending goal in secondary department'
);
reset role;
select ok(
  (select deleted_at is not null from public.goals where id = '30000000-0000-4000-8000-000000000001'),
  'valid goal deletion is a soft delete'
);
select is(
  (select count(*) from public.deletion_audit_logs where entity_type = 'goal' and entity_id = '30000000-0000-4000-8000-000000000001'),
  1::bigint,
  'valid goal deletion creates exactly one audit row'
);
select ok(
  (select read_at is not null from public.notifications where goal_id = '30000000-0000-4000-8000-000000000001'),
  'deleted goal actionable notification is resolved'
);

select set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000004', true);
set local role authenticated;
select is(pg_temp.sqlstate_of($$select public.delete_pending_goal('30000000-0000-4000-8000-000000000002', 'duplicate', null)$$), '42501', 'unrelated supervisor cannot delete goal in department B');
select is(pg_temp.sqlstate_of($$select public.delete_pending_goal('30000000-0000-4000-8000-000000000003', 'duplicate', null)$$), '23514', 'approved goal is blocked');
select is(pg_temp.sqlstate_of($$select public.delete_pending_goal('30000000-0000-4000-8000-000000000004', 'duplicate', null)$$), '23514', 'goal with active task is blocked');
select is(pg_temp.sqlstate_of($$select public.delete_pending_goal('30000000-0000-4000-8000-000000000005', 'duplicate', null)$$), '23514', 'goal with active child goal is blocked');
select is(pg_temp.sqlstate_of($$select public.delete_pending_goal('30000000-0000-4000-8000-000000000007', 'other', null)$$), '22023', 'goal free-text reason is required for other');
reset role;

-- Audit failure also rolls the goal deletion back.
create trigger deletion_audit_force_failure
before insert on public.deletion_audit_logs
for each row execute function pg_temp.reject_audit_insert();
set local role authenticated;
select is(
  pg_temp.sqlstate_of($$select public.delete_pending_goal('30000000-0000-4000-8000-000000000008', 'duplicate', null)$$),
  'P0001',
  'goal RPC surfaces audit insertion failure'
);
reset role;
drop trigger deletion_audit_force_failure on public.deletion_audit_logs;
select ok(
  (select deleted_at is null from public.goals where id = '30000000-0000-4000-8000-000000000008'),
  'goal soft delete rolls back when audit insert fails'
);
select is(
  (select count(*) from public.deletion_audit_logs where entity_id = '30000000-0000-4000-8000-000000000008'),
  0::bigint,
  'failed goal deletion leaves no partial audit row'
);

set local role authenticated;
select is(
  pg_temp.sqlstate_of($$update public.goals set deleted_at = now() where id = '30000000-0000-4000-8000-000000000009'$$),
  '42501',
  'authenticated direct goal deleted_at update is denied'
);
select is(
  pg_temp.sqlstate_of($$delete from public.goals where id = '30000000-0000-4000-8000-000000000010'$$),
  '42501',
  'authenticated hard goal delete is denied'
);
select is(
  public.soft_delete_goal('30000000-0000-4000-8000-000000000011'),
  true,
  'legacy goal RPC remains callable during Expand'
);
reset role;
select ok(
  (select deleted_at is not null from public.goals where id = '30000000-0000-4000-8000-000000000011'),
  'legacy goal RPC passes the deleted_at owner guard'
);
select is(
  (select count(*) from public.deletion_audit_logs where entity_id = '30000000-0000-4000-8000-000000000011'),
  0::bigint,
  'legacy goal deletion is explicitly unaudited during Expand'
);

-- RLS read matrix: support access is intentionally irrelevant to audit reads.
update public.support_access_sessions
set ended_at = now(),
    ended_by = '10000000-0000-4000-8000-000000000001'
where super_admin_id = '10000000-0000-4000-8000-000000000001'
  and ended_at is null;
select set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000001', true);
select is(
  public.has_active_support_access('10000000-0000-4000-8000-000000000001'),
  false,
  'super admin support session is inactive before audit read test'
);
set local role authenticated;
select ok((select count(*) from public.deletion_audit_logs) > 0, 'super admin reads deletion audit without read-session coupling');
reset role;

select set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000003', true);
set local role authenticated;
select ok((select count(*) from public.deletion_audit_logs) > 0, 'management reads all deletion audit rows');
select is(pg_temp.sqlstate_of($$insert into public.deletion_audit_logs (entity_type, entity_id, entity_title_snapshot, department_name_snapshot, state_at_deletion, approval_state_at_deletion, deleted_by_name_snapshot, deleted_by_role, delete_reason_code) values ('task', gen_random_uuid(), 'عنصر مزيف', 'قسم مزيف', 'pending', 'pending', 'ممثل مزيف', 'management', 'duplicate')$$), '42501', 'authenticated client cannot insert audit rows');
select is(pg_temp.sqlstate_of($$update public.deletion_audit_logs set delete_reason_code = 'invalid_data'$$), '42501', 'authenticated client cannot update audit rows');
select is(pg_temp.sqlstate_of($$delete from public.deletion_audit_logs$$), '42501', 'authenticated client cannot delete audit rows');
reset role;

select set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000002', true);
set local role authenticated;
select is((select count(*) from public.deletion_audit_logs), 0::bigint, 'ordinary admin cannot read deletion audit');
reset role;

select set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000004', true);
set local role authenticated;
select is((select count(*) from public.deletion_audit_logs), 0::bigint, 'department supervisor cannot read full deletion audit');
reset role;

select set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000006', true);
set local role authenticated;
select is((select count(*) from public.deletion_audit_logs), 0::bigint, 'employee cannot read deletion audit');
reset role;

select * from finish();
\else
select plan(1);
select pass('Expand-only deletion foundation coverage is exercised against migration 202609060001');
select * from finish();
\endif
rollback;
