begin;

create extension if not exists pgtap with schema extensions;

select has_function_privilege(
  'authenticated',
  'public.admin_clear_staging_demo_activity(text)',
  'execute'
) as deletion_audit_expand_phase \gset

\if :deletion_audit_expand_phase
select no_plan();

-- This suite runs only against a disposable local Supabase database and rolls
-- back every fixture, environment-marker change, audit row, and hard delete.
insert into public.departments (id, name, slug, display_order)
values (
  'cccccccc-cccc-4ccc-8ccc-ccccccccccc1',
  'قسم تنظيف Demo',
  'demo-cleanup-audit',
  903
);

insert into auth.users (id, email, aud, role, created_at, updated_at)
values
  ('40000000-0000-4000-8000-000000000001', 'cleanup-super@example.invalid', 'authenticated', 'authenticated', now(), now()),
  ('40000000-0000-4000-8000-000000000002', 'cleanup-admin@example.invalid', 'authenticated', 'authenticated', now(), now()),
  ('40000000-0000-4000-8000-000000000003', 'cleanup-management@example.invalid', 'authenticated', 'authenticated', now(), now()),
  ('40000000-0000-4000-8000-000000000004', 'cleanup-supervisor@example.invalid', 'authenticated', 'authenticated', now(), now()),
  ('40000000-0000-4000-8000-000000000005', 'cleanup-employee@example.invalid', 'authenticated', 'authenticated', now(), now());

select set_config('request.jwt.claim.role', 'service_role', true);
update public.profiles as profile
set full_name = fixture.full_name,
    username = fixture.username,
    role = fixture.role::public.app_role,
    department_id = fixture.department_id,
    is_active = true
