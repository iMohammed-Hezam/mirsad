begin;

create extension if not exists pgtap with schema extensions;
select no_plan();

-- Contract tests run only against a disposable local database after the full
-- historical -> Expand -> Contract migration chain. Every fixture, grant,
-- marker change, audit row, and deletion rolls back at the end.
insert into public.departments (id, name, slug, display_order)
values (
  '80000000-0000-4000-8000-000000000001',
  'قسم اختبار Contract',
  'deletion-contract-test',
  931
);

insert into auth.users (id, email, aud, role, created_at, updated_at)
values
  ('80000000-0000-4000-8000-000000000011', 'contract-super@example.invalid', 'authenticated', 'authenticated', now(), now()),
  ('80000000-0000-4000-8000-000000000012', 'contract-management@example.invalid', 'authenticated', 'authenticated', now(), now()),
  ('80000000-0000-4000-8000-000000000013', 'contract-admin@example.invalid', 'authenticated', 'authenticated', now(), now()),
  ('80000000-0000-4000-8000-000000000014', 'contract-supervisor@example.invalid', 'authenticated', 'authenticated', now(), now()),
  ('80000000-0000-4000-8000-000000000015', 'contract-employee@example.invalid', 'authenticated', 'authenticated', now(), now());

select set_config('request.jwt.claim.role', 'service_role', true);
update public.profiles as profile
set full_name = fixture.full_name,
    username = fixture.username,
    role = fixture.role::public.app_role,
    department_id = fixture.department_id,
    is_active = true
from (values
  ('80000000-0000-4000-8000-000000000011'::uuid, 'مدير منصة Contract', 'contract-super', 'super_admin', null::uuid),
  ('80000000-0000-4000-8000-000000000012'::uuid, 'إدارة Contract', 'contract-management', 'management', null::uuid),
  ('80000000-0000-4000-8000-000000000013'::uuid, 'مسؤول Contract', 'contract-admin', 'admin', null::uuid),
  ('80000000-0000-4000-8000-000000000014'::uuid, 'مشرف Contract', 'contract-supervisor', 'department_supervisor', '80000000-0000-4000-8000-000000000001'::uuid),
  ('80000000-0000-4000-8000-000000000015'::uuid, 'موظف Contract', 'contract-employee', 'employee', '80000000-0000-4000-8000-000000000001'::uuid)
) as fixture(id, full_name, username, role, department_id)
where profile.id = fixture.id;
select set_config('request.jwt.claim.role', '', true);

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

create function pg_temp.message_of(p_sql text)
returns text
language plpgsql
as $$
begin
  execute p_sql;
  return null;
exception when others then
  return sqlerrm;
end;
$$;

create function pg_temp.make_contract_task(p_id uuid)
returns void
language plpgsql
as $$
begin
  perform set_config('mirsad.task_approval_transition', 'allowed', true);
  perform set_config('mirsad.task_routing_transition', 'allowed', true);
  insert into public.tasks (
    id, title, notes, department_id, planned_date, due_date, priority,
    status, created_by, requesting_department_id, executing_department_id,
    responsible_supervisor_id, execution_mode, approval_status, submitted_at,
    routing_status
  ) values (
    p_id, 'مهمة Contract ' || right(p_id::text, 4), '',
    '80000000-0000-4000-8000-000000000001', '2099-09-01', '2099-09-02',
    'medium', 'not_started', '80000000-0000-4000-8000-000000000014',
    '80000000-0000-4000-8000-000000000001',
    '80000000-0000-4000-8000-000000000001',
    '80000000-0000-4000-8000-000000000014', 'employee', 'pending', now(),
    'not_required'
  );
end;
$$;

create function pg_temp.make_contract_goal(p_id uuid)
returns void
language plpgsql
as $$
begin
  perform set_config('mirsad.goal_approval_transition', 'allowed', true);
  insert into public.goals (
    id, title, description, goal_type, year, department_id, owner_id,
    start_date, end_date, status, created_by, approval_status, submitted_at,
    submitted_by
  ) values (
    p_id, 'هدف Contract ' || right(p_id::text, 4), '', 'annual', 2099,
    '80000000-0000-4000-8000-000000000001',
    '80000000-0000-4000-8000-000000000014', '2099-01-01', '2099-12-31',
    'in_progress', '80000000-0000-4000-8000-000000000014', 'pending', now(),
    '80000000-0000-4000-8000-000000000014'
  );
end;
$$;

