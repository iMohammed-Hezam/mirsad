begin;

create extension if not exists pgtap with schema extensions;

select has_function_privilege(
  'authenticated',
  'public.soft_delete_task(uuid)',
  'execute'
) as deletion_audit_expand_phase \gset

\if :deletion_audit_expand_phase
select no_plan();

-- Expand compatibility is exercised only in the disposable local database.
-- Every fixture, legacy deletion, audit row, and marker change rolls back.
insert into public.departments (id, name, slug, display_order)
values (
  '70000000-0000-4000-8000-000000000001',
  'قسم توافق Expand',
  'deletion-expand-compatibility',
  921
);

insert into auth.users (id, email, aud, role, created_at, updated_at)
values
  ('70000000-0000-4000-8000-000000000011', 'expand-super@example.invalid', 'authenticated', 'authenticated', now(), now()),
  ('70000000-0000-4000-8000-000000000012', 'expand-supervisor@example.invalid', 'authenticated', 'authenticated', now(), now()),
  ('70000000-0000-4000-8000-000000000013', 'expand-employee@example.invalid', 'authenticated', 'authenticated', now(), now());

select set_config('request.jwt.claim.role', 'service_role', true);
update public.profiles as profile
set full_name = fixture.full_name,
    username = fixture.username,
    role = fixture.role::public.app_role,
    department_id = fixture.department_id,
    is_active = true
from (values
  ('70000000-0000-4000-8000-000000000011'::uuid, 'مدير منصة Expand', 'expand-super', 'super_admin', null::uuid),
  ('70000000-0000-4000-8000-000000000012'::uuid, 'مشرف توافق Expand', 'expand-supervisor', 'department_supervisor', '70000000-0000-4000-8000-000000000001'::uuid),
  ('70000000-0000-4000-8000-000000000013'::uuid, 'موظف توافق Expand', 'expand-employee', 'employee', '70000000-0000-4000-8000-000000000001'::uuid)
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

create function pg_temp.make_expand_task(p_id uuid)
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
    p_id, 'مهمة Expand ' || right(p_id::text, 4), '',
    '70000000-0000-4000-8000-000000000001', '2099-06-01', '2099-06-02',
    'medium', 'not_started', '70000000-0000-4000-8000-000000000012',
    '70000000-0000-4000-8000-000000000001',
    '70000000-0000-4000-8000-000000000001',
    '70000000-0000-4000-8000-000000000012', 'employee', 'pending', now(),
    'not_required'
  );
end;
$$;

create function pg_temp.make_expand_goal(p_id uuid)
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
    p_id, 'هدف Expand ' || right(p_id::text, 4), '', 'annual', 2099,
    '70000000-0000-4000-8000-000000000001',
    '70000000-0000-4000-8000-000000000012', '2099-01-01', '2099-12-31',
    'in_progress', '70000000-0000-4000-8000-000000000012', 'pending', now(),
    '70000000-0000-4000-8000-000000000012'
  );
end;
$$;

-- The complete current and integrated application contract inventory exists.
select ok(has_function_privilege('authenticated', 'public.soft_delete_task(uuid)', 'execute'), 'legacy task delete remains executable by authenticated');
select ok(has_function_privilege('authenticated', 'public.soft_delete_goal(uuid)', 'execute'), 'legacy goal delete remains executable by authenticated');
select ok(has_function_privilege('authenticated', 'public.admin_clear_staging_demo_activity(text)', 'execute'), 'legacy Demo cleanup remains executable by authenticated');
select ok(to_regprocedure('public.create_task_with_assignees(text,text,uuid,uuid,uuid,date,date,public.task_priority,public.task_status,public.task_execution_mode,uuid[],boolean,integer)') is not null, 'atomic task creation contract exists');
select ok(to_regprocedure('public.delete_pending_task(uuid,text,text)') is not null, 'audited pending task delete exists');
select ok(to_regprocedure('public.delete_pending_goal(uuid,text,text)') is not null, 'audited pending goal delete exists');
select ok(to_regprocedure('public.service_clear_staging_demo_activity(uuid,text,text)') is not null, 'service cleanup contract exists');
select ok(to_regclass('public.deletion_audit_logs') is not null, 'item audit relation exists');
select ok(to_regclass('public.deletion_audit_operations') is not null, 'operation audit relation exists');

select is((select environment_name from private.runtime_environment where singleton), 'disabled', 'private environment marker remains disabled');
select is((select demo_cleanup_enabled from private.runtime_environment where singleton), false, 'Demo cleanup remains disabled by default');
select ok(not has_function_privilege('authenticated', 'public.service_clear_staging_demo_activity(uuid,text,text)', 'execute'), 'authenticated cannot execute service cleanup');