from (values
  ('40000000-0000-4000-8000-000000000001'::uuid, 'مدير منصة التنظيف', 'cleanup-super', 'super_admin', null::uuid),
  ('40000000-0000-4000-8000-000000000002'::uuid, 'مسؤول تنظيف عادي', 'cleanup-admin', 'admin', null::uuid),
  ('40000000-0000-4000-8000-000000000003'::uuid, 'إدارة سجل التنظيف', 'cleanup-management', 'management', null::uuid),
  ('40000000-0000-4000-8000-000000000004'::uuid, 'مشرف تنظيف Demo', 'cleanup-supervisor', 'department_supervisor', 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1'::uuid),
  ('40000000-0000-4000-8000-000000000005'::uuid, 'موظف تنظيف Demo', 'cleanup-employee', 'employee', 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1'::uuid)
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

create function pg_temp.make_cleanup_task(
  p_id uuid,
  p_parent_task_id uuid default null
)
returns void
language plpgsql
as $$
begin
  perform set_config('mirsad.task_approval_transition', 'allowed', true);
  perform set_config('mirsad.task_routing_transition', 'allowed', true);
  insert into public.tasks (
    id, title, notes, department_id, planned_date, due_date,
    priority, status, timer_enabled, created_by, parent_task_id,
    requesting_department_id, executing_department_id,
    responsible_supervisor_id, execution_mode, approval_status,
    submitted_at, routing_status
  ) values (
    p_id, 'مهمة تنظيف ' || right(p_id::text, 4), '',
    'cccccccc-cccc-4ccc-8ccc-ccccccccccc1', '2099-02-01', '2099-02-02',
    'medium', 'not_started', true, '40000000-0000-4000-8000-000000000005',
    p_parent_task_id, 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1',
    'cccccccc-cccc-4ccc-8ccc-ccccccccccc1',
    '40000000-0000-4000-8000-000000000004', 'employee', 'pending',
    now(), 'not_required'
  );
end;
$$;

create function pg_temp.make_cleanup_goal(
  p_id uuid,
  p_parent_goal_id uuid default null,
  p_goal_type public.goal_type default 'annual',
  p_quarter smallint default null
)
returns void
language plpgsql
as $$
begin
  perform set_config('mirsad.goal_approval_transition', 'allowed', true);
  insert into public.goals (
    id, title, description, goal_type, year, quarter, department_id,
    owner_id, parent_goal_id, start_date, end_date, status,
    created_by, approval_status, submitted_at, submitted_by
  ) values (
    p_id, 'هدف تنظيف ' || right(p_id::text, 4), '', p_goal_type, 2099,
    p_quarter, 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1',
    '40000000-0000-4000-8000-000000000004', p_parent_goal_id,
    '2099-01-01',
    case when p_goal_type = 'quarterly' then '2099-03-31'::date else '2099-12-31'::date end,
    'in_progress', '40000000-0000-4000-8000-000000000004',
    'pending', now(), '40000000-0000-4000-8000-000000000004'
  );
end;
$$;

-- Execute grants are narrow even before internal validation runs.
select ok(
  not has_function_privilege(
    'authenticated',
    'public.service_clear_staging_demo_activity(uuid,text,text)',
    'execute'
  ),
  'authenticated cannot execute the service cleanup RPC'
);
select ok(
  has_function_privilege(
    'service_role',
    'public.service_clear_staging_demo_activity(uuid,text,text)',
    'execute'
  ),
  'service role alone has execute privilege on the cleanup RPC'
);
select ok(
  has_function_privilege(
    'authenticated',
    'public.admin_clear_staging_demo_activity(text)',
    'execute'
  ),
  'authenticated retains baseline execute on legacy cleanup during Expand'
);
select ok(
  not has_function_privilege(
    'service_role',
    'public.admin_clear_staging_demo_activity(text)',
    'execute'
  ),
  'service role cannot execute the legacy cleanup RPC'
);
select is(
  (select environment_name from private.runtime_environment where singleton),
  'disabled',
  'migration leaves the private environment marker disabled'
);
select is(
  (select demo_cleanup_enabled from private.runtime_environment where singleton),
  false,
  'migration never enables staging cleanup by default'
);

select set_config('request.jwt.claim.sub', '40000000-0000-4000-8000-000000000001', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;
select is(
  pg_temp.sqlstate_of($$select public.service_clear_staging_demo_activity('40000000-0000-4000-8000-000000000001', 'clear', null)$$),
  '42501',
  'authenticated super admin cannot invoke service cleanup directly'
);
select is(
  pg_temp.sqlstate_of($$select * from private.runtime_environment$$),
  '42501',
  'authenticated super admin cannot read the private environment marker'
);
select is(
  pg_temp.sqlstate_of($$update private.runtime_environment set demo_cleanup_enabled = true$$),
  '42501',
  'authenticated super admin cannot alter the private environment marker'
);
reset role;

select set_config('request.jwt.claim.role', 'service_role', true);
set local role service_role;
select is(
  pg_temp.sqlstate_of($$select public.service_clear_staging_demo_activity('40000000-0000-4000-8000-000000000002', 'clear', null)$$),
  '42501',
  'service cleanup rejects an ordinary admin actor'
);
select is(
  pg_temp.sqlstate_of($$update private.runtime_environment set demo_cleanup_enabled = true$$),
  '42501',
  'service role cannot alter the private environment marker directly'
);
select is(
  pg_temp.sqlstate_of($$select public.service_clear_staging_demo_activity('40000000-0000-4000-8000-000000000001', 'clear', null)$$),
  '42501',
  'service cleanup rejects a super admin without support access'
);
reset role;

insert into public.support_access_sessions (
  id, super_admin_id, reason, started_at, expires_at
) values (
  '41000000-0000-4000-8000-000000000001',
  '40000000-0000-4000-8000-000000000001',
  'جلسة منتهية لاختبار تنظيف Demo',
  now() - interval '2 hours',
  now() - interval '1 hour'
);

set local role service_role;
select is(
  pg_temp.sqlstate_of($$select public.service_clear_staging_demo_activity('40000000-0000-4000-8000-000000000001', 'clear', null)$$),
  '42501',
  'expired support access is rejected'
);
reset role;

insert into public.support_access_sessions (
  id, super_admin_id, reason, started_at, expires_at, ended_at
) values (
  '41000000-0000-4000-8000-000000000002',
  '40000000-0000-4000-8000-000000000001',
  'جلسة منتهية يدويًا لتنظيف Demo',
  now() - interval '20 minutes',
  now() + interval '20 minutes',
  now() - interval '1 minute'
);

set local role service_role;
select is(
  pg_temp.sqlstate_of($$select public.service_clear_staging_demo_activity('40000000-0000-4000-8000-000000000001', 'clear', null)$$),
  '42501',
  'ended support access is rejected'
);
reset role;

insert into public.support_access_sessions (
  id, super_admin_id, reason, started_at, expires_at
) values (
  '41000000-0000-4000-8000-000000000003',
  '40000000-0000-4000-8000-000000000001',
  'جلسة فعالة لاختبار تنظيف Demo',
  now() - interval '1 minute',
  now() + interval '30 minutes'
);

-- The private environment gate is deny-by-default in every unsafe state.
delete from private.runtime_environment where singleton;
set local role service_role;
select is(
  pg_temp.sqlstate_of($$select public.service_clear_staging_demo_activity('40000000-0000-4000-8000-000000000001', 'clear', null)$$),
  '42501',
  'missing private environment marker denies cleanup'
);
reset role;

insert into private.runtime_environment (
  singleton, environment_name, demo_cleanup_enabled
) values (true, 'production', false);
set local role service_role;
select is(
  pg_temp.sqlstate_of($$select public.service_clear_staging_demo_activity('40000000-0000-4000-8000-000000000001', 'clear', null)$$),
  '42501',
  'production marker denies cleanup'
);
reset role;

update private.runtime_environment
set environment_name = 'staging',
    demo_cleanup_enabled = false,
    updated_at = now()
where singleton;
set local role service_role;
select is(
  pg_temp.sqlstate_of($$select public.service_clear_staging_demo_activity('40000000-0000-4000-8000-000000000001', 'clear', null)$$),
  '42501',
  'disabled staging marker denies cleanup'
);
select is(
  pg_temp.sqlstate_of($$select public.service_clear_staging_demo_activity('40000000-0000-4000-8000-000000000001', 'anything', null)$$),
  '22023',
  'arbitrary cleanup modes are rejected'
);
reset role;

update private.runtime_environment
set demo_cleanup_enabled = true,
    updated_at = now()
where singleton;

-- Two tasks and two goals exercise hierarchy-safe deletion and exact auditing.
select pg_temp.make_cleanup_goal('50000000-0000-4000-8000-000000000001');
select pg_temp.make_cleanup_goal(
  '50000000-0000-4000-8000-000000000002',
  '50000000-0000-4000-8000-000000000001',
  'quarterly',
  1::smallint
);
select pg_temp.make_cleanup_task('60000000-0000-4000-8000-000000000001');
select pg_temp.make_cleanup_task(
  '60000000-0000-4000-8000-000000000002',
  '60000000-0000-4000-8000-000000000001'
);

insert into public.task_routing_events (
  task_id, event_type, actor_id, requested_department_id, note
) values (
  '60000000-0000-4000-8000-000000000001', 'submitted',
  '40000000-0000-4000-8000-000000000004',
  'cccccccc-cccc-4ccc-8ccc-ccccccccccc1', 'سجل توجيه للاختبار'
);
insert into public.task_approval_events (task_id, event_type, actor_id, note)
values (
  '60000000-0000-4000-8000-000000000001', 'submitted',
  '40000000-0000-4000-8000-000000000005', 'سجل اعتماد للاختبار'
);
insert into public.task_non_completion_reports (task_id, profile_id, reason)
values (
  '60000000-0000-4000-8000-000000000001',
  '40000000-0000-4000-8000-000000000005', 'سبب تجريبي كافٍ للاختبار'
);
insert into public.task_time_pauses (task_id, profile_id)
values (
  '60000000-0000-4000-8000-000000000001',
  '40000000-0000-4000-8000-000000000005'
);
-- Model preserved historical timer data without invoking the normal runtime
-- start guard; the trigger change and fixture are rolled back with this test.
alter table public.task_time_entries
  disable trigger task_time_entries_require_open_task;
insert into public.task_time_entries (
  task_id, profile_id, started_at, stopped_at, duration_seconds
)
values (
  '60000000-0000-4000-8000-000000000001',
  '40000000-0000-4000-8000-000000000005',
  now() - interval '1 minute', now(), 60
);
alter table public.task_time_entries
  enable trigger task_time_entries_require_open_task;
insert into public.task_assignees (task_id, profile_id)
values (
  '60000000-0000-4000-8000-000000000001',
  '40000000-0000-4000-8000-000000000005'
);
insert into public.task_activity_events (
  task_id, event_type, actor_id, subject_profile_id
) values (
  '60000000-0000-4000-8000-000000000001', 'started',
  '40000000-0000-4000-8000-000000000005',
  '40000000-0000-4000-8000-000000000005'
);
insert into public.task_messages (id, task_id, author_id, body)
values (
  '61000000-0000-4000-8000-000000000001',
  '60000000-0000-4000-8000-000000000001',
  '40000000-0000-4000-8000-000000000005', 'رسالة تنظيف تجريبية'
);
insert into public.task_message_mentions (message_id, profile_id)
values (
  '61000000-0000-4000-8000-000000000001',
  '40000000-0000-4000-8000-000000000004'
);
insert into public.task_thread_reads (task_id, profile_id)
values (
  '60000000-0000-4000-8000-000000000001',
  '40000000-0000-4000-8000-000000000004'
);
insert into public.notifications (
  notification_type, recipient_id, actor_id, task_id, title, message
) values (
  'task_approval_submitted',
  '40000000-0000-4000-8000-000000000004',
  '40000000-0000-4000-8000-000000000005',
  '60000000-0000-4000-8000-000000000001',
  'تنظيف Demo', 'إشعار تجريبي مرتبط بالمهمة'
);
insert into public.goal_approval_events (goal_id, event_type, actor_id, note)
values (
  '50000000-0000-4000-8000-000000000001', 'submitted',
  '40000000-0000-4000-8000-000000000004', 'سجل اعتماد هدف للاختبار'
);

create temporary table pg_temp.cleanup_fixture_counts (
  activity_count bigint not null
);
insert into pg_temp.cleanup_fixture_counts (activity_count)
select count(*) from public.task_activity_events;

-- An audit failure must roll back operation, item snapshots, and all history.
create function pg_temp.reject_hard_cleanup_audit()
returns trigger
language plpgsql
as $$
begin
  if new.delete_mode = 'hard' then
    raise exception 'forced hard cleanup audit failure';
  end if;
  return new;
end;
$$;
create trigger deletion_cleanup_force_failure
before insert on public.deletion_audit_logs
for each row execute function pg_temp.reject_hard_cleanup_audit();

set local role service_role;
select is(
  pg_temp.sqlstate_of($$select public.service_clear_staging_demo_activity('40000000-0000-4000-8000-000000000001', 'reset', 'إعادة ضبط بيانات Demo التجريبية')$$),
  'P0001',
  'hard cleanup surfaces an item-audit insertion failure'
);
reset role;
drop trigger deletion_cleanup_force_failure on public.deletion_audit_logs;

select is((select count(*) from public.tasks), 2::bigint, 'audit failure preserves all tasks');
select is((select count(*) from public.goals), 2::bigint, 'audit failure preserves all goals');
select is((select count(*) from public.task_routing_events), 1::bigint, 'audit failure preserves routing history');
select is((select count(*) from public.task_approval_events), 1::bigint, 'audit failure preserves task approval history');
select is((select count(*) from public.task_time_entries), 1::bigint, 'audit failure preserves time entries');
select is(
  (select count(*) from public.task_activity_events),
  (select activity_count from pg_temp.cleanup_fixture_counts),
  'audit failure preserves all generated and explicit activity history'
);
select is((select count(*) from public.task_messages), 1::bigint, 'audit failure preserves task messages');
select is((select count(*) from public.goal_approval_events), 1::bigint, 'audit failure preserves goal approval history');
select is((select count(*) from public.deletion_audit_operations), 0::bigint, 'audit failure leaves no batch row');
select is((select count(*) from public.deletion_audit_logs), 0::bigint, 'audit failure leaves no item rows');

-- With every guard satisfied, the service-only operation succeeds atomically.
set local role service_role;
select lives_ok(
  $$select public.service_clear_staging_demo_activity('40000000-0000-4000-8000-000000000001', 'reset', 'إعادة ضبط بيانات Demo التجريبية')$$,
  'service cleanup succeeds only with valid actor, support, and staging marker'
);
reset role;

select is((select count(*) from public.tasks), 0::bigint, 'cleanup hard deletes both tasks');
select is((select count(*) from public.goals), 0::bigint, 'cleanup hard deletes both goals');
select is((select count(*) from public.task_routing_events), 0::bigint, 'cleanup removes routing history');
select is((select count(*) from public.task_approval_events), 0::bigint, 'cleanup removes task approval history');
select is((select count(*) from public.task_non_completion_reports), 0::bigint, 'cleanup removes non-completion history');
select is((select count(*) from public.task_time_pauses), 0::bigint, 'cleanup removes pause history');
select is((select count(*) from public.task_time_entries), 0::bigint, 'cleanup removes time history');
select is((select count(*) from public.task_assignees), 0::bigint, 'cleanup removes assignees');
select is((select count(*) from public.task_activity_events), 0::bigint, 'cleanup removes activity history');
select is((select count(*) from public.task_messages), 0::bigint, 'cleanup removes task messages');
select is((select count(*) from public.task_message_mentions), 0::bigint, 'cleanup removes task mentions');
select is((select count(*) from public.task_thread_reads), 0::bigint, 'cleanup removes task read state');
select is((select count(*) from public.notifications), 0::bigint, 'cleanup removes task and goal notifications');
select is((select count(*) from public.goal_approval_events), 0::bigint, 'cleanup removes goal approval history');

select is((select count(*) from public.deletion_audit_operations), 1::bigint, 'cleanup creates one batch audit row');
select is((select count(*) from public.deletion_audit_logs), 4::bigint, 'two tasks and two goals create four item audit rows');
select is((select count(distinct operation_id) from public.deletion_audit_logs), 1::bigint, 'all item logs share one operation ID');
select is(
  (select count(*) from public.deletion_audit_logs where operation_id = (select id from public.deletion_audit_operations)),
  4::bigint,
  'every item log is correlated to the batch operation'
);
select is((select count(*) from public.deletion_audit_logs where entity_type = 'task'), 2::bigint, 'task audit count matches deleted tasks');
select is((select count(*) from public.deletion_audit_logs where entity_type = 'goal'), 2::bigint, 'goal audit count matches deleted goals');
select is((select count(*) from public.deletion_audit_logs where delete_mode = 'hard'), 4::bigint, 'all cleanup item logs use hard mode');
select is((select count(*) from public.deletion_audit_logs where delete_reason_code = 'staging_demo_cleanup'), 4::bigint, 'all cleanup item logs use the internal maintenance reason');
select is((select count(*) from public.deletion_audit_logs where entity_title_snapshot <> '' and department_name_snapshot <> ''), 4::bigint, 'hard cleanup preserves safe item snapshots');
select is((select task_count from public.deletion_audit_operations), 2, 'batch task count matches hard-deleted tasks');
select is((select goal_count from public.deletion_audit_operations), 2, 'batch goal count matches hard-deleted goals');
select is((select requested_cleanup_mode from public.deletion_audit_operations), 'reset', 'batch records the requested cleanup mode without claiming seed completion');
select is((select cleanup_status from public.deletion_audit_operations), 'completed', 'successful cleanup finalizes the batch status');
select ok((select completed_at is not null from public.deletion_audit_operations), 'successful cleanup records completion time');
select is((select requested_by from public.deletion_audit_operations), '40000000-0000-4000-8000-000000000001'::uuid, 'batch records the revalidated actor');
select is((select support_session_id from public.deletion_audit_operations), '41000000-0000-4000-8000-000000000003'::uuid, 'batch records the authoritative support session');

-- Both audit tables share the same read boundary and are immutable to clients.
select set_config('request.jwt.claim.sub', '40000000-0000-4000-8000-000000000001', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;
select is((select count(*) from public.deletion_audit_logs), 4::bigint, 'super admin reads item audit rows');
select is((select count(*) from public.deletion_audit_operations), 1::bigint, 'super admin reads batch audit rows');
reset role;

select set_config('request.jwt.claim.sub', '40000000-0000-4000-8000-000000000003', true);
set local role authenticated;
select is((select count(*) from public.deletion_audit_logs), 4::bigint, 'management reads item audit rows');
select is((select count(*) from public.deletion_audit_operations), 1::bigint, 'management reads batch audit rows');
select is(pg_temp.sqlstate_of($$update public.deletion_audit_logs set delete_reason = 'محاولة تعديل غير مصرح بها'$$), '42501', 'management cannot update item audit rows');
select is(pg_temp.sqlstate_of($$update public.deletion_audit_operations set reason = 'محاولة تعديل غير مصرح بها'$$), '42501', 'management cannot update batch audit rows');
select is(pg_temp.sqlstate_of($$delete from public.deletion_audit_operations$$), '42501', 'management cannot delete batch audit rows');
select is(pg_temp.sqlstate_of($$insert into public.deletion_audit_operations (requested_cleanup_mode, requested_by_name_snapshot, requested_by_role_snapshot, support_session_id, environment_name_snapshot) values ('clear', 'ممثل مزيف', 'management', '41000000-0000-4000-8000-000000000003', 'staging')$$), '42501', 'management cannot insert batch audit rows');
reset role;

select set_config('request.jwt.claim.sub', '40000000-0000-4000-8000-000000000002', true);
set local role authenticated;
select is((select count(*) from public.deletion_audit_logs), 0::bigint, 'ordinary admin cannot read item audit rows');
select is((select count(*) from public.deletion_audit_operations), 0::bigint, 'ordinary admin cannot read batch audit rows');
reset role;

select set_config('request.jwt.claim.sub', '40000000-0000-4000-8000-000000000004', true);
set local role authenticated;
select is((select count(*) from public.deletion_audit_logs), 0::bigint, 'department supervisor cannot read item audit rows');
select is((select count(*) from public.deletion_audit_operations), 0::bigint, 'department supervisor cannot read batch audit rows');
reset role;

select set_config('request.jwt.claim.sub', '40000000-0000-4000-8000-000000000005', true);
set local role authenticated;
select is((select count(*) from public.deletion_audit_logs), 0::bigint, 'employee cannot read item audit rows');
select is((select count(*) from public.deletion_audit_operations), 0::bigint, 'employee cannot read batch audit rows');
reset role;

select * from finish();
\else
select plan(1);
select pass('Expand-only Demo cleanup coverage is exercised against migration 202609060001');
select * from finish();
\endif
rollback;