-- Contract retains deterministic legacy signatures but removes all runtime
-- execution privileges.
select ok(to_regprocedure('public.soft_delete_task(uuid)') is not null, 'legacy task signature remains for deterministic diagnostics');
select ok(to_regprocedure('public.soft_delete_goal(uuid)') is not null, 'legacy goal signature remains for deterministic diagnostics');
select ok(to_regprocedure('public.admin_clear_staging_demo_activity(text)') is not null, 'legacy Demo signature remains for deterministic diagnostics');
select ok(not has_function_privilege('authenticated', 'public.soft_delete_task(uuid)', 'execute'), 'authenticated cannot execute legacy task delete');
select ok(not has_function_privilege('authenticated', 'public.soft_delete_goal(uuid)', 'execute'), 'authenticated cannot execute legacy goal delete');
select ok(not has_function_privilege('authenticated', 'public.admin_clear_staging_demo_activity(text)', 'execute'), 'authenticated cannot execute legacy Demo cleanup');
select ok(not has_function_privilege('anon', 'public.soft_delete_task(uuid)', 'execute'), 'anon cannot execute legacy task delete');
select ok(not has_function_privilege('service_role', 'public.admin_clear_staging_demo_activity(text)', 'execute'), 'service role cannot execute legacy Demo cleanup');