select pg_temp.make_expand_task('71000000-0000-4000-8000-000000000001');
select pg_temp.make_expand_task('71000000-0000-4000-8000-000000000002');
select pg_temp.make_expand_task('71000000-0000-4000-8000-000000000003');
select pg_temp.make_expand_task('71000000-0000-4000-8000-000000000004');
select pg_temp.make_expand_task('71000000-0000-4000-8000-000000000005');
select pg_temp.make_expand_goal('72000000-0000-4000-8000-000000000001');
select pg_temp.make_expand_goal('72000000-0000-4000-8000-000000000002');
select pg_temp.make_expand_goal('72000000-0000-4000-8000-000000000003');
select pg_temp.make_expand_goal('72000000-0000-4000-8000-000000000004');

select set_config('request.jwt.claim.sub', '70000000-0000-4000-8000-000000000012', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;

select is(
  pg_temp.sqlstate_of($$update public.tasks set deleted_at = now() where id = '71000000-0000-4000-8000-000000000001'$$),
  '42501',
  'direct authenticated task deleted_at update remains denied'
);
select is(
  pg_temp.sqlstate_of($$delete from public.tasks where id = '71000000-0000-4000-8000-000000000002'$$),
  '42501',
  'direct authenticated task hard delete remains denied'
);
select is(
  public.soft_delete_task('71000000-0000-4000-8000-000000000003'),
  true,
  'legacy task delete remains compatible with deleted_at guard'
);
select is(
  public.soft_delete_task('71000000-0000-4000-8000-000000000004'),
  true,
  'legacy task delete remains callable for old create compensation'
);
select is(
  public.delete_pending_task('71000000-0000-4000-8000-000000000005', 'duplicate', null),
  true,
  'new audited pending task delete remains available'
);

select is(
  pg_temp.sqlstate_of($$update public.goals set deleted_at = now() where id = '72000000-0000-4000-8000-000000000001'$$),
  '42501',
  'direct authenticated goal deleted_at update remains denied'
);
select is(
  pg_temp.sqlstate_of($$delete from public.goals where id = '72000000-0000-4000-8000-000000000002'$$),
  '42501',
  'direct authenticated goal hard delete remains denied'
);
select is(
  public.soft_delete_goal('72000000-0000-4000-8000-000000000003'),
  true,
  'legacy goal delete remains compatible with deleted_at guard'
);
select is(
  public.delete_pending_goal('72000000-0000-4000-8000-000000000004', 'duplicate', null),
  true,
  'new audited pending goal delete remains available'
);

select lives_ok(
  $$select public.create_task_with_assignees(
    'مهمة ذرية في Expand', '',
    '70000000-0000-4000-8000-000000000001', null, null,
    '2099-07-01', '2099-07-02', 'medium', 'not_started', 'employee',
    array['70000000-0000-4000-8000-000000000013']::uuid[], false, null
  )$$,
  'new atomic task creation works alongside legacy contracts'
);

select is(
  pg_temp.sqlstate_of($$select public.service_clear_staging_demo_activity('70000000-0000-4000-8000-000000000011', 'clear', null)$$),
  '42501',
  'authenticated direct service cleanup is denied'
);
reset role;

select is(
  (select count(*) from public.deletion_audit_logs where entity_id in (
    '71000000-0000-4000-8000-000000000003'::uuid,
    '71000000-0000-4000-8000-000000000004'::uuid,
    '72000000-0000-4000-8000-000000000003'::uuid
  )),
  0::bigint,
  'legacy deletions remain explicitly unaudited during Expand'
);
select is(
  (select count(*) from public.deletion_audit_logs where entity_id in (
    '71000000-0000-4000-8000-000000000005'::uuid,
    '72000000-0000-4000-8000-000000000004'::uuid
  )),
  2::bigint,
  'new pending deletion paths remain audited'
);

-- The new service path exists but remains dormant even for service_role while
-- the private marker is disabled.
insert into public.support_access_sessions (
  super_admin_id, reason, started_at, expires_at
) values (
  '70000000-0000-4000-8000-000000000011',
  'اختبار محلي لتوافق Expand', now(), now() + interval '30 minutes'
);
select set_config('request.jwt.claim.role', 'service_role', true);
set local role service_role;
select is(
  pg_temp.sqlstate_of($$select public.service_clear_staging_demo_activity('70000000-0000-4000-8000-000000000011', 'clear', null)$$),
  '42501',
  'service cleanup remains dormant while the private marker is disabled'
);
reset role;

-- Legacy Demo cleanup remains temporarily viable and proves that table-level
-- hard-delete protection does not block its baseline SECURITY DEFINER path.
update public.system_settings
set version = 'staging-demo'
where singleton;
select set_config('request.jwt.claim.sub', '70000000-0000-4000-8000-000000000011', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;
select lives_ok(
  $$select public.admin_clear_staging_demo_activity('CLEAR_STAGING_DEMO_ACTIVITY')$$,
  'legacy Demo cleanup remains compatible with hard-delete protection'
);
reset role;

select is((select count(*) from public.tasks), 0::bigint, 'legacy Demo cleanup hard deletes tasks during Expand');
select is((select count(*) from public.goals), 0::bigint, 'legacy Demo cleanup hard deletes goals during Expand');

select * from finish();
\else
select plan(1);
select pass('Expand-only compatibility coverage is exercised against migration 202609060001');
select * from finish();
\endif
rollback;