select set_config('request.jwt.claim.sub', '80000000-0000-4000-8000-000000000011', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;
select is(pg_temp.sqlstate_of($$select public.soft_delete_task(gen_random_uuid())$$), '42501', 'legacy task invocation is denied after Contract');
select is(pg_temp.sqlstate_of($$select public.soft_delete_goal(gen_random_uuid())$$), '42501', 'legacy goal invocation is denied after Contract');
select is(pg_temp.sqlstate_of($$select public.admin_clear_staging_demo_activity('CLEAR_STAGING_DEMO_ACTIVITY')$$), '42501', 'legacy Demo invocation is denied after Contract');
reset role;

-- Defense in depth: even a mistaken future authenticated regrant reaches a
-- safe fail-closed body rather than an old unaudited operation.
grant execute on function public.soft_delete_task(uuid) to authenticated;
grant execute on function public.soft_delete_goal(uuid) to authenticated;
grant execute on function public.admin_clear_staging_demo_activity(text) to authenticated;
set local role authenticated;
select is(pg_temp.message_of($$select public.soft_delete_task(gen_random_uuid())$$), 'تم إيقاف مسار حذف المهمة القديم.', 'legacy task body remains fail-closed after accidental regrant');
select is(pg_temp.message_of($$select public.soft_delete_goal(gen_random_uuid())$$), 'تم إيقاف مسار حذف الهدف القديم.', 'legacy goal body remains fail-closed after accidental regrant');
select is(pg_temp.message_of($$select public.admin_clear_staging_demo_activity('CLEAR_STAGING_DEMO_ACTIVITY')$$), 'تم إيقاف مسار تنظيف بيانات Demo القديم.', 'legacy Demo body remains fail-closed after accidental regrant');
reset role;
revoke all on function public.soft_delete_task(uuid) from authenticated;
revoke all on function public.soft_delete_goal(uuid) from authenticated;
revoke all on function public.admin_clear_staging_demo_activity(text) from authenticated;

-- New contracts continue to operate without involving a legacy function.
select pg_temp.make_contract_task('81000000-0000-4000-8000-000000000001');
select pg_temp.make_contract_task('81000000-0000-4000-8000-000000000002');
select pg_temp.make_contract_goal('82000000-0000-4000-8000-000000000001');
select pg_temp.make_contract_goal('82000000-0000-4000-8000-000000000002');

select set_config('request.jwt.claim.sub', '80000000-0000-4000-8000-000000000014', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;
select lives_ok(
  $$select public.create_task_with_assignees(
    'مهمة ذرية بعد Contract', '',
    '80000000-0000-4000-8000-000000000001', null, null,
    '2099-09-03', '2099-09-04', 'medium', 'not_started', 'employee',
    array['80000000-0000-4000-8000-000000000015']::uuid[], false, null
  )$$,
  'atomic task creation remains available after Contract'
);
select is(
  pg_temp.sqlstate_of($$update public.tasks set deleted_at = now() where id = '81000000-0000-4000-8000-000000000001'$$),
  '42501',
  'direct authenticated task deleted_at update remains denied'
);
select is(
  pg_temp.sqlstate_of($$update public.goals set deleted_at = now() where id = '82000000-0000-4000-8000-000000000001'$$),
  '42501',
  'direct authenticated goal deleted_at update remains denied'
);
select is(
  pg_temp.sqlstate_of($$delete from public.tasks where id = '81000000-0000-4000-8000-000000000001'$$),
  '42501',
  'direct authenticated task hard delete remains denied'
);
select is(
  pg_temp.sqlstate_of($$delete from public.goals where id = '82000000-0000-4000-8000-000000000001'$$),
  '42501',
  'direct authenticated goal hard delete remains denied'
);
select is(
  public.delete_pending_task('81000000-0000-4000-8000-000000000002', 'duplicate', null),
  true,
  'new audited pending task delete works after Contract'
);
select is(
  public.delete_pending_goal('82000000-0000-4000-8000-000000000002', 'duplicate', null),
  true,
  'new audited pending goal delete works after Contract'
);
reset role;

select is((select count(*) from public.deletion_audit_logs where entity_id = '81000000-0000-4000-8000-000000000002'), 1::bigint, 'pending task delete creates one audit row');
select is((select count(*) from public.deletion_audit_logs where entity_id = '82000000-0000-4000-8000-000000000002'), 1::bigint, 'pending goal delete creates one audit row');

-- The private marker remains disabled and inaccessible to application roles.
select is((select environment_name from private.runtime_environment where singleton), 'disabled', 'Contract does not set an environment');
select is((select demo_cleanup_enabled from private.runtime_environment where singleton), false, 'Contract does not activate Demo cleanup');
select ok(not has_function_privilege('authenticated', 'public.service_clear_staging_demo_activity(uuid,text,text)', 'execute'), 'authenticated cannot execute service cleanup');
select ok(has_function_privilege('service_role', 'public.service_clear_staging_demo_activity(uuid,text,text)', 'execute'), 'service role retains the new cleanup contract');

select set_config('request.jwt.claim.role', 'service_role', true);
set local role service_role;
select is(
  pg_temp.sqlstate_of($$select public.service_clear_staging_demo_activity('80000000-0000-4000-8000-000000000011', 'clear', null)$$),
  '42501',
  'service cleanup remains dormant while the marker is disabled'
);
reset role;

insert into public.support_access_sessions (
  id, super_admin_id, reason, started_at, expires_at
) values (
  '83000000-0000-4000-8000-000000000001',
  '80000000-0000-4000-8000-000000000011',
  'جلسة محلية لاختبار Contract',
  now() - interval '1 minute',
  now() + interval '30 minutes'
);
update private.runtime_environment
set environment_name = 'staging',
    demo_cleanup_enabled = true,
    updated_at = now()
where singleton;

set local role service_role;
select lives_ok(
  $$select public.service_clear_staging_demo_activity(
    '80000000-0000-4000-8000-000000000011',
    'clear',
    'تحقق محلي من مسار Contract'
  )$$,
  'service cleanup remains available with authoritative guards'
);
reset role;

select ok((select count(*) from public.deletion_audit_operations) = 1, 'service cleanup keeps batch auditing');
select ok((select count(*) from public.deletion_audit_logs where delete_mode = 'hard') > 0, 'service cleanup keeps item auditing');

-- Audit RLS remains read-only and restricted to management and super admin.
select set_config('request.jwt.claim.sub', '80000000-0000-4000-8000-000000000011', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;
select ok((select count(*) from public.deletion_audit_logs) > 0, 'super admin reads Contract audit rows');
select ok((select count(*) from public.deletion_audit_operations) > 0, 'super admin reads cleanup operation rows');
reset role;

select set_config('request.jwt.claim.sub', '80000000-0000-4000-8000-000000000012', true);
set local role authenticated;
select ok((select count(*) from public.deletion_audit_logs) > 0, 'management reads Contract audit rows');
select is(pg_temp.sqlstate_of($$update public.deletion_audit_logs set delete_reason_code = 'invalid_data'$$), '42501', 'management cannot mutate audit rows');
reset role;

select set_config('request.jwt.claim.sub', '80000000-0000-4000-8000-000000000013', true);
set local role authenticated;
select is((select count(*) from public.deletion_audit_logs), 0::bigint, 'ordinary admin cannot read audit rows');
reset role;

select set_config('request.jwt.claim.sub', '80000000-0000-4000-8000-000000000014', true);
set local role authenticated;
select is((select count(*) from public.deletion_audit_logs), 0::bigint, 'department supervisor cannot read audit rows');
reset role;

select set_config('request.jwt.claim.sub', '80000000-0000-4000-8000-000000000015', true);
set local role authenticated;
select is((select count(*) from public.deletion_audit_logs), 0::bigint, 'employee cannot read audit rows');
reset role;

select * from finish();
rollback;
